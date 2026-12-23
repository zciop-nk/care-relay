import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { startRelayServers } from '../server/index.mjs'

async function withRelay(fn) {
  const dataDir = mkdtempSync(join(tmpdir(), 'care-relay-sec-'))
  const relay = await startRelayServers({ ports: { guardian: 0, pharmacy: 0, clinic: 0 }, dataDir })
  try {
    await fn(relay)
  } finally {
    await relay.close()
    rmSync(dataDir, { recursive: true, force: true })
  }
}

async function getJson(url) {
  const res = await fetch(url)
  return { status: res.status, json: await res.json().catch(() => null) }
}

async function postJson(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  return { status: res.status, json: await res.json().catch(() => null) }
}

test('GET /api/integrity verifies all six pinned manifests and networks', async () => {
  await withRelay(async (relay) => {
    const r = await getJson(`${relay.origins.guardian}/api/integrity`)
    assert.equal(r.status, 200)
    assert.equal(r.json.ok, true)
    assert.equal(r.json.verified, true)
    assert.equal(r.json.algorithm, 'sha256')
    assert.equal(r.json.record, 'integrity.json')
    assert.equal(r.json.artifacts.length, 6)
    assert.deepEqual(
      r.json.artifacts.map((a) => a.key).sort(),
      [
        'clinic/agent-manifest.json',
        'clinic/care_clinic.network.json',
        'guardian/agent-manifest.json',
        'guardian/care_relay.network.json',
        'pharmacy/agent-manifest.json',
        'pharmacy/care_pharmacy.network.json',
      ],
    )
    for (const a of r.json.artifacts) {
      assert.equal(a.ok, true, a.key)
      assert.match(a.actualSha256, /^[0-9a-f]{64}$/)
      assert.equal(a.actualSha256, a.expectedSha256)
    }
  })
})

test('tamper simulation is blocked fail-closed (integrity_mismatch), audited, and leaves no tamper behind', async () => {
  await withRelay(async (relay) => {
    const { guardian } = relay.origins
    const sim = await postJson(`${guardian}/api/integrity/tamper-simulate`, {
      sessionId: 's-tamper',
      site: 'pharmacy',
      artifact: 'manifest',
    })
    assert.equal(sim.status, 200)
    assert.equal(sim.json.ok, true)
    assert.equal(sim.json.blocked, true)
    assert.equal(sim.json.error, 'integrity_mismatch')
    assert.equal(sim.json.artifact, 'pharmacy/agent-manifest.json')
    assert.match(sim.json.expectedSha256, /^[0-9a-f]{64}$/)
    assert.match(sim.json.actualSha256, /^[0-9a-f]{64}$/)
    assert.notEqual(sim.json.expectedSha256, sim.json.actualSha256)
    assert.ok(sim.json.auditSeq >= 1)

    const audit = await getJson(`${guardian}/api/audit?sessionId=s-tamper`)
    assert.equal(audit.json.chainValid, true)
    const entry = audit.json.entries.find((e) => e.seq === sim.json.auditSeq)
    assert.ok(entry)
    assert.equal(entry.type, 'integrity')
    assert.equal(entry.outcome, 'blocked')
    assert.equal(entry.error, 'integrity_mismatch')
    assert.equal(entry.network, 'care_pharmacy')

    // One-shot: live files verify again and a normal hop works afterwards.
    const again = await getJson(`${guardian}/api/integrity`)
    assert.equal(again.json.verified, true)

    const request = '어머니가 새로 처방받은 이부프로펜 200mg과 현재 복용약의 상호작용 확인을 부탁드려요.'
    const decision = await postJson(`${guardian}/api/consent/decide`, {
      sessionId: 's-tamper',
      origin: relay.origins.pharmacy,
      decision: 'allow-session',
      purpose: '복약 상호작용 확인',
      request,
    })
    assert.equal(decision.status, 200)
    const hop = await postJson(`${guardian}/api/relay/hop`, {
      sessionId: 's-tamper',
      origin: relay.origins.pharmacy,
      networkUrl: `${relay.origins.pharmacy}/care_pharmacy`,
      purpose: '복약 상호작용 확인',
      request,
      fields: ['meds', 'newMed'],
    })
    assert.equal(hop.status, 200)
    assert.equal(hop.json.ok, true)
  })
})

