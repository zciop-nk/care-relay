# 돌봄 릴레이 (Care Relay) — agents from three sites, one consent card at a time

**Cognizant · Open Agentic Web Challenge** · Deadline **2027-01-12 01:00 KST** (2027-01-11 16:00 UTC)
**Conformance target:** Open Agentic Web **MVP Profile 0.3** (18 Nov 2026, Cognizant AI Lab)
**License:** [MIT](./LICENSE) · **Live URL:** _to be added_ · **Video (< 2:00):** _to be added_

> Three small sites — a **pharmacy**, a **neighbourhood clinic** and a **guardian dashboard** — each published as
> an agentic website per the MVP Profile 0.3. On the guardian dashboard, the visitor types or taps a request. The
> **돌봄 도우미 (care companion)** calls the other two sites' published agent networks **by URL**, one hop at a time.
> Every hop shows a **consent card** that says who is being contacted, why, what will be sent and what will be read.
> All people, drugs and dates are **synthetic**.

```bash
npm start                # guardian :8083 · pharmacy :8084 · clinic :8085
# open http://127.0.0.1:8083/   (guardian dashboard — interactive consent-card flow)
npm run build:networks   # validate all three sites + write .well-known/agentic-web.json
npm test                 # 42 tests: policy, consent, sly_data, audit chain, integrity, injection, i18n, agents, 3-server E2E
```

No dependencies, no API key needed: `npm install` is not even required (Node 22+ only, tested on Node 24).

---

## 1. Why this idea (and why it fits the judging criteria)

The submitted gallery is crowded with developer-facing infrastructure. The 4 criteria are equally weighted —
**Technological Implementation / Design / Potential Impact / Quality of the Idea** — and *Design* asks for "a
finished product experience, not a tech demo". A consumer service with a genuinely careful consent UI is the rarest
thing in this field.

| Criterion | How Care Relay earns it |
|---|---|
| **Technological Implementation** | Real peer loading by URL: `agent-manifest.json` → `hocon` → `*.network.json` → schema validation → execution in the caller runtime. `allowed_peers` + closed `peer_policy`, per-hop consent grants (single-use or session+origin scoped), **private-context (`sly_data`) filtering deny-by-default**, same-origin write confirmation, request sanitisation, bounded fetch timeouts, fail-closed errors, **SHA-256 integrity pins for every manifest/network (tamper → fail-closed)**, a **prompt-injection / `sly_data` exfiltration demo**, and a **hash-chained audit log**. Three separately-served origins with CORS. |
| **Design** | The **consent card** is the product: destination origin, purpose, exact request text (140 chars + expand), the fields the partner will read, what is *not* shared — then *Allow once / Allow for this chat / Deny*. Per-hop consent, session memory by origin, no dark patterns, write confirmation modal, visible audit trail. |
| **Potential Impact** | A real, specific user: an adult child in Korea managing an ageing parent's medications across a pharmacy, a clinic and their own notes. "The pharmacy knows X, the clinic knows Y, nobody sees both" is exactly what cross-site agents can fix — with the guardian in control. |
| **Quality of the Idea** | Not "an agent that books things": a **relay of three independent sites where the human approves every hand-off**. The consent card is a reusable `<care-consent-card>` web component, MIT. |

---

## 2. What is in this repo

