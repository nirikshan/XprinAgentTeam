# XprinAgentTeam

**An AI Company Operating System** — a virtual company staffed by autonomous
AI agents. The owner sets goals in plain language; the AI company plans,
staffs, executes, coordinates, and reports — continuously, inside hard
safety and budget rails.

Three projects in one monorepo:

| Project | Path | What it is |
|---|---|---|
| **API** | `apps/api` | Node.js + Express. Auth, billing, credit accounting, LLM routing (Claude/OpenAI/Gemini/DeepSeek/mock), agent runtime, durable queue & scheduler, goals/targets, resources, connectors, approvals, Monitor Operations (WebSocket), Owner Chat, Starter Agent |
| **Admin** | `apps/admin` | React dashboard for the platform super-admin: providers & keys, businesses, plans, platform health |
| **Business** | `apps/business` | React dashboard per tenant: onboarding, Monitor Operations, agents, goals, targets, tasks, chat, resources, connections, approvals, credits |

## Quick start (zero infrastructure)

Runs end-to-end with **SQLite + the mock LLM provider** — no database
server, no API keys, no spend.

```bash
npm install                # all three workspaces
npm run api                # API on :4000  (creates DB, seeds admin + plans + providers)
npm run business           # Business dashboard on :5174
npm run admin              # Admin dashboard on :5173
```

Then:

1. Open http://localhost:5174 → **Create a business** (any email/password).
2. Describe your vision → the **Starter Agent** assembles the company:
   departments, AI employees, goals (auto-decomposed into tasks), targets.
3. Open **Monitor Operations** and press **▶ Fire now** on an agent — watch
   it run, complete tasks, report, and consume credits live.
4. Ask **Owner Chat**: *"What happened today? Are we on budget?"*
5. Admin console: http://localhost:5173 — login `admin@xprin.io` /
   `admin1234` (change via `.env`).

Verify everything with the end-to-end smoke test (17 checks across the
whole vertical slice — onboarding → decomposition → agent run → credit
settle → monitor → chat → ceilings → kill switch → tenant isolation):

```bash
npm run smoke
```

## Real LLMs & production database

Copy `.env.example` → `.env`, then:

- Add `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` / `GEMINI_API_KEY` /
  `DEEPSEEK_API_KEY` — providers
  auto-register enabled on next boot (or add/rotate keys in the Admin UI;
  keys are AES-256-GCM encrypted at rest).
- Set `DB_CLIENT=mariadb` + connection vars for MariaDB.
- Always set real `JWT_SECRET` and `MASTER_KEY` (`openssl rand -hex 32`).

Docker (MariaDB + API):

```bash
JWT_SECRET=… MASTER_KEY=… ADMIN_PASSWORD=… docker compose up --build
```

Frontends build to static files (`npm run build`) — serve `dist/` behind
any web server, with `VITE_API_URL` pointing at the API.

## Safety model (bounded autonomy)

- **Credit ceilings enforced before spend** — per agent, department, and
  business; every LLM call reserves first, settles exact cost after, into a
  reconcilable financial-grade ledger.
- **Human-approval gates** — publishing, payments, deploys, outbound
  messages structurally require owner approval.
- **Kill switch** — pause a whole company in one click; scheduler and
  runtime respect it before any spend.
- **Everything observable** — typed agent messages, persisted events, full
  audit log. No hidden side-channels.

## Documentation

| Doc | Contents |
|---|---|
| [docs/architecture.md](docs/architecture.md) | system architecture, tech decisions & trade-offs, multi-tenancy, security, billing, deployment, scale-up path |
| [docs/data-model.md](docs/data-model.md) | ER diagram, table groups, credit accounting invariants |
| [docs/agent-protocol.md](docs/agent-protocol.md) | agent communication protocol, agent & task lifecycles, memory architecture, system-agents-as-code analysis |
| [docs/api.md](docs/api.md) | REST surface, WebSocket protocol, event & queue contracts |
| [docs/risks-improvements-roadmap.md](docs/risks-improvements-roadmap.md) | missed features, improvements over the brief, top risks + de-risking, roadmap |
