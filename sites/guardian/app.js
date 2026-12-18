// 돌봄 릴레이 — 보호자 대시보드 (브라우저)
// - Every third-party contact goes through a <care-consent-card> first.
// - Consent is per hop and remembered per origin for this session only.
// - Reads are deny-by-default (sly_data); the card names the exact fields.
// - Same-origin writes always ask with the browser confirmation modal.
// - Every consent, hop and write lands in the hash-chained audit log.
const $ = (id) => document.getElementById(id)

const PRIVATE_FIELDS = ['보호자 연락처', '집 주소', '주민등록번호', '건강보험증 번호', '비밀번호 · 결제 정보']

const ERROR_TEXT = {
  consent_required: '동의가 필요해요. 먼저 동의 카드에서 허용해 주세요.',
  peer_not_allowed: '이 사이트는 지금 허용된 파트너(agent-manifest allowed_peers)가 아니에요.',
  grant_used: '이미 사용한 1회 승인이에요. 다시 허용해 주세요.',
  grant_expired: '승인이 만료됐어요. 다시 허용해 주세요.',
  grant_origin_mismatch: '승인한 사이트와 다른 곳으로 보내려 해서 막았어요.',
  invalid_grant: '승인 정보를 찾지 못했어요.',
  read_not_allowed: '동의 카드에 적히지 않은 항목은 보낼 수 없어요. (허용된 항목만 전달)',
  fields_required: '동의 카드에 읽을 항목을 먼저 적어 주세요.',
  private_info_in_request: '요청에 연락처·주소 같은 개인정보가 들어가 보낼 수 없어요.',
  peer_unavailable: '상대 사이트에 연결하지 못했어요. 아무 정보도 추측하지 않았어요.',
  invalid_peer_manifest: '상대 사이트의 agent-manifest.json을 검증하지 못해 연결하지 않았어요.',
  invalid_peer_network: '상대 사이트의 공개 네트워크 정의가 올바르지 않아 응답하지 않았어요.',
  network_not_published: '상대 사이트가 그 네트워크를 공개하지 않았어요.',
  network_origin_mismatch: '상대 사이트가 다른 origin의 네트워크를 가리켜 연결하지 않았어요.',
  confirmation_required: '확인을 눌러야 저장돼요.',
  cross_origin_write_forbidden: '다른 사이트에서는 쓰기 요청을 할 수 없어요.',
  unknown_slot: '알 수 없는 수령 시간이에요.',
  note_too_long: '메모는 300자 이하로 적어 주세요.',
}

function friendly(code) {
  return ERROR_TEXT[code] || code || '알 수 없는 오류가 발생했어요.'
}

const state = {
  sessionId: null,
  careState: null,
  session: null,
  audit: null,
  pendingConsent: null,
  pendingConfirm: null,
  lastFacts: null,
  busy: false,
}

async function api(path, body) {
  const init = body === undefined
    ? { method: 'GET' }
    : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
  try {
    const res = await fetch(path, init)
    const json = await res.json().catch(() => ({}))
    return { status: res.status, json }
  } catch {
    return { status: 0, json: { ok: false, error: 'network_error' } }
  }
}

function el(tag, className, text) {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text !== undefined) node.textContent = text
  return node
}

function addMessage(kind, text) {
  const chat = $('chat')
  const div = el('div', `msg ${kind}`, text)
  chat.appendChild(div)
  chat.scrollTop = chat.scrollHeight
  return div
}

function addReplyBubble(label, host, scope, reply, byokNote) {
  const chat = $('chat')
  const div = el('div', 'msg reply')
  const who = el('div', 'who')
  who.appendChild(document.createTextNode(label))
  const code = el('code', '', host)
  who.appendChild(code)
  const scopeChip = el('span', `scope ${scope === 'once' ? 'once' : ''}`, scope === 'session' ? '세션 허용' : '이번 한 번')
  who.appendChild(scopeChip)
  div.appendChild(who)
  div.appendChild(el('div', '', reply))
  if (byokNote) div.appendChild(el('div', 'byok-note', byokNote))
  const actions = el('div', 'reply-actions')
  div.appendChild(actions)
  chat.appendChild(div)
  chat.scrollTop = chat.scrollHeight
  return { div, actions }
}

