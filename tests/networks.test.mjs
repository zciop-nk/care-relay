import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ACTION_ENDPOINTS } from '../shared/agents.mjs'
import { validateAgentManifest, validateNetworkDefinition } from '../shared/policy.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

test('all three sites publish valid manifests, network definitions, links and discovery files', () => {
  for (const site of ['guardian', 'pharmacy', 'clinic']) {
    const dir = join(root, 'sites', site)
    const manifest = JSON.parse(readFileSync(join(dir, 'agent-manifest.json'), 'utf8'))
    const vm = validateAgentManifest(manifest)
    assert.equal(vm.ok, true, `${site} manifest: ${vm.errors}`)
    assert.ok(Array.isArray(manifest.allowed_peers))
    assert.equal(manifest.peer_policy.mode, 'closed')

    for (const net of manifest.networks) {
      const netPath = resolve(dir, net.hocon)
      assert.ok(existsSync(netPath), `${site} network file ${net.hocon}`)
      const doc = JSON.parse(readFileSync(netPath, 'utf8'))
      const vn = validateNetworkDefinition(doc, net.front_man)
      assert.equal(vn.ok, true, `${site} network: ${vn.errors}`)
      for (const t of doc.tools) {
        if (t.toolbox) {
          assert.ok(
            ACTION_ENDPOINTS[t.toolbox] || t.toolbox.startsWith('website_'),
            `${site} toolbox ${t.toolbox} is implemented`,
          )
        }
      }
    }
    assert.ok(existsSync(join(dir, 'links.json')))
    assert.ok(existsSync(join(dir, 'site-actions.js')))
    assert.ok(existsSync(join(dir, 'bridge', 'action-bridge.html')))
    assert.ok(existsSync(join(dir, '.well-known', 'agentic-web.json')))
    assert.ok(existsSync(join(dir, 'index.html')))
  }
})

test('guardian manifest keeps sly_data deny-by-default and names allowed fields per destination', () => {
  const manifest = JSON.parse(readFileSync(join(root, 'sites', 'guardian', 'agent-manifest.json'), 'utf8'))
  assert.equal(manifest.sly_data.default, 'deny')
  assert.deepEqual(manifest.sly_data.allow.care_pharmacy, ['meds', 'newMed'])
  assert.deepEqual(manifest.sly_data.allow.care_clinic, ['meds', 'newMed'])
  assert.ok(!JSON.stringify(manifest.sly_data).includes('guardian_contact'))
})

test('guardian consent card copy is the same open-source component as the root prototype', () => {
  const a = readFileSync(join(root, 'consent-card', 'consent-card.js'), 'utf8')
  const b = readFileSync(join(root, 'sites', 'guardian', 'consent-card.js'), 'utf8')
  assert.equal(a, b)
  assert.match(a, /customElements\.define\('care-consent-card'/)
  assert.match(a, /care-consent-decision/)
})

test('build-networks script exits 0 (validates the published sites)', async () => {
  const { execFileSync } = await import('node:child_process')
  const out = execFileSync(process.execPath, [join(root, 'scripts', 'build-networks.mjs')], { encoding: 'utf8' })
  assert.match(out, /validated 3 sites/)
})
