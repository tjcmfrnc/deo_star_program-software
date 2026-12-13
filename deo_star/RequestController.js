// ===== Controller: queues + stars =====
function doGet() {
  const t = HtmlService.createTemplateFromFile('merged');
  t.APP_TITLE = 'XS-DEO STARS';
  t.QUEUE_OPTIONS = getQueueOptions_();
  t.FIREBASE_CLIENT_CONFIG_JSON = JSON.stringify(authGetClientConfig());
  return t.evaluate().setTitle('XS-DEO STARS');
}

function getQueueOptions_() {
  return [
    CONFIG.QUEUES.ALL_OPEN,
    CONFIG.QUEUES.ASSIGNED_TO_ME,
    CONFIG.QUEUES.UNASSIGNED,
    CONFIG.QUEUES.RESOLVED_REOPENED
  ];
}

const STARS_TZ = Session.getScriptTimeZone() || 'Asia/Manila';
const STARS_ISO_FMT = "yyyy-MM-dd'T'HH:mm:ssXXX"; // same as your _adminLedgerRows_


function Stars_toIso_(v) {
  if (!v) return '';
  const d = (v instanceof Date) ? v : new Date(v);
  if (isNaN(+d)) return '';
  return Utilities.formatDate(d, STARS_TZ, STARS_ISO_FMT);
}

function requireAdmin_() {
  if (!isAdmin_()) throw new Error('Admin only.');
}

function requireSignedIn_() {
  const viewer = getViewer_();
  if (!viewer || !viewer.email) throw new Error('Authentication required. Please sign in again.');
  return viewer;
}

var __LEDGER_ROWS_CACHE = null;
var __VIEWER_CACHE = null;
var __REQALL_CACHE = null;     // { header, idx, rows, lastRow, lastCol }
var __CLAIMMAP_CACHE = null;   // Map(key -> boolean)
var __ADMIN_LEDGER_CACHE = null; // normalized admin rows
var __LEDGER_ID_MAP = null;      // Map(id -> entry)
var __DEBUG_PERF = false; // set true only when debugging

function _dbg_() {
  if (!__DEBUG_PERF) return;
}

function _sheetSnapshot_(sheetName) {
  var ss = SS_();
  var sh = ss.getSheetByName(sheetName);
  if (!sh) return null;

  var lastRow = sh.getLastRow();
  var lastCol = sh.getLastColumn();

  if (lastRow < 1 || lastCol < 1) {
    return { sh: sh, lastRow: lastRow, lastCol: lastCol, values: [[]] };
  }

  var values = sh.getRange(1, 1, lastRow, lastCol).getValues();
  return { sh: sh, lastRow: lastRow, lastCol: lastCol, values: values };
}

function _invalidateRequestAllCache_() {
  __REQALL_CACHE = null;
  __CLAIMMAP_CACHE = null;
}

function _invalidateLedgerCache_() {
  __LEDGER_ROWS_CACHE = null;     
  __ADMIN_LEDGER_CACHE = null;
  __LEDGER_ID_MAP = null;
  __CATALOG_CONSUMED_ID_SET = null;
  __CATALOG_REDEEMED_MAP = null;
  __CATALOG_ITEMS_CACHE = null;
  __CATALOG_CLIENT_CACHE = null;
  try {
    if (typeof StarsPresence_invalidateActiveAvatarSet_ === 'function') {
      StarsPresence_invalidateActiveAvatarSet_();
    }
  } catch (_) {}
}