// ---------------------------------------------------------------------------
// consent card
// ---------------------------------------------------------------------------
function askConsent(spec) {
  return new Promise((resolve) => {
    state.pendingConsent = { resolve }
    const card = $('consentCard')
    card.setAttribute('lang', 'ko')
    card.setAttribute('origin', new URL(spec.origin).host)
    card.setAttribute('label', spec.label)
    card.setAttribute('purpose', spec.purpose)
    card.setAttribute('request', spec.request)
    card.setAttribute('reads', JSON.stringify(spec.reads || []))
    card.setAttribute('private-fields', JSON.stringify(PRIVATE_FIELDS))
    card.hidden = false
  })
}

document.addEventListener('care-consent-decision', (e) => {
  const pending = state.pendingConsent
  state.pendingConsent = null
  if (pending) pending.resolve(e.detail)
})

// ---------------------------------------------------------------------------
// write confirmation modal
// ---------------------------------------------------------------------------
function confirmWrite({ title, sub, actionName, args }) {
  return new Promise((resolve) => {
    state.pendingConfirm = { resolve }
    $('confirmTitle').textContent = title
    $('confirmSub').textContent = sub
    $('confirmDest').textContent = location.host
    $('confirmAction').textContent = actionName
    $('confirmArgs').textContent = JSON.stringify(args, null, 2)
    $('confirmModal').hidden = false
  })
}

$('confirmYes').addEventListener('click', () => {
  $('confirmModal').hidden = true
  const p = state.pendingConfirm
  state.pendingConfirm = null
  if (p) p.resolve(true)
})
$('confirmNo').addEventListener('click', () => {
  $('confirmModal').hidden = true
  const p = state.pendingConfirm
  state.pendingConfirm = null
  if (p) p.resolve(false)
})

// ---------------------------------------------------------------------------
// BYOK (key stays in this browser tab and goes only to the chosen router)
// ---------------------------------------------------------------------------
function loadByok() {
  try {
    $('byokUse').checked = sessionStorage.getItem('careRelay.byok.use') === '1'
    $('byokUrl').value = sessionStorage.getItem('careRelay.byok.url') || 'https://api.openai.com/v1'
    $('byokModel').value = sessionStorage.getItem('careRelay.byok.model') || 'gpt-4o-mini'
    $('byokKey').value = sessionStorage.getItem('careRelay.byok.key') || ''
  } catch {
    /* ignore */
  }
}
function saveByok() {
  try {
    sessionStorage.setItem('careRelay.byok.use', $('byokUse').checked ? '1' : '0')
    sessionStorage.setItem('careRelay.byok.url', $('byokUrl').value.trim())
    sessionStorage.setItem('careRelay.byok.model', $('byokModel').value.trim())
    sessionStorage.setItem('careRelay.byok.key', $('byokKey').value.trim())
  } catch {
    /* ignore */
  }
}
for (const id of ['byokUse', 'byokUrl', 'byokModel', 'byokKey']) $(id).addEventListener('change', saveByok)

async function maybeRephrase(reply) {
  const use = $('byokUse').checked
  const key = $('byokKey').value.trim()
  const base = ($('byokUrl').value.trim() || 'https://api.openai.com/v1').replace(/\/+$/, '')
  const model = $('byokModel').value.trim() || 'gpt-4o-mini'
  if (!use || !key) return { used: false, text: reply }
  try {
    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model,
        temperature: 0.2,
        messages: [
          {
            role: 'system',
            content:
              '너는 돌봄 도우미야. 아래 상대 사이트 응답의 사실만 그대로 유지해서 한국어 해요체 2문장 이내로 다듬어 줘. 새로운 약·날짜·수치를 추가하지 말고, 의학적 조언을 덧붙이지 마. 마지막에 (합성 데모 응답)을 붙여.',
          },
          { role: 'user', content: reply },
        ],
      }),
    })
    if (!res.ok) return { used: false, text: reply }
    const json = await res.json()
    const text = json?.choices?.[0]?.message?.content?.trim()
    return text ? { used: true, text } : { used: false, text: reply }
  } catch {
    return { used: false, text: reply }
  }
}

