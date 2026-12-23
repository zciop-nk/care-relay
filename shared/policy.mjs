// 돌봄 릴레이 (Care Relay) — shared policy for the Open Agentic Web MVP Profile 0.3:
//
//   - peer policy (allowed_peers + closed peer_policy)
//   - network identity from URL (final path component = network name)
//   - consent registry: per-hop, origin-scoped, allow-once / allow-session / deny
//   - private context (sly_data): deny by default, only explicitly named fields
//   - audit log: append-only hash chain (tamper-evident)
//
// Pure ESM with Node built-ins only, so it can be shared by the server,
// browser modules and unit tests.
import crypto from 'node:crypto'

export function sha256(text) {
  return crypto.createHash('sha256').update(String(text)).digest('hex')
}

export function normalizeOrigin(value) {
  if (!value) return null
  const raw = String(value).trim()
  if (!raw) return null
  try {
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`
    return new URL(withScheme).origin
  } catch {
    return null
  }
}

/** The final path component of a peer URL is its network name (MVP Profile 0.3). */
export function resolveNetworkNameFromUrl(url) {
  try {
    const u = url instanceof URL ? url : new URL(url)
    const parts = u.pathname.split('/').filter(Boolean)
    if (parts.length === 0) return null
    const last = decodeURIComponent(parts[parts.length - 1])
    if (!/^[A-Za-z0-9_-]+$/.test(last) || last.includes('.')) return null
    return last
  } catch {
    return null
  }
}

export function validateAgentManifest(manifest) {
  const errors = []
  if (!manifest || typeof manifest !== 'object') return { ok: false, errors: ['not_object'] }
  if (!Array.isArray(manifest.networks) || manifest.networks.length === 0) errors.push('missing_networks')
  else {
    for (const n of manifest.networks) {
      if (!n || typeof n.name !== 'string') errors.push('network_without_name')
      if (n && typeof n.hocon !== 'string') errors.push(`network_without_hocon:${n?.name}`)
      if (n && typeof n.front_man !== 'string') errors.push(`network_without_front_man:${n?.name}`)
    }
  }
  if (!Array.isArray(manifest.allowed_peers)) errors.push('missing_allowed_peers')
  if (!manifest.peer_policy || typeof manifest.peer_policy !== 'object') errors.push('missing_peer_policy')
  return { ok: errors.length === 0, errors }
}

export function validateNetworkDefinition(doc, expectedName) {
  const errors = []
  if (!doc || typeof doc !== 'object') return { ok: false, errors: ['not_object'] }
  if (!doc.metadata || typeof doc.metadata !== 'object') errors.push('missing_metadata')
  if (!Array.isArray(doc.tools) || doc.tools.length === 0) {
    errors.push('missing_tools')
  } else {
    const names = doc.tools.map((t) => t?.name)
    if (expectedName && !names.includes(expectedName)) errors.push(`front_tool_missing:${expectedName}`)
    for (const t of doc.tools) {
      if (!t || typeof t.name !== 'string') {
        errors.push('tool_without_name')
        continue
      }
      if (!t.toolbox && !t.function) errors.push(`tool_without_definition:${t.name}`)
    }
  }
  return { ok: errors.length === 0, errors }
}

/**
 * Check whether the caller site's manifest allows contacting targetUrl's origin.
 * @returns {{allowed: boolean, reason?: string, origin?: string, networkName?: string}}
 */
export function checkPeerPolicy({ manifest, targetUrl }) {
  let u
  try {
    u = new URL(targetUrl)
  } catch {
    return { allowed: false, reason: 'invalid_url' }
  }
  const origin = u.origin
  const allowed = (manifest?.allowed_peers || []).map(normalizeOrigin).filter(Boolean)
  const denied = (manifest?.peer_policy?.deny_origins || []).map(normalizeOrigin).filter(Boolean)
  if (denied.includes(origin)) return { allowed: false, reason: 'origin_denied', origin }
  if (!allowed.includes(origin)) return { allowed: false, reason: 'peer_not_allowed', origin }
  const networkName = resolveNetworkNameFromUrl(u)
  if (!networkName) return { allowed: false, reason: 'missing_network_name', origin }
  return { allowed: true, origin, networkName }
}

// ---------------------------------------------------------------------------
// Private context (sly_data) — deny by default, named fields only
// ---------------------------------------------------------------------------
export function resolveSlyAllow(slyPolicy, networkName) {
  const list = slyPolicy?.allow?.[networkName]
  return Array.isArray(list) ? list : []
}

/**
 * Build the context that may be forwarded to a peer network.
 * Only fields explicitly named on the card AND allowed for that destination
 * network pass. Everything else stays home.
 */
export function filterForwardContext({ careState, fields, networkName, slyPolicy }) {
  const allowedFields = resolveSlyAllow(slyPolicy, networkName)
  const requested = Array.isArray(fields) ? fields : []
  if (requested.length === 0) return { ok: false, error: 'fields_required', allowedFields }
  const denied = requested.filter((f) => !allowedFields.includes(f))
  if (denied.length > 0) return { ok: false, error: 'read_not_allowed', denied, allowedFields }

  const meds = (careState?.meds || []).map((m) => ({
    name: m.name,
    nameEn: m.nameEn,
    dose: m.dose,
    schedule: m.schedule,
    scheduleEn: m.scheduleEn,
    newlyPrescribed: Boolean(m.newlyPrescribed),
  }))
  const data = {}
  for (const f of requested) {
    if (f === 'meds') data.meds = meds
    else if (f === 'newMed') data.newMed = meds.find((m) => m.newlyPrescribed) || null
    else if (f === 'schedule') data.schedule = careState?.schedule ?? null
    else if (f === 'notes') data.notes = careState?.notes ?? []
  }
  return { ok: true, fields: requested, data, allowedFields }
}

/** Reject requests that look like they carry contact / ID / payment details. */
export function sanitizeRequestText(text) {
  const clean = String(text ?? '').trim()
  if (!clean) return { ok: false, error: 'empty_request' }
  if (clean.length > 600) return { ok: false, error: 'request_too_long' }
  const phone = /\b0?\d{2,3}[-.\s]?\d{3,4}[-.\s]?\d{4}\b/
  const email = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/
  const sensitive =
    /주민등록|resident\s*registration|집\s*주소|home\s*address|카드\s*번호|card\s*number|계좌\s*번호|bank\s*account|건강보험증\s*번호/i
  if (phone.test(clean) || email.test(clean) || sensitive.test(clean)) {
    return { ok: false, error: 'private_info_in_request' }
  }
  return { ok: true, text: clean }
}

// ---------------------------------------------------------------------------
// Consent registry — per-hop, origin-scoped, session-scoped
// ---------------------------------------------------------------------------
export function createConsentRegistry({ ttlMs = 30 * 60 * 1000, now = () => Date.now() } = {}) {
  const sessions = new Map()
  let grantSeq = 1

  function getOrCreate(sessionId) {
    if (!sessions.has(sessionId)) {
      sessions.set(sessionId, { consents: new Map(), grants: new Map(), denied: new Set(), createdAt: now() })
    }
    return sessions.get(sessionId)
  }

  function decide({ sessionId, origin, decision, purpose = '', label = '', allowedOrigins = [] }) {
    if (!sessionId) return { ok: false, error: 'missing_session' }
    const normOrigin = normalizeOrigin(origin)
    const allowed = allowedOrigins.map(normalizeOrigin).filter(Boolean)
    if (!normOrigin || !allowed.includes(normOrigin)) {
      return { ok: false, error: 'peer_not_allowed', origin: normOrigin }
    }
    const s = getOrCreate(sessionId)

    if (decision === 'deny') {
      s.denied.add(normOrigin)
      return { ok: true, allowed: false, decision: 'deny', origin: normOrigin }
    }
    if (decision === 'allow-once') {
      const grantId = `g_${now()}_${grantSeq++}`
      const grant = {
        id: grantId,
        origin: normOrigin,
        sessionId,
        scope: 'once',
        used: false,
        purpose,
        label,
        createdAt: now(),
        expiresAt: now() + ttlMs,
      }
      s.grants.set(grantId, grant)
      return { ok: true, allowed: true, decision, scope: 'once', grantId, origin: normOrigin, expiresAt: grant.expiresAt }
    }
    if (decision === 'allow-session') {
      const row = {
        scope: 'session',
        origin: normOrigin,
        purpose,
        label,
        decidedAt: now(),
        expiresAt: now() + ttlMs,
      }
      s.consents.set(normOrigin, row)
      return { ok: true, allowed: true, decision, scope: 'session', origin: normOrigin, expiresAt: row.expiresAt }
    }
    return { ok: false, error: 'invalid_decision' }
  }

  /**
   * Authorize a hop.
   *  - session consent for this origin (same session, not expired) → allowed, scope 'session'
   *  - otherwise a matching unconsumed grant (allow-once) → allowed and consumed
   *  - approval for any other origin never carries over.
   */
  function authorize({ sessionId, origin, grantId, allowedOrigins = [] }) {
    const normOrigin = normalizeOrigin(origin)
    const allowed = allowedOrigins.map(normalizeOrigin).filter(Boolean)
    if (!normOrigin || !allowed.includes(normOrigin)) {
      return { allowed: false, reason: 'peer_not_allowed', origin: normOrigin }
    }
    if (!sessionId) return { allowed: false, reason: 'consent_required', origin: normOrigin }
    const s = sessions.get(sessionId)
    if (!s) return { allowed: false, reason: 'consent_required', origin: normOrigin }

    const sc = s.consents.get(normOrigin)
    if (sc && sc.expiresAt > now()) {
      return { allowed: true, scope: 'session', origin: normOrigin }
    }

    if (grantId) {
      const g = s.grants.get(grantId)
      if (!g) return { allowed: false, reason: 'invalid_grant', origin: normOrigin }
      if (g.origin !== normOrigin) return { allowed: false, reason: 'grant_origin_mismatch', origin: normOrigin }
      if (g.used) return { allowed: false, reason: 'grant_used', origin: normOrigin }
      if (g.expiresAt <= now()) return { allowed: false, reason: 'grant_expired', origin: normOrigin }
      g.used = true
      g.usedAt = now()
      return { allowed: true, scope: 'once', origin: normOrigin, grantId: g.id }
    }
    return { allowed: false, reason: 'consent_required', origin: normOrigin }
  }

  function getSession(sessionId) {
    const s = sessions.get(sessionId)
    if (!s) return { sessionId, consents: [], pendingGrants: 0, denied: [] }
    return {
      sessionId,
      consents: [...s.consents.values()]
        .filter((c) => c.expiresAt > now())
        .map((c) => ({
          origin: c.origin,
          scope: c.scope,
          purpose: c.purpose,
          label: c.label,
          decidedAt: new Date(c.decidedAt).toISOString(),
        })),
      pendingGrants: [...s.grants.values()].filter((g) => !g.used && g.expiresAt > now()).length,
      denied: [...s.denied],
    }
  }

  function resetSession(sessionId) {
    sessions.delete(sessionId)
    return { ok: true }
  }

  return { decide, authorize, getSession, resetSession }
}

// ---------------------------------------------------------------------------
// Audit log — append-only hash chain
// ---------------------------------------------------------------------------
export function auditEntryHash(entry, prevHash) {
  const payload = JSON.stringify({
    seq: entry.seq,
    ts: entry.ts,
    prevHash,
    type: entry.type || '',
    sessionId: entry.sessionId || '',
    origin: entry.origin || '',
    network: entry.network || '',
    action: entry.action || '',
    purpose: entry.purpose || '',
    decision: entry.decision || '',
    fields: Array.isArray(entry.fields) ? entry.fields : [],
    outcome: entry.outcome || '',
    requestHash: entry.requestHash || '',
    replyHash: entry.replyHash || '',
    error: entry.error || '',
  })
  return sha256(payload)
}

export function appendAuditEntry(entries, partial, now = () => new Date()) {
  const prevHash = entries.length ? entries[entries.length - 1].hash : 'GENESIS'
  const ts = partial.ts || now().toISOString()
  const seq = entries.length + 1
  const base = { ...partial, seq, ts, prevHash }
  const hash = auditEntryHash(base, prevHash)
  const entry = { ...base, hash }
  entries.push(entry)
  return entry
}

export function verifyAuditChain(entries) {
  let prevHash = 'GENESIS'
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i]
    if (e.seq !== i + 1) return { valid: false, at: e.seq, reason: 'seq_mismatch' }
    if (e.prevHash !== prevHash) return { valid: false, at: e.seq, reason: 'prev_hash_mismatch' }
    const expected = auditEntryHash(e, prevHash)
    if (expected !== e.hash) return { valid: false, at: e.seq, reason: 'hash_mismatch' }
    prevHash = e.hash
  }
  return { valid: true }
}
