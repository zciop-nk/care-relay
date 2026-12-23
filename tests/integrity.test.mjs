import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  INTEGRITY_ARTIFACTS,
  canonicalJson,
  createIntegrityRecord,
  hashJson,
  sha256Hex,
  verifyHash,
  verifyIntegrityRecord,
} from '../shared/integrity.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

test('canonicalJson is key-order independent and stable', () => {
  assert.equal(canonicalJson({ b: 1, a: [3, { d: 4, c: 3 }] }), '{"a":[3,{"c":3,"d":4}],"b":1}')
  assert.equal(canonicalJson({ a: 1, b: 2 }), canonicalJson({ b: 2, a: 1 }))
})

test('sha256Hex uses WebCrypto/SHA-256 and matches the known vector', async () => {
  assert.equal(await sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  assert.equal(await hashJson({ a: 1, b: 2 }), await hashJson({ b: 2, a: 1 }))
  assert.notEqual(await hashJson({ a: 1 }), await hashJson({ a: 2 }))
})

test('verifyHash and verifyIntegrityRecord detect a single semantic change', async () => {
  const doc = { networks: [{ name: 'care_pharmacy', description: 'original' }] }
  const digest = await hashJson(doc)
  assert.equal((await verifyHash(digest, doc)).ok, true)
  assert.equal((await verifyHash('0'.repeat(64), doc)).ok, false)
  assert.equal((await verifyHash('', doc)).ok, false)

  const tampered = { networks: [{ name: 'care_pharmacy', description: 'tampered' }] }
  const result = await verifyIntegrityRecord({ artifacts: { doc: digest } }, { doc: tampered })
  assert.equal(result.verified, false)
  assert.equal(result.results[0].ok, false)
  assert.equal(result.results[0].expectedSha256, digest)
  assert.notEqual(result.results[0].actualSha256, digest)
})

test('sites/guardian/integrity.json pins every manifest and network file on disk', async () => {
  const record = JSON.parse(readFileSync(join(root, 'sites', 'guardian', 'integrity.json'), 'utf8'))
  assert.equal(record.algorithm, 'sha256')
  assert.equal(record.canonicalization, 'sorted-keys-json-v1')

  const provided = {}
  for (const artifact of INTEGRITY_ARTIFACTS) {
    provided[artifact.key] = JSON.parse(readFileSync(join(root, 'sites', artifact.site, artifact.file), 'utf8'))
  }
  assert.equal(Object.keys(record.artifacts).length, INTEGRITY_ARTIFACTS.length)

  const verified = await verifyIntegrityRecord(record, provided)
  assert.equal(verified.verified, true)
  assert.equal(verified.results.length, INTEGRITY_ARTIFACTS.length)
  for (const r of verified.results) {
    assert.match(r.actualSha256, /^[0-9a-f]{64}$/)
    assert.equal(r.actualSha256, r.expectedSha256)
  }

  // Re-creating the record from the files gives the same pins (build:networks is in sync).
  const rebuilt = await createIntegrityRecord(provided)
  assert.deepEqual(rebuilt.artifacts, record.artifacts)

  // Simulated tamper: changing the pharmacy manifest description fails verification.
  const tampered = JSON.parse(JSON.stringify(provided['pharmacy/agent-manifest.json']))
  tampered.networks[0].description += ' · TAMPERED (simulated in transit)'
  const bad = await verifyIntegrityRecord(record, { ...provided, 'pharmacy/agent-manifest.json': tampered })
  assert.equal(bad.verified, false)
  assert.equal(bad.results.find((r) => r.key === 'pharmacy/agent-manifest.json').ok, false)
})