// ---------------------------------------------------------------------------
// rendering
// ---------------------------------------------------------------------------
function renderCareState() {
  const card = $('medsCard')
  const cs = state.careState
  if (!cs) return
  card.innerHTML = ''
  for (const m of cs.meds) {
    const row = el('div', 'med')
    const left = el('b', '', `${m.name} ${m.dose}`)
    if (m.newlyPrescribed) left.appendChild(el('span', 'new-tag', '새 처방'))
    row.appendChild(left)
    row.appendChild(el('span', '', m.schedule))
    card.appendChild(row)
  }
  const sched = el('div', 'empty', `다음 조제일 ${cs.schedule.nextRefillLabel} · 다음 외래 ${cs.schedule.nextAppointment}`)
  sched.style.marginTop = '8px'
  card.appendChild(sched)
  if (cs.pickupConfirmed) {
    card.appendChild(el('div', 'pickup-banner', `✓ 수령 시간 저장됨: ${cs.pickupConfirmed.label} (${cs.pickupConfirmed.window})`))
  }
  if (cs.guardianNotes?.length) {
    const note = el('div', 'pickup-banner', `보호자 메모 ${cs.guardianNotes.length}건 · 최근: “${cs.guardianNotes[cs.guardianNotes.length - 1].text}”`)
    card.appendChild(note)
  }
}

function renderSession() {
  const pill = $('sessionPill')
  pill.textContent = `세션 ${state.sessionId.slice(0, 8)}…`
  const card = $('consentsCard')
  card.innerHTML = ''
  const consents = state.session?.consents || []
  if (consents.length === 0) {
    card.appendChild(el('div', 'empty', '아직 허용한 사이트가 없어요.'))
  } else {
    for (const c of consents) {
      const chip = el('span', 'consent-chip')
      chip.appendChild(document.createTextNode('✓ '))
      chip.appendChild(el('code', '', new URL(c.origin).host))
      chip.appendChild(document.createTextNode(` ${c.label || c.purpose || ''}`))
      card.appendChild(chip)
    }
  }
  const note = el('div', 'empty', '승인은 이 대화(세션) 동안만 · 사이트(origin)마다 따로 기억돼요.')
  note.style.marginTop = '8px'
  card.appendChild(note)
}

function renderAudit() {
  const a = state.audit
  if (!a) return
  const badge = $('chainBadge')
  badge.className = `badge ${a.chainValid ? 'ok' : 'bad'}`
  badge.textContent = a.chainValid ? '해시 체인 검증됨 ✓' : `체인 오류: ${a.verification?.reason || 'invalid'}`
  $('auditTotal').textContent = `세션 ${a.entries.length}건 / 전체 ${a.total}건`
  const list = $('auditList')
  list.innerHTML = ''
  if (!a.entries.length) {
    list.appendChild(el('li', 'empty', '아직 기록이 없어요.'))
    return
  }
  for (const e of [...a.entries].reverse()) {
    const li = el('li')
    const r1 = el('div', 'row1')
    r1.appendChild(el('span', '', `#${e.seq} ${e.type === 'consent' ? '동의' : e.type === 'hop' ? '요청' : e.type === 'write' ? '저장' : e.type}`))
    const tagClass = e.outcome === 'ok' || e.outcome === 'allowed' ? e.type : e.outcome === 'denied' ? 'denied' : e.outcome
    r1.appendChild(el('span', `tag ${tagClass}`, `${e.decision || ''} · ${e.outcome}`))
    li.appendChild(r1)
    const r2 = el('div', 'row2')
    const where = e.network ? `${e.network}` : e.action ? e.action : ''
    r2.textContent = `${where}${e.origin ? ' @ ' + (() => { try { return new URL(e.origin).host } catch { return e.origin } })() : ''}${e.fields?.length ? ' · 읽음: ' + e.fields.join(', ') : ''}${e.error ? ' · ' + e.error : ''}`
    li.appendChild(r2)
    const r3 = el('div', 'row2')
    r3.appendChild(el('code', '', `${String(e.hash || '').slice(0, 12)}…`))
    r3.appendChild(document.createTextNode(` · ${new Date(e.ts).toLocaleTimeString('ko-KR')}`))
    if (e.requestPreview) r3.appendChild(document.createTextNode(` · “${e.requestPreview.slice(0, 48)}${e.requestPreview.length > 48 ? '…' : ''}”`))
    li.appendChild(r3)
    list.appendChild(li)
  }
}

