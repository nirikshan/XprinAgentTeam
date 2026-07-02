import { db } from '../db/knex.js';
import { decrypt } from '../core/crypto.js';
import { parseJson } from '../core/validate.js';
import { mockDriver } from './drivers/mock.js';
import { anthropicDriver } from './drivers/anthropic.js';
import { openaiDriver } from './drivers/openai.js';
import { geminiDriver } from './drivers/gemini.js';
import { deepseekDriver } from './drivers/deepseek.js';
import * as credits from '../engines/creditEngine.js';
import { recordEvent } from '../services/monitorService.js';

const drivers = {
  mock: mockDriver,
  anthropic: anthropicDriver,
  openai: openaiDriver,
  gemini: geminiDriver,
  deepseek: deepseekDriver,
};

/**
 * Pick the provider chain for a request:
 *  1. agent's preferred provider (if enabled & allowed by plan)
 *  2. remaining enabled providers by priority (fallback chain)
 * Plans may restrict providers via plans.allowed_providers.
 */
async function providerChain({ businessId, preferred }) {
  const rows = await db('providers').where({ is_enabled: true }).orderBy('priority', 'asc');
  let allowed = rows;
  if (businessId) {
    const business = await db('businesses').where({ id: businessId }).first();
    if (business?.plan_id) {
      const plan = await db('plans').where({ id: business.plan_id }).first();
      const list = parseJson(plan?.allowed_providers);
      if (Array.isArray(list) && list.length) allowed = rows.filter((p) => list.includes(p.slug));
    }
  }
  if (!allowed.length) allowed = rows.filter((p) => p.slug === 'mock');
  if (preferred) {
    const hit = allowed.find((p) => p.slug === preferred);
    if (hit) allowed = [hit, ...allowed.filter((p) => p.slug !== preferred)];
  }
  return allowed;
}

function creditsFor(provider, inputTokens, outputTokens, usdPerCredit) {
  const usd =
    (inputTokens / 1000) * Number(provider.usd_per_1k_input) +
    (outputTokens / 1000) * Number(provider.usd_per_1k_output);
  return Math.max(0.01, Number((usd / usdPerCredit).toFixed(4)));
}

/**
 * The single funnel for every LLM call in the system.
 * Enforces credit ceilings BEFORE the call (reserve), settles the exact cost
 * after, walks the fallback chain on provider failure, and emits an
 * observable llm.completed event. Nothing calls a driver directly.
 */
export async function complete({
  businessId,
  companyId = null,
  agentId = null,
  departmentId = null,
  prompt,
  preferred = null,
  purpose = 'general',
  maxTokens = 2048,
}) {
  const { config } = await import('../config.js');
  const chain = await providerChain({ businessId, preferred });
  if (!chain.length) throw new Error('No enabled LLM providers');

  // conservative pre-call estimate: prompt tokens + maxTokens at chain-head pricing
  const estTokensIn = Math.ceil(prompt.length / 4);
  const estimate = creditsFor(chain[0], estTokensIn, maxTokens, config.usdPerCredit);
  const reservation = await credits.reserve({
    businessId, companyId, agentId, departmentId,
    amount: estimate,
    meta: { purpose },
  });

  let lastErr;
  for (const provider of chain) {
    const driver = drivers[provider.slug];
    if (!driver) continue;
    try {
      const apiKey = provider.api_key_enc ? decrypt(provider.api_key_enc) : null;
      if (provider.slug !== 'mock' && !apiKey) throw new Error(`no API key for ${provider.slug}`);
      const result = await driver.complete({ prompt, apiKey, model: provider.default_model, maxTokens });
      const cost = creditsFor(provider, result.inputTokens, result.outputTokens, config.usdPerCredit);
      await credits.settle({
        reservationId: reservation.id,
        actual: cost,
        provider: provider.slug,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        meta: { purpose, model: result.model },
      });
      await recordEvent({
        businessId, companyId, agentId,
        type: 'llm.completed',
        payload: { provider: provider.slug, model: result.model, purpose, credits: cost, inputTokens: result.inputTokens, outputTokens: result.outputTokens },
      });
      return { ...result, provider: provider.slug, credits: cost };
    } catch (err) {
      lastErr = err;
      console.warn(`[llm] ${provider.slug} failed (${err.message}); trying next provider`);
    }
  }
  await credits.release(reservation.id, { reason: 'all providers failed' });
  throw new Error(`All LLM providers failed: ${lastErr?.message}`);
}

/** Parse a JSON object out of an LLM reply (handles code fences / prose). */
export function extractJson(text) {
  try { return JSON.parse(text); } catch { /* keep trying */ }
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fenced) { try { return JSON.parse(fenced[1]); } catch { /* keep trying */ } }
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try { return JSON.parse(text.slice(start, end + 1)); } catch { /* fall through */ }
  }
  return null;
}
