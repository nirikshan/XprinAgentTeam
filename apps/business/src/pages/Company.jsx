import React from 'react';
import { api } from '../api.js';
import { useAsync } from '../ui.jsx';
import MonitorTab from '../tabs/Monitor.jsx';
import AgentsTab from '../tabs/Agents.jsx';
import GoalsTab from '../tabs/Goals.jsx';
import TargetsTab from '../tabs/Targets.jsx';
import TasksTab from '../tabs/Tasks.jsx';
import ChatTab from '../tabs/Chat.jsx';
import ResourcesTab from '../tabs/Resources.jsx';
import ConnectionsTab from '../tabs/Connections.jsx';
import ApprovalsTab from '../tabs/Approvals.jsx';
import CreditsTab from '../tabs/Credits.jsx';

const TABS = [
  ['monitor', 'Monitor Operations', MonitorTab],
  ['agents', 'Agents', AgentsTab],
  ['goals', 'Goals', GoalsTab],
  ['targets', 'Targets', TargetsTab],
  ['tasks', 'Tasks', TasksTab],
  ['chat', 'Owner Chat', ChatTab],
  ['resources', 'Resources', ResourcesTab],
  ['connections', 'Connections', ConnectionsTab],
  ['approvals', 'Approvals', ApprovalsTab],
  ['credits', 'Credits', CreditsTab],
];

export default function CompanyPage({ businessId, companyId, tab }) {
  const companies = useAsync(() => api('GET', `/api/businesses/${businessId}/companies`), [businessId]);
  const company = companies.data?.find((c) => c.id === companyId);
  const Active = (TABS.find(([slug]) => slug === tab) || TABS[0])[2];

  const setStatus = async (status) => {
    await api('PATCH', `/api/businesses/${businessId}/companies/${companyId}`, { status });
    companies.reload();
  };

  return (
    <div>
      <div className="row">
        <h1>{company?.name || 'Company'}</h1>
        <span className={`badge ${company?.status || ''}`}>{company?.status}</span>
        <div className="spacer" />
        {company?.status === 'running'
          ? <button className="danger small" onClick={() => setStatus('paused')}>⏸ Pause company (kill switch)</button>
          : company && <button className="small" onClick={() => setStatus('running')}>▶ Resume operations</button>}
      </div>
      {company?.mission && <p className="muted">{company.mission}</p>}
      <div className="tabs">
        {TABS.map(([slug, label]) => (
          <a key={slug} className={`tab ${slug === tab ? 'active' : ''}`} href={`#/company/${companyId}/${slug}`}>{label}</a>
        ))}
      </div>
      <Active businessId={businessId} companyId={companyId} company={company} />
    </div>
  );
}