function Stars_redeemSnapshot_(entry, catalogMap) {
  const qty = Math.max(1, Math.floor(Number(entry.qty || 1) || 1));
  const absTotal = Math.abs(Number(entry.stars || 0) || 0);

  const code = String(entry.catalogCode || '').trim().toUpperCase();
  const cat  = (catalogMap && code) ? catalogMap[code] : null;

  let label = String(entry.subtype || '').trim();
  if (label) label = label.replace(/\s*[×x]\s*\d+\s*$/i, '').trim();
  if (!label) label = (cat && String(cat.label || '').trim()) || 'Redeem';

  let costPer = 0;

  if (absTotal > 0 && qty > 0) {
    costPer = absTotal / qty;
  } else {
    const snap = Number(entry.catalogCost || entry.CatalogCost || entry.catalogCostPer || entry.CatalogCostPer || 0) || 0;
    if (snap > 0) costPer = snap;
    else if (cat && Number(cat.cost || 0) > 0) costPer = Number(cat.cost || 0);
  }

  costPer = roundStars2_(costPer);
  const total = roundStars2_(absTotal > 0 ? absTotal : (costPer * qty));

  return { code, label, qty, costPer, total };
}


function _requestAllSnapshot_() {
  if (__REQALL_CACHE) return __REQALL_CACHE;

  var snap = _sheetSnapshot_('request_all');
  if (!snap || !snap.values || snap.values.length < 2) {
    __REQALL_CACHE = { header: [], idx: {}, rows: [], lastRow: 0, lastCol: 0 };
    return __REQALL_CACHE;
  }

  var header = snap.values[0].map(function (h) { return String(h || '').trim(); });
  var idx = {};
  header.forEach(function (h, i) {
    idx[String(h || '').trim().toLowerCase()] = i;
  });

  __REQALL_CACHE = {
    header: header,
    idx: idx,
    rows: snap.values.slice(1),
    lastRow: snap.lastRow,
    lastCol: snap.lastCol
  };

  return __REQALL_CACHE;
}


/**
 * Returns all rows from stars_ledger for this execution.
 * Under the hood still uses Stars_readLedger_(), but only once.
 */
function _ledgerRows_() {
  if (__LEDGER_ROWS_CACHE !== null) return __LEDGER_ROWS_CACHE;
  __LEDGER_ROWS_CACHE = Stars_readLedger_() || [];
  return __LEDGER_ROWS_CACHE;
}

function syncXSDEO(queueId) {
  requireAdmin_();
  const q = Number(queueId) || CONFIG.QUEUES.ALL_OPEN.id;

  const issues = JiraService_fetchQueue_(q, 50);

  if (issues.length) {
  }

  const rows = issues.map(RequestModel_toRow);

  if (rows.length) {
  }

  Repo_writeAllForQueue(q, rows);

  Repo_syncAllQueuesToMaster_();
  try { Repo_refreshClaimStatusFromLedger_(); } catch (_) {}

  const result = { synced: rows.length, queueId: q, sheet: sheetNameForQueue_(q) };
  return result;
}



function syncXSDEOAll() {
  requireAdmin_();
  const qs = getQueueOptions_().map(o => o.id);
  const summary = [];

  for (const q of qs) {
    const issues = JiraService_fetchQueue_(q, 50);
    const rows = issues.map(RequestModel_toRow);

    Repo_writeAllForQueue(q, rows);
    summary.push({ queueId: q, synced: rows.length, sheet: sheetNameForQueue_(q) });
  }

  Repo_syncAllQueuesToMaster_();
  try { Repo_refreshClaimStatusFromLedger_(); } catch (_) {}

  const result = { ok: true, results: summary };
  return result;
}


function listRequests(args) {
  requireAdmin_();
  const q = Number(args?.queueId) || CONFIG.QUEUES.ALL_OPEN.id;
  return Repo_queryPageForQueue(q, args || {});
}


function RequestAll_column_(idx) {
  idx = idx || {};
  for (let i = 1; i < arguments.length; i++) {
    const key = String(arguments[i] || '').trim().toLowerCase();
    if (key && idx[key] != null) return idx[key];
  }
  return -1;
}

function RequestAll_bool_(value) {
  if (value === true) return true;
  if (value === false || value == null || value === '') return false;
  return /^(true|1|yes|y|on)$/i.test(String(value).trim());
}

