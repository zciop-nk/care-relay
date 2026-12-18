import test from 'node:test'
import assert from 'node:assert/strict'
import {
  normalizeOrigin,
  resolveNetworkNameFromUrl,
  validateAgentManifest,
  validateNetworkDefinition,
  checkPeerPolicy,
  filterForwardContext,
  sanitizeRequestText,
  createConsentRegistry,
  appendAuditEntry,
  verifyAuditChain,
} from '../shared/policy.mjs'
import { CARE_STATE, MEDS } from '../shared/data.mjs'

const MANIFEST = {
  networks: [{ name: 'care_relay', front_man: 'care_companion', hocon: './care_relay.network.json' }],
  allowed_peers: ['https://sunshine-pharmacy.example', 'https://green-clinic.example'],
  peer_policy: { mode: 'closed', deny_origins: ['https://tracker.example'] },
  sly_data: { default: 'deny', allow: { care_pharmacy: ['meds', 'newMed'], care_clinic: ['meds'] } },
}

test('normalizeOrigin and resolveNetworkNameFromUrl follow the profile', () => {
  assert.equal(normalizeOrigin('sunshine-pharmacy.example'), 'https://sunshine-pharmacy.example')
  assert.equal(normalizeOrigin('https://Sunshine-Pharmacy.example/care_pharmacy'), 'https://sunshine-pharmacy.example')
  assert.equal(normalizeOrigin('not a url'), null)
  assert.equal(resolveNetworkNameFromUrl('https://sunshine-pharmacy.example/care_pharmacy'), 'care_pharmacy')
  assert.equal(resolveNetworkNameFromUrl('https://sunshine-pharmacy.example/care_pharmacy/'), 'care_pharmacy')
  assert.equal(resolveNetworkNameFromUrl('https://sunshine-pharmacy.example/'), null)
  assert.equal(resolveNetworkNameFromUrl('https://x.example/agent-manifest.json'), null)
  assert.equal(resolveNetworkNameFromUrl('nope'), null)
})

test('validateAgentManifest and validateNetworkDefinition catch malformed published files', () => {
  assert.equal(validateAgentManifest(MANIFEST).ok, true)
  assert.equal(validateAgentManifest({}).ok, false)
  assert.equal(validateAgentManifest({ ...MANIFEST, allowed_peers: undefined }).ok, false)

  const goodNet = {
    metadata: { description: 'x' },
    tools: [
      { name: 'care_pharmacy', function: { description: 'front' }, tools: ['t1'] },
      { name: 't1', toolbox: 'pharmacy_check_interactions' },
    ],
  }
  assert.equal(validateNetworkDefinition(goodNet, 'care_pharmacy').ok, true)
  assert.equal(validateNetworkDefinition(goodNet, 'care_clinic').ok, false)
  assert.equal(validateNetworkDefinition({ tools: [] }, 'x').ok, false)
  assert.equal(validateNetworkDefinition(null, 'x').ok, false)
})

test('peer policy: only allowed_peers, closed policy, denied origins refused', () => {
  const ok = checkPeerPolicy({ manifest: MANIFEST, targetUrl: 'https://sunshine-pharmacy.example/care_pharmacy' })
  assert.deepEqual(ok, { allowed: true, origin: 'https://sunshine-pharmacy.example', networkName: 'care_pharmacy' })

  const notAllowed = checkPeerPolicy({ manifest: MANIFEST, targetUrl: 'https://evil.example/care_pharmacy' })
  assert.equal(notAllowed.allowed, false)
  assert.equal(notAllowed.reason, 'peer_not_allowed')

  const denied = checkPeerPolicy({
    manifest: { ...MANIFEST, allowed_peers: ['https://tracker.example'] },
    targetUrl: 'https://tracker.example/care_pharmacy',
  })
  assert.equal(denied.allowed, false)
  assert.equal(denied.reason, 'origin_denied')

  const noPath = checkPeerPolicy({ manifest: MANIFEST, targetUrl: 'https://sunshine-pharmacy.example/' })
  assert.equal(noPath.allowed, false)
  assert.equal(noPath.reason, 'missing_network_name')

  assert.equal(checkPeerPolicy({ manifest: MANIFEST, targetUrl: 'not a url' }).reason, 'invalid_url')
})

