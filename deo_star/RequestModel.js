// ===== Model: map Queue Issue <-> sheet rows =====
const RequestModelHeaders = [
  'Key','Summary','Status','Assignee','Reporter','Reporter Email',
  'Created (ISO)','Updated (ISO)','Priority','Project','Issue Type','View URL'
];


function RequestModel_fromRow(row) {
  const [key, summary, status, assignee, reporter, repEmail, created, updated, priority, project, issueType, url] = row;
  return { key, summary, status, assignee, reporter, reporterEmail: repEmail, created, updated, priority, project, issueType, url };
}

function personName_(u){
  if (!u) return '';
  const name = u.displayName || u.name || '';
  const email = u.emailAddress || '';
  return email ? `${name || email} <${email}>` : (name || email || '');
}

function stringy_(v){ return (v == null) ? '' : (typeof v === 'string' ? v : JSON.stringify(v)); }

function RequestModel_toRow(issue) {
  if (issue && issue.fields) {
    const key = issue.issueKey || issue.key || '';
    const f = issue.fields || {};
    const summary   = stringy_(f.summary);
    const status    = (f.status && (f.status.name || f.status.statusCategory?.name)) || '';
    const assignee  = personName_(f.assignee);
    const reporter  = personName_(f.reporter);
    const repEmail  = f.reporter && f.reporter.emailAddress ? String(f.reporter.emailAddress) : '';
    const created   = f.created || '';
    const updated   = f.updated || '';
    const priority  = f.priority && f.priority.name || '';
    const project   = f.project && (f.project.name || f.project.key) || '';
    const issueType = f.issuetype && f.issuetype.name || '';
    const url       = CONFIG.JIRA_BASE + '/browse/' + (key || '');
    return [key, summary, status, assignee, reporter, repEmail, created, updated, priority, project, issueType, url];
  }

  const o = issue || {};
  return [
    o.key || '',
    o.summary || '',
    o.status || '',
    o.assignee || '',
    o.reporter || '',
    o.reporterEmail || '',
    o.created || '',
    o.updated || '',
    o.priority || '',
    o.project || '',
    o.issueType || '',
    o.url || (CONFIG.JIRA_BASE + '/browse/' + (o.key || ''))
  ];
}