function RequestAll_normalizePerson_(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function RequestAll_emailsIn_(value) {
  return (String(value || '').match(/[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,}/ig) || [])
    .map(function (email) { return String(email).toLowerCase(); });
}

function RequestAll_partyMatchesViewer_(displayValue, emailValue, viewer) {
  const meEmail = String(viewer && viewer.email || '').trim().toLowerCase();
  if (!meEmail) return false;

  const explicitEmails = RequestAll_emailsIn_(emailValue);
  if (explicitEmails.length) return explicitEmails.indexOf(meEmail) >= 0;

  const displayEmails = RequestAll_emailsIn_(displayValue);
  if (displayEmails.length) return displayEmails.indexOf(meEmail) >= 0;

  const display = RequestAll_normalizePerson_(displayValue);
  if (!display) return false;

  const viewerName = RequestAll_normalizePerson_(viewer && viewer.name);
  if (viewerName && display === viewerName) return true;

  const localName = RequestAll_normalizePerson_(meEmail.split('@')[0].replace(/[._-]+/g, ' '));
  return !!localName && display === localName;
}

function RequestAll_isResolvedStatus_(value) {
  const status = String(value || '').trim().toLowerCase();
  return status.indexOf('resolved') >= 0 || status.indexOf('done') >= 0 || status.indexOf('closed') >= 0;
}

function RequestAll_queryForViewerSnapshot_(snapshot, viewer, args) {
  args = args || {};
  snapshot = snapshot || { idx: {}, rows: [] };

  const requestedPage = Math.max(1, Number(args.page) || 1);
  const pageSize = Math.min(
    CONFIG.PAGE_SIZE_MAX,
    Math.max(1, Number(args.pageSize) || CONFIG.PAGE_SIZE_DEFAULT)
  );
  const search = String(args.search || '').trim().toLowerCase();
  const statusWant = String(args.status || '').trim().toLowerCase();
  const idx = snapshot.idx || {};

  const columns = {
    key: RequestAll_column_(idx, 'key', 'requestkey', 'request key', 'issue key', 'jira key', 'id'),
    summary: RequestAll_column_(idx, 'summary', 'requestsummary', 'request summary', 'title', 'subject', 'description'),
    status: RequestAll_column_(idx, 'status', 'state', 'request status'),
    updated: RequestAll_column_(idx, 'updated', 'updated (iso)', 'last updated', 'modified', 'timestamp'),
    project: RequestAll_column_(idx, 'project', 'project name'),
    issueType: RequestAll_column_(idx, 'issue type', 'issuetype', 'type'),
    url: RequestAll_column_(idx, 'url', 'view url', 'viewurl', 'link'),
    assignee: RequestAll_column_(idx, 'assignee', 'assigned to'),
    assigneeEmail: RequestAll_column_(idx, 'assigneeemail', 'assignee email', 'assignee (email)'),
    reporter: RequestAll_column_(idx, 'reporter', 'reporter name', 'created by'),
    reporterEmail: RequestAll_column_(idx, 'reporteremail', 'reporter email'),
    claimStatus: RequestAll_column_(idx, 'claim status', 'claimstatus')
  };

  const valueAt = function (row, column) {
    return column >= 0 && column < row.length ? row[column] : '';
  };

  const mine = [];
  (snapshot.rows || []).forEach(function (row) {
    const assignee = valueAt(row, columns.assignee);
    const assigneeEmail = valueAt(row, columns.assigneeEmail);
    const reporter = valueAt(row, columns.reporter);
    const reporterEmail = valueAt(row, columns.reporterEmail);
    const assignedToMe = RequestAll_partyMatchesViewer_(assignee, assigneeEmail, viewer);
    const reportedByMe = RequestAll_partyMatchesViewer_(reporter, reporterEmail, viewer);
    if (!assignedToMe && !reportedByMe) return;

    const key = String(valueAt(row, columns.key) || '').trim().toUpperCase();
    if (!key) return;

    mine.push({
      key: key,
      url: String(valueAt(row, columns.url) || '').trim(),
      summary: String(valueAt(row, columns.summary) || '').trim(),
      status: String(valueAt(row, columns.status) || '').trim(),
      updated: valueAt(row, columns.updated) || '',
      project: String(valueAt(row, columns.project) || '').trim(),
      issueType: String(valueAt(row, columns.issueType) || '').trim(),
      assignee: String(assignee || '').trim(),
      reporter: String(reporter || '').trim(),
      assignedToMe: assignedToMe,
      reportedByMe: reportedByMe,
      claimStatus: RequestAll_bool_(valueAt(row, columns.claimStatus))
    });
  });

  mine.sort(function (a, b) {
    const aTime = Number(new Date(a.updated || 0)) || 0;
    const bTime = Number(new Date(b.updated || 0)) || 0;
    return (bTime - aTime) || a.key.localeCompare(b.key);
  });

  const statuses = Array.from(new Set(mine.map(function (item) {
    return item.status;
  }).filter(Boolean))).sort(function (a, b) {
    return a.localeCompare(b);
  });

  const eligibleSeen = new Set();
  const eligibleClaimRefs = mine.filter(function (item) {
    if (item.claimStatus || !RequestAll_isResolvedStatus_(item.status)) return false;
    if (eligibleSeen.has(item.key)) return false;
    eligibleSeen.add(item.key);
    return true;
  }).map(function (item) {
    return {
      key: item.key,
      summary: item.summary,
      status: item.status,
      claimStatus: false
    };
  });

  const filtered = mine.filter(function (item) {
    if (statusWant && item.status.toLowerCase() !== statusWant) return false;
    if (!search) return true;

    const haystack = [
      item.key,
      item.summary,
      item.status,
      item.project,
      item.issueType,
      item.assignee,
      item.reporter
    ].join(' ').toLowerCase();
    return haystack.indexOf(search) >= 0;
  });

  const total = filtered.length;
  const maxPage = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(requestedPage, maxPage);
  const startIdx = (page - 1) * pageSize;

  return {
    source: 'request_all',
    items: filtered.slice(startIdx, startIdx + pageSize),
    total: total,
    page: page,
    pageSize: pageSize,
    statuses: statuses,
    eligibleClaimRefs: eligibleClaimRefs
  };
}

function listRequestsAssignedToMe(args) {
  const viewer = requireSignedIn_();
  return RequestAll_queryForViewerSnapshot_(_requestAllSnapshot_(), viewer, args || {});
}


/** Build/refresh the master "requests_all" sheet */
function syncAllRequestsMaster() {
  requireAdmin_();
  return Repo_syncAllQueuesToMaster_();
}


function getMeta(args) {
  requireSignedIn_();
  const q = Number(args?.queueId) || CONFIG.QUEUES.ALL_OPEN.id;
  return Repo_metaForQueue(q);
}


function getViewer_() {
  if (__VIEWER_CACHE) return __VIEWER_CACHE;
  const authUser = (typeof Auth_getRequestUser_ === 'function') ? Auth_getRequestUser_() : null;

  if (authUser && authUser.email) {
    __VIEWER_CACHE = {
      email: String(authUser.email || '').trim().toLowerCase(),
      name: String(authUser.name || '').trim() || titleCase_(String(authUser.email || '').split('@')[0].replace(/[._-]+/g, ' ')),
      nameSource: String(authUser.nameSource || ''),
      picture: String(authUser.picture || '')
    };
    return __VIEWER_CACHE;
  }

  if (typeof Auth_isConfigured_ === 'function' && Auth_isConfigured_()) {
    throw new Error('Authentication required. Please sign in again.');
  }

  const up = PropertiesService.getUserProperties();
  const override = (up.getProperty('OVERRIDE_EMAIL') || '').trim();
  const active   = (Session.getActiveUser().getEmail() || '').trim();
  const email = String(override || active).trim().toLowerCase();

  const cache = CacheService.getUserCache();
  const ck = 'viewer_fullname';
  let name = cache.get(ck) || '';

  if (!name) {
    try {
      // Advanced service: People
      const me = People.People.get('people/me', { personFields: 'names' });
      name = (me?.names && me.names[0]?.displayName) ||
             ((me?.names && me.names[0]?.givenName && me.names[0]?.familyName)
                ? (me.names[0].givenName + ' ' + me.names[0].familyName).trim()
                : '');
      if (name) cache.put(ck, name, 86400);
    } catch (e) {
    }
  }

  if (!name) {
    name = email ? titleCase_(email.split('@')[0].replace(/[._-]+/g, ' ')) : '';
  }

  __VIEWER_CACHE = { email: email, name: name };
  return __VIEWER_CACHE;
}


function isAdmin_() {
  const me = (getViewer_().email || '').toLowerCase();
  return Admins_isAdmin_(me);
}

function setViewerEmailOverride(email) {
  PropertiesService.getUserProperties().setProperty('OVERRIDE_EMAIL', String(email||'').trim());
  return getViewer_();
}

function clearViewerEmailOverride() {
  PropertiesService.getUserProperties().deleteProperty('OVERRIDE_EMAIL');
  return getViewer_();
}



function listResolvedAssignedToMe_sheet() {
  const viewer  = getViewer_(); // you already have this helper
  const meEmail = String(viewer.email || '').toLowerCase();
  const meLocal = meEmail.split('@')[0];
  const meName  = String(viewer.name  || '').toLowerCase();
  const meParts = meName.split(/[.\s_-]+/).filter(Boolean);

  const ss = SS_();
  const sh = ss.getSheetByName('request_all');
  if (!sh) return [];

  const values = sh.getDataRange().getValues();
  if (values.length < 2) return [];

  const header = values[0].map(String);
  const idx = {};
  header.forEach((h, i) => (idx[String(h||'').trim().toLowerCase()] = i));
  const col = (...names) => {
    for (const n of names) {
      const k = String(n).toLowerCase();
      if (k in idx) return idx[k];
    }
    return -1;
  };

  const cKey       = col('key','issue key','jira key','id');
  const cSummary   = col('summary','title','subject','description');
  const cStatus    = col('status','state');
  const cUpdated   = col('updated','last updated','modified','timestamp');
  const cProject   = col('project');
  const cUrl       = col('url','link');
  const cAssignee  = col('assignee','assignee name');
  const cAssEmail  = col('assigneeemail','assignee email','assignee (email)');

  const out = [];

  for (let r = 1; r < values.length; r++) {
    const row = values[r];

    const status = (cStatus >= 0 ? String(row[cStatus]) : '').trim().toLowerCase();
    if (status !== 'resolved') continue;

    const a  = (cAssignee >= 0 ? String(row[cAssignee]) : '').toLowerCase();
    const ae = (cAssEmail >= 0 ? String(row[cAssEmail]) : '').toLowerCase();

    let mine = false;
    if (ae && meEmail && ae === meEmail) mine = true;
    else if (meEmail && a.includes(meEmail)) mine = true;
    else {
      const m = a.match(/<([^>]+)>/);
      if (m && m[1] && meEmail && m[1].toLowerCase() === meEmail) mine = true;
      else if (meLocal && a.includes(meLocal)) mine = true;
      else if (meParts.length && meParts.every(p => a.includes(p))) mine = true;
    }
    if (!mine) continue;

    out.push({
      key:     cKey     >= 0 ? String(row[cKey])     : '',
      summary: cSummary >= 0 ? String(row[cSummary]) : '',
      url:     cUrl     >= 0 ? String(row[cUrl])     : '',
      updated: cUpdated >= 0 ? row[cUpdated] : ''
    });
  }

  out.sort((a, b) => {
    const da = new Date(a.updated), db = new Date(b.updated);
    if (!isNaN(+db) && !isNaN(+da)) return db - da;
    return 0;
  });

  return out.map(({ key, summary, url }) => ({ key, summary, url }));
}
