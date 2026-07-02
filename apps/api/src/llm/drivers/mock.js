/**
 * Deterministic mock LLM driver. Lets the entire platform run end-to-end —
 * agents work, goals decompose, chat answers — with zero provider keys and
 * zero spend. Token counts are estimated (chars/4) so credit accounting
 * exercises the same code path as real providers.
 *
 * It inspects the prompt for the JSON "mode" hints the engines embed and
 * returns well-formed structured output for each.
 */
const est = (s) => Math.max(1, Math.ceil(String(s).length / 4));

function agentActions(prompt) {
  const taskMatch = prompt.match(/CURRENT TASK:\s*"([^"]+)"/);
  const roleMatch = prompt.match(/You are ([^,]+), a ([^.\n]+)/);
  const task = taskMatch?.[1] || 'general duties';
  const role = roleMatch?.[2]?.trim() || 'employee';
  const actions = [];
  if (taskMatch) {
    actions.push({
      type: 'complete_task',
      output:
        `Completed "${task}" as ${role}. Deliverable: a structured work product covering scope, ` +
        `execution steps taken, and results. Follow-ups noted for the next cycle.`,
    });
    actions.push({
      type: 'add_memory',
      content: `Finished task: ${task}. Key learning: keep deliverables scoped and verifiable.`,
      importance: 6,
    });
  }
  actions.push({
    type: 'report',
    summary: taskMatch
      ? `Completed task "${task}". No blockers.`
      : `Reviewed queue and department state; nothing actionable this cycle.`,
  });
  return { actions };
}

function goalDecomposition(prompt) {
  const goalMatch = prompt.match(/GOAL:\s*"([^"]+)"/);
  const goal = goalMatch?.[1] || 'the goal';
  return {
    projects: [
      {
        name: `Plan & research: ${goal}`,
        tasks: [
          { title: `Research market and constraints for: ${goal}`, role: 'Business Analyst', priority: 2 },
          { title: `Define success metrics and milestones for: ${goal}`, role: 'CEO', priority: 2 },
        ],
      },
      {
        name: `Execute: ${goal}`,
        tasks: [
          { title: `Produce the first deliverable toward: ${goal}`, role: 'Content Writer', priority: 3 },
          { title: `Build/implement the core work item for: ${goal}`, role: 'Backend Dev', priority: 3 },
          { title: `Review quality of deliverables for: ${goal}`, role: 'QA Engineer', priority: 4 },
        ],
      },
    ],
    risks: [`Timeline risk if dependencies slip on "${goal}".`, 'Credit budget may need review after the first execution cycle.'],
  };
}

function scaffold(prompt) {
  const visionMatch = prompt.match(/VISION:\s*"([^"]+)"/);
  const vision = (visionMatch?.[1] || 'the business').slice(0, 120);
  return {
    company: { name: 'HQ', mission: vision },
    departments: ['Executive', 'Engineering', 'Marketing', 'Sales', 'Customer Support'],
    agents: [
      { name: 'Ava', role: 'CEO', tier: 'executive', department: 'Executive', reportsTo: null, personality: 'Decisive, strategic, direct.' },
      { name: 'Milan', role: 'CTO', tier: 'executive', department: 'Executive', reportsTo: 'Ava', personality: 'Pragmatic systems thinker.' },
      { name: 'Riya', role: 'Marketing Manager', tier: 'business', department: 'Marketing', reportsTo: 'Ava', personality: 'Creative, data-driven.' },
      { name: 'Dev', role: 'Backend Dev', tier: 'engineering', department: 'Engineering', reportsTo: 'Milan', personality: 'Thorough, test-first.' },
      { name: 'Nova', role: 'Content Writer', tier: 'creative', department: 'Marketing', reportsTo: 'Riya', personality: 'Clear, on-brand voice.' },
      { name: 'Sam', role: 'Customer Support', tier: 'business', department: 'Customer Support', reportsTo: 'Ava', personality: 'Patient and empathetic.' },
      { name: 'Iris', role: 'Business Analyst', tier: 'research', department: 'Executive', reportsTo: 'Ava', personality: 'Skeptical, evidence-first.' },
    ],
    goals: [
      { title: `Establish market presence: ${vision}`, description: 'Build brand, content cadence, and first customer pipeline.' },
      { title: 'Ship the first product increment', description: 'Deliver a usable v1 slice customers can react to.' },
    ],
    targets: [
      { name: 'First 100 leads', metric: 'leads', target_value: 100, unit: 'leads' },
      { name: 'Publish 12 posts this month', metric: 'custom', target_value: 12, unit: 'posts' },
      { name: 'First revenue', metric: 'revenue', target_value: 10000, unit: 'NPR' },
    ],
  };
}

function chatAnswer(prompt) {
  const stateMatch = prompt.match(/SYSTEM STATE \(JSON\):\s*(\{[\s\S]*\})\s*QUESTION:/);
  const qMatch = prompt.match(/QUESTION:\s*"([^"]*)"/);
  let s = {};
  try { s = JSON.parse(stateMatch?.[1] || '{}'); } catch { /* ignore */ }
  const parts = [];
  parts.push(`Here's where the company stands${qMatch?.[1] ? ` (re: "${qMatch[1]}")` : ''}:`);
  if (s.agents) parts.push(`• Workforce: ${s.agents.total} agents — ${s.agents.running} running, ${s.agents.idle} idle, ${s.agents.blocked} blocked.`);
  if (s.tasks) parts.push(`• Tasks: ${s.tasks.done} done, ${s.tasks.in_progress} in progress, ${s.tasks.pending} pending, ${s.tasks.failed} failed.`);
  if (s.creditsToday != null) parts.push(`• Spend today: ${s.creditsToday} credits (balance ${s.balance}).`);
  if (s.targets?.length) {
    for (const t of s.targets.slice(0, 3)) parts.push(`• Target "${t.name}": ${t.current}/${t.target} ${t.unit || ''} (${t.pct}%).`);
  }
  if (s.blocked?.length) parts.push(`• Blocked: ${s.blocked.map((b) => b.title).join('; ')} — these need attention or approval.`);
  else parts.push('• Nothing is blocked right now.');
  if (s.recent?.length) parts.push(`• Latest activity: ${s.recent.slice(0, 3).join(' → ')}.`);
  parts.push('Overall: operations are proceeding within budget; I recommend reviewing pending approvals and idle agents next.');
  return { answer: parts.join('\n') };
}

export const mockDriver = {
  slug: 'mock',
  async complete({ prompt, maxTokens = 1024 }) {
    let obj;
    if (prompt.includes('MODE: agent_actions')) obj = agentActions(prompt);
    else if (prompt.includes('MODE: goal_decomposition')) obj = goalDecomposition(prompt);
    else if (prompt.includes('MODE: onboarding_scaffold')) obj = scaffold(prompt);
    else if (prompt.includes('MODE: owner_chat')) obj = chatAnswer(prompt);
    else obj = { text: 'OK.' };
    const text = JSON.stringify(obj);
    return {
      text,
      inputTokens: est(prompt),
      outputTokens: Math.min(est(text), maxTokens),
      model: 'mock-1',
    };
  },
};
