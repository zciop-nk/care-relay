import test from 'node:test'
import assert from 'node:assert/strict'
import {
  checkInteractions,
  listPickupSlots,
  requestPrescriberCheck,
  runPeerAgent,
  runNoteWriter,
} from '../shared/agents.mjs'
import { MEDS, NEXT_REFILL, PICKUP_SLOTS } from '../shared/data.mjs'

const NEW_MED = MEDS.find((m) => m.newlyPrescribed)

test('checkInteractions finds the synthetic amlodipine + ibuprofen finding', () => {
  const result = checkInteractions(MEDS, NEW_MED)
  assert.equal(result.checked.length, 3)
  assert.equal(result.findings.length, 1)
  assert.deepEqual(result.findings[0].pair, ['암로디핀', '이부프로펜'])
  assert.match(result.summary, /확인이 필요한 조합이 1건/)
  assert.match(result.summary, /암로디핀 ↔ 이부프로펜/)
  assert.equal(result.synthetic, true)
})

test('checkInteractions without a new medicine checks all pairs; no pair -> friendly summary', () => {
  const all = checkInteractions(MEDS, null)
  assert.equal(all.findings.length, 1)

  const onlySafe = checkInteractions([{ name: '암로디핀' }, { name: '메트포르민' }], null)
  assert.equal(onlySafe.findings.length, 0)
  assert.match(onlySafe.summary, /찾지 못했어요/)
  assert.match(onlySafe.summary, /약사에게/)
})

test('listPickupSlots returns the next refill date and synthetic slots', () => {
  const r = listPickupSlots()
  assert.equal(r.nextRefillDate, NEXT_REFILL.date)
  assert.equal(r.slots.length, PICKUP_SLOTS.length)
  assert.equal(r.slots[0].label, '목요일 오전 10시')
})

test('requestPrescriberCheck returns a clearly labelled synthetic reply', () => {
  const r = requestPrescriberCheck({ meds: MEDS, newMed: NEW_MED, question: '같이 먹어도 되나요?' })
  assert.match(r.reply, /처방의 확인 결과/)
  assert.match(r.reply, /이부프로펜 200mg/)
  assert.match(r.reply, /3일 이상/)
  assert.match(r.reply, /합성 데모 응답/)
})

test('pharmacy peer agent runs interaction + pickup tools through callAction', async () => {
  const calls = []
  const callAction = async (action, args) => {
    calls.push({ action, args })
    if (action === 'pharmacy_check_interactions') return checkInteractions(args.meds, args.newMed)
    if (action === 'pharmacy_list_pickup_slots') return listPickupSlots()
    throw new Error('unexpected ' + action)
  }

  const interaction = await runPeerAgent({
    networkName: 'care_pharmacy',
    request: '새로 처방받은 약과 현재 먹는 약의 상호작용을 확인해 주세요.',
    context: { meds: MEDS.slice(0, 3).map(({ name, dose, schedule, newlyPrescribed }) => ({ name, dose, schedule, newlyPrescribed })), newMed: NEW_MED },
    callAction,
  })
  assert.deepEqual(interaction.actionsCalled, ['check_interactions'])
  assert.match(interaction.reply, /확인이 필요한 조합이 1건/)
  assert.equal(interaction.facts.findings.length, 1)

  calls.length = 0
  const pickup = await runPeerAgent({
    networkName: 'care_pharmacy',
    request: '다음 조제 날짜와 수령 가능한 시간을 알려 주세요.',
    context: {},
    callAction,
  })
  assert.deepEqual(pickup.actionsCalled, ['list_pickup_slots'])
  assert.match(pickup.reply, /1월 22일\(금\)/)
  assert.match(pickup.reply, /목요일 오전 10시/)
  assert.equal(pickup.facts.nextRefillDate, '2027-01-22')
  assert.equal(pickup.facts.slots.length, 3)

  calls.length = 0
  const both = await runPeerAgent({
    networkName: 'care_pharmacy',
    request: '상호작용도 확인하고 다음 조제일과 수령 가능한 시간도 알려 주세요.',
    context: { meds: MEDS, newMed: NEW_MED },
    callAction,
  })
  assert.deepEqual(both.actionsCalled, ['check_interactions', 'list_pickup_slots'])
  assert.equal(calls.length, 2)
})

test('clinic peer agent calls request_prescriber_check and unknown network fails gracefully', async () => {
  const calls = []
  const callAction = async (action, args) => {
    calls.push({ action, args })
    return requestPrescriberCheck(args)
  }
  const r = await runPeerAgent({
    networkName: 'care_clinic',
    request: '이부프로펜 처방 확인을 부탁드려요.',
    context: { meds: MEDS, newMed: NEW_MED },
    callAction,
  })
  assert.deepEqual(r.actionsCalled, ['request_prescriber_check'])
  assert.match(r.reply, /합성 데모 응답/)
  assert.equal(calls[0].action, 'clinic_request_prescriber_check')

  const unknown = await runPeerAgent({ networkName: 'care_other', request: 'x', context: {}, callAction })
  assert.match(unknown.reply, /제공하지 않는/)
  assert.deepEqual(unknown.actionsCalled, [])
})

test('note_writer writes at most two Korean sentences with only the given facts', () => {
  const r = runNoteWriter({ parentLabel: '어머니', dateLabel: '1월 22일(금)', slotLabel: '목요일 오전 10시', pharmacyName: '햇살약국' })
  assert.match(r.text, /어머니, 1월 22일\(금\) 목요일 오전 10시에 햇살약국에서 약 받으실 수 있어요\./)
  assert.match(r.text, /제가 시간 맞춰서 다시 알려드릴게요\./)
  assert.ok(r.sentences <= 2)
  assert.ok(!/진단|복용량을|끊으세요/.test(r.text))

  const withFacts = runNoteWriter({ parentLabel: '어머니', facts: '목요일 오전 10시 수령' })
  assert.match(withFacts.text, /목요일 오전 10시 수령/)
  assert.ok(withFacts.sentences <= 2)
})
