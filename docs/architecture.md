# XprinAgentTeam — System Architecture

*Deliverables 1, 4, 5, 6, 8, 9, 15, 16, 17, 18, 19, 23 from the build brief.*

## 1. Overall shape: modular monolith, three deployables

```
┌────────────────┐   ┌────────────────────┐   ┌───────────────────┐
│  Admin (React) │   │  Business (React)  │   │  future: mobile   │
└───────┬────────┘   └─────────┬──────────┘   └─────────┬─────────┘
        │  REST + WS           │  REST + WS             │
        └──────────────┬───────┴────────────────────────┘
                       ▼
        ┌──────────────────────────────────────────────┐
        │                API (Node/Express)            │
        │  ┌─────────┐ ┌─────────┐ ┌────────────────┐  │
        │  │  Auth   │ │ Billing │ │ Credit Engine  │  │
        │  ├─────────┤ ├─────────┤ ├────────────────┤  │
        │  │ LLM     │ │ Agent   │ │ Goal / Target  │  │
        │  │ Router  │ │ Engine  │ │ Engines        │  │
        │  ├─────────┤ ├─────────┤ ├────────────────┤  │
        │  │Scheduler│ │ Queue + │ │ Chat / Starter │  │
        │  │(durable)│ │ Workers │ │ / Monitor      │  │
        │  ├─────────┤ ├─────────┤ ├────────────────┤  │
        │  │Connector│ │Approvals│ │ Notifications  │  │
        │  │ Drivers │ │ (gates) │ │ / Audit        │  │
        │  └─────────┘ └─────────┘ └────────────────┘  │
        │            in-process Event Bus              │
        └──────┬─────────────┬────────────────┬────────┘
               ▼             ▼                ▼
          MariaDB      LLM providers     External services
        (single DB,   (Claude/OpenAI/   (GitHub, Slack, …
        tenant-scoped  Gemini/DeepSeek/  via driver registry)
        schema)        mock)
```

**Decision — modular monolith over microservices on day one.**
The brief's pragmatism check is right: a solo-to-small team cannot operate
Kubernetes + Kafka + three databases. Every engine here is a bounded module
with its own file, its own narrow interface, and no reach into another
module's tables except through exported functions. That gives you the
*seams* of microservices without the operational bill. The trade-off is a
single blast radius per process — acceptable at this stage because the queue
and scheduler are durable (DB-backed), so a crash loses no work.

**When to split (in order, and only when the trigger fires):**

| Split | Trigger |
|---|---|
| 1. Workers (queue consumers) into their own process | agent runs visibly delay API latency, or you need >1 API replica |
| 2. LLM Router + Credit Engine as a "spend service" | multiple products need metered LLM access |
| 3. Realtime (WS fan-out) behind Redis pub/sub | >1 API replica (required, not optional, at that point) |
| 4. Connector execution sandbox | you run untrusted/marketplace connectors |

Everything else (auth, goals, targets, resources) stays together far longer
than intuition suggests.

## 2. Technology decisions (Part 5 of the brief)

| Concern | Day-one choice | Why | Scale-up path |
|---|---|---|---|
| Auth | JWT access (15 min) + rotating refresh tokens hashed in DB; RBAC (super_admin / owner / admin / member); tenant scoping middleware | Stateless access tokens keep the API and WS layer simple; rotation + server-side revocation covers the JWT weakness | Add device sessions, SSO/OIDC per enterprise tenant |
| Queue | `jobs` table, atomic claim-by-update, exponential backoff | Durable across restarts, zero infra, observable in SQL | BullMQ + Redis behind the same `enqueue()`/handler contract at ~50 jobs/s sustained |
| Scheduler | `schedules` table with `next_run_at`, 5 s poll | Survives restarts; misfires fire once on recovery; cron-in-memory loses firings | Same table, sharded pollers; or temporal.io if workflows get long-lived |
| Realtime | `ws` WebSocket + in-process event bus; events also persisted | One process needs no broker; the bus emit/subscribe contract is the seam | Redis pub/sub between replicas; same client protocol |
| AI communication | Typed `agent_messages` rows + observable events (see agent-protocol.md) | Auditable, replayable, no hidden side-channels — a brief requirement | Unchanged; volume just moves tables to their own DB |
| Memory | `agent_memories` with scopes short/long/shared, importance-ranked, pruned | Covers 90% of need with SQL; embeddings are premature before real corpus size | Add pgvector/Qdrant **only** for resource retrieval over large document sets — agent memory rarely needs it |
| Vector DB | **None** on day one | Retrieval sets are tiny; keyword+tag+category filters are exact and free | Introduce when resources exceed ~10k chunks or semantic recall measurably fails |
| Object storage | `resources.content` (text/URL) now; S3-compatible (R2/MinIO) when binary uploads land | Text extraction is what agents consume anyway | Store originals in S3, extracted text stays in DB |
| Observability | Structured console logs + `events` + `audit_logs` tables (queryable timeline) | The Monitor Operations feature *is* observability for agent behavior | pino → Loki/Grafana; OpenTelemetry traces around LLM calls |
| Deployment | Docker Compose: MariaDB + API + static frontends | One VM runs the whole SaaS | Kubernetes only when you need >3 API replicas or multi-region — not before |

## 3. Multi-tenant architecture (non-negotiable #1)

Isolation is designed into the **data model**, not bolted onto queries:

1. Every tenant-owned table carries `business_id` (denormalized even where
   derivable via joins — `tasks`, `events`, `credit_ledger` all carry it).