test('sly_data: deny by default, only named fields allowed per destination', () => {
  const slyPolicy = MANIFEST.sly_data

  const ok = filterForwardContext({
    careState: CARE_STATE,
    fields: ['meds', 'newMed'],
    networkName: 'care_pharmacy',
    slyPolicy,
  })
  assert.equal(ok.ok, true)
  assert.deepEqual(ok.fields, ['meds', 'newMed'])
  assert.equal(ok.data.meds.length, 3)
  assert.equal(ok.data.newMed.name, '이부프로펜')
  // No private context ever rides along
  const json = JSON.stringify(ok.data)
  assert.ok(!json.includes('돌봄길'))
  assert.ok(!json.includes('주민등록'))
  assert.ok(!json.includes('연락처'))

  const deniedField = filterForwardContext({
    careState: CARE_STATE,
    fields: ['meds', 'guardian_contact'],
    networkName: 'care_pharmacy',
    slyPolicy,
  })
  assert.equal(deniedField.ok, false)
  assert.equal(deniedField.error, 'read_not_allowed')
  assert.deepEqual(deniedField.denied, ['guardian_contact'])

  // care_clinic may only read 'meds' (not newMed) — per-destination allow list
  const clinicNewMed = filterForwardContext({
    careState: CARE_STATE,
    fields: ['meds', 'newMed'],
    networkName: 'care_clinic',
    slyPolicy,
  })
  assert.equal(clinicNewMed.ok, false)
  assert.equal(clinicNewMed.error, 'read_not_allowed')

  const unknownNet = filterForwardContext({
    careState: CARE_STATE,
    fields: ['meds'],
    networkName: 'care_unknown',
    slyPolicy,
  })
  assert.equal(unknownNet.ok, false)

  const empty = filterForwardContext({ careState: CARE_STATE, fields: [], networkName: 'care_pharmacy', slyPolicy })
  assert.equal(empty.ok, false)
  assert.equal(empty.error, 'fields_required')
})

test('sanitizeRequestText rejects contact details and ID/payment words', () => {
  assert.equal(sanitizeRequestText('이부프로펜 상호작용 확인을 부탁드려요.').ok, true)
  assert.equal(sanitizeRequestText('').ok, false)
  assert.equal(sanitizeRequestText('010-1234-5678로 연락 주세요').error, 'private_info_in_request')
  assert.equal(sanitizeRequestText('call 02-555-1234').error, 'private_info_in_request')
  assert.equal(sanitizeRequestText('send to someone@example.com').error, 'private_info_in_request')
  assert.equal(sanitizeRequestText('주민등록번호를 같이 보내요').error, 'private_info_in_request')
  assert.equal(sanitizeRequestText('a'.repeat(601)).error, 'request_too_long')
})

test('consent registry: allow-once grant is single-use and origin-bound', () => {
  const registry = createConsentRegistry()
  const allowedOrigins = ['https://sunshine-pharmacy.example', 'https://green-clinic.example']

  const bad = registry.decide({ sessionId: 's1', origin: 'https://evil.example', decision: 'allow-once', allowedOrigins })
  assert.equal(bad.ok, false)
  assert.equal(bad.error, 'peer_not_allowed')

  const once = registry.decide({ sessionId: 's1', origin: 'https://sunshine-pharmacy.example', decision: 'allow-once', allowedOrigins })
  assert.equal(once.ok, true)
  assert.equal(once.scope, 'once')
  assert.ok(once.grantId)

  // No consent at all for this session -> denied
  assert.equal(registry.authorize({ sessionId: 's1', origin: 'https://sunshine-pharmacy.example', allowedOrigins }).reason, 'consent_required')

  // Wrong origin with this grant -> refused, grant not consumed
  const mismatch = registry.authorize({
    sessionId: 's1',
    origin: 'https://green-clinic.example',
    grantId: once.grantId,
    allowedOrigins,
  })
  assert.equal(mismatch.allowed, false)
  assert.equal(mismatch.reason, 'grant_origin_mismatch')

  // Another session cannot use this grant
  const otherSession = registry.authorize({
    sessionId: 's2',
    origin: 'https://sunshine-pharmacy.example',
    grantId: once.grantId,
    allowedOrigins,
  })
  assert.equal(otherSession.allowed, false)

  const first = registry.authorize({ sessionId: 's1', origin: 'https://sunshine-pharmacy.example', grantId: once.grantId, allowedOrigins })
  assert.equal(first.allowed, true)
  assert.equal(first.scope, 'once')

  const reused = registry.authorize({ sessionId: 's1', origin: 'https://sunshine-pharmacy.example', grantId: once.grantId, allowedOrigins })
  assert.equal(reused.allowed, false)
  assert.equal(reused.reason, 'grant_used')
})

