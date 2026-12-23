# Care Relay — 95-second English demo script (own voice)

**Cognizant · Open Agentic Web Challenge** · Deadline 2027-01-12 01:00 KST
**Target length: 1:35 (95 seconds)** — safely under the 2:00 limit.

> **Rules to keep while recording**
> - The video must be **under 2:00**.
> - **Your own voice only.** The challenge does not allow **AI-generated narration or TTS**. Speak the lines yourself; this script is written to be read aloud naturally.
> - Public YouTube video (unlisted is not enough if the rules ask for public).
> - A screen recording of the live app + microphone audio is all you need. No face camera required.

---

## Before you hit record (2 minutes)

1. `npm run build:networks` — pins all six SHA-256 hashes into `sites/guardian/integrity.json`.
2. `npm start` — starts the guardian dashboard (`:8083`), pharmacy (`:8084`) and clinic (`:8085`).
3. Open **`http://127.0.0.1:8083/?lang=en`** in Chrome (or deploy the same URL publicly for the submission). English is also the default for non-Korean browsers.
4. Click **Reset session** once so the chat and audit log are clean.
5. Check the **Security demo** card on the right: the badge should read **Integrity verified ✓ · 6/6 files · SHA-256 pinned**.
6. Do one rehearsal without recording. If you are running long, shorten the sentences in brackets — the full script is 228 words, about 95 seconds at a calm pace.

---

## Shot list & spoken lines (0:00 → 1:35)

| Time | On screen (what you click / point at) | Spoken line (your own voice) |
|---|---|---|
| **0:00–0:08** | Guardian dashboard in English (`?lang=en`). Meds card visible. | "My mother takes three medications from a pharmacy and a clinic that never see each other's data. Here's Care Relay." |
| **0:08–0:22** | Click **Ask Sunshine Pharmacy to check medication interactions**. The **consent card** slides up. Point to the destination origin chip, purpose chip, request text (140 chars + Show full text), reads list, and the "Not shared" chips. | "Before anything leaves the page, this consent card shows the exact destination origin, why, what will be sent, and which fields the pharmacy will read. Contact details, home address and resident ID are never shared." |
| **0:22–0:36** | Click **Allow once**. The pharmacy agent loads by URL and answers: one interaction finding. Hover the reply header (`127.0.0.1:8084`, "One time"). | "Allow once. The pharmacy's own agent is loaded by URL and returns one interaction finding — with its origin and scope shown on the reply." |
| **0:36–0:48** | Click **Ask Green Clinic to check the prescription too**. **Second consent card**, different origin. Click **Allow for this chat**. Clinic reply appears. | "A second site is a second card. Approval for one origin never carries to another. Same data, two independent sites, the guardian in control at every hop." |
| **0:48–1:00** | In **Security demo**, click **Prompt-injection / sly_data exfiltration demo**. Show the hidden instruction and the red blocked message; the audit log gains a `blocked_injection` entry. | "What if a hidden instruction inside a reply tries to steal private context? sly_data is deny-by-default: only the fields named on the card can pass. The attempt is blocked and written to the hash-chained audit log as blocked_injection." |
| **1:00–1:14** | Click **Tamper simulation (fail-closed block)**. Show the red blocked message with expected vs actual SHA-256 prefixes, and the audit entry. Point back to the **Integrity verified ✓ 6/6** badge (the one-shot tamper is gone; the real files verify again). | "Every published manifest and network file is pinned with SHA-256. If a partner file is altered in transit, the hash doesn't match, and the relay fails closed — nothing is sent, and the attempt is audited." |
| **1:14–1:26** | Scroll the **Consent & request audit log**: each entry has `#seq`, a 12-char hash prefix and time. Then click **한국어** in the header, then **EN** again. | "Every consent, hop, blocked injection and integrity check sits in a tamper-evident hash chain. The whole dashboard and consent card switch between English and Korean." |
| **1:26–1:35** | Show the full dashboard once more (or a title card with the repository + live URL). | "Three sites, one profile, zero dependencies, and the consent card is open source under MIT. Care Relay — the human approves every hand-off." |

**End card (hold ~3 s, no speech):** `Care Relay — 돌봄 릴레이` · repository URL · live URL · "Open Agentic Web MVP Profile 0.3 · Consent card MIT".

---

## If you finish early (optional, up to 1:50 — still under 2:00)

Use one of these lines, not both:

- "The guardian's manifest lists only the allowed partner origins, and the peer policy is closed. Anything else is refused before a single byte is sent."
- "The pharmacy and clinic are separate origins with their own manifests, networks and CORS headers — the dashboard calls them by URL, one approved hop at a time."

## If you run long

Cut the second sentence of the 0:36–0:48 line and the last sentence of the 1:14–1:26 line. That saves about 8 seconds and keeps the demo under 1:30.

## YouTube upload quick facts

- **Title:** `Care Relay — three agentic sites, one consent card at a time (Cognizant Open Agentic Web Challenge)`
- **Visibility:** Public
- **Description (first lines):**
  `Care Relay (돌봄 릴레이) is a demo of three agentic websites — a guardian dashboard, a pharmacy and a clinic — that talk to each other only after the human approves a consent card at every hop. All data is synthetic.`
  `Repo: <repository URL> · Live demo: <HTTPS URL>`
- **Tags:** `Open Agentic Web`, `Cognizant`, `AI agents`, `consent`, `privacy`, `sly_data`, `hash chain`
- **Before export:** make sure your voice is clearly audible over any click sounds, and the total runtime shows **1:35 (or less)** in the editor.