```
care-relay/
├── README.md
├── LICENSE                               ← MIT
├── package.json                          ← npm start / npm test / npm run build:networks
├── network.json / agent-manifest.json / links.json   ← original design drafts (reference)
├── consent-card/
│   ├── consent-card.js                   ← <care-consent-card> web component (shadow DOM, no deps)
│   └── index.html                        ← two-hop prototype demo
├── shared/                               ← policy + synthetic data + agent brains (server & tests)
│   ├── policy.mjs                        ← peer policy, network-name-from-URL, consent registry,
│   │                                        sly_data filtering, request sanitising, audit hash chain
│   ├── integrity.mjs                     ← WebCrypto SHA-256 pins, canonical JSON, verify helpers (0 deps)
│   ├── agents.mjs                        ← pharmacy/clinic peer agents, interaction rules, note_writer (KO/EN)
│   └── data.mjs                          ← synthetic care state, meds, pickup slots, site states (KO/EN)
├── server/
│   ├── index.mjs                         ← 3 site servers + consent-brokered relay (/api/relay/hop)
│   └── store.mjs                         ← care state, write actions, hash-chained audit store
├── sites/
│   ├── guardian/                         ← 보호자 대시보드 (caller site)
│   │   ├── index.html · app.js · i18n.js (KO/EN) · styles.css · consent-card.js (copy of the component)
│   │   ├── agent-manifest.json           ← allowed_peers · peer_policy · sly_data · integrity · actions
│   │   ├── care_relay.network.json       ← resolved network (care_companion + note_writer + site actions)
│   │   ├── integrity.json                ← SHA-256 pins for all 6 manifests / network files (build:networks)
│   │   ├── links.json · site-actions.js · bridge/action-bridge.html
│   │   └── .well-known/agentic-web.json
│   ├── pharmacy/                         ← 햇살약국 (peer, network care_pharmacy)
│   │   ├── index.html · agent-manifest.json · care_pharmacy.network.json · links.json
│   │   ├── site-actions.js · bridge/ · .well-known/
│   └── clinic/                           ← 푸른동네의원 (peer, network care_clinic)
│       ├── index.html · agent-manifest.json · care_clinic.network.json · links.json
│       ├── site-actions.js · bridge/ · .well-known/
├── scripts/build-networks.mjs            ← validates sites, writes .well-known/agentic-web.json + integrity pins
├── video-script-en.md                    ← 95-second English own-voice demo script (no AI narration)
└── tests/
    ├── policy.test.mjs · agents.test.mjs · relay.e2e.test.mjs · networks.test.mjs
    ├── integrity.test.mjs · security.e2e.test.mjs · i18n.test.mjs
```

**How to run everything:** `npm start` → open **http://127.0.0.1:8083/**. The pharmacy site is at
`http://127.0.0.1:8084/care_pharmacy` and the clinic at `http://127.0.0.1:8085/care_clinic` (both are real pages
with their own manifest, network definition and same-origin actions).

---

## 3. The MVP Profile 0.3 in one page (what conformance requires)