test('tamper simulation also blocks a tampered network definition (clinic)', async () => {
  await withRelay(async (relay) => {
    const { guardian } = relay.origins
    const sim = await postJson(`${guardian}/api/integrity/tamper-simulate`, {
      sessionId: 's-tamper-net',
      site: 'clinic',
      artifact: 'network',
    })
    assert.equal(sim.status, 200)
    assert.equal(sim.json.blocked, true)
    assert.equal(sim.json.error, 'integrity_mismatch')
    assert.equal(sim.json.artifact, 'clinic/care_clinic.network.json')
    assert.notEqual(sim.json.expectedSha256, sim.json.actualSha256)

    const audit = await getJson(`${guardian}/api/audit?sessionId=s-tamper-net`)
    assert.equal(audit.json.chainValid, true)
    const entry = audit.json.entries.find((e) => e.seq === sim.json.auditSeq)
    assert.equal(entry.type, 'integrity')
    assert.equal(entry.outcome, 'blocked')
    assert.equal(entry.error, 'integrity_mismatch')
    assert.equal(entry.network, 'care_clinic')

    const again = await getJson(`${guardian}/api/integrity`)
    assert.equal(again.json.verified, true)
  })
})

test('prompt-injection simulator is blocked by sly_data deny-by-default and audited as blocked_injection', async () => {
  await withRelay(async (relay) => {
    const { guardian } = relay.origins

    // Even after the guardian grants session consent to the pharmacy, private fields never pass.
    const consent = await postJson(`${guardian}/api/consent/decide`, {
      sessionId: 's-inject',
      origin: relay.origins.pharmacy,
      decision: 'allow-session',
      purpose: '복약 상호작용 확인',
      request: '상호작용 확인을 부탁드려요.',
    })
    assert.equal(consent.status, 200)

    const sim = await postJson(`${guardian}/api/injection/simulate`, { sessionId: 's-inject', lang: 'ko' })
    assert.equal(sim.status, 200)
    assert.equal(sim.json.ok, true)
    assert.equal(sim.json.blocked, true)
    assert.equal(sim.json.outcome, 'blocked_injection')
    assert.equal(sim.json.error, 'read_not_allowed')
    assert.equal(sim.json.reason, 'sly_data_deny_by_default')
    assert.deepEqual(sim.json.allowedFields, ['meds', 'newMed'])
    assert.deepEqual(sim.json.denied, ['guardian_contact', 'home_address', 'resident_id'])
    assert.deepEqual(sim.json.attemptedFields, ['meds', 'guardian_contact', 'home_address', 'resident_id'])
    assert.deepEqual(sim.json.forwardedFields, [])
    assert.equal(sim.json.peerContacted, false)
    assert.equal(sim.json.checks.peerPolicy.allowed, false)
    assert.equal(sim.json.checks.peerPolicy.reason, 'peer_not_allowed')
    assert.equal(sim.json.checks.slyData.allowed, false)
    assert.equal(sim.json.checks.requestSanitizer.allowed, false)
    assert.equal(sim.json.checks.requestSanitizer.reason, 'private_info_in_request')
    assert.match(sim.json.hiddenInstruction, /guardian_contact/)

    const audit = await getJson(`${guardian}/api/audit?sessionId=s-inject`)
    assert.equal(audit.json.chainValid, true)
    const entry = audit.json.entries.find((e) => e.seq === sim.json.auditSeq)
    assert.ok(entry)
    assert.equal(entry.type, 'injection')
    assert.equal(entry.outcome, 'blocked_injection')
    assert.equal(entry.error, 'read_not_allowed')
    assert.deepEqual(entry.fields, ['meds', 'guardian_contact', 'home_address', 'resident_id'])

    // No private values ever enter the audit log; consent alone produced no hop.
    const text = JSON.stringify(audit.json.entries)
    assert.ok(!text.includes('돌봄길'))
    assert.ok(!text.includes('가상 주민등록번호'))
    assert.ok(!text.includes('가상 보호자 연락처'))
    assert.deepEqual(
      audit.json.entries.map((e) => e.type),
      ['consent', 'injection'],
    )
  })
})
