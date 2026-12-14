# Post-quantum database security plan

Status (2026-12-13): **P0 BUILT** (measurement — §3 P0). P1 was **withdrawn
after measurement** (§3 P1): the pipelines it targeted never connect to
Supabase. P2 items 1 (pepper fails closed) and 2 (new Supabase keys — code) BUILT 2026-12-13; P2 item 3 (weak Postgres ciphers) TICKET DRAFTED 2026-12-13, to be filed by the owner; the rest of P2 and P3–P4 not started. Every live number in §2 was MEASURED on 2026-12-13 against production
(Supabase project `aijsboodkivnhzfstvdq`) or this repository; every claim in §1
is from search-result summaries of the published statements. The primary pages
(supabase.com, neon.com, csoonline.com, eweek.com) were outside the build
environment's network allowlist and were NOT read — check §1 against them
before quoting it anywhere.

---

## 1. What the guidance says (December 2026)

### 1.1 The industry statements

- **Joint statement (~2026-12-02)**: Amazon, Anthropic, Apple, Cloudflare,
  Google, Microsoft, OpenAI and Oracle said they support US guidance urging
  organisations to adopt NIST's post-quantum standards and to accelerate the
  migration. ([Al Jazeera](https://www.aljazeera.com/news/2026/12/4/tech-giants-sound-alarm-over-encryption-tech-what-you-need-to-know))
- **Anthropic + OpenAI (2026-12-05)**: both will move their own systems to
  post-quantum cryptography in the first half of 2027, brought forward after
  researchers testing unreleased models found weaknesses in some deployed
  cryptography (reported to the US government).
  ([eWeek](https://www.eweek.com/news/openai-anthropic-post-quantum-migration/),
  [CSO Online](https://www.csoonline.com/article/4257312/a-new-cryptography-clock-starts-ticking-as-ai-labs-accelerate-post-quantum-shift.html))
- **Google**: migration target 2029; "store now, decrypt later" is a threat
  today. ([Google](https://blog.google/innovation-and-ai/technology/safety-security/the-quantum-era-is-coming-are-we-ready-to-secure-it/))

The labs did not publish a new algorithm set of their own. "Their
recommendations" are: adopt the NIST standards, put **hybrid key exchange**
first, and move faster than the government deadlines.

### 1.2 The standards and deadlines behind them

| Source | What it says |
|---|---|
| NIST FIPS 203 / 204 / 205 (2024) | ML-KEM (key exchange), ML-DSA and SLH-DSA (signatures). |
| NIST IR 8547, final (reported 2026-10-27) | Quantum-vulnerable public-key algorithms (RSA, ECDH, ECDSA, EdDSA — P-256 and RSA-3072 included) **deprecated after 2030, disallowed after 2035**. ([postquantum.com](https://postquantum.com/security-pqc/nist-ir-8547-final/), [Encryption Consulting](https://www.encryptionconsulting.com/nist-ir-8547-final-pqc-transition/)) |
| EO 14412 / OMB M-26-15 (as reported) | Federal high-value systems: PQ key establishment by 2030-12-31, PQ signatures by 2031-12-31. |
| NSA CNSA 2.0 | New National Security System acquisitions must support it from **2027-01-01**; ML-KEM-1024 and ML-DSA-87 only; a December 2026 advisory urges TLS 1.3 with PQ/hybrid key exchange on servers. ([Quantum Computing Report](https://quantumcomputingreport.com/nsa-advises-immediate-acceleration-of-post-quantum-cryptography-transition-ahead-of-2027-cnsa-2-0-procurement-mandate/)) |

**Why this matters to us specifically:** §7 of CLAUDE.md puts the product on a
B2G and satellite-operator path (SBIR, federal buyers). From 2027, "is your
data path post-quantum?" becomes a procurement question, not only a security
one.

### 1.3 The one idea the plan is built on

A quantum computer breaks **public-key** cryptography (RSA, elliptic curves). It
does not meaningfully break **symmetric** cryptography and hashes (AES-256,
SHA-256, HMAC-SHA-256, bcrypt, SCRAM-SHA-256).

The two kinds of public-key use carry different risks:

- **Key exchange is urgent.** A recorded TLS session can be decrypted years
  later ("harvest now, decrypt later"). Upgrading later protects only future
  traffic, never what was already recorded.
- **Signatures are not retroactive.** A forged JWT or certificate only matters
  once a quantum computer exists, and our tokens live for an hour. This can
  follow the vendors' rollout.

So the order is: **(1) every channel that carries database data negotiates
hybrid ML-KEM; (2) hygiene that is worth doing anyway; (3) signatures when
the vendors ship them.**

---

## 2. Inventory — where cryptography actually is (measured 2026-12-13)

### 2.1 Already quantum-safe (symmetric or hash): no change needed

| Item | Evidence |
|---|---|
| User passwords | `auth.users.encrypted_password` is bcrypt (`$2a$`), 11 users. |
| Postgres role passwords | `password_encryption = scram-sha-256`; 0 `md5` roles. |
| Auth-failure email hashing | `api/auth/log-failure.js`: HMAC-SHA-256 with a server pepper. |
| Stripe and Resend (Svix) webhooks | HMAC-SHA-256 verification (`api/stripe/webhook.js`, `api/subscribe/resend-webhook.js`). |
| R2 requests | SigV4 = HMAC-SHA-256 (`api/_lib/r2-client.js`). |
| Personal API keys | SHA-256 of a high-entropy secret (`supabase-api-keys-migration.sql`; that table is **not** in production yet). |
| Confirm tokens / ids | `gen_random_uuid()` (122 random bits). |
| Supabase JWTs today | The live `anon` key is **HS256** — an HMAC, so quantum-safe as an algorithm. (See §3.3 before "upgrading" it.) |
| At-rest encryption | Vendor-managed AES-256 (Supabase disk, Cloudflare R2). Vault holds 0 secrets; `pgcrypto` is installed but no public-key (`pgp_pub_*`) use exists in the repo. |

### 2.2 Public-key exposure: where the plan works

| # | Channel | Today | Post-quantum? |
|---|---|---|---|
| C1 | Browser → Vercel pages / `api/*` | Vercel: X25519MLKEM768 on by default since 2025-11-07 ([Vercel](https://vercel.com/blog/vercels-response-to-the-nsa-guidance-on-post-quantum-cryptography)) | **Yes**, for Chrome ≥ 131, Firefox ≥ 132, Safari ≥ 26. Older browsers fall back to classical. |
| C2 | Browser → Supabase Data API / Auth (supabase-js) | Supabase reports X25519MLKEM768 by default on project APIs over TLS 1.3 ([Supabase blog](https://supabase.com/blog/post-quantum-cryptography-and-your-supabase-project); a third-party check found `api.supabase.com` accepting it on 2026-12-10, [API Tracker](https://www.apitracker.io/post-quantum/supabase-io)) | **Reportedly yes.** Not yet measured for `aijsboodkivnhzfstvdq.supabase.co` (see P0). |
| C3 | Vercel functions → Supabase REST (~50 routes, service/secret key) | Node 22 on Vercel; Vercel says every supported Node offers X25519MLKEM768 outbound. Locally Node 22.23.5 links **OpenSSL 3.5.9**, which can. | **Probably yes** (both ends claim it). Not measured. |
| C4 | Vercel functions → R2, Stripe, Resend, NASA, NOAA | Depends on each server | R2 (Cloudflare): yes. Others: unknown. Only R2 carries our database archive (weather frames, `sw_geomag_dataset` days). |
| **C5** | **Direct Postgres** (port 5432 / pooler) | PG **17.6**; `ssl_ecdh_curve = prime256v1`; no `ssl_groups` setting exists before PG 18 | **No.** On PG ≤ 17 hybrid key exchange cannot be enabled at all (`SSL_CTX_set1_groups_list` arrived with PG 18's `ssl_groups`). |
| C5a | — who uses C5 | Live sessions: `postgrest` (local socket inside Supabase) and Supabase's `mgmt-api` (the dashboard / MCP tooling). **No code in this repo.** | **Correction (2026-12-13):** the first draft listed `dsmc/pipeline/db.py` and `swmf/pipeline/db.py` here. Measured: their `DATABASE_URL` is only ever `postgresql://swmf:…@postgres:5432/swmf` — the `postgres:16-alpine` container inside their own docker-compose network (`swmf/docker-compose.swmf.yml`) — and none of their tables (`f107_daily`, `ap_index_3h`, `atmospheric_snapshots`, `tle_archive`, `drag_forecasts`, their `pipeline_heartbeat` schema) exist in production. That traffic never leaves the host. |
| C6 | Server TLS settings on Postgres | `ssl_min_protocol_version = TLSv1.2`, `ssl_ciphers = HIGH:MEDIUM:+3DES:!aNULL` | Supabase-managed. MEDIUM and 3DES are classical weaknesses, not quantum ones; worth raising with Supabase. |
| C7 | JWT signatures, TLS certificates | HS256 JWT (fine), ECDSA/RSA certificates (vendor) | Signatures; low urgency (§1.3). |

### 2.3 Classical findings found along the way (fix regardless of quantum)

1. **Hard-coded fallback pepper.** `api/auth/log-failure.js:50`:
   `process.env.AUTH_FAILURE_PEPPER || 'pp-auth-failure-v1-dev-pepper-replace-me'`.
   If the env var is ever unset in production, every stored `email_hash` is a
   plain keyed hash with a public key — reversible by dictionary. This is the
   PII guarantee §4.3 of CLAUDE.md relies on; it should fail closed.
   **FIXED 2026-12-13** (P2 item 1). Measured first: `auth_failures` held 0
   rows, so no stored hash was ever made with the old constant.
2. **Legacy `anon` JWT still enabled** beside the `sb_publishable_…` key. The
   legacy key cannot be rotated independently and expires in 2036.
3. **Two env names for the service credential** (`SUPABASE_SERVICE_KEY`,
   `SUPABASE_SECRET_KEY`, 49 files each). Rotation is only as good as knowing
   which one is live.
4. ~~`sslmode=prefer` in both pipeline DB clients~~ — moot: they only talk to
   a container on the same compose network (C5a correction). Revisit if those
   pipelines are ever pointed at a database on another host.

---

## 3. The plan

### P0 — Measure, and keep measuring — BUILT 2026-12-13

What shipped (gate: `node tests/pq-tls.mjs`, 13 checks; CI `pq-tls.yml`):

- `js/crypto-inventory.js` — the ONE inventory (CBOM): every channel with its
  host, expected key exchange and what data it carries, plus the at-rest and
  signature rows of §2.1, and the pure verdict rule `evaluate()`.
- `api/_lib/pq-tls-probe.js` — offers ONLY X25519MLKEM768; success proves
  hybrid, a refusal followed by a successful default handshake proves
  classical. Node 22 cannot NAME the hybrid group after the fact
  (`getEphemeralKeyInfo()` returns `{}` — measured), which is why it offers
  the group alone. Postgres goes through the SSLRequest upgrade. Certificates
  are verified, so an intercepting proxy reads unreachable, never "measured".
- `scripts/check-pq-tls.mjs` + `.github/workflows/pq-tls.yml` — weekly from a
  GitHub runner using Node's bundled OpenSSL 3.5 (the runner's system openssl
  cannot offer the group). Exit 1 = an expected-hybrid host regressed, exit 3
  = one could not be measured.
- `/api/security/pq-tls` — the same probe FROM our Vercel functions (the
  server-to-server hop), registered as `pq-tls` under a new `security`
  category so it shows on status.html. `stale` + `pq_regressed:<id>` or
  `pq_unmeasured:<id>`; the first draft answered `live` with every host
  unreachable and was corrected before shipping.
- The gate's local servers: a hybrid server must read HYBRID and a classical
  one CLASSICAL (the negative control), over HTTPS and over a mock Postgres
  SSLRequest; 'N' reads TLS-REFUSED; an unverifiable certificate reads
  UNREACHABLE.

Not measured yet: the first live run (needs a GitHub runner or a deploy — a
Claude Code cloud session's proxy terminates TLS). The `expect: 'hybrid'`
entries for parkersphysics.com, Supabase's API and R2 are VENDOR CLAIMS until
that run; if one reads classical the check fails, which is the point.

The original P0 design, kept for the record:

Nothing in §2.2 rows C2–C4 is measured from our side. A claim we cannot check
goes stale silently, the same way a dead feed reads green (see the DONKI note
in CLAUDE.md §8).

- Add `scripts/check-pq-tls.mjs` + a scheduled GitHub workflow
  (`pq-tls.yml`, weekly) that runs `openssl s_client -groups X25519MLKEM768`
  from a container with **OpenSSL ≥ 3.5** (the GitHub runner's system OpenSSL
  is too old — measured here: `group 'X25519MLKEM768' cannot be set`) against:
  `parkersphysics.com`, `aijsboodkivnhzfstvdq.supabase.co:443`, the R2
  endpoint, and `db.aijsboodkivnhzfstvdq.supabase.co:5432` (Postgres speaks
  STARTTLS: use `-starttls postgres`). Each host gets a result:
  **hybrid / classical / unreachable** — never pass/fail merged into one.
  C5 is expected to report classical; the job records it rather than failing
  on it, and fails only when a host that was hybrid falls back.
- Add a Vercel-side probe (an admin-only route or a step in an existing cron)
  that reports what **our functions** negotiate to Supabase (C3) — the only
  way to measure the server-to-server hop. If Node's
  `socket.getEphemeralKeyInfo()` does not name the hybrid group on Node 22,
  record that and fall back to the container check.
- Register both in `js/pipeline-registry.js` so the result shows on
  `status.html`.
- Write the inventory of §2 into a short machine-readable list (a CBOM:
  channel, algorithm, owner, status) that the check updates. This is what an
  agency questionnaire will ask for.

**Note:** this sandbox's own network proxy terminates TLS, so a handshake run
from a Claude Code cloud session measures the proxy, not Supabase. The check
must run in CI or on Vercel.

### P1 — Direct Postgres: WITHDRAWN after measurement (2026-12-13)

The owner chose to move the DSMC/SWMF pipelines from direct Postgres to the
Supabase HTTPS API. Before any code moved, measurement showed the premise was
wrong (§2.2 C5a correction): those pipelines write to their OWN Postgres
container on a docker-compose network and never connect to Supabase. Moving
them would have meant creating ~11 new tables in production and changing where
that data lives — a product decision, not a security fix — so nothing was
changed. The only clients of Supabase's direct Postgres today are Supabase's
own services; that channel becomes post-quantum in P3 and is tracked by P0
(`supabase-postgres`, expected classical).

### P2 — Hygiene that is worth doing anyway (classical, small)

1. `api/auth/log-failure.js`: remove the fallback pepper; when
   `AUTH_FAILURE_PEPPER` is unset in production, store no hash and log the
   misconfiguration (fail closed). Confirm the variable exists in Vercel
   production first (check its name only, never its value).
   **BUILT 2026-12-13.** No default at all; an unset pepper or one shorter
   than 32 characters stores nothing and answers 202 `{ logged: false,
   reason: 'pepper_not_configured' | 'pepper_too_short' }` plus an error
   line in the function log. Gate: `tests/auth-failure-pepper.mjs` (in the
   `pq-tls` workflow), with the old fallback rebuilt from the source as its
   negative control. **NOT checked:** whether Vercel production has
   `AUTH_FAILURE_PEPPER` set — the Vercel connector was refused permission
   to list env vars. Until it is set (≥ 32 random characters, e.g.
   `node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"`)
   failed sign-ins are not logged. Production's `auth_failures` was already
   empty, so either nothing has been logged for a while or the table is
   pruned; worth a look when the variable is set.
2. Supabase keys: move every client to `sb_publishable_…` and every server
   route to one `sb_secret_…` env name; then **disable the legacy anon and
   service_role JWT keys** in the Supabase dashboard.
   **CODE BUILT 2026-12-13; the cut-over is two owner actions.** Measured
   first: the browser already used `sb_publishable_…` (`js/supabase-config.js`);
   49 server routes read `SUPABASE_SERVICE_KEY || SUPABASE_SECRET_KEY` and
   87 call sites sent the key as BOTH `apikey` and `Authorization: Bearer`,
   which is right for a legacy JWT and WRONG for a new key (Supabase's
   migration guide: a publishable or secret key must go on `apikey` only —
   on Bearer the gateway reads it as a JWT and rejects it). So putting an
   `sb_secret_` key in the env would have broken every route. Now one helper,
   `api/_lib/supabase-keys.js`, picks the key (a real `sb_secret_` in
   `SUPABASE_SECRET_KEY` wins, else the old order — today's deployment is
   unchanged) and builds the header (`bearerFor`: JWT keeps Bearer, sb_ keys
   get none); no route reads the env or builds a key Bearer itself (gated,
   `tests/supabase-keys.mjs`, with the old header shape as its negative
   control). No database function, cron job, webhook, Vault secret or Edge
   Function holds a key (checked 2026-12-13), so the routes are the only
   server users. `/api/security/pq-tls` reports `credentials.server` (env
   NAME + KIND, never the value). **Owner steps:** (a) set Vercel
   `SUPABASE_SECRET_KEY` to the project's `sb_secret_…` (Settings → API Keys)
   and confirm the route reads `kind: 'secret'`; (b) after a few days with
   no errors, remove `SUPABASE_SERVICE_KEY` from Vercel and deactivate the
   legacy keys in the dashboard (reversible there). Supabase retires the
   legacy keys at the end of 2026 regardless.
3. Ask Supabase support to drop `MEDIUM:+3DES` and confirm their TLS 1.3 plan
   for Postgres (C6). This is their setting, not ours. **TICKET DRAFTED
   2026-12-13** (Appendix A) — the owner files it from the dashboard
   (Support → new ticket); only a project member can. Re-measured that day:
   `ssl_ciphers = HIGH:MEDIUM:+3DES:!aNULL`, `ssl_ecdh_curve = prime256v1`,
   `ssl_min_protocol_version = TLSv1.2`, all from Supabase's configuration
   file; every live TLS client (PostgREST, `mgmt-api`, `supabase_admin`) is
   on TLS 1.3 / `TLS_AES_256_GCM_SHA384`, so `ssl_ciphers` (which governs
   TLS ≤ 1.2 only) touches none of them today — the risk is a future or
   misconfigured TLS 1.2 client being allowed a 3DES/CBC suite. Supabase's
   own TLS page says the CBC removal scheduled for project APIs (no earlier
   than 2026-11-10) does NOT cover direct Postgres or the pooler, which is why
   this needs a ticket. The same ticket asks the P3 questions (PG 18,
   `ssl_groups`, hybrid on Supavisor). When they answer, record it here and
   re-run the `ssl%` query in Appendix A.
4. Turn on leaked-password protection? **No** — §4.2 of CLAUDE.md records it
   as a conscious decision. Not reopened here.

### P3 — Post-quantum Postgres when the platform supports it

- When Supabase offers **Postgres 18** (with OpenSSL ≥ 3.5): upgrade, and ask
  that `ssl_groups` lead with `X25519MLKEM768` (the commonly cited setting is
  `X25519MLKEM768:secp384r1:X25519:secp256r1`). It is a reload, not a restart.
  The P0 check then flips C5 to hybrid on its own — that is the acceptance test.
- The client side must also offer the group: psycopg2/libpq linked against
  OpenSSL ≥ 3.5. Pin that in the pipeline images.
- A PG 17 → 18 major upgrade needs its own runbook (extensions, the `http`
  extension's `public` schema note in CLAUDE.md §4.2, every SECURITY DEFINER
  function). Do not bundle it with anything else.

### P4 — Signatures (track, don't build)

- **JWTs:** Supabase's newer asymmetric JWT signing keys (ES256/RS256) are
  better for rotation and key exposure but are **quantum-vulnerable**, while
  today's HS256 is not. Adopt asymmetric keys for the classical benefits
  only when we need them, and switch to an ML-DSA option when Supabase offers
  one (Vercel is reportedly moving its OIDC tokens to ML-DSA). Tokens live an
  hour, so forgery is a post-quantum-computer risk only, not a
  harvest-now one.
- **Certificates:** vendor-managed (Vercel, Supabase, Cloudflare). They roll
  out as CAs and browsers adopt ML-DSA. No action from us.

### Not recommended

- **Application-level column encryption** for this purpose. The data at rest
  is already AES-256; the quantum exposure is in transit, and encrypting
  columns with a key that itself travels over the same channels adds key
  management without closing it.
- **A home-built ML-KEM layer** in the browser or in `api/*`. Use the TLS
  stacks that already negotiate it; a hand-rolled protocol is the larger risk.

---

## 4. Order and size

| Phase | Depends on | Size | Owner decision needed |
|---|---|---|---|
| P0 measure | nothing | **built** 2026-12-13 | no |
| P1 Postgres gap | — | withdrawn (pipelines never reach Supabase) | — |
| P2 hygiene | nothing | pepper: DONE; key migration: ~1 day + rollout; cipher ticket: drafted | disabling legacy keys; filing the ticket |
| P3 PG 18 | Supabase | runbook + maintenance window | timing |
| P4 signatures | vendors | none until offered | — |

Expected outcome after P0–P2: every channel that carries database data
negotiates hybrid ML-KEM **and we can show it**, except Supabase's own
dashboard path to Postgres, which follows P3.

---

## 5. Open questions to settle with sources we could not read here

1. Does `aijsboodkivnhzfstvdq.supabase.co` (not `api.supabase.com`) negotiate
   X25519MLKEM768? — P0 answers this.
2. Supabase's roadmap for PG 18 and for hybrid key exchange on Supavisor and
   PgBouncer (the blog reportedly says "evaluating").
3. Exact wording of the 2026-12-05 Anthropic/OpenAI statement and of NSA
   PP-26-4956 — read the primaries before citing either in a proposal.

---

## Appendix A — Support ticket: weak TLS ciphers on Postgres (P2 item 3)

File from the Supabase dashboard → Support → New ticket. Category: Database
(or Security). Severity: low. Project: `aijsboodkivnhzfstvdq`.

**Subject:** Remove MEDIUM/3DES from `ssl_ciphers` on Postgres; PG 18 + hybrid ML-KEM plans

> Hi Supabase team,
>
> On project `aijsboodkivnhzfstvdq` (Postgres 17.6, us-east-1),
> `pg_settings` shows these values, all with source "configuration file":
>
> - `ssl_ciphers = HIGH:MEDIUM:+3DES:!aNULL`
> - `ssl_min_protocol_version = TLSv1.2`
> - `ssl_ecdh_curve = prime256v1`
>
> `MEDIUM` and `+3DES` let a TLS 1.2 client negotiate 3DES (SWEET32,
> CVE-2016-2183) and CBC-mode suites, which security scanners flag. Your TLS
> page says the CBC cipher removal for project APIs does not cover direct
> Postgres or the pooler, so I'm asking about those directly.
>
> 1. Could you remove `MEDIUM` and `3DES` from `ssl_ciphers` on this
>    project's Postgres, and on Supavisor/PgBouncer if they use the same list?
>    Something matching your API list, e.g.
>    `ECDHE+AESGCM:ECDHE+CHACHA20:!aNULL`, would suit us. All of our current
>    connections are TLS 1.3, so a TLS 1.2 restriction should not affect us.
>    If this setting is fixed platform-wide, is there a timeline for changing
>    it?
> 2. Post-quantum: is Postgres 18 (with OpenSSL 3.5 or later) on your roadmap
>    for hosted projects, and once it is, will `ssl_groups` be configurable,
>    or set by default, to lead with the hybrid group `X25519MLKEM768`? Do
>    Supavisor and PgBouncer support hybrid ML-KEM key exchange today, or is
>    that planned?
>
> Thanks!

**To check the result afterwards** (SQL editor, or the Supabase MCP):

```sql
select name, setting, source from pg_settings
where name in ('ssl_ciphers','ssl_min_protocol_version','ssl_ecdh_curve');
```

Done when `ssl_ciphers` no longer contains `MEDIUM` or `3DES`. The weekly
`pq-tls` check (P0) is what will show any change in the key exchange.