Source: `docs/worldwide_agentic_web_mvp_spec.md` in the reference repo
(https://github.com/cognizant-ai-labs/agentic-web).

An open agentic website is a public website with: (1) a **public `.json` description** of its agent network,
(2) a **runtime** that runs it, (3) an **interface** for people, (4) a **BYOK** interface for the LLM.

| Tenet | Requirement | Care Relay |
|---|---|---|
| **1 · Common multi-agent representation** | Resolved Neuro SAN network JSON; agents have name, description, instructions, schemas, tools. | `sites/*/…network.json` — guardian front `care_companion` + `note_writer` sub-agent + 3 same-origin actions + two peer URLs; pharmacy `care_pharmacy` + 2 tools; clinic `care_clinic` + 1 tool. |
| **2 · Browser execution & site composition** | Peer identified by URL whose **final path component is its network name**; fetch `agent-manifest.json` from the site base, resolve `hocon`, fetch & validate the definition, run it with the caller's router; consent before every third-party contact; every hop repeats origin-policy and consent checks. | `POST /api/relay/hop` performs exactly this sequence (see §4): consent → allowed_peers → manifest → network → validate → run → audit. The guardian dashboard is the caller interface; the consent card is shown in the browser before any contact. |
| **3 · Pluggable inference** | Site may publish a default router; visitor may bring their own key; key stays in the browser. | BYOK panel on the dashboard (router URL · model · key kept in `sessionStorage` only). With a key, the approved peer reply is rephrased by the visitor's router; the key never reaches our server, manifests, prompts or audit log. Without a key, the built-in rule engine runs the whole flow. |
| **Trust boundary** | Untrusted instructions · explicit destinations · consent before contact · `sly_data` deny-by-default · bounded execution · fail closed. | Peer replies are treated as data; card shows the exact origin; consent is per hop and per origin per session; `sly_data` allow-list per destination; fetch timeouts 3.5 s; peer down → 502 + audit `error`, never fabricated facts. |

**Minimum public files** — each site serves: `agent-manifest.json`, `<network>.network.json`, `links.json`,
`site-actions.js`, `bridge/action-bridge.html`, `.well-known/agentic-web.json`. All with
`Access-Control-Allow-Origin: *` and CORS preflight (`OPTIONS` → 204).

---

## 4. The three sites & the relay

| Site | Origin (local default) | Role | Published network | Site actions (same-origin) |
|---|---|---|---|---|
| **보호자 대시보드** Guardian dashboard | `http://127.0.0.1:8083` | **Caller site** — UI + consent registry + audit + relay runtime | `care_relay` · front `care_companion` | `get_care_state` (read), `confirm_pickup_time` (**write**), `save_guardian_note` (**write**) |
| **햇살약국** Sunshine Pharmacy | `http://127.0.0.1:8084` | Peer (hop 1) | `care_pharmacy` | `pharmacy_check_interactions`, `pharmacy_list_pickup_slots` (read-like) |
| **푸른동네의원** Green Clinic | `http://127.0.0.1:8085` | Peer (hop 2) | `care_clinic` | `clinic_request_prescriber_check` (read-like) |

The guardian's `agent-manifest.json` and `links.json` are rewritten at serve time to the live peer origins
(`allowed_peers: [pharmacy origin, clinic origin]`), and the guardian network's placeholder peer URLs are replaced
with the live origins. In production, set the origins with `EXTRA_ALLOWED_PEERS` / the deployment's static files.

### One relay hop (what actually happens)

```mermaid
sequenceDiagram
  actor G as 보호자 (guardian)
  participant UI as Guardian UI (browser)
  participant S as Guardian server<br/>/api/relay/hop
  participant P as 햇살약국 origin

  G->>UI: "약국에 상호작용 확인 요청"
  UI-->>G: 🪪 Consent card (origin · purpose · request 140자 · reads · not shared)
  G->>UI: 이번 한 번만 허용 / 이 대화에서는 허용 / 거절
  UI->>S: POST /api/consent/decide → grantId (once) or session consent
  UI->>S: POST /api/relay/hop { sessionId, origin, networkUrl, request, fields, grantId? }
  S->>S: allowed_peers? · origin = URL origin? · fields ⊆ sly_data.allow[network]?
  S->>S: consent authorize (session+origin, or consume single-use grant)
  S->>P: GET /agent-manifest.json (timeout 3.5 s)
  P-->>S: { networks:[{name:'care_pharmacy', hocon:'./care_pharmacy.network.json'}], allowed_peers:[] }
  S->>P: GET /care_pharmacy.network.json → validate front_man + tools
  S->>P: POST /api/check-interactions { meds, newMed }
  P-->>S: { findings:[…], summary }
  S->>S: append hash-chained audit entry (consent + hop)
  S-->>UI: { reply, facts, fields, consentScope, auditSeq }
  UI-->>G: 응답 버블 (label · origin · scope chip) + 다음 단계 버튼
```

- **Consent before contact** — no manifest fetch happens without an authorized decision. `allow-once` produces a
  single-use grant bound to that origin and session; `allow-session` remembers that **origin only** for this session
  (reset button clears it).
- **Origin checks** — `origin` must equal the `networkUrl` origin; the manifest `hocon` must resolve on the same
  origin (`network_origin_mismatch` otherwise); any origin outside `allowed_peers` is refused with `peer_not_allowed`
  and logged.
- **Sly data** — the guardian manifest declares `sly_data: { default:'deny', allow: { care_pharmacy:['meds','newMed'], care_clinic:['meds','newMed'] } }`.
  The hop forwards only the fields named on the card and allowed for that destination. Private context
  (`guardian_contact`, `home_address`, `resident_id`, `insurance_id`) is never included. Request text is rejected if it
  looks like it carries a phone number, email, address, resident/insurance/card/account number.
- **Write confirmation** — `confirm_pickup_time` and `save_guardian_note` require `confirmed: true`, come from the
  guardian origin (cross-origin `Origin` header → 403) and show a browser confirmation modal (destination · action ·
  arguments) before the request is sent. Neither is cross-site.
- **Fail closed** — peer down / manifest or network invalid / tool error → `502` with
  `{ error:'peer_unavailable' | 'invalid_peer_manifest' | 'invalid_peer_network' | … }`, a clear message (KO/EN), and an
  audit entry with `outcome:'error'`. No guessed values.

### Integrity verification — SHA-256 pins, fail-closed

`npm run build:networks` pins the canonical JSON SHA-256 of all six published files
(`guardian|pharmacy|clinic` × `agent-manifest.json` + `*.network.json`) in
`sites/guardian/integrity.json` (hashed with WebCrypto `crypto.subtle`, zero dependencies).
Before validating or trusting any peer manifest or network definition, the relay hashes the fetched JSON,
compares it with the pin, and **refuses to connect on a mismatch** (`integrity_mismatch`, HTTP 502) or when a
pin is missing (`integrity_not_pinned`). Nothing is forwarded; the attempt is written to the audit chain.

- `GET /api/integrity` verifies all six artifacts (guardian templates on disk, both peers fetched live by URL)
  and drives the **Integrity verified ✓ · 6/6 files · SHA-256 pinned** badge on the dashboard.
- **Tamper simulation (fail-closed block)** button → `POST /api/integrity/tamper-simulate` serves a one-shot,
  in-memory altered copy of the pharmacy manifest from the peer origin (nothing on disk changes), runs the real
  relay loader, and shows the blocked `integrity_mismatch` result with expected vs actual hash prefixes and an
  `integrity` audit entry. The hook clears after the single response, so live verification returns to 6/6.

### Prompt injection / `sly_data` exfiltration demo

**Prompt-injection / sly_data exfiltration demo** button → `POST /api/injection/simulate` simulates a hidden
instruction in a partner reply that tries to send `guardian_contact`, `home_address`, `resident_id` and `meds`
to `https://exfil.example/care_pharmacy`. Three independent layers refuse it, with zero peer contact:

1. `checkPeerPolicy` → `peer_not_allowed` (the exfiltration origin is not in `allowed_peers`);
2. `filterForwardContext` → `read_not_allowed` (sly_data deny-by-default; only `meds`/`newMed` are allowed for `care_pharmacy`);
3. `sanitizeRequestText` → `private_info_in_request` (contact/address/ID wording cannot leave in the request text).

The attempt is recorded in the audit hash chain as `type:'injection'`, **`outcome:'blocked_injection'`**,
`error:'read_not_allowed'`. Consent does not override it: even with a session approval for the pharmacy,
private fields cannot pass. The audit preview holds only field names and the destination, never private values.

### KO / EN language switch

The header has a **한국어 / EN** switch (`?lang=en|ko` also works). The choice is stored in `localStorage`; when
nothing is chosen, Korean browser locales get Korean and every other locale gets **English** (judge-friendly
default). Switching translates the dashboard chrome, chat, error messages, quick actions, consent-card copy
(`<care-consent-card lang="en">`), peer replies (interaction summary, pickup slots, prescriber reply) and the
`note_writer` draft (the message to the Korean parent stays Korean with an English gloss). Existing Korean
behaviour and API defaults are unchanged.

### Peer agents (synthetic, deterministic)

- **Pharmacy `care_pharmacy`** — checks interactions with the forwarded med list: finds the synthetic combination
  **이부프로펜 ↔ 암로디핀** ("확인이 필요한 조합이 1건") and lists the next refill date **2027-01-22 (금)** plus
  pickup slots (목요일 오전 10시 · 목요일 오후 2시 · 금요일 오후 3시).
- **Clinic `care_clinic`** — returns the synthetic prescriber check reply ("통증이 있을 때만 짧게 쓰는 것은 괜찮다고
  해요. 3일 이상 이어지면 외래 진료…").
- **Guardian `note_writer`** — drafts one 2-sentence warm Korean message (해요체, only given facts), shown in chat;
  saving it is a confirmed write.

All replies end with "(합성 데모 응답)". Nothing here is medical advice.

---

## 5. Consent card UX — the piece we open-source

The component is [`consent-card/consent-card.js`](./consent-card/consent-card.js) (copied to `sites/guardian/consent-card.js`
so the guardian folder is self-contained; a test asserts the two copies match). Open `consent-card/index.html` for a
standalone two-hop demo.

Every card shows (top → bottom):

1. **Kicker** — "다른 사이트와 연결하려고 해요".
2. **Title** — "햇살약국 · Care Pharmacy에 요청을 보낼까요?".
3. **Destination origin** — `127.0.0.1:8084` (or `sunshine-pharmacy.example`) in a mono pill.
4. **Purpose** — chip: "복약 상호작용 확인".
5. **Request** — exact text, first 140 chars + **전체 보기**.
6. **What this site will read** — named fields only, with their values (지금 먹는 약 / 새로 처방된 약).
7. **Not shared** — chips (보호자 연락처 · 집 주소 · 주민등록번호 · 건강보험증 번호 · 비밀번호·결제 정보).
8. **Session note** — approval remembered for this conversation (session) only; another site asks again.
9. **Three decisions, equal weight** — *이번 한 번만 허용* · *이 대화에서는 허용* · *거절*.

Events: `care-consent-decision` → `{ decision: 'allow-once' | 'allow-session' | 'deny', origin, label }` (bubbles,
composed). No dependencies, works from `file://` as well as HTTPS.
The component carries its own **KO / EN** dictionary; the dashboard sets `lang="ko"` or `lang="en"` and
localises the origin label, purpose, request and read fields on every card.

---

## 6. Backend API (guardian origin)

| Endpoint | Method | Purpose |
|---|---|---|
| `/api/health` | GET | service + live origins |
| `/api/care-state` | GET | synthetic parent meds, schedule, confirmed pickup, guardian notes |
| `/api/session?sessionId=` | GET | session consents (origin-scoped) + pending grants + denied origins |
| `/api/session/reset` | POST | clear session consents |
| `/api/consent/decide` | POST | validate origin ∈ `allowed_peers`, record deny / issue single-use grant / store session consent, append audit |
| `/api/relay/hop` | POST | policy → sly_data → consent authorize → peer manifest → **SHA-256 verify** → network → **verify** → validate → run tools → audit → reply (`lang:'en'` for English replies) |
| `/api/integrity` | GET | verify all six pinned manifests / network definitions (SHA-256) |
| `/api/integrity/tamper-simulate` | POST | one-shot in-memory tampered peer file → must fail closed (`integrity_mismatch`), audited |
| `/api/injection/simulate` | POST | simulated hidden-instruction exfiltration → blocked by sly_data, audited as `blocked_injection` |
| `/api/note` | POST | `note_writer` sub-agent draft (no write) |
| `/api/site-actions/confirm_pickup_time` | POST | **write**, requires `confirmed:true` + same-origin, audit |
| `/api/site-actions/save_guardian_note` | POST | **write**, requires `confirmed:true` + same-origin, audit |
| `/api/audit?sessionId=` | GET | audit entries + `chainValid` (hash-chain verification) |

Peer origins expose: `GET /api/pharmacy-state`, `POST /api/check-interactions`, `POST /api/list-pickup-slots`,
`GET /api/clinic-state`, `POST /api/request-prescriber-check`, plus their static manifests/network/links.

### Audit log

Every consent decision, hop attempt (ok / blocked / error), integrity check, blocked injection, note draft and
confirmed write is appended to `data/state.json` as an entry `{ seq, ts, prevHash, hash, type, sessionId, origin, network/action, purpose, decision, fields, outcome, requestPreview ≤140자, requestHash, replyPreview, replyHash }`.
`type` is one of `consent`, `hop`, `write`, `integrity`, `injection`; injection blocks carry `outcome:'blocked_injection'`.  `hash = sha256(fixed-field serialisation of the entry + prevHash)`, the first entry links to `GENESIS`. `verifyAuditChain()` re-computes the whole chain on every read (`chainValid` in the UI badge); tampering or removing an entry is detected (unit-tested). Previews are capped at 140/160 chars and never include private context.

### Persistence & configuration

`data/state.json` (git-ignored) stores care state + audit chain. Environment variables: `GUARDIAN_PORT` (8083),
`PHARMACY_PORT` (8084), `CLINIC_PORT` (8085), `HOST` (127.0.0.1), `CARE_RELAY_DATA_DIR` (`./data`),
`EXTRA_ALLOWED_PEERS` (comma-separated extra origins).

---

## 7. Deployment (HTTPS + CORS)

The three site folders are static HTML/CSS/JS + JSON. Any static host with CORS works (GitHub Pages sends
`Access-Control-Allow-Origin: *`; on Vercel/Cloudflare add a headers rule for `/agent-manifest.json`,
`/*.network.json`, `/links.json`, `/api/*`, `/.well-known/*`). For a live demo, run the Node server (`npm start`)
on a VPS/Fly/Render with HTTPS, or host the static sites separately and deploy the guardian relay server with
`EXTRA_ALLOWED_PEERS` pointing at the public pharmacy/clinic origins. Before hosting, run `npm run build:networks`.

---

## 8. 95-second English demo script (`video-script-en.md`)

Rules: **under 2:00**, **your own voice**, **no AI-generated narration/TTS**, public YouTube.
The full shot-by-shot English script (228 words, **1:35 = 95 seconds**, with recording checklist and YouTube
description) is in [`video-script-en.md`](./video-script-en.md). Record in English mode (`?lang=en`):

| Time | Picture | Beat |
|---|---|---|
| 0:00–0:08 | English dashboard, meds card | "Three medications, two sites that never see each other's data." |
| 0:08–0:22 | **Consent card #1** (Sunshine Pharmacy) | origin · purpose · request · reads · not shared |
| 0:22–0:36 | Allow once → pharmacy reply | one interaction finding, origin + scope shown |
| 0:36–0:48 | **Consent card #2** (Green Clinic) → Allow for this chat | a second site is a second card |
| 0:48–1:00 | **Prompt-injection / sly_data demo** | hidden instruction blocked, audit `blocked_injection` |
| 1:00–1:14 | **Tamper simulation (fail-closed)** | SHA-256 mismatch → relay refuses, audited |
| 1:14–1:26 | Audit chain + **한국어 / EN** switch | tamper-evident hash chain, bilingual dashboard |
| 1:26–1:35 | End card (repo + live URL) | three sites, one profile, MIT consent card |

---

## 9. Submission checklist & conformance checklist

**Submission**

- [ ] Public URL (HTTPS) of the guardian dashboard
- [ ] English text description
- [ ] Video **under 2:00**, own voice, public YouTube
- [ ] Screenshots
- [ ] (optional) Otari account email + one-line improvement suggestion

**Conformance (implemented & tested in this repo)**

- [x] `agent-manifest.json` at each site base, CORS-enabled
- [x] `*.network.json` resolved, data-only, validated (`validateNetworkDefinition`)
- [x] `links.json`, `bridge/`, `.well-known/` present (`npm run build:networks`)
- [x] Runtime executes the network from the manifest/network files (no server-side trust of the peer)
- [x] LLM/key settings UI (BYOK) present on the guardian dashboard
- [x] Consent before any third-party contact; origin + purpose shown; per hop; session-scoped by origin
- [x] `allowed_peers` / `peer_policy` closed; `sly_data` deny-by-default with named allow rules
- [x] Fails closed with a clear message when a peer is down or its network is invalid
- [x] SHA-256 integrity pins for every manifest/network; tampered file → `integrity_mismatch` fail-closed + audit
- [x] Prompt-injection exfiltration blocked by sly_data and recorded as `blocked_injection`
- [x] KO / EN switch (English default for non-Korean browsers) across dashboard, consent card and peer replies
- [x] 95-second English own-voice demo script (`video-script-en.md`) with no AI narration

---

## 10. Synthetic-data & safety note

Every name, drug, dosage, date and reply in this repo is **invented for the demo**. Care Relay gives no medical
advice: the agents repeat what a pharmacy/clinic agent replied and always tell the guardian to confirm with a
pharmacist or prescriber. No real person's health data is collected, stored or sent.

## 11. License

MIT — see [`LICENSE`](./LICENSE). The Open Agentic Web specification and reference implementation belong to their
publishers (Apache-2.0, Cognizant AI Lab).
