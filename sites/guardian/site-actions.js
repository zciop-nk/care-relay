// 돌봄 릴레이 — guardian dashboard same-origin site actions.
// Reads need no confirmation; writes require the browser's own confirmation
// card (the caller passes confirmed: true only after the guardian confirms).
export const siteActions = [
  { name: 'get_care_state', effect: 'read', endpoint: '/api/care-state', requiresConfirmation: false },
  {
    name: 'confirm_pickup_time',
    effect: 'write',
    endpoint: '/api/site-actions/confirm_pickup_time',
    requiresConfirmation: true,
    description: 'Saves the chosen pharmacy pickup slot on this dashboard.',
  },
  {
    name: 'save_guardian_note',
    effect: 'write',
    endpoint: '/api/site-actions/save_guardian_note',
    requiresConfirmation: true,
    description: 'Saves the drafted Korean message in the guardian notes.',
  },
]

export async function invokeSiteAction(name, args = {}, { fetchImpl = (...a) => globalThis.fetch(...a), origin = '' } = {}) {
  const action = siteActions.find((a) => a.name === name)
  if (!action) return { ok: false, error: 'unknown_action' }
  if (action.effect === 'write' && args.confirmed !== true) {
    return { ok: false, error: 'confirmation_required' }
  }
  const init = {
    method: action.effect === 'read' ? 'GET' : 'POST',
    headers: { 'content-type': 'application/json' },
  }
  if (action.effect === 'write') init.body = JSON.stringify(args)
  const res = await fetchImpl(`${origin}${action.endpoint}`, init)
  const json = await res.json().catch(() => ({}))
  return { ok: res.ok, status: res.status, ...json }
}
