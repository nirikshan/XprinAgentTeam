import { githubConnector } from './github.js';
import { slackConnector } from './slack.js';
import { webhookConnector } from './webhook.js';

/**
 * Digital-connection driver registry.
 *
 * Every integration implements the same tiny contract:
 *   { slug, name, credentialFields: [...], actions: { [name]: { risky, run(credentials, config, params) } } }
 *
 * Adding GitLab/Notion/Stripe/… is one new driver file registered here —
 * never a rewrite. Actions marked `risky: true` are refused at the platform
 * layer unless they arrive through an approved human-approval gate.
 */
const registry = new Map(
  [githubConnector, slackConnector, webhookConnector].map((c) => [c.slug, c]),
);

export const listConnectors = () =>
  [...registry.values()].map(({ slug, name, credentialFields, actions }) => ({
    slug,
    name,
    credentialFields,
    actions: Object.entries(actions).map(([action, def]) => ({ action, risky: !!def.risky })),
  }));

export const getConnector = (slug) => registry.get(slug);

export async function executeAction({ connector, action, credentials, config, params, approved = false }) {
  const driver = registry.get(connector);
  if (!driver) throw new Error(`unknown connector "${connector}"`);
  const def = driver.actions[action];
  if (!def) throw new Error(`connector "${connector}" has no action "${action}"`);
  if (def.risky && !approved) throw new Error(`action "${action}" is external-facing and requires approval`);
  return def.run(credentials || {}, config || {}, params || {});
}
