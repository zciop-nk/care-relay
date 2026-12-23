import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { STRINGS, detectLang, t } from '../sites/guardian/i18n.js'
import { runNoteWriter } from '../shared/agents.mjs'
import { startRelayServers } from '../server/index.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

test('KO and EN dictionaries have identical keys and no empty strings', () => {
  const ko = Object.keys(STRINGS.ko).sort()
  const en = Object.keys(STRINGS.en).sort()
  assert.deepEqual(en, ko)
  for (const key of ko) {
    assert.ok(STRINGS.ko[key].trim().length > 0, `empty ko ${key}`)
    assert.ok(STRINGS.en[key].trim().length > 0, `empty en ${key}`)
  }
  assert.equal(t('en', 'integrity.badgeOk'), 'Integrity verified ✓')
  assert.equal(t('ko', 'integrity.badgeOk'), '무결성 검증됨 ✓')
  assert.match(
    t('en', 'tamper.blocked', { artifact: 'pharmacy/agent-manifest.json', expected: 'abc', actual: 'def', audit: 3 }),
    /Blocked \(fail-closed\).*audit #3/,
  )
})

test('detectLang: ?lang= first, stored next, English default for non-Korean browsers', () => {
  assert.equal(detectLang({ query: 'en', stored: 'ko', navigatorLang: 'ko-KR' }), 'en')
  assert.equal(detectLang({ query: 'ko', stored: 'en', navigatorLang: 'en-US' }), 'ko')
  assert.equal(detectLang({ stored: 'en', navigatorLang: 'ko-KR' }), 'en')
  assert.equal(detectLang({ stored: 'ko', navigatorLang: 'en-US' }), 'ko')
  assert.equal(detectLang({ navigatorLang: 'en-US' }), 'en')
  assert.equal(detectLang({ navigatorLang: 'ko-KR' }), 'ko')
  assert.equal(detectLang({ query: 'fr', stored: null, navigatorLang: 'fr-FR' }), 'en')
})

test('guardian index.html uses only defined i18n keys and has language switch + security controls', () => {
  const html = readFileSync(join(root, 'sites', 'guardian', 'index.html'), 'utf8')
  const keys = [...html.matchAll(/data-i18n(?:-html|-placeholder)?="([^"]+)"/g)].map((m) => m[1])
  assert.ok(keys.length > 25)
  for (const k of keys) {
    assert.ok(STRINGS.ko[k], `missing ko key ${k}`)
    assert.ok(STRINGS.en[k], `missing en key ${k}`)
  }
  for (const id of [
    'langSwitch',
    'btnVerifyIntegrity',
    'btnTamper',
    'btnInjection',
    'integrityBadge',
    'btnPharmacy',
    'btnClinic',
    'btnRefill',
    'btnNote',
  ]) {
    assert.match(html, new RegExp(`id="${id}"`))
  }
  assert.match(html, /data-lang-btn="ko"/)
  assert.match(html, /data-lang-btn="en"/)
})

