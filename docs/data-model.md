# Data model & ER diagram

*Deliverables 2, 3, 14 from the build brief.*

MariaDB in production, SQLite in development — the schema (in
`apps/api/src/db/schema.js`) is dialect-neutral via knex. IDs are UUIDs
(app-generated) so rows can be created before insert and safely merged
across environments.

## ER diagram

```mermaid
erDiagram
    users ||--o{ business_users : "belongs to"
    users ||--o{ refresh_tokens : has
    businesses ||--o{ business_users : has
    plans ||--o{ businesses : governs
    businesses ||--o{ companies : owns
    companies ||--o{ departments : has
    companies ||--o{ agents : staffs
    departments ||--o{ agents : contains
    agents ||--o{ agents : "reports_to"
    companies ||--o{ goals : pursues
    goals ||--o{ projects : "decomposes into"
    projects ||--o{ tasks : contains
    goals ||--o{ tasks : tracks
    agents ||--o{ tasks : "assigned"
    tasks ||--o{ tasks : "parent/subtask"
    companies ||--o{ targets : measures
    companies ||--o{ resources : "knows via"
    businesses ||--o{ connections : "acts through"
    agents ||--o{ agent_messages : "sends/receives"
    agents ||--o{ agent_memories : remembers
    companies ||--o{ agent_memories : "shared memory"
    agents ||--o{ schedules : "fired by"
    businesses ||--o{ jobs : queues
    businesses ||--o{ events : "observable timeline"
    businesses ||--o{ credit_ledger : "spends via"
    agents ||--o{ credit_ledger : attributed
    businesses ||--o{ approvals : gates
    agents ||--o{ approvals : requests
    businesses ||--o{ audit_logs : audited
    businesses ||--o{ notifications : alerted
    companies ||--o{ conversations : "owner chat"
    conversations ||--o{ conversation_messages : contains
```

## Table groups

**Identity & tenancy** — `users`, `refresh_tokens`, `business_users`
(membership + role), `businesses` (tenant root: plan, credit balance, daily
ceiling, status), `plans`.

**Organization** — `companies` (kill switch lives here as `status`),
`departments` (own daily credit ceilings), `agents` (role, tier, manager,
personality, preferred provider, daily credit limit, schedule, status —
the full "every agent carries" list from the brief).

**Work** — `goals` → `projects` → `tasks` (status machine, priority,
dependencies via `depends_on` JSON, attempts, `created_by_agent` for
attribution, `output` for the work product), `targets` (metric, target vs
current value, `editable_by` allow-list enforcing which agents may update).

**Coordination** — `agent_messages` (typed protocol: TASK_ASSIGN,
TASK_RESULT, INFO_REQUEST/RESPONSE, REVIEW_REQUEST/RESULT, ESCALATION,
REPORT), `agent_memories` (scope short/long/shared + importance for
pruning), `schedules` (durable next_run_at), `jobs` (durable queue),
`events` (the Monitor Operations timeline — every meaningful state change).

**Money** — `credit_ledger`: immutable entries
(`purchase|grant|reserve|settle|release|adjustment`), each with
`balance_after`, attribution (business/company/department/agent),
reservation linkage, provider + token counts. The business balance column
is a cache of the ledger tail updated in the same transaction — the ledger
is always the source of truth and reconciles against provider billing.

**Safety & audit** — `approvals` (pending human gates with exact payload),
`audit_logs` (secret-stripped), `notifications`.

**Owner chat** — `conversations`, `conversation_messages` (with credit
metadata per answer).

## Credit accounting flow (deliverable 14)

```
estimate ──► RESERVE (hold, ceilings checked, balance decremented, txn)
                │
     provider call succeeds            provider call fails (all fallbacks)
                │                                   │
                ▼                                   ▼
   SETTLE (actual cost, delta            RELEASE (full hold returned)
   refunded/charged, tokens recorded)
```

Invariants:
- `balance == Σ ledger.amount` at every entry (`balance_after` proves it).
- A reserve is always closed by exactly one settle or release.
- Ceiling checks read *today's reserves + settles*, so parallel agents
  cannot jointly overshoot a ceiling (reserve happens inside a transaction
  with the business row locked on MariaDB).