async function refreshAll() {
  const [care, sess, audit] = await Promise.all([
    api('/api/care-state'),
    api(`/api/session?sessionId=${encodeURIComponent(state.sessionId)}`),
    api(`/api/audit?sessionId=${encodeURIComponent(state.sessionId)}`),
  ])
  if (care.json?.ok) state.careState = care.json.careState
  if (sess.json?.ok) state.session = sess.json.session
  if (audit.json?.ok) state.audit = audit.json
  renderCareState()
  renderSession()
  renderAudit()
}

function setBusy(busy) {
  state.busy = busy
  for (const id of ['btnPharmacy', 'btnClinic', 'btnRefill', 'btnNote', 'chatSend']) {
    const b = $(id)
    if (b) b.disabled = busy
  }
  $('chatInput').disabled = busy
}

// ---------------------------------------------------------------------------
// the relay hop
// ---------------------------------------------------------------------------
async function runHop(spec) {
  if (state.busy) return null
  setBusy(true)
  try {
    const remembered = (state.session?.consents || []).some((c) => c.origin === spec.origin)
    let grantId = null
    if (!remembered) {
      addMessage('system', `${spec.label}에 연결하기 전에 동의 카드를 먼저 보여 드릴게요.`)
      const detail = await askConsent(spec)
      if (detail.decision === 'deny') {
        await api('/api/consent/decide', {
          sessionId: state.sessionId,
          origin: spec.origin,
          decision: 'deny',
          purpose: spec.purpose,
          request: spec.request,
          label: spec.label,
        })
        addMessage('system', '거절했어요. 아무 정보도 전달되지 않았어요.')
        await refreshAll()
        return null
      }
      const decision = detail.decision === 'allow-session' ? 'allow-session' : 'allow-once'
      const decRes = await api('/api/consent/decide', {
        sessionId: state.sessionId,
        origin: spec.origin,
        decision,
        purpose: spec.purpose,
        request: spec.request,
        label: spec.label,
      })
      if (!decRes.json?.ok) {
        addMessage('error', `동의를 기록하지 못했어요: ${friendly(decRes.json?.error)}`)
        await refreshAll()
        return null
      }
      if (decision === 'allow-once') grantId = decRes.json.grantId
    } else {
      addMessage('system', `이 대화에서는 이미 ${new URL(spec.origin).host}을(를) 허용해 두었어요. 새 카드 없이 이어가요.`)
    }

    const hopRes = await api('/api/relay/hop', {
      sessionId: state.sessionId,
      origin: spec.origin,
      networkUrl: spec.origin + spec.networkPath,
      purpose: spec.purpose,
      request: spec.request,
      fields: spec.fields,
      grantId: grantId || undefined,
      label: spec.label,
    })
    if (!hopRes.json?.ok) {
      addMessage('error', `요청을 보내지 못했어요: ${friendly(hopRes.json?.error)}`)
      await refreshAll()
      return null
    }

    const result = hopRes.json
    state.lastFacts = result.facts || {}
    state.lastHop = { origin: spec.origin, label: spec.label, network: result.network, scope: result.consentScope }
    const byok = await maybeRephrase(result.reply)
    const bubble = addReplyBubble(
      spec.label,
      new URL(spec.origin).host,
      result.consentScope,
      byok.text,
      byok.used ? '내 LLM(BYOK)으로 표현만 다듬었어요. 사실은 상대 사이트 응답 그대로예요.' : '',
    )
    spec.after?.(result, bubble.actions)
    await refreshAll()
    return result
  } finally {
    setBusy(false)
  }
}

// ---------------------------------------------------------------------------
// flows
// ---------------------------------------------------------------------------
function medLine(m) {
  return `${m.name} ${m.dose} (${m.schedule})`
}

function interactionReads() {
  const cs = state.careState
  const current = cs.meds.filter((m) => !m.newlyPrescribed).map(medLine).join(' · ')
  const fresh = cs.meds.find((m) => m.newlyPrescribed)
  return [
    { label: '지금 먹는 약', value: current || '없음' },
    { label: '새로 처방된 약', value: fresh ? medLine(fresh) : '없음' },
  ]
}

