// 햇살약국 — same-origin site actions (all read-like for the MVP: no cross-site writes).
export const siteActions = [
  { name: 'pharmacy_check_interactions', effect: 'read', endpoint: '/api/check-interactions' },
  { name: 'pharmacy_list_pickup_slots', effect: 'read', endpoint: '/api/list-pickup-slots' },
]

export async function invokeSiteAction(name, args = {}, { fetchImpl = (...a) => globalThis.fetch(...a), origin = '' } = {}) {
  const action = siteActions.find((a) => a.name === name)
  if (!action) return { ok: false, error: 'unknown_action' }
  const res = await fetchImpl(`${origin}${action.endpoint}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(args),
  })
  const json = await res.json().catch(() => ({}))
  return { ok: res.ok, status: res.status, ...json }
}
