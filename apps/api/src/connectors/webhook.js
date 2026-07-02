/** Generic outbound webhook — the escape hatch while dedicated drivers land. */
export const webhookConnector = {
  slug: 'webhook',
  name: 'Generic Webhook',
  credentialFields: ['url', 'secret'],
  actions: {
    post: {
      risky: true,
      async run(cred, cfg, p) {
        const res = await fetch(cred.url, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            ...(cred.secret ? { 'x-xprin-secret': cred.secret } : {}),
          },
          body: JSON.stringify(p.payload || {}),
        });
        return { ok: res.ok, status: res.status };
      },
    },
  },
};
