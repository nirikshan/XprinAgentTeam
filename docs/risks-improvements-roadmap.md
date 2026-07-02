# Independent thinking: improvements, missed features, risks, roadmap

*Deliverables 20–22 and the non-optional 24–28.*

## 25 · Features the brief missed

1. **Approval expiry & batching.** Pending approvals will pile up for an
   absent owner. Add TTLs (auto-expire → task cancelled, agent informed) and
   a daily digest, or the "human gate" becomes a silent graveyard.
2. **Agent probation / trust levels.** New agents should start with tighter
   ceilings and more approval-gating, earning autonomy as their review
   scores accumulate. The schema supports it (limits are per-agent already).
3. **Idle detection & cost governor.** The mock-visible pattern "reviewed
   queue, nothing actionable" is a real-money pattern with real LLMs: an
   agent with no tasks and an empty inbox should be *skipped by code* before
   the LLM call. (The runtime already short-circuits kill-switch and budget;
   add "nothing to do" detection next — highest-ROI cost feature.)
4. **Cheap-model routing per purpose.** Route `agent.run` for routine roles
   to a cheap provider and reserve premium models for executive tiers and
   goal decomposition. The router already supports per-agent preference;
   add per-purpose defaults on the plan.
5. **Outcome review loop.** Tasks are marked done by the same agent that did
   them. Wire the REVIEW_REQUEST protocol into a policy: N% of completions
   (or all tasks above a priority) require a reviewer sign-off.
6. **Data export & tenant offboarding.** Contract-level requirement for any
   B2B SaaS; trivial now (everything is business_id-scoped), painful later.
7. **Webhook ingress.** Connections are outbound-only; inbound events
   (GitHub push, Stripe payment, support email) should be able to create
   tasks — that's what makes the company feel alive without owner input.

## 26 · Improvements over the brief's vision (with the trade-off stated)

1. **Typed message protocol instead of "agents talk".** Free-form
   agent-to-agent chat multiplies token spend quadratically and is
   unauditable. Typed, persisted messages processed on the recipient's next
   cycle cost zero tokens to deliver. Trade-off: coordination latency of one
   cycle — acceptable for a 24/7 org, and ESCALATION can trigger immediate
   firing.
2. **Most "hidden agents" became deterministic services** (see
   agent-protocol.md §6). Trade-off: less "AI magic" in the plumbing — but
   the scheduler firing on time beats the scheduler having opinions.
3. **One LLM funnel with reserve-before-spend accounting** rather than
   metering per feature. Trade-off: a small pre-call estimate error margin
   (settled exactly afterward) — in exchange, ceilings are enforceable
   *before* money leaves.
4. **Modular monolith over microservice fleet** (architecture.md §1) —
   directly answers the brief's own pragmatism check.
5. **The Monitor is the observability layer**, not a debug view: the same
   `events` table powers the live UI, the timeline, owner chat grounding,
   and ops debugging. One data model, four consumers.

## 27 · The three biggest risks, and de-risking

1. **LLM cost blow-up (probability: high).** 24/7 agents × per-cycle calls
   compounds fast; a mis-set 5-minute schedule on 12 agents ≈ 100k calls/mo.
   *De-risk:* ceilings exist and bind pre-spend (done); default cycles are
   30 min (done); ship idle-skip (25.3) and cheap-model routing (25.4)
   before onboarding real users; alert at 80% of any ceiling.
2. **Agent output quality — the "busywork factory" (probability: high).**
   Autonomous agents happily generate plausible, useless deliverables, and
   owners will judge the product on this in the first ten minutes.
   *De-risk:* review loop (25.5), grounding every cycle in resources +
   memory (done), tight role prompts, and honest UI: show work products
   prominently so weak output is caught early, not discovered later.
3. **Trust & safety of external actions (probability: medium, severity:
   extreme).** One bad autonomous post/email/payment destroys a customer
   relationship or worse. *De-risk:* closed action vocabulary (done), risky
   connector actions structurally unexecutable without approval (done),
   kill switch (done), audit trail (done), plus approval expiry and
   per-connection scopes next. Never add a "skip approvals" toggle, no
   matter who asks.

## 28 · Making it far more powerful

- **Agent marketplace**: packaged role definitions (prompt + schedule +
  permissions + connector needs) installable per company; later, paid
  third-party roles — a real moat and revenue line.
- **Playbooks**: reusable multi-agent workflows ("launch a product",
  "run a content week") as parameterized goal templates.
- **Simulation mode**: run a goal decomposition + first cycles against the
  mock provider free of charge so owners preview *what the company would
  do* before spending credits — converts skeptics, costs nothing.
- **Inter-company economy (later)**: one business's company can commission
  work from another's (design shop ↔ dev shop) with credits as settlement —
  the platform becomes a network, not a tool.
- **Local-model tier**: an Ollama driver drops the marginal cost of routine
  cycles to ~zero and is a one-file addition to the LLM registry.

## 20–22 · UI/UX (implemented, not just wireframed)

The two dashboards ship working; treat them as high-fidelity wireframes to
iterate on:
- **Admin**: Platform Health / LLM Providers (add, enable, rotate keys) /
  Businesses (plan, ceiling, suspend, credit grants) / Plans.
- **Business**: Dashboard + Starter-Agent onboarding / per-company tabs —
  Monitor Operations (live workforce grid + WS timeline + comms feed),
  Agents (hire/fire-now/disable), Goals (plain language + auto-decomposed
  progress + risks), Targets (progress + per-agent edit rights), Tasks
  (work products expandable), Owner Chat, Resources, Connections,
  Approvals, Credits (balance, prediction, per-agent/provider burn,
  ledger).
- Next design pass: org-chart collaboration graph in Monitor (the
  `reports_to` tree + message edges are already in the data model), and a
  goal→project→task tree view.

## 24 · Roadmap

**Phase 1 — hardening the slice (now → +4 weeks).** Idle-skip, approval
expiry, review policy, Stripe/eSewa credit purchase, resource file uploads
(S3 + extraction), inbound webhooks, OpenAPI docs.

**Phase 2 — breadth (+2 months).** Connector build-out (GitHub write-path,
Gmail, LinkedIn, Notion, Google Drive), Vision Agent capture pipeline,
cheap-model routing, agent probation levels, Playbooks v1.

**Phase 3 — scale & moat (+6 months).** Workers split + Redis bus, vector
retrieval for large resource corpora, agent marketplace, simulation mode,
enterprise SSO + per-tenant isolation options, multi-region.
