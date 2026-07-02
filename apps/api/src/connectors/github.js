const gh = (token, path, init = {}) =>
  fetch(`https://api.github.com${path}`, {
    ...init,
    headers: {
      accept: 'application/vnd.github+json',
      authorization: `Bearer ${token}`,
      'user-agent': 'xprin-agent-team',
      ...(init.headers || {}),
    },
  }).then(async (r) => {
    if (!r.ok) throw new Error(`github ${r.status}: ${(await r.text()).slice(0, 200)}`);
    return r.json();
  });

export const githubConnector = {
  slug: 'github',
  name: 'GitHub',
  credentialFields: ['token'],
  actions: {
    list_repos: {
      risky: false,
      run: (cred) => gh(cred.token, '/user/repos?per_page=20'),
    },
    list_issues: {
      risky: false,
      run: (cred, cfg, p) => gh(cred.token, `/repos/${p.repo || cfg.repo}/issues?per_page=20`),
    },
    create_issue: {
      risky: true, // creates externally visible artifacts → approval-gated
      run: (cred, cfg, p) =>
        gh(cred.token, `/repos/${p.repo || cfg.repo}/issues`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ title: p.title, body: p.body || '' }),
        }),
    },
  },
};
