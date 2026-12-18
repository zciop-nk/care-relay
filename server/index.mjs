// 돌봄 릴레이 (Care Relay) — three site servers + consent-brokered relay.
//
// One Node process serves three origins (MVP Profile 0.3 sites):
//   guardian dashboard (default :8083)  — caller site + consent registry + audit log + relay
//   햇살약국 pharmacy    (default :8084)  — published peer network care_pharmacy
//   푸른동네의원 clinic  (default :8085)  — published peer network care_clinic
//
// Every published file and API carries permissive CORS headers. The relay
// performs the peer-loading protocol: consent (per-hop, origin-scoped) ->
// allowed_peers check -> GET /agent-manifest.json -> hocon -> *.network.json ->
// validate -> run in the caller runtime -> hash-chained audit entry.
import http from 'node:http'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, extname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  ACTION_ENDPOINTS,
  checkInteractions,
  listPickupSlots,
  requestPrescriberCheck,
  runNoteWriter,
  runPeerAgent,
} from '../shared/agents.mjs'
import { CARE_STATE, CLINIC_STATE, PHARMACY_STATE } from '../shared/data.mjs'
import {
  checkPeerPolicy,
  createConsentRegistry,
  filterForwardContext,
  normalizeOrigin,
  sanitizeRequestText,
  sha256,
  validateAgentManifest,
  validateNetworkDefinition,
} from '../shared/policy.mjs'
import { createRelayStore } from './store.mjs'

export const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const SITES_DIR = join(ROOT_DIR, 'sites')

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.txt': 'text/plain; charset=utf-8',
}

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'content-type',
  'access-control-max-age': '600',
}

class RelayError extends Error {
  constructor(code, status = 502, extra = {}) {
    super(code)
    this.code = code
    this.status = status
    this.extra = extra
  }
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj)
  res.writeHead(status, {
    ...CORS,
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
  })
  res.end(body)
}

