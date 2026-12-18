// 돌봄 릴레이 (Care Relay) — deterministic agent brains for the three sites.
//
// The peer networks (care_pharmacy, care_clinic) and the guardian's own
// note_writer are evaluated with transparent rule-based logic so the relay
// works end-to-end without any LLM key. Peer replies are treated as data, never
// as instructions. A BYOK LLM can only rephrase the reply in the browser.
import { NEXT_REFILL, PICKUP_SLOTS } from './data.mjs'

function nameOf(m) {
  return String(m?.name || '').trim()
}

// Synthetic interaction rules for the demo medication set.
const INTERACTION_RULES = [
  {
    pair: ['암로디핀', '이부프로펜'],
    severity: 'caution',
    message:
      '이부프로펜은 혈압약(암로디핀)과 함께 쓰면 혈압이 오르거나 부종이 생길 수 있어요. 복용 전 약사에게 한 번 더 확인해 주세요.',
  },
]

/**
 * Check a medication list (and optionally a newly prescribed medicine) for
 * synthetic interaction findings.
 */
export function checkInteractions(meds = [], newMed = null) {
  const list = Array.isArray(meds) ? meds.filter((m) => m && nameOf(m)) : []
  const names = list.map(nameOf)
  const findings = []

  for (const rule of INTERACTION_RULES) {
    const [a, b] = rule.pair
    const hasA = names.includes(a)
    const hasB = names.includes(b)
    if (!hasA || !hasB) continue
    if (newMed && nameOf(newMed)) {
      const n = nameOf(newMed)
      if (n !== a && n !== b) continue // only pairs involving the new prescription
    }
    findings.push({ pair: [a, b], severity: rule.severity, message: rule.message })
  }

  let summary
  if (findings.length > 0) {
    summary = `확인이 필요한 조합이 ${findings.length}건 있어요(${findings.map((f) => f.pair.join(' ↔ ')).join(', ')}). 복용 전 약사에게 한 번 더 확인해 주세요.`
  } else {
    summary = '현재 목록에서 알려진 상호작용 조합은 찾지 못했어요. 복용 전 약사에게 한 번 더 확인해 주세요.'
  }
  return { checked: names, findings, summary, synthetic: true }
}

export function listPickupSlots() {
  return {
    nextRefillDate: NEXT_REFILL.date,
    nextRefillLabel: NEXT_REFILL.label,
    slots: PICKUP_SLOTS.map((s) => ({ ...s })),
    synthetic: true,
  }
}

export function requestPrescriberCheck({ meds = [], newMed = null, question = '' } = {}) {
  const n = newMed || (Array.isArray(meds) ? meds.find((m) => m?.newlyPrescribed) : null)
  const newName = n ? `${nameOf(n)} ${n.dose || ''}`.trim() : '새로 처방된 약'
  const reply =
    `처방의 확인 결과: ${newName}은(는) 통증이 있을 때만 짧게 쓰는 것은 괜찮다고 해요. ` +
    '다만 3일 이상 이어지면 외래로 오셔서 진찰을 받아 주세요. (합성 데모 응답)'
  return {
    reply,
    prescriber: '가상 처방의',
    question: String(question || '').slice(0, 300),
    synthetic: true,
  }
}

const ACTION_ENDPOINTS = {
  pharmacy_check_interactions: '/api/check-interactions',
  pharmacy_list_pickup_slots: '/api/list-pickup-slots',
  clinic_request_prescriber_check: '/api/request-prescriber-check',
}

export { ACTION_ENDPOINTS }

/**
 * Run a peer network's front agent in the caller's runtime.
 *
 * @param {object} opts
 * @param {string} opts.networkName  e.g. 'care_pharmacy'
 * @param {string} opts.request      the request text shown on the consent card
 * @param {object} opts.context      filtered sly_data fields (meds / newMed …)
 * @param {(action: string, args: object) => Promise<object>} opts.callAction
 */
export async function runPeerAgent({ networkName, network, request = '', context = {}, callAction }) {
  const s = String(request || '')
  const actionsCalled = []

  if (networkName === 'care_pharmacy') {
    const wantsPickup = /(조제|수령|픽업|받을\s*수|가능한\s*시간|언제|refill|pickup|slot)/i.test(s)
    const wantsInteraction = /(상호작용|함께|같이|같은\s*약|먹어도|괜찮|interaction|together|newly)/i.test(s)
    const doInteraction = wantsInteraction || (!wantsPickup && Array.isArray(context.meds))
    const doPickup = wantsPickup

    const parts = []
    const facts = {}
    if (doInteraction) {
      const res = await callAction('pharmacy_check_interactions', {
        meds: context.meds || [],
        newMed: context.newMed || null,
      })
      actionsCalled.push('check_interactions')
      facts.findings = res.findings || []
      facts.interactionSummary = res.summary || ''
      parts.push(res.summary)
    }
    if (doPickup) {
      const res = await callAction('pharmacy_list_pickup_slots', {})
      actionsCalled.push('list_pickup_slots')
      facts.nextRefillDate = res.nextRefillDate
      facts.nextRefillLabel = res.nextRefillLabel
      facts.slots = res.slots || []
      parts.push(
        `다음 조제일은 ${res.nextRefillLabel || res.nextRefillDate}이고, 수령 가능한 시간은 ${(res.slots || [])
          .map((x) => x.label)
          .join(' · ')}예요.`,
      )
    }
    return {
      reply: `${parts.join(' ')} (합성 데모 응답)`.trim(),
      facts,
      actionsCalled,
      networkName,
      tool: network?.front ? network.front : networkName,
    }
  }

  if (networkName === 'care_clinic') {
    const res = await callAction('clinic_request_prescriber_check', {
      meds: context.meds || [],
      newMed: context.newMed || null,
      question: s,
    })
    actionsCalled.push('request_prescriber_check')
    return {
      reply: res.reply,
      facts: { prescriber: res.prescriber },
      actionsCalled,
      networkName,
    }
  }

  return {
    reply: '이 네트워크는 이 사이트에서 제공하지 않는 기능이에요.',
    facts: {},
    actionsCalled,
    networkName,
  }
}

/**
 * note_writer sub-agent — one short warm Korean message to the parent.
 * Max 2 sentences, 해요체, only the facts given.
 */
export function runNoteWriter({
  parentLabel = '어머니',
  dateLabel = NEXT_REFILL.label,
  slotLabel = '목요일 오전 10시',
  pharmacyName = '햇살약국',
  facts = '',
} = {}) {
  let text
  if (facts) {
    const clean = String(facts).replace(/\s+/g, ' ').trim().slice(0, 120)
    text = `${parentLabel}, ${clean}에 대해 여쭤보려고 해요. 제가 시간 맞춰서 다시 알려드릴게요.`
  } else {
    text = `${parentLabel}, ${dateLabel} ${slotLabel}에 ${pharmacyName}에서 약 받으실 수 있어요. 제가 시간 맞춰서 다시 알려드릴게요.`
  }
  const sentences = text.split('.').map((x) => x.trim()).filter(Boolean)
  if (sentences.length > 2) text = sentences.slice(0, 2).join('. ') + '.'
  return { text, sentences: text.split('.').map((x) => x.trim()).filter(Boolean).length }
}