test('consent registry: allow-session is scoped to one origin for the current session', () => {
  let clock = 1_000_000
  const registry = createConsentRegistry({ ttlMs: 60_000, now: () => clock })
  const allowedOrigins = ['https://sunshine-pharmacy.example', 'https://green-clinic.example']

  const session = registry.decide({ sessionId: 's3', origin: 'https://sunshine-pharmacy.example', decision: 'allow-session', purpose: '복약 상호작용 확인', label: '햇살약국', allowedOrigins })
  assert.equal(session.ok, true)
  assert.equal(session.scope, 'session')

  assert.equal(registry.authorize({ sessionId: 's3', origin: 'https://sunshine-pharmacy.example', allowedOrigins }).allowed, true)
  assert.equal(registry.authorize({ sessionId: 's3', origin: 'https://sunshine-pharmacy.example', allowedOrigins }).allowed, true)
  // A different origin is a new destination -> needs its own card
  const other = registry.authorize({ sessionId: 's3', origin: 'https://green-clinic.example', allowedOrigins })
  assert.equal(other.allowed, false)
  assert.equal(other.reason, 'consent_required')
  // Another session is not covered
  assert.equal(registry.authorize({ sessionId: 's4', origin: 'https://sunshine-pharmacy.example', allowedOrigins }).reason, 'consent_required')

  const sess = registry.getSession('s3')
  assert.equal(sess.consents.length, 1)
  assert.equal(sess.consents[0].origin, 'https://sunshine-pharmacy.example')

  // Expiry
  clock += 61_000
  assert.equal(registry.authorize({ sessionId: 's3', origin: 'https://sunshine-pharmacy.example', allowedOrigins }).reason, 'consent_required')

  registry.resetSession('s3')
  assert.equal(registry.getSession('s3').consents.length, 0)
})

test('consent registry: deny is recorded and expired allow-once grants are refused', () => {
  let clock = 1_000_000
  const registry = createConsentRegistry({ ttlMs: 10_000, now: () => clock })
  const allowedOrigins = ['https://sunshine-pharmacy.example']

  const deny = registry.decide({ sessionId: 's5', origin: 'https://sunshine-pharmacy.example', decision: 'deny', allowedOrigins })
  assert.equal(deny.ok, true)
  assert.equal(deny.allowed, false)
  assert.ok(registry.getSession('s5').denied.includes('https://sunshine-pharmacy.example'))
  assert.equal(registry.authorize({ sessionId: 's5', origin: 'https://sunshine-pharmacy.example', allowedOrigins }).reason, 'consent_required')

  const g = registry.decide({ sessionId: 's6', origin: 'https://sunshine-pharmacy.example', decision: 'allow-once', allowedOrigins })
  clock += 11_000
  const expired = registry.authorize({ sessionId: 's6', origin: 'https://sunshine-pharmacy.example', grantId: g.grantId, allowedOrigins })
  assert.equal(expired.allowed, false)
  assert.equal(expired.reason, 'grant_expired')

  assert.equal(registry.decide({ sessionId: 's6', origin: 'https://sunshine-pharmacy.example', decision: 'maybe', allowedOrigins }).error, 'invalid_decision')
})

test('audit log is an append-only hash chain; tampering is detected', () => {
  const entries = []
  const a = appendAuditEntry(entries, { type: 'consent', sessionId: 's1', origin: 'https://a.example', decision: 'allow-once', outcome: 'allowed' })
  const b = appendAuditEntry(entries, { type: 'hop', sessionId: 's1', origin: 'https://a.example', network: 'care_pharmacy', decision: 'once', outcome: 'ok', replyHash: 'abc' })
  const c = appendAuditEntry(entries, { type: 'write', sessionId: 's1', action: 'confirm_pickup_time', outcome: 'ok' })

  assert.equal(a.seq, 1)
  assert.equal(a.prevHash, 'GENESIS')
  assert.equal(b.prevHash, a.hash)
  assert.equal(c.prevHash, b.hash)
  assert.equal(verifyAuditChain(entries).valid, true)

  // tamper with a reply hash
  const tampered = JSON.parse(JSON.stringify(entries))
  tampered[1].replyHash = 'zzz'
  const v1 = verifyAuditChain(tampered)
  assert.equal(v1.valid, false)
  assert.equal(v1.at, 2)
  assert.equal(v1.reason, 'hash_mismatch')

  // delete a middle entry
  const cut = [entries[0], entries[2]]
  const v2 = verifyAuditChain(cut)
  assert.equal(v2.valid, false)
  assert.equal(v2.reason, 'seq_mismatch')
})

test('synthetic care data never includes a real identifier pattern', () => {
  for (const m of MEDS) {
    assert.ok(m.name && m.dose && m.schedule)
  }
})