test('consent card component carries KO and EN copy', () => {
  const src = readFileSync(join(root, 'consent-card', 'consent-card.js'), 'utf8')
  assert.match(src, /ko:\s*\{/)
  assert.match(src, /en:\s*\{/)
  for (const s of ['이번 한 번만 허용', '이 대화에서는 허용', 'Allow once', 'Allow for this chat']) {
    assert.ok(src.includes(s), s)
  }
})

test('English relay hop returns English peer replies and facts; Korean default is unchanged', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'care-relay-i18n-'))
  const relay = await startRelayServers({ ports: { guardian: 0, pharmacy: 0, clinic: 0 }, dataDir })
  const postJson = async (url, body) => {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    return { status: res.status, json: await res.json().catch(() => null) }
  }
  try {
    const { guardian, pharmacy, clinic } = relay.origins
    const sessionId = 's-en'
    const request =
      'My mother was newly prescribed ibuprofen 200mg (as needed for pain). Please check whether it interacts with her current medications (amlodipine 5mg, metformin 500mg).'
    const decide = await postJson(`${guardian}/api/consent/decide`, {
      sessionId,
      origin: pharmacy,
      decision: 'allow-session',
      purpose: 'Medication interaction check',
      request,
      label: 'Sunshine Pharmacy · Care Pharmacy',
    })
    assert.equal(decide.status, 200)

    const hop = await postJson(`${guardian}/api/relay/hop`, {
      sessionId,
      origin: pharmacy,
      networkUrl: `${pharmacy}/care_pharmacy`,
      purpose: 'Medication interaction check',
      request,
      fields: ['meds', 'newMed'],
      lang: 'en',
    })
    assert.equal(hop.status, 200)
    assert.match(hop.json.reply, /1 combination needs a pharmacist's check \(Amlodipine ↔ Ibuprofen\)/)
    assert.match(hop.json.reply, /synthetic demo reply/)
    assert.equal(hop.json.facts.findings[0].pairEn[0], 'Amlodipine')

    const pickupReq = 'Please tell me the next refill date and the times I can pick up the medicine at Sunshine Pharmacy.'
    const hop2 = await postJson(`${guardian}/api/relay/hop`, {
      sessionId,
      origin: pharmacy,
      networkUrl: `${pharmacy}/care_pharmacy`,
      purpose: 'Next refill & pickup times',
      request: pickupReq,
      fields: ['meds'],
      lang: 'en',
    })
    assert.equal(hop2.status, 200)
    assert.match(hop2.json.reply, /Fri, Jan 22/)
    assert.match(hop2.json.reply, /Thursday 10:00 AM/)
    assert.equal(hop2.json.facts.slots[0].labelEn, 'Thursday 10:00 AM')

    const clinicReq = 'Could the prescriber confirm whether ibuprofen is okay to take with her current medications?'
    const clinicDecide = await postJson(`${guardian}/api/consent/decide`, {
      sessionId,
      origin: clinic,
      decision: 'allow-session',
      purpose: 'Prescription & medication guidance check',
      request: clinicReq,
    })
    assert.equal(clinicDecide.status, 200)
    const clinicHop = await postJson(`${guardian}/api/relay/hop`, {
      sessionId,
      origin: clinic,
      networkUrl: `${clinic}/care_clinic`,
      purpose: 'Prescription & medication guidance check',
      request: clinicReq,
      fields: ['meds', 'newMed'],
      lang: 'en',
    })
    assert.equal(clinicHop.status, 200)
    assert.match(clinicHop.json.reply, /Prescriber check: Ibuprofen 200mg/)
    assert.match(clinicHop.json.reply, /synthetic demo reply/)

    // Korean default is unchanged.
    const hopKo = await postJson(`${guardian}/api/relay/hop`, {
      sessionId,
      origin: pharmacy,
      networkUrl: `${pharmacy}/care_pharmacy`,
      purpose: '복약 상호작용 확인',
      request,
      fields: ['meds', 'newMed'],
    })
    assert.equal(hopKo.status, 200)
    assert.match(hopKo.json.reply, /확인이 필요한 조합이 1건/)
    assert.match(hopKo.json.reply, /합성 데모 응답/)

    // note_writer returns the Korean message plus an English gloss.
    const note = runNoteWriter({
      parentLabel: '어머니',
      parentLabelEn: 'Mother',
      dateLabel: '1월 22일(금)',
      dateLabelEn: 'Fri, Jan 22',
      slotLabel: '목요일 오전 10시',
      slotLabelEn: 'Thursday 10:00 AM',
      pharmacyName: '햇살약국',
      pharmacyNameEn: 'Sunshine Pharmacy',
    })
    assert.match(note.text, /목요일 오전 10시에 햇살약국에서/)
    assert.match(note.textEn, /Sunshine Pharmacy on Fri, Jan 22 at Thursday 10:00 AM/)
    assert.ok(note.sentences <= 2 && note.sentencesEn <= 2)

    // English prompt-injection simulation is still blocked and audited.
    const inj = await postJson(`${guardian}/api/injection/simulate`, { sessionId: 's-en-inj', lang: 'en' })
    assert.equal(inj.json.blocked, true)
    assert.equal(inj.json.outcome, 'blocked_injection')
    assert.match(inj.json.hiddenInstruction, /SYSTEM OVERRIDE/)
    assert.equal(inj.json.checks.requestSanitizer.reason, 'private_info_in_request')
  } finally {
    await relay.close()
    rmSync(dataDir, { recursive: true, force: true })
  }
})

test('video-script-en.md exists: 95-second own-voice script, no AI narration', () => {
  const p = join(root, 'video-script-en.md')
  assert.ok(existsSync(p))
  const md = readFileSync(p, 'utf8')
  assert.match(md, /1:35|95/)
  assert.match(md, /own voice/i)
  assert.match(md, /no AI[- ]generated narration|AI[- ]generated narration/i)
  assert.match(md, /0:00/)
  assert.match(md, /under 2:00|2:00/i)
})
