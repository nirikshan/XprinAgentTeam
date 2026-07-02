/**
 * Full relational schema for XprinAgentTeam.
 *
 * Multi-tenant isolation is designed into the data model: every tenant-owned
 * table carries business_id, and every query in the app goes through the
 * tenant middleware which scopes by it. Dropping business_id from a query is
 * therefore a visible code smell, not a silent leak.
 *
 * Works on MariaDB (production) and SQLite (development) via knex.
 */
export async function migrate(db) {
  const has = (t) => db.schema.hasTable(t);

  if (!(await has('users'))) {
    await db.schema.createTable('users', (t) => {
      t.string('id', 36).primary();
      t.string('email', 255).notNullable().unique();
      t.string('password_hash', 255).notNullable();
      t.string('name', 255).notNullable();
      t.boolean('is_super_admin').notNullable().defaultTo(false);
      t.string('status', 20).notNullable().defaultTo('active');
      t.datetime('created_at').notNullable();
    });
  }

  if (!(await has('refresh_tokens'))) {
    await db.schema.createTable('refresh_tokens', (t) => {
      t.string('id', 36).primary();
      t.string('user_id', 36).notNullable().index();
      t.string('token_hash', 64).notNullable().index();
      t.datetime('expires_at').notNullable();
      t.datetime('revoked_at');
      t.datetime('created_at').notNullable();
    });
  }

  if (!(await has('plans'))) {
    await db.schema.createTable('plans', (t) => {
      t.string('id', 36).primary();
      t.string('name', 100).notNullable();
      t.decimal('monthly_price_usd', 12, 2).notNullable().defaultTo(0);
      t.integer('monthly_credits').notNullable().defaultTo(0);
      t.integer('max_companies').notNullable().defaultTo(1);
      t.integer('max_agents').notNullable().defaultTo(5);
      t.integer('max_storage_mb').notNullable().defaultTo(512);
      t.text('allowed_providers'); // JSON array of provider slugs; null = all
      t.boolean('is_active').notNullable().defaultTo(true);
      t.datetime('created_at').notNullable();
    });
  }

  if (!(await has('businesses'))) {
    await db.schema.createTable('businesses', (t) => {
      t.string('id', 36).primary();
      t.string('name', 255).notNullable();
      t.string('slug', 100).notNullable().unique();
      t.string('plan_id', 36).index();
      t.decimal('credit_balance', 16, 4).notNullable().defaultTo(0);
      t.decimal('daily_credit_ceiling', 16, 4); // hard cap enforced pre-spend
      t.string('status', 20).notNullable().defaultTo('active'); // active|suspended
      t.text('settings'); // JSON
      t.datetime('created_at').notNullable();
    });
  }

  if (!(await has('business_users'))) {
    await db.schema.createTable('business_users', (t) => {
      t.string('id', 36).primary();
      t.string('business_id', 36).notNullable().index();
      t.string('user_id', 36).notNullable().index();
      t.string('role', 20).notNullable().defaultTo('member'); // owner|admin|member
      t.datetime('created_at').notNullable();
      t.unique(['business_id', 'user_id']);
    });
  }

  if (!(await has('providers'))) {
    await db.schema.createTable('providers', (t) => {
      t.string('id', 36).primary();
      t.string('slug', 50).notNullable().unique(); // anthropic|openai|gemini|mock…
      t.string('name', 100).notNullable();
      t.string('default_model', 100).notNullable();
      t.text('api_key_enc'); // AES-256-GCM encrypted, never returned by API
      t.decimal('usd_per_1k_input', 12, 6).notNullable().defaultTo(0.003);
      t.decimal('usd_per_1k_output', 12, 6).notNullable().defaultTo(0.015);
      t.integer('rate_limit_rpm').notNullable().defaultTo(60);
      t.boolean('is_enabled').notNullable().defaultTo(true);
      t.integer('priority').notNullable().defaultTo(100); // fallback order, low first
      t.boolean('supports_vision').notNullable().defaultTo(false);
      t.datetime('created_at').notNullable();
    });
  }

  if (!(await has('companies'))) {
    await db.schema.createTable('companies', (t) => {
      t.string('id', 36).primary();
      t.string('business_id', 36).notNullable().index();
      t.string('name', 255).notNullable();
      t.text('mission');
      t.string('status', 20).notNullable().defaultTo('running'); // running|paused|killed
      t.datetime('created_at').notNullable();
    });
  }

  if (!(await has('departments'))) {
    await db.schema.createTable('departments', (t) => {
      t.string('id', 36).primary();
      t.string('business_id', 36).notNullable().index();
      t.string('company_id', 36).notNullable().index();
      t.string('name', 100).notNullable();
      t.decimal('daily_credit_ceiling', 16, 4);
      t.datetime('created_at').notNullable();
    });
  }

  if (!(await has('agents'))) {
    await db.schema.createTable('agents', (t) => {
      t.string('id', 36).primary();
      t.string('business_id', 36).notNullable().index();
      t.string('company_id', 36).notNullable().index();
      t.string('department_id', 36).index();
      t.string('reports_to', 36).index(); // agent id of manager
      t.string('name', 100).notNullable();
      t.string('role', 100).notNullable(); // CEO, Backend Dev, …
      t.string('tier', 30).notNullable().defaultTo('general'); // executive|business|engineering|creative|research|general
      t.text('responsibilities');
      t.text('personality');
      t.string('preferred_provider', 50); // provider slug; null = router decides
      t.decimal('daily_credit_limit', 16, 4).notNullable().defaultTo(500);
      t.text('permissions'); // JSON: allowed tools/actions/resource tags
      t.text('schedule'); // JSON: {intervalMinutes} or {cron}
      t.string('status', 20).notNullable().defaultTo('idle'); // idle|scheduled|queued|running|reporting|blocked|failed|disabled
      t.datetime('last_active_at');
      t.boolean('is_system').notNullable().defaultTo(false); // hidden coordination agents
      t.datetime('created_at').notNullable();
    });
  }

  if (!(await has('agent_memories'))) {
    await db.schema.createTable('agent_memories', (t) => {
      t.string('id', 36).primary();
      t.string('business_id', 36).notNullable().index();
      t.string('company_id', 36).notNullable().index();
      t.string('agent_id', 36).index(); // null = shared organizational memory
      t.string('scope', 20).notNullable().defaultTo('long'); // short|long|shared
      t.text('content').notNullable();
      t.integer('importance').notNullable().defaultTo(5); // 1-10, used for pruning
      t.text('tags'); // JSON array
      t.datetime('created_at').notNullable();
    });
  }

  if (!(await has('resources'))) {
    await db.schema.createTable('resources', (t) => {
      t.string('id', 36).primary();
      t.string('business_id', 36).notNullable().index();
      t.string('company_id', 36).index();
      t.string('name', 255).notNullable();
      t.string('kind', 30).notNullable(); // pdf|word|excel|image|video|audio|url|text
      t.string('category', 50); // legal|sales|finance|engineering|marketing|other
      t.text('tags'); // JSON array
      t.text('content'); // extracted text / URL / storage key
      t.text('allowed_departments'); // JSON of department ids; null = all
      t.integer('size_bytes').notNullable().defaultTo(0);
      t.datetime('created_at').notNullable();
    });
  }

  if (!(await has('connections'))) {
    await db.schema.createTable('connections', (t) => {
      t.string('id', 36).primary();
      t.string('business_id', 36).notNullable().index();
      t.string('company_id', 36).index();
      t.string('provider', 50).notNullable(); // github|slack|gmail|stripe|webhook…
      t.string('name', 255).notNullable();
      t.text('credentials_enc'); // AES-256-GCM encrypted JSON
      t.text('config'); // non-secret JSON (repo, channel, …)
      t.string('status', 20).notNullable().defaultTo('connected');
      t.datetime('created_at').notNullable();
    });
  }

  if (!(await has('goals'))) {
    await db.schema.createTable('goals', (t) => {
      t.string('id', 36).primary();
      t.string('business_id', 36).notNullable().index();
      t.string('company_id', 36).notNullable().index();
      t.string('title', 500).notNullable();
      t.text('description');
      t.string('status', 20).notNullable().defaultTo('active'); // active|paused|done|cancelled
      t.integer('progress').notNullable().defaultTo(0); // 0-100 rollup from tasks
      t.text('risk_notes');
      t.datetime('deadline');
      t.datetime('created_at').notNullable();
    });
  }

  if (!(await has('projects'))) {
    await db.schema.createTable('projects', (t) => {
      t.string('id', 36).primary();
      t.string('business_id', 36).notNullable().index();
      t.string('company_id', 36).notNullable().index();
      t.string('goal_id', 36).index();
      t.string('name', 255).notNullable();
      t.text('description');
      t.string('status', 20).notNullable().defaultTo('active');
      t.datetime('created_at').notNullable();
    });
  }

  if (!(await has('tasks'))) {
    await db.schema.createTable('tasks', (t) => {
      t.string('id', 36).primary();
      t.string('business_id', 36).notNullable().index();
      t.string('company_id', 36).notNullable().index();
      t.string('project_id', 36).index();
      t.string('goal_id', 36).index();
      t.string('agent_id', 36).index(); // assignee
      t.string('created_by_agent', 36); // agent that spawned it (audit)
      t.string('parent_task_id', 36).index(); // subtasks
      t.string('title', 500).notNullable();
      t.text('description');
      t.text('output'); // work product
      t.string('status', 20).notNullable().defaultTo('pending'); // pending|assigned|in_progress|review|awaiting_approval|done|failed|cancelled
      t.integer('priority').notNullable().defaultTo(5); // 1 high – 9 low
      t.text('depends_on'); // JSON array of task ids
      t.integer('attempts').notNullable().defaultTo(0);
      t.datetime('deadline');
      t.datetime('completed_at');
      t.datetime('created_at').notNullable();
    });
  }

  if (!(await has('targets'))) {
    await db.schema.createTable('targets', (t) => {
      t.string('id', 36).primary();
      t.string('business_id', 36).notNullable().index();
      t.string('company_id', 36).notNullable().index();
      t.string('name', 255).notNullable();
      t.string('metric', 50).notNullable(); // revenue|mrr|leads|followers|commits|custom
      t.decimal('target_value', 16, 2).notNullable();
      t.decimal('current_value', 16, 2).notNullable().defaultTo(0);
      t.string('unit', 20).notNullable().defaultTo('');
      t.datetime('deadline');
      t.text('editable_by'); // JSON of agent ids allowed to update; null = none
      t.string('status', 20).notNullable().defaultTo('active'); // active|met|missed
      t.datetime('created_at').notNullable();
    });
  }

  if (!(await has('agent_messages'))) {
    await db.schema.createTable('agent_messages', (t) => {
      t.string('id', 36).primary();
      t.string('business_id', 36).notNullable().index();
      t.string('company_id', 36).notNullable().index();
      t.string('from_agent', 36).notNullable().index();
      t.string('to_agent', 36).index(); // null = broadcast to company
      t.string('type', 30).notNullable(); // TASK_ASSIGN|TASK_RESULT|INFO_REQUEST|INFO_RESPONSE|REVIEW_REQUEST|REVIEW_RESULT|ESCALATION|REPORT
      t.string('subject', 500);
      t.text('body');
      t.string('ref_task_id', 36);
      t.boolean('is_read').notNullable().defaultTo(false);
      t.datetime('created_at').notNullable();
    });
  }

  if (!(await has('schedules'))) {
    await db.schema.createTable('schedules', (t) => {
      t.string('id', 36).primary();
      t.string('business_id', 36).notNullable().index();
      t.string('company_id', 36).notNullable().index();
      t.string('agent_id', 36).notNullable().index();
      t.integer('interval_minutes').notNullable().defaultTo(60);
      t.datetime('next_run_at').notNullable().index();
      t.boolean('is_enabled').notNullable().defaultTo(true);
      t.datetime('last_run_at');
      t.datetime('created_at').notNullable();
    });
  }

  if (!(await has('jobs'))) {
    await db.schema.createTable('jobs', (t) => {
      t.string('id', 36).primary();
      t.string('business_id', 36).index();
      t.string('type', 50).notNullable(); // agent.run|goal.decompose|chat.answer|onboarding.scaffold|connector.execute
      t.text('payload'); // JSON
      t.string('status', 20).notNullable().defaultTo('pending'); // pending|running|done|failed
      t.datetime('run_at').notNullable().index();
      t.integer('attempts').notNullable().defaultTo(0);
      t.integer('max_attempts').notNullable().defaultTo(3);
      t.text('last_error');
      t.datetime('started_at');
      t.datetime('finished_at');
      t.datetime('created_at').notNullable();
    });
  }

  if (!(await has('events'))) {
    await db.schema.createTable('events', (t) => {
      t.string('id', 36).primary();
      t.string('business_id', 36).notNullable().index();
      t.string('company_id', 36).index();
      t.string('agent_id', 36).index();
      t.string('type', 60).notNullable(); // agent.started|agent.completed|task.*|message.sent|credit.settled|approval.*|target.updated…
      t.text('payload'); // JSON
      t.datetime('created_at').notNullable().index();
    });
  }

  if (!(await has('credit_ledger'))) {
    await db.schema.createTable('credit_ledger', (t) => {
      t.string('id', 36).primary();
      t.string('business_id', 36).notNullable().index();
      t.string('company_id', 36).index();
      t.string('agent_id', 36).index();
      t.string('department_id', 36).index();
      t.string('type', 20).notNullable(); // purchase|grant|reserve|settle|release|adjustment
      t.decimal('amount', 16, 4).notNullable(); // negative = spend/hold, positive = add/release
      t.decimal('balance_after', 16, 4).notNullable();
      t.string('reservation_id', 36).index();
      t.string('provider', 50);
      t.integer('input_tokens');
      t.integer('output_tokens');
      t.text('meta'); // JSON: model, task id, job id …
      t.datetime('created_at').notNullable().index();
    });
  }

  if (!(await has('approvals'))) {
    await db.schema.createTable('approvals', (t) => {
      t.string('id', 36).primary();
      t.string('business_id', 36).notNullable().index();
      t.string('company_id', 36).notNullable().index();
      t.string('agent_id', 36).notNullable();
      t.string('task_id', 36);
      t.string('action_type', 50).notNullable(); // publish|send_email|payment|deploy|delete|external_post
      t.text('payload'); // JSON describing exactly what will happen
      t.text('reason');
      t.string('status', 20).notNullable().defaultTo('pending'); // pending|approved|rejected|expired
      t.string('decided_by', 36); // user id
      t.datetime('decided_at');
      t.datetime('created_at').notNullable();
    });
  }

  if (!(await has('audit_logs'))) {
    await db.schema.createTable('audit_logs', (t) => {
      t.string('id', 36).primary();
      t.string('business_id', 36).index();
      t.string('user_id', 36).index();
      t.string('agent_id', 36).index();
      t.string('action', 100).notNullable();
      t.string('entity', 100);
      t.string('entity_id', 36);
      t.text('meta'); // JSON, secrets stripped
      t.string('ip', 45);
      t.datetime('created_at').notNullable().index();
    });
  }

  if (!(await has('notifications'))) {
    await db.schema.createTable('notifications', (t) => {
      t.string('id', 36).primary();
      t.string('business_id', 36).notNullable().index();
      t.string('user_id', 36).index();
      t.string('level', 20).notNullable().defaultTo('info'); // info|warning|critical
      t.string('title', 255).notNullable();
      t.text('body');
      t.boolean('is_read').notNullable().defaultTo(false);
      t.datetime('created_at').notNullable();
    });
  }

  if (!(await has('conversations'))) {
    await db.schema.createTable('conversations', (t) => {
      t.string('id', 36).primary();
      t.string('business_id', 36).notNullable().index();
      t.string('company_id', 36).notNullable().index();
      t.string('user_id', 36).notNullable();
      t.string('title', 255);
      t.datetime('created_at').notNullable();
    });
  }

  if (!(await has('conversation_messages'))) {
    await db.schema.createTable('conversation_messages', (t) => {
      t.string('id', 36).primary();
      t.string('conversation_id', 36).notNullable().index();
      t.string('business_id', 36).notNullable().index();
      t.string('role', 20).notNullable(); // user|company
      t.text('content').notNullable();
      t.text('meta'); // JSON: credits used, grounding stats
      t.datetime('created_at').notNullable();
    });
  }
}
