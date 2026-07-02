# API surface, event & queue contracts

*Deliverables 6, 7, 8, 23.*

Base URL: `http://localhost:4000`. All payloads JSON. Errors:
`{ "error": { "code", "message" } }` with proper status codes
(400/401/402/403/404/409/429).

## Auth

| Method & path | Notes |
|---|---|
| `POST /api/auth/register` | `{email, password, name, businessName}` → creates user + business + owner membership + signup credit grant; returns `{accessToken, refreshToken, user, businesses}` |
| `POST /api/auth/login` | same session payload |
| `POST /api/auth/refresh` | rotating refresh: old token revoked, new pair issued |
| `POST /api/auth/logout` | revokes all refresh tokens |
| `GET /api/auth/me` | current user + memberships |

Access token: `Authorization: Bearer <jwt>`, 15-minute TTL.

## Admin (super-admin only)

| Method & path | Notes |
|---|---|
| `GET /api/admin/stats` | platform health: businesses, agents by status, queue, requests today, credits month, revenue |
| `GET/POST/PATCH/DELETE /api/admin/providers` | manage LLM providers; `api_key` accepted on create/patch (rotation), never returned |
| `GET/POST /api/admin/plans` | plan definitions |
| `GET /api/admin/businesses` · `PATCH /api/admin/businesses/:id` | govern status/plan/daily ceiling |
| `POST /api/admin/businesses/:id/credits` | grant/deduct credits (ledger `purchase`/`adjustment`) |
| `GET /api/admin/audit-logs` | platform audit trail |

## Business (tenant-scoped: `/api/businesses/:businessId/…`)

Membership enforced by middleware; role `owner|admin` required for
approvals and audit.

- `GET overview` — balance, spend, counts
- `POST onboarding` — `{vision, companyName?}` → Starter Agent scaffold
- `GET/POST companies`, `PATCH companies/:id` — incl. `status: running|paused|killed` (kill switch)
- `GET/POST companies/:id/departments`
- `GET/POST/PATCH companies/:id/agents`, `POST companies/:id/agents/:agentId/run` (fire now → 202 + job id)
- `GET/POST companies/:id/goals` (creation enqueues decomposition)
- `GET/POST/PATCH companies/:id/targets` (incl. `editable_by` agent allow-list)
- `GET/POST/PATCH companies/:id/tasks`, `GET companies/:id/projects`
- `GET/POST/DELETE companies/:id/resources` (department-scoped access)
- `GET connectors` (catalogue) · `GET/POST/DELETE connections` · `POST connections/:id/execute` (non-risky actions only)
- `GET approvals` · `POST approvals/:id/decide` `{approve: bool}`
- `GET companies/:id/operations` — Monitor snapshot (workforce, task/queue counts, timeline, messages)
- `GET companies/:id/events` · `GET companies/:id/messages`
- `POST companies/:id/chat` `{question, conversationId?}` → grounded executive answer
- `GET companies/:id/conversations` · `GET conversations/:id/messages`
- `GET credits` (summary + per-agent/provider breakdowns + prediction) · `GET credits/ledger`
- `GET/POST notifications(/read)`
- `GET audit-logs`

## WebSocket

`GET /ws?token=<jwt>&businessId=<id>` — membership verified at connect.

Server → client frames:
```json
{ "kind": "hello",        "data": { "businessId": "…" } }
{ "kind": "event",        "data": { "id", "business_id", "company_id", "agent_id", "type", "payload", "created_at" } }
{ "kind": "notification", "data": { "id", "level", "title", "body", … } }
```

## Event contract (persisted in `events`, streamed over WS)

| Type | Emitted when |
|---|---|
| `agent.scheduled / started / reported / completed / failed / budget_blocked` | agent lifecycle transitions |
| `task.created / started / progress / completed` | task lifecycle |
| `goal.created / decomposed` | goal engine |
| `target.updated / denied` | target updates (incl. refused unauthorized attempts) |
| `message.sent` | inter-agent communication |
| `llm.completed` | every LLM call: provider, model, tokens, credits |
| `approval.requested / approved / rejected` | human gates |
| `company.scaffolded / paused / killed / resumed` | company lifecycle |
| `job.retrying / failed` | queue health |

## Queue contract (`jobs` table)

| Job type | Payload | Handler |
|---|---|---|
| `agent.run` | `{agentId, taskId?, trigger}` | agentEngine.runAgent |
| `goal.decompose` | `{goalId}` | goalEngine.decomposeGoal |

Retries: exponential backoff (5 s · 2^attempt, cap 300 s), max 3 attempts;
budget errors do **not** retry (pointless until credits change). Jobs stuck
`running` after a crash are recovered to `pending` on boot.