function pharmacyInteraction() {
  const cs = state.careState
  if (!cs) return
  return runHop({
    origin: originOf('pharmacy'),
    networkPath: '/care_pharmacy',
    label: cs.pharmacy.label,
    purpose: '복약 상호작용 확인',
    request: `어머니가 새로 처방받은 이부프로펜 200mg(통증 있을 때)과 현재 복용약(${cs.meds
      .filter((m) => !m.newlyPrescribed)
      .map(medLine)
      .join(', ')})의 상호작용 확인을 부탁드려요.`,
    reads: interactionReads(),
    fields: ['meds', 'newMed'],
    after(result, actions) {
      const b1 = el('button', '', '푸른동네의원에도 처방 확인 요청')
      b1.type = 'button'
      b1.addEventListener('click', clinicCheck)
      const b2 = el('button', '', '다음 조제·수령 시간 확인')
      b2.type = 'button'
      b2.addEventListener('click', refillSlots)
      actions.append(b1, b2)
    },
  })
}

function clinicCheck() {
  const cs = state.careState
  if (!cs) return
  return runHop({
    origin: originOf('clinic'),
    networkPath: '/care_clinic',
    label: cs.clinic.label,
    purpose: '처방·복약 지도 확인',
    request:
      '어머니께 이부프로펜 200mg이 새로 처방됐는데, 현재 드시는 약(암로디핀 5mg, 메트포르민 500mg)과 함께 복용해도 괜찮은지 처방의 확인을 부탁드려요. 다음 외래 예약 전에 답을 받을 수 있을까요?',
    reads: [
      { label: '새 처방', value: '이부프로펜 200mg (통증 있을 때)' },
      { label: '현재 복용약', value: '암로디핀 5mg (아침 1회) · 메트포르민 500mg (아침·저녁)' },
    ],
    fields: ['meds', 'newMed'],
    after(_result, actions) {
      const b = el('button', '', '햇살약국에 복약 상호작용 확인 요청')
      b.type = 'button'
      b.addEventListener('click', pharmacyInteraction)
      actions.append(b)
    },
  })
}

function refillSlots() {
  const cs = state.careState
  if (!cs) return
  return runHop({
    origin: originOf('pharmacy'),
    networkPath: '/care_pharmacy',
    label: cs.pharmacy.label,
    purpose: '다음 조제·수령 시간 확인',
    request: '다음 조제 날짜와 햇살약국에서 약을 받을 수 있는 시간을 알려 주세요.',
    reads: [{ label: '지금 먹는 약', value: cs.meds.map(medLine).join(' · ') }],
    fields: ['meds'],
    after(result, actions) {
      const slots = result.facts?.slots || []
      for (const slot of slots) {
        const b = el('button', '', `${slot.label}로 받을게요`)
        b.type = 'button'
        b.addEventListener('click', () => confirmPickup(slot))
        actions.append(b)
      }
      if (slots.length === 0) actions.append(el('span', 'empty', '수령 슬롯이 응답에 없었어요.'))
    },
  })
}

async function confirmPickup(slot) {
  if (state.busy) return
  const ok = await confirmWrite({
    title: '수령 시간을 저장할까요?',
    sub: `${slot.label} (${slot.window})에 햇살약국에서 약을 받는 일정을 이 대시보드에 기록해요.`,
    actionName: 'confirm_pickup_time',
    args: { slotId: slot.id, slotLabel: slot.label },
  })
  if (!ok) {
    addMessage('system', '취소했어요. 저장하지 않았어요.')
    return
  }
  const r = await api('/api/site-actions/confirm_pickup_time', {
    slotId: slot.id,
    confirmed: true,
    sessionId: state.sessionId,
  })
  if (r.json?.ok) {
    addMessage('system', `저장했어요: ${r.json.pickup.label} 수령 예정. 이제 어머니께 보낼 안내 문자를 만들어 볼까요?`)
    const b = el('button', '', '안내 문자 초안 만들기')
    b.type = 'button'
    b.addEventListener('click', noteDraft)
    const last = $('chat').lastElementChild
    b.style.marginTop = '6px'
    b.style.display = 'inline-block'
    if (last) last.appendChild(b)
    await refreshAll()
  } else {
    addMessage('error', `저장하지 못했어요: ${friendly(r.json?.error)}`)
  }
}