function readBody(req, limit = 512 * 1024) {
  return new Promise((resolvePromise, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (c) => {
      size += c.length
      if (size > limit) {
        reject(new RelayError('body_too_large', 413))
        req.destroy()
        return
      }
      chunks.push(c)
    })
    req.on('end', () => resolvePromise(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

function respondStatic(res, siteDir, pathname, method = 'GET') {
  let rel = pathname === '/' ? '/index.html' : pathname
  if (rel.endsWith('/')) rel += 'index.html'
  const siteRoot = resolve(siteDir)
  const target = resolve(siteRoot, `.${rel}`)
  if (target !== siteRoot && !target.startsWith(siteRoot + '/')) {
    res.writeHead(403, { ...CORS, 'content-type': 'text/plain; charset=utf-8' })
    res.end('Forbidden')
    return true
  }
  if (existsSync(target) && statSync(target).isFile()) {
    const data = readFileSync(target)
    res.writeHead(200, {
      ...CORS,
      'content-type': MIME[extname(target).toLowerCase()] || 'application/octet-stream',
      'content-length': data.length,
      'cache-control': 'no-cache',
    })
    res.end(method === 'HEAD' ? undefined : data)
    return true
  }
  return false
}

function createSiteServer({ siteDir, handler }) {
  return http.createServer(async (req, res) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, CORS)
      res.end()
      return
    }
    try {
      const url = new URL(req.url || '/', 'http://localhost')
      let body = null
      if (['POST', 'PUT', 'PATCH'].includes(req.method || '')) {
        const raw = await readBody(req)
        if (raw) {
          try {
            body = JSON.parse(raw)
          } catch {
            sendJson(res, 400, { ok: false, error: 'invalid_json' })
            return
          }
        } else {
          body = {}
        }
      }
      const ctx = { req, res, method: req.method, path: url.pathname, url, body }
      const handled = await handler(ctx)
      if (handled) return
      if (req.method === 'GET' || req.method === 'HEAD') {
        if (respondStatic(res, siteDir, url.pathname, req.method)) return
      }
      sendJson(res, 404, { ok: false, error: 'not_found' })
    } catch (err) {
      if (err instanceof RelayError) {
        if (!res.headersSent) sendJson(res, err.status, { ok: false, error: err.code, ...err.extra })
        return
      }
      console.error('care_relay_server_error', err)
      if (!res.headersSent) sendJson(res, 500, { ok: false, error: 'server_error' })
    }
  })
}

async function listen(server, port, host) {
  await new Promise((resolvePromise, reject) => {
    server.once('error', reject)
    server.listen(port, host, () => resolvePromise())
  })
  const addr = server.address()
  return typeof addr === 'object' && addr ? addr.port : port
}

export async function startRelayServers({
  env = process.env,
  dataDir = env.CARE_RELAY_DATA_DIR ?? join(ROOT_DIR, 'data'),
  ports = {},
  host = env.HOST || '127.0.0.1',
  fetchImpl = (...a) => globalThis.fetch(...a),
  timeoutMs = 3500,
  registry = createConsentRegistry(),
  now = () => new Date(),
} = {}) {
  const guardianPort = ports.guardian ?? Number(env.GUARDIAN_PORT || 8083)
  const pharmacyPort = ports.pharmacy ?? Number(env.PHARMACY_PORT || 8084)
  const clinicPort = ports.clinic ?? Number(env.CLINIC_PORT || 8085)

  const store = createRelayStore({ dataDir })
  const origins = { guardian: '', pharmacy: '', clinic: '' }
  const sites = {
    guardian: { dir: join(SITES_DIR, 'guardian'), server: null, port: 0 },
    pharmacy: { dir: join(SITES_DIR, 'pharmacy'), server: null, port: 0 },
    clinic: { dir: join(SITES_DIR, 'clinic'), server: null, port: 0 },
  }

  const guardianBaseManifest = JSON.parse(readFileSync(join(sites.guardian.dir, 'agent-manifest.json'), 'utf8'))
  const extraAllowed = String(env.EXTRA_ALLOWED_PEERS || '')
    .split(',')
    .map((s) => normalizeOrigin(s))
    .filter(Boolean)

  function guardianManifest() {
    return {
      ...guardianBaseManifest,
      allowed_peers: [origins.pharmacy, origins.clinic, ...extraAllowed].filter(Boolean),
    }
  }
  function allowedOrigins() {
    return [origins.pharmacy, origins.clinic, ...extraAllowed].filter(Boolean)
  }
  function guardianLinks() {
    return {
      version: 1,
      networks: {
        care_relay: {
          pharmacy: `${origins.pharmacy}/care_pharmacy`,
          clinic: `${origins.clinic}/care_clinic`,
        },
      },
    }
  }
  function guardianNetworkText() {
    const raw = readFileSync(join(sites.guardian.dir, 'care_relay.network.json'), 'utf8')
    return raw
      .replaceAll('https://sunshine-pharmacy.example', origins.pharmacy)
      .replaceAll('https://green-clinic.example', origins.clinic)
  }

  // ---------------------------------------------------------------- pharmacy
  sites.pharmacy.server = createSiteServer({
    siteDir: sites.pharmacy.dir,
    handler: ({ method, path, res, body }) => {
      if ((method === 'GET' || method === 'HEAD') && path === '/care_pharmacy') {
        return respondStatic(res, sites.pharmacy.dir, '/', method)
      }
      if (method === 'GET' && path === '/api/pharmacy-state') {
        sendJson(res, 200, { ok: true, state: PHARMACY_STATE })
        return true
      }
      if (method === 'POST' && path === '/api/check-interactions') {
        const result = checkInteractions(body?.meds || [], body?.newMed || null)
        sendJson(res, 200, { ok: true, ...result })
        return true
      }
      if (method === 'POST' && path === '/api/list-pickup-slots') {
        sendJson(res, 200, { ok: true, ...listPickupSlots() })
        return true
      }
      return false
    },
  })
  sites.pharmacy.port = await listen(sites.pharmacy.server, pharmacyPort, host)
  origins.pharmacy = `http://${host}:${sites.pharmacy.port}`

  // ------------------------------------------------------------------ clinic
  sites.clinic.server = createSiteServer({
    siteDir: sites.clinic.dir,
    handler: ({ method, path, res, body }) => {
      if ((method === 'GET' || method === 'HEAD') && path === '/care_clinic') {
        return respondStatic(res, sites.clinic.dir, '/', method)
      }
      if (method === 'GET' && path === '/api/clinic-state') {
        sendJson(res, 200, { ok: true, state: CLINIC_STATE })
        return true
      }
      if (method === 'POST' && path === '/api/request-prescriber-check') {
        const result = requestPrescriberCheck(body || {})
        sendJson(res, 200, { ok: true, ...result })
        return true
      }
      return false
    },
  })
  sites.clinic.port = await listen(sites.clinic.server, clinicPort, host)
  origins.clinic = `http://${host}:${sites.clinic.port}`

  // ------------------------------------------------------------------ helper
  async function loadPeerNetwork(origin, networkName) {
    const manifestUrl = `${origin}/agent-manifest.json`
    let res
    try {
      res = await fetchImpl(manifestUrl, { signal: AbortSignal.timeout(timeoutMs) })
    } catch {
      throw new RelayError('peer_unavailable', 502)
    }
    if (!res.ok) throw new RelayError('peer_unavailable', 502)
    let manifest
    try {
      manifest = await res.json()
    } catch {
      throw new RelayError('invalid_peer_manifest', 502)
    }
    const vm = validateAgentManifest(manifest)
    if (!vm.ok) throw new RelayError('invalid_peer_manifest', 502, { errors: vm.errors })
    const entry = manifest.networks.find((n) => n.name === networkName)
    if (!entry) throw new RelayError('network_not_published', 502)

    let networkUrl
    try {
      networkUrl = new URL(entry.hocon, manifestUrl).href
    } catch {
      throw new RelayError('invalid_peer_manifest', 502)
    }
    // A redirect/relative escape to another origin is a new destination — refuse.
    if (new URL(networkUrl).origin !== origin) throw new RelayError('network_origin_mismatch', 502)

    let nres
    try {
      nres = await fetchImpl(networkUrl, { signal: AbortSignal.timeout(timeoutMs) })
    } catch {
      throw new RelayError('peer_unavailable', 502)
    }
    if (!nres.ok) throw new RelayError('peer_unavailable', 502)
    let doc
    try {
      doc = await nres.json()
    } catch {
      throw new RelayError('invalid_peer_network', 502)
    }
    const vn = validateNetworkDefinition(doc, entry.front_man || networkName)
    if (!vn.ok) throw new RelayError('invalid_peer_network', 502, { errors: vn.errors })
    return { manifest, network: doc, networkEntry: entry, networkUrl }
  }

  // ----------------------------------------------------------------- guardian
  sites.guardian.server = createSiteServer({
    siteDir: sites.guardian.dir,
    handler: async ({ req, res, method, path, url, body }) => {
      if ((method === 'GET' || method === 'HEAD') && path === '/care_relay') {
        return respondStatic(res, sites.guardian.dir, '/', method)
      }
      if (method === 'GET' && path === '/api/health') {
        sendJson(res, 200, { ok: true, service: 'care-relay', origins: { ...origins } })
        return true
      }

      // Dynamic published files (origins are the live sites).
      if (method === 'GET' && path === '/agent-manifest.json') {
        sendJson(res, 200, guardianManifest())
        return true
      }
      if (method === 'GET' && path === '/links.json') {
        sendJson(res, 200, guardianLinks())
        return true
      }
      if (method === 'GET' && path === '/care_relay.network.json') {
        const text = guardianNetworkText()
        res.writeHead(200, { ...CORS, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
        res.end(text)
        return true
      }

      if (method === 'GET' && path === '/api/care-state') {
        sendJson(res, 200, { ok: true, careState: store.getCareState() })
        return true
      }

      if (method === 'GET' && path === '/api/session') {
        const sessionId = url.searchParams.get('sessionId') || ''
        sendJson(res, 200, { ok: true, session: registry.getSession(sessionId) })
        return true
      }

      if (method === 'POST' && path === '/api/session/reset') {
        registry.resetSession(body?.sessionId || '')
        sendJson(res, 200, { ok: true })
        return true
      }

      if (method === 'GET' && path === '/api/audit') {
        const sessionId = url.searchParams.get('sessionId') || null
        const result = store.getAudit({ sessionId })
        sendJson(res, 200, { ok: true, ...result })
        return true
      }

      // ---- consent decision (the card in the browser posts here) ----------
      if (method === 'POST' && path === '/api/consent/decide') {
        const { sessionId, origin, decision, purpose = '', request = '' } = body || {}
        const check = sanitizeRequestText(request)
        if (!check.ok) {
          sendJson(res, 400, { ok: false, error: check.error })
          return true
        }
        const result = registry.decide({
          sessionId,
          origin,
          decision,
          purpose,
          label: body?.label || '',
          allowedOrigins: allowedOrigins(),
        })
        if (!result.ok) {
          const status = result.error === 'peer_not_allowed' ? 403 : 400
          sendJson(res, status, result)
          return true
        }
        const entry = store.appendAudit({
          type: 'consent',
          sessionId,
          origin: result.origin,
          purpose,
          decision,
          outcome: result.allowed ? 'allowed' : 'denied',
          requestPreview: check.text.slice(0, 140),
          requestHash: sha256(check.text),
        })
        sendJson(res, 200, { ...result, auditSeq: entry.seq })
        return true
      }

      // ---- the relay hop: policy -> consent -> sly_data -> peer -----------
      if (method === 'POST' && path === '/api/relay/hop') {
        const { sessionId, networkUrl, request = '', purpose = '', fields, grantId = null } = body || {}
        const originParam = normalizeOrigin(body?.origin || '')
        if (!sessionId) {
          sendJson(res, 400, { ok: false, error: 'missing_session' })
          return true
        }
        const check = sanitizeRequestText(request)
        if (!check.ok) {
          sendJson(res, 400, { ok: false, error: check.error })
          return true
        }
        if (!networkUrl || typeof networkUrl !== 'string') {
          sendJson(res, 400, { ok: false, error: 'missing_network_url' })
          return true
        }
        let parsed
        try {
          parsed = new URL(networkUrl)
        } catch {
          sendJson(res, 400, { ok: false, error: 'invalid_network_url' })
          return true
        }
        if (originParam && parsed.origin !== originParam) {
          sendJson(res, 403, { ok: false, error: 'origin_mismatch', origin: originParam })
          return true
        }

        const policy = checkPeerPolicy({ manifest: guardianManifest(), targetUrl: networkUrl })
        if (!policy.allowed) {
          store.appendAudit({
            type: 'hop',
            sessionId,
            origin: parsed.origin,
            purpose,
            decision: 'blocked',
            outcome: 'blocked',
            error: policy.reason,
            requestPreview: check.text.slice(0, 140),
            requestHash: sha256(check.text),
          })
          sendJson(res, 403, { ok: false, error: policy.reason, origin: parsed.origin })
          return true
        }

        // sly_data: deny by default, only named fields allowed for this destination.
        const sly = filterForwardContext({
          careState: store.getCareState(),
          fields,
          networkName: policy.networkName,
          slyPolicy: guardianManifest().sly_data,
        })
        if (!sly.ok) {
          sendJson(res, 403, {
            ok: false,
            error: sly.error,
            allowedFields: sly.allowedFields,
            denied: sly.denied,
          })
          return true
        }

        // Consent: session-scoped per origin, or a single-use grant.
        const auth = registry.authorize({
          sessionId,
          origin: policy.origin,
          grantId,
          allowedOrigins: allowedOrigins(),
        })
        if (!auth.allowed) {
          store.appendAudit({
            type: 'hop',
            sessionId,
            origin: policy.origin,
            network: policy.networkName,
            purpose,
            decision: 'blocked',
            outcome: 'blocked',
            fields: sly.fields,
            error: auth.reason,
            requestPreview: check.text.slice(0, 140),
            requestHash: sha256(check.text),
          })
          sendJson(res, 403, { ok: false, error: auth.reason, origin: policy.origin })
          return true
        }

        try {
          const { network } = await loadPeerNetwork(policy.origin, policy.networkName)
          const callAction = async (action, args) => {
            const endpoint = ACTION_ENDPOINTS[action]
            if (!endpoint) throw new RelayError('unknown_peer_tool', 502)
            let r
            try {
              r = await fetchImpl(`${policy.origin}${endpoint}`, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(args || {}),
                signal: AbortSignal.timeout(timeoutMs),
              })
            } catch {
              throw new RelayError('peer_unavailable', 502)
            }
            if (!r.ok) throw new RelayError('peer_action_failed', 502)
            try {
              return await r.json()
            } catch {
              throw new RelayError('peer_action_failed', 502)
            }
          }

          const result = await runPeerAgent({
            networkName: policy.networkName,
            network,
            request: check.text,
            context: sly.data,
            callAction,
          })

          const entry = store.appendAudit({
            type: 'hop',
            sessionId,
            origin: policy.origin,
            network: policy.networkName,
            purpose,
            decision: auth.scope,
            outcome: 'ok',
            fields: sly.fields,
            requestPreview: check.text.slice(0, 140),
            requestHash: sha256(check.text),
            replyPreview: String(result.reply || '').slice(0, 160),
            replyHash: sha256(result.reply || ''),
          })

          sendJson(res, 200, {
            ok: true,
            origin: policy.origin,
            network: policy.networkName,
            reply: result.reply,
            facts: result.facts || {},
            actionsCalled: result.actionsCalled || [],
            fields: sly.fields,
            consentScope: auth.scope,
            auditSeq: entry.seq,
          })
        } catch (err) {
          if (!(err instanceof RelayError)) throw err
          const entry = store.appendAudit({
            type: 'hop',
            sessionId,
            origin: policy.origin,
            network: policy.networkName,
            purpose,
            decision: auth.scope,
            outcome: 'error',
            fields: sly.fields,
            error: err.code,
            requestPreview: check.text.slice(0, 140),
            requestHash: sha256(check.text),
          })
          sendJson(res, err.status, {
            ok: false,
            error: err.code,
            message: '상대 사이트가 응답하지 않거나 공개 네트워크를 검증하지 못했어요. 아무 정보도 추측하지 않았어요.',
            auditSeq: entry.seq,
            ...err.extra,
          })
        }
        return true
      }

      // ---- note_writer sub-agent (draft only, no write) --------------------
      if (method === 'POST' && path === '/api/note') {
        const result = runNoteWriter(body || {})
        sendJson(res, 200, { ok: true, ...result })
        return true
      }

      // ---- same-origin write actions (browser confirmation required) ------
      const originHeader = normalizeOrigin(req.headers.origin || '')
      const writeAction = path === '/api/site-actions/confirm_pickup_time' || path === '/api/site-actions/save_guardian_note'
      if (writeAction) {
        if (method !== 'POST') {
          sendJson(res, 405, { ok: false, error: 'method_not_allowed' })
          return true
        }
        if (originHeader && originHeader !== origins.guardian) {
          sendJson(res, 403, { ok: false, error: 'cross_origin_write_forbidden' })
          return true
        }
        if (body?.confirmed !== true) {
          sendJson(res, 409, { ok: false, error: 'confirmation_required' })
          return true
        }
        if (path === '/api/site-actions/confirm_pickup_time') {
          const result = store.confirmPickupTime(body?.slotId)
          if (!result.ok) {
            sendJson(res, 400, result)
            return true
          }
          const entry = store.appendAudit({
            type: 'write',
            sessionId: body?.sessionId || null,
            origin: origins.guardian,
            action: 'confirm_pickup_time',
            decision: 'confirmed',
            outcome: 'ok',
            fields: ['slotId'],
            requestPreview: `pickup slot ${result.pickup.label}`,
            requestHash: sha256(JSON.stringify({ slotId: body?.slotId })),
          })
          sendJson(res, 200, { ...result, auditSeq: entry.seq })
          return true
        }
        const noteCheck = sanitizeRequestText(body?.text || '')
        if (!noteCheck.ok) {
          sendJson(res, 400, { ok: false, error: noteCheck.error })
          return true
        }
        if (noteCheck.text.length > 300) {
          sendJson(res, 400, { ok: false, error: 'note_too_long' })
          return true
        }
        const result = store.saveGuardianNote(noteCheck.text)
        const entry = store.appendAudit({
          type: 'write',
          sessionId: body?.sessionId || null,
          origin: origins.guardian,
          action: 'save_guardian_note',
          decision: 'confirmed',
          outcome: 'ok',
          fields: ['text'],
          requestPreview: noteCheck.text.slice(0, 140),
          requestHash: sha256(noteCheck.text),
        })
        sendJson(res, 200, { ...result, auditSeq: entry.seq })
        return true
      }

      // Published files for the two peers are proxied from guardian? No — the
      // browser loads peers directly by URL from their own origins. Static
      // guardian files (index.html, app.js, styles.css, consent-card.js) are
      // served by respondStatic below.
      return false
    },
  })
  sites.guardian.port = await listen(sites.guardian.server, guardianPort, host)
  origins.guardian = `http://${host}:${sites.guardian.port}`

  return {
    origins,
    ports: {
      guardian: sites.guardian.port,
      pharmacy: sites.pharmacy.port,
      clinic: sites.clinic.port,
    },
    servers: {
      guardian: sites.guardian.server,
      pharmacy: sites.pharmacy.server,
      clinic: sites.clinic.server,
    },
    store,
    registry,
    guardianManifest,
    guardianLinks,
    allowedOrigins,
    close: async () => {
      await Promise.all(
        Object.values(sites).map(
          (s) =>
            new Promise((resolvePromise) => {
              if (!s.server || !s.server.listening) return resolvePromise()
              s.server.close(() => resolvePromise())
            }),
        ),
      )
    },
  }
}

// ---------------------------------------------------------------------------
// CLI entry: npm start
// ---------------------------------------------------------------------------
const isMain = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url
if (isMain) {
  const relay = await startRelayServers()
  const { guardian, pharmacy, clinic } = relay.origins
  console.log('')
  console.log('  돌봄 릴레이 (Care Relay)  ·  three agentic sites, one consent card at a time')
  console.log(`  보호자 대시보드 (caller site) → ${guardian}`)
  console.log(`  햇살약국 (peer · care_pharmacy) → ${pharmacy}/care_pharmacy`)
  console.log(`  푸른동네의원 (peer · care_clinic) → ${clinic}/care_clinic`)
  console.log(`  guardian manifest             → ${guardian}/agent-manifest.json`)
  console.log(`  pharmacy manifest             → ${pharmacy}/agent-manifest.json`)
  console.log(`  clinic manifest               → ${clinic}/agent-manifest.json`)
  console.log('  (기본 포트: 보호자 8083 · 약국 8084 · 의원 8085 — 프로덕션에서는 각 사이트를 HTTPS 정적 호스팅에 올리고 PHARMACY_ORIGIN/CLINIC_ORIGIN으로 주소를 맞추세요)')
  console.log('')
}
