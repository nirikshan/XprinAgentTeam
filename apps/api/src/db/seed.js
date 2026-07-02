import bcrypt from 'bcryptjs';
import { db, now, uid } from './knex.js';
import { migrate } from './schema.js';
import { config } from '../config.js';
import { encrypt } from '../core/crypto.js';

/**
 * Idempotent platform baseline: super admin, default plans, and LLM
 * providers (mock always; real ones auto-registered when env keys exist).
 * Called on every boot and by `npm run seed`.
 */
export async function ensureBaseline() {
  if (!(await db('users').where({ email: config.adminEmail }).first())) {
    await db('users').insert({
      id: uid(),
      email: config.adminEmail,
      password_hash: await bcrypt.hash(config.adminPassword, 10),
      name: 'Super Admin',
      is_super_admin: true,
      status: 'active',
      created_at: now(),
    });
    console.log(`[seed] super admin created: ${config.adminEmail}`);
  }

  const plans = [
    { name: 'Free', monthly_price_usd: 0, monthly_credits: 1000, max_companies: 1, max_agents: 5 },
    { name: 'Starter', monthly_price_usd: 29, monthly_credits: 20000, max_companies: 2, max_agents: 12 },
    { name: 'Growth', monthly_price_usd: 99, monthly_credits: 100000, max_companies: 5, max_agents: 40 },
    { name: 'Enterprise', monthly_price_usd: 499, monthly_credits: 750000, max_companies: 20, max_agents: 200 },
  ];
  for (const p of plans) {
    if (!(await db('plans').where({ name: p.name }).first())) {
      await db('plans').insert({ id: uid(), ...p, max_storage_mb: 1024, is_active: true, created_at: now() });
    }
  }

  const providers = [
    { slug: 'mock', name: 'Mock (offline dev)', default_model: 'mock-1', usd_per_1k_input: 0.003, usd_per_1k_output: 0.015, priority: 999, key: null },
    { slug: 'anthropic', name: 'Anthropic Claude', default_model: 'claude-sonnet-5', usd_per_1k_input: 0.003, usd_per_1k_output: 0.015, priority: 10, key: config.providerKeys.anthropic, supports_vision: true },
    { slug: 'openai', name: 'OpenAI', default_model: 'gpt-4o-mini', usd_per_1k_input: 0.00015, usd_per_1k_output: 0.0006, priority: 20, key: config.providerKeys.openai, supports_vision: true },
    { slug: 'gemini', name: 'Google Gemini', default_model: 'gemini-2.0-flash', usd_per_1k_input: 0.0001, usd_per_1k_output: 0.0004, priority: 30, key: config.providerKeys.gemini, supports_vision: true },
    { slug: 'deepseek', name: 'DeepSeek', default_model: 'deepseek-chat', usd_per_1k_input: 0.00027, usd_per_1k_output: 0.0011, priority: 40, key: config.providerKeys.deepseek },
  ];
  for (const p of providers) {
    const existing = await db('providers').where({ slug: p.slug }).first();
    if (!existing) {
      // real providers start enabled only if a key was supplied; mock is always on
      const enabled = p.slug === 'mock' ? true : !!p.key;
      await db('providers').insert({
        id: uid(), slug: p.slug, name: p.name, default_model: p.default_model,
        api_key_enc: p.key ? encrypt(p.key) : null,
        usd_per_1k_input: p.usd_per_1k_input, usd_per_1k_output: p.usd_per_1k_output,
        rate_limit_rpm: 60, is_enabled: enabled, priority: p.priority,
        supports_vision: !!p.supports_vision, created_at: now(),
      });
    } else if (p.key && !existing.api_key_enc) {
      await db('providers').where({ id: existing.id }).update({ api_key_enc: encrypt(p.key), is_enabled: true });
    }
  }
}

// CLI entry: `npm run seed`
if (import.meta.url === `file://${process.argv[1]}`) {
  migrate(db)
    .then(ensureBaseline)
    .then(() => { console.log('[seed] done'); process.exit(0); })
    .catch((e) => { console.error(e); process.exit(1); });
}
