// 돌봄 릴레이 — relay state store (care state, write actions, hash-chained audit log).
// Persists to <dataDir>/state.json when dataDir is given; in-memory otherwise.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { CARE_STATE, DISCLAIMER, DISCLAIMER_EN, PICKUP_SLOTS } from '../shared/data.mjs'
import { appendAuditEntry, verifyAuditChain } from '../shared/policy.mjs'

function clone(x) {
  return JSON.parse(JSON.stringify(x))
}

export function createRelayStore({ dataDir = null, now = () => new Date() } = {}) {
  let state = null
  const file = dataDir ? join(dataDir, 'state.json') : null

  function load() {
    if (state) return state
    if (file) {
      try {
        if (existsSync(file)) state = JSON.parse(readFileSync(file, 'utf8'))
      } catch {
        state = null
      }
    }
    if (!state) {
      state = { careState: clone(CARE_STATE), audit: [], createdAt: now().toISOString() }
    }
    if (!state.audit) state.audit = []
    if (!state.careState) state.careState = clone(CARE_STATE)
    return state
  }

  function save() {
    if (!file || !state) return
    mkdirSync(dataDir, { recursive: true })
    const tmp = `${file}.tmp`
    writeFileSync(tmp, JSON.stringify(state, null, 2))
    renameSync(tmp, file)
  }

  return {
    getCareState() {
      const s = load()
      return { ...clone(s.careState), disclaimer: DISCLAIMER, disclaimerEn: DISCLAIMER_EN }
    },

    confirmPickupTime(slotId) {
      const slot = PICKUP_SLOTS.find((x) => x.id === slotId)
      if (!slot) return { ok: false, error: 'unknown_slot' }
      const s = load()
      s.careState.pickupConfirmed = {
        slotId: slot.id,
        label: slot.label,
        labelEn: slot.labelEn || slot.label,
        day: slot.day,
        dayEn: slot.dayEn || slot.day,
        window: slot.window,
        windowEn: slot.windowEn || slot.window,
        confirmedAt: now().toISOString(),
      }
      save()
      return { ok: true, pickup: clone(s.careState.pickupConfirmed) }
    },

    saveGuardianNote(text) {
      const s = load()
      const note = { id: `n_${now().getTime()}_${s.careState.guardianNotes.length + 1}`, text, savedAt: now().toISOString() }
      s.careState.guardianNotes.push(note)
      save()
      return { ok: true, note: clone(note) }
    },

    appendAudit(partial) {
      const s = load()
      const entry = appendAuditEntry(s.audit, partial, now)
      save()
      return clone(entry)
    },

    getAudit({ sessionId = null, limit = 200 } = {}) {
      const s = load()
      let entries = s.audit
      if (sessionId) entries = entries.filter((e) => e.sessionId === sessionId)
      const verification = verifyAuditChain(s.audit)
      return {
        entries: clone(entries.slice(-limit)),
        total: s.audit.length,
        chainValid: verification.valid,
        verification,
      }
    },

    reset() {
      state = { careState: clone(CARE_STATE), audit: [], createdAt: now().toISOString() }
      save()
    },
  }
}
