# Agent communication protocol & lifecycles

*Deliverables 10, 11, 12, 13 — "the single most important agent-design
question" from Part 6 of the brief.*

## 1. Design position

Agent-to-agent communication is **asynchronous, typed, persistent, and
observable** — not free-form chat between models. Two agents never share a
live LLM context; they exchange messages that are rows in `agent_messages`
and events on the bus. This is deliberate:

- **Auditable**: the brief demands no hidden side-channels. Every hand-off
  is queryable and appears in Monitor Operations.
- **Cheap**: agents only "think" during their own cycle; communication
  itself costs zero tokens.
- **Robust**: a crashed agent loses nothing; its inbox waits.

The trade-off is latency (a message is processed on the recipient's next
cycle, not instantly). For an autonomous company that runs 24/7 this is the
right trade — you can always fire the recipient immediately when a message
is urgent (the dispatcher does exactly that for ESCALATION).

## 2. Message types

| Type | Semantics |
|---|---|
| `TASK_ASSIGN` | manager delegates work (also materialized as a `tasks` row) |
| `TASK_RESULT` | work product handed back |
| `INFO_REQUEST` / `INFO_RESPONSE` | question/answer between peers |
| `REVIEW_REQUEST` / `REVIEW_RESULT` | quality gate between producer and reviewer |
| `ESCALATION` | blocked/conflicted — routed up the `reports_to` chain |
| `REPORT` | per-cycle status report to the manager (every run emits one) |

Conflict resolution: two agents disagreeing escalate to their common
manager (the `reports_to` tree makes "common manager" well-defined); a
tie at the top escalates to the owner as a notification. No LLM votes, no
consensus protocols — an org chart is the conflict-resolution algorithm
companies already use.

## 3. Agent lifecycle

```
                    ┌────────────┐
        ┌──────────▶│    idle    │◀───────────────┐
        │           └─────┬──────┘                │
        │   scheduler due │ or owner "Fire now"   │
        │           ┌─────▼──────┐                │
        │           │ scheduled/ │                │
        │           │   queued   │  (jobs table)  │
        │           └─────┬──────┘                │
        │                 ▼                       │
        │           ┌────────────┐   guardrails:  │
        │           │  running   │   kill switch, │
        │           └─────┬──────┘   business     │
        │                 │          active,      │
        │                 ▼          ceilings     │
        │           ┌────────────┐                │
        │           │ reporting  │────────────────┘
        │           └────────────┘   actions applied,
        │                            REPORT sent, memory pruned
        │
        │   failure paths:
        │   ├─ budget exhausted ──▶ blocked  (+ owner notification)
        │   ├─ LLM/provider error ─▶ failed  (queue retries w/ backoff)
        │   └─ company paused ────▶ idle     (skipped, no spend)
```

One cycle = one LLM call. The agent receives its role, personality,
responsibilities, current task, unread inbox, authorized resources,
editable targets, colleagues, and ranked memory — and must answer with a
**closed action vocabulary** (JSON):

`complete_task · progress_task · create_task · send_message ·
update_target · add_memory · request_approval · report`

Server-side validation applies each action; unknown actions are ignored,
permission violations (e.g. updating a target the agent isn't on the
allow-list for) are refused **and recorded as events**, so misbehavior is
visible, not silent.

## 4. Task lifecycle

```
pending ──assign──▶ assigned ──cycle picks up──▶ in_progress
   ▲                                                │
   │ retry (attempts < 3)                           ├─▶ done (output stored,
   └────────────────────────────────────────────────┤    goal progress rolls up)
                                                    ├─▶ awaiting_approval ──approve──▶ assigned
                                                    │                      └─reject──▶ cancelled
                                                    └─▶ failed (after 3 attempts; event + visible in Monitor)
```

Dependencies: a task with `depends_on` isn't picked until all dependencies
are `done`. Subtasks reference `parent_task_id`. Every task records
`created_by_agent` for attribution.

## 5. Memory architecture (deliverable 11)

| Scope | Contents | Policy |
|---|---|---|
| `short` | per-agent progress notes from recent cycles | pruned to last 20 rows after every run — keeps prompts cheap |
| `long` | per-agent durable learnings (agent chooses `add_memory`) | importance-ranked (1–10); top-5 injected per cycle |
| `shared` | organizational memory (company-wide facts, decisions) | written via `add_memory(scope=shared)`; top-3 injected for every agent |

Retrieval is importance + recency ranked SQL. Embedding-based retrieval is
intentionally deferred (see architecture.md §2) — it becomes worthwhile for
*resources* (large document corpora) before it does for memories.

## 6. Hidden system agents — code vs. reasoning (the brief's design note, answered)

| Brief's "hidden agent" | Verdict | Implementation |
|---|---|---|
| Scheduler | **plain code** | `schedulerEngine` — durable, deterministic, zero tokens |
| Task Dispatcher | **plain code** | queue + `pickTask` priority/dependency logic |
| Budget Controller | **plain code** | `creditEngine` reserve-time ceilings — must be exact and pre-spend |
| Memory Manager | **plain code** (pruning) | short-memory pruning per run; LLM summarization is a cheap later upgrade |
| Security Monitor | **plain code** | permission checks + audit + denied-action events |
| Resource Distributor | **plain code** | department-based authorization filter in context assembly |
| Communication Manager | **plain code** | typed message routing + `reports_to` escalation |
| Quality Reviewer | **LLM (as a role)** | hire a QA/Reviewer agent; REVIEW_REQUEST/RESULT protocol exists for it |
| Conflict Resolver | **hybrid** | routing is code (org chart); judgment is the manager-agent's LLM cycle |
| Knowledge Manager | **hybrid later** | tagging/categorization is code now; LLM auto-tagging is an enhancement |
| Performance Optimizer | **deferred, LLM-assisted** | credit/latency stats exist; an analyst agent can read them later |

Rationale (as the brief suspected): anything that must be *fast, exact, or
enforce a hard limit* is deterministic code. LLM reasoning is reserved for
judgment calls — review quality, resolve genuinely ambiguous conflicts —
where being probabilistic is the point, not a bug.

## 7. Vision Agent (deliverable 4.11)

Modeled as a normal agent whose `preferred_provider` is a vision-capable
provider (providers carry `supports_vision`). Its cycle output is a
structured observation written to shared memory and/or an INFO_RESPONSE to
the requesting agent — strong-vision model feeding strong-reasoning model
through the same observable protocol, no special casing. Screenshot/URL
capture lands as a connector action in the roadmap.
