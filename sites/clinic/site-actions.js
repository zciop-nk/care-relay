// 푸른동네의원 — same-origin site actions (read-like: returns a text reply, no mutation of clinic records).
export const siteActions = [
  { name: 'clinic_request_prescriber_check', effect: 'read', endpoint: '/api/request-prescriber-check' },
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
