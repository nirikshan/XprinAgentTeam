export const slackConnector = {
  slug: 'slack',
  name: 'Slack',
  credentialFields: ['webhook_url'],
  actions: {
    post_message: {
      risky: true, // outbound message to humans → approval-gated
      async run(cred, cfg, p) {
        const res = await fetch(cred.webhook_url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ text: p.text || '' }),
        });
        if (!res.ok) throw new Error(`slack ${res.status}`);
        return { ok: true };
      },
    },
  },
};