async function noteDraft() {
  if (state.busy) return
  const cs = state.careState
  const pickup = cs?.pickupConfirmed
  const payload = {}
  if (pickup) {
    payload.parentLabel = cs.parent.label
    payload.dateLabel = cs.schedule.nextRefillLabel
    payload.slotLabel = pickup.label
    payload.pharmacyName = cs.pharmacy.name
  } else if (state.lastFacts?.slots?.length) {
    payload.parentLabel = cs.parent.label
    payload.dateLabel = state.lastFacts.nextRefillLabel || cs.schedule.nextRefillLabel
    payload.slotLabel = state.lastFacts.slots[0].label
    payload.pharmacyName = cs.pharmacy.name
  }
  const r = await api('/api/note', payload)
  if (!r.json?.ok) {
    addMessage('error', `초안을 만들지 못했어요: ${friendly(r.json?.error)}`)
    return
  }
  const text = r.json.text
  const bubble = addReplyBubble('note_writer · 돌봄 도우미', location.host, 'session', `${text}\n\n(아직 저장 전 초안이에요. 저장하려면 확인 카드가 한 번 더 나와요.)`)
  const b = el('button', '', '보호자 메모로 저장')
  b.type = 'button'
  b.addEventListener('click', async () => {
    const ok = await confirmWrite({
      title: '보호자 메모로 저장할까요?',
      sub: '부모님께 보낼 안내 문자 초안을 이 대시보드의 보호자 메모에 저장해요.',
      actionName: 'save_guardian_note',
      args: { text },
    })
    if (!ok) {
      addMessage('system', '취소했어요. 저장하지 않았어요.')
      return
    }
    const save = await api('/api/site-actions/save_guardian_note', {
      text,
      confirmed: true,
      sessionId: state.sessionId,
    })
    if (save.json?.ok) {
      addMessage('system', '보호자 메모에 저장했어요.')
      await refreshAll()
    } else {
      addMessage('error', `저장하지 못했어요: ${friendly(save.json?.error)}`)
    }
  })
  bubble.actions.append(b)
  $('chat').scrollTop = $('chat').scrollHeight
}

function originOf(kind) {
  const links = state.links
  if (!links) return ''
  const url = links.networks?.care_relay?.[kind]
  if (!url) return ''
  return new URL(url).origin
}

async function handleFreeText(text) {
  const t = text.trim()
  if (!t) return
  addMessage('user', t)
  if (/의원|처방|진료|의사|clinic|doctor/i.test(t)) return clinicCheck()
  if (/약국|상호작용|함께|같이|먹어도|interaction|pharmacy/i.test(t)) return pharmacyInteraction()
  if (/수령|조제|픽업|받을\s*수|시간|refill|pickup/i.test(t)) return refillSlots()
  if (/문자|안내|메시지|메모|초안|note/i.test(t)) return noteDraft()
  addMessage('system', '이렇게 말해 보세요: “어머니 새 약 상호작용 확인해 줘”, “의원에도 처방 확인 부탁해”, “수령 가능한 시간 알려 줘”, “어머니께 보낼 안내 문자 만들어 줘”.')
}

// ---------------------------------------------------------------------------
// wiring
// ---------------------------------------------------------------------------
async function initSession() {
  let id = null
  try {
    id = sessionStorage.getItem('careRelay.sessionId')
  } catch {
    /* ignore */
  }
  if (!id) {
    id = (crypto.randomUUID && crypto.randomUUID()) || `s_${Date.now()}_${Math.random().toString(36).slice(2)}`
    try {
      sessionStorage.setItem('careRelay.sessionId', id)
    } catch {
      /* ignore */
    }
  }
  state.sessionId = id
}

$('btnPharmacy').addEventListener('click', () => pharmacyInteraction())
$('btnClinic').addEventListener('click', () => clinicCheck())
$('btnRefill').addEventListener('click', () => refillSlots())
$('btnNote').addEventListener('click', () => noteDraft())
$('chatForm').addEventListener('submit', (e) => {
  e.preventDefault()
  const text = $('chatInput').value
  $('chatInput').value = ''
  handleFreeText(text)
})
$('resetSession').addEventListener('click', async () => {
  const old = state.sessionId
  await api('/api/session/reset', { sessionId: old })
  try {
    sessionStorage.removeItem('careRelay.sessionId')
  } catch {
    /* ignore */
  }
  await initSession()
  state.lastFacts = null
  state.lastHop = null
  $('chat').innerHTML = ''
  addMessage('system', '세션을 초기화했어요. 허용 기록은 모두 지워졌고, 다른 사이트는 다시 동의를 받습니다.')
  await refreshAll()
})

async function main() {
  await initSession()
  loadByok()
  const linksRes = await api('/links.json')
  state.links = linksRes.json
  await refreshAll()
}
main()