2. The `requireTenant` middleware resolves membership + role once, pins
   `req.businessId`, and every route helper (`scoped()`) filters by it.
   A query without a business filter is visibly wrong in code review.
3. WebSocket subscriptions are verified against membership at connect time
   and events are fanned out only to sockets of the same `business_id`.
4. Credit ledger, resources, connections, agents, memories — all scoped.
   Cross-tenant requests fail with 403 (covered by the smoke test).
5. Path to harder isolation: MariaDB per-tenant schemas or row-level
   security when an enterprise tenant demands it; the `business_id` column
   convention makes that migration mechanical.

## 4. Security architecture (non-negotiable #2)

- **Secrets at rest:** provider API keys and connection credentials are
  AES-256-GCM encrypted with a `MASTER_KEY` that lives only in env. The API
  never returns them (only `has_key` booleans). Key rotation is an admin
  endpoint.
- **RBAC:** super_admin (platform) vs owner/admin/member (tenant). Approval
  decisions and audit access require owner/admin.
- **Audit:** every mutating request is logged with user, IP, and a
  secret-stripped body; every agent action lands in `events`.
- **Rate limiting:** per-IP sliding window on auth (30/min) and tenant
  routes (600/min); swap to Redis when multi-instance.
- **Zero-trust defaults:** new providers disabled without keys; connector
  actions marked `risky` refuse to run outside an approved gate; agents get
  no resource unless their department is authorized.
- **Transport:** TLS terminates at the reverse proxy (Caddy/nginx) in the
  deployment template.

## 5. Bounded autonomy (non-negotiable #3)

"Complete my vision at any cost" is re-drawn as **aggressive pursuit inside
hard rails**:

1. **Credit ceilings before spend.** Every LLM call passes through one
   funnel that *reserves* an estimated hold first. The reserve checks
   business balance, business daily ceiling, department daily ceiling, and
   agent daily limit — in a transaction, before any provider is called.
   Overrun is structurally impossible, not detected after the fact.
2. **Human-approval gates.** The agent action vocabulary is closed; the only
   route to publishing, paying, deploying, emailing, or posting is
   `request_approval`, which parks the task at `awaiting_approval` and
   notifies the owner. Connector actions flagged `risky` are refused by the
   platform unless executed through an approved gate.
3. **Kill switch.** `companies.status = paused|killed` is checked by the
   scheduler before enqueueing and by the agent runtime before spending.
   One click stops the whole company.
4. **Attributability.** Every action carries `agent_id` into events, the
   ledger, messages, and tasks (`created_by_agent`). Nothing happens silently.

## 6. Billing architecture

- Plans (Free/Starter/Growth/Enterprise) define price, monthly credit grant,
  agent/company caps, and optionally an allowed-provider list.
- Credits are the single internal currency: `usd_per_credit` converts
  provider token pricing (per-provider `usd_per_1k_input/output`) into
  credits at settle time, so the ledger reconciles against provider invoices
  token-for-token.
- Purchases/grants/adjustments are ledger entries (`purchase|grant|adjustment`)
  with `balance_after`, making the balance an auditable running total.
- Payment capture (Stripe/eSewa/Khalti) plugs in as: webhook → verify →
  `creditEngine.grant(type='purchase')`. The ledger design doesn't change.

## 7. Folder structure (all three projects)

```
XprinAgentTeam/
├── apps/
│   ├── api/                    # Project 1 — API
│   │   ├── src/
│   │   │   ├── config.js
│   │   │   ├── app.js          # express wiring
│   │   │   ├── index.js        # boot: migrate → seed → workers → scheduler → http+ws
│   │   │   ├── core/           # crypto, event bus, errors, validation
│   │   │   ├── db/             # knex, schema (migrations), seed
│   │   │   ├── middleware/     # auth, tenant scoping, rate limit
│   │   │   ├── llm/            # router + provider drivers (anthropic/openai/gemini/mock)
│   │   │   ├── engines/        # agent, credit, goal, queue, scheduler, chat, starter, approval
│   │   │   ├── connectors/     # driver registry (github/slack/webhook)
│   │   │   ├── routes/         # auth, admin, business
│   │   │   ├── realtime/       # ws fan-out
│   │   │   └── services/       # monitor (events), notifications, audit
│   │   └── test/smoke.js       # end-to-end vertical slice test
│   ├── admin/                  # Project 2 — Super-admin dashboard (React/Vite)
│   │   └── src/{pages,api.js,ui.jsx}
│   └── business/               # Project 3 — Tenant dashboard (React/Vite)
│       └── src/{pages,tabs,api.js,ui.jsx}
├── docs/                       # this documentation set
├── docker-compose.yml
└── .env.example
```

## 8. Deployment & DevOps

**Day one (one VM):** `docker compose up` → MariaDB + API container +
frontends as static files behind Caddy (TLS automatic). Backups: nightly
`mariadb-dump` + off-site copy. Deploys: git pull + compose build (or a
5-line GitHub Action doing the same over SSH).

**The Kubernetes line is crossed when** you need horizontal API replicas in
more than one region, per-tenant resource quotas at the infra level, or
isolated connector sandboxes — none of which apply before meaningful revenue.

**API documentation strategy:** the REST surface is small and versioned
under `/api`; generate OpenAPI from route definitions when the surface
stabilizes (post-vertical-slice), publish via Redoc from the same repo, and
treat `docs/api.md` as the source of truth until then.
