// ===== QUEUE REPO: per-queue sheets =====
function Repo_getSheetByQueue_(queueId) {
  const ss = SS_();
  const name = sheetNameForQueue_(queueId);
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  return sh;
}

function Stars_findById_(id){
  if (!id) return null;
  const rows = Stars_readLedger_();
  return rows.find(r => String(r.id||'').trim() === String(id).trim()) || null;
}

function _normalizeJiraKey_(s){
  const m = String(s||'').toUpperCase().match(/[A-Z]+-\d+/);
  return m ? m[0] : '';
}

function _isActiveClaimStatus_(s){
  const lc = String(s||'').trim().toLowerCase();
  return lc === 'pending' || lc === 'approved' || lc === 'submitted';
}

function Repo_writeAllForQueue(queueId, rows) {
  const sh = Repo_getSheetByQueue_(queueId);
  sh.clear();
  sh.getRange(1, 1, 1, RequestModelHeaders.length).setValues([RequestModelHeaders]).setFontWeight('bold');
  if (rows.length) sh.getRange(2, 1, rows.length, RequestModelHeaders.length).setValues(rows);
  sh.setFrozenRows(1);
  sh.autoResizeColumns(1, RequestModelHeaders.length);
}

function Repo_readAllObjectsForQueue_(queueId) {
  const sh = Repo_getSheetByQueue_(queueId);
  const last = sh.getLastRow();
  if (last < 2) return [];
  const values = sh.getRange(2, 1, last - 1, RequestModelHeaders.length).getValues();
  return values.map(RequestModel_fromRow);
}

function Repo_queryPageForQueue(queueId, args) {
  const page = Math.max(1, Number(args?.page) || 1);
  const pageSize = Math.min(CONFIG.PAGE_SIZE_MAX, Math.max(1, Number(args?.pageSize) || CONFIG.PAGE_SIZE_DEFAULT));
  const search = String(args?.search || '').trim().toLowerCase();
  const statusFilter = String(args?.status || '').trim().toLowerCase();

  let all = Repo_readAllObjectsForQueue_(queueId);

  if (search) {
    all = all.filter(o =>
      (o.key || '').toLowerCase().includes(search) ||
      (o.summary || '').toLowerCase().includes(search) ||
      (o.status || '').toLowerCase().includes(search) ||
      (o.assignee || '').toLowerCase().includes(search) ||
      (o.reporter || '').toLowerCase().includes(search) ||
      (o.reporterEmail || '').toLowerCase().includes(search) ||
      (o.project || '').toLowerCase().includes(search) ||
      (o.issueType || '').toLowerCase().includes(search)
    );
  }

  if (statusFilter) {
    all = all.filter(o => String(o.status || '').toLowerCase() === statusFilter);
  }

  const total = all.length;
  const startIdx = (page - 1) * pageSize;
  const items = all.slice(startIdx, startIdx + pageSize);
  return { items, total, page, pageSize };
}

function Repo_metaForQueue(queueId) {
  const all = Repo_readAllObjectsForQueue_(queueId);
  const byStatus = {};
  for (const o of all) {
    const k = String(o.status || 'Unknown');
    byStatus[k] = (byStatus[k] || 0) + 1;
  }
  const statuses = Object.keys(byStatus).sort();
  return { total: all.length, statuses, byStatus };
}

function Repo_listAllRequests_() {
  const ids = Object.values(CONFIG.QUEUES).map(o => o.id);
  const bag = [];
  ids.forEach(id => {
    try {
      bag.push.apply(bag, Repo_readAllObjectsForQueue_(id));
    } catch (_) {
      // ignore queues that haven't been synced yet
    }
  });

  // de-dupe by key (prefer first occurrence)
  const seen = new Set();
  const out = [];
  for (const r of bag) {
    const k = String(r.key || r.issueKey || '').toUpperCase();
    if (!k) continue;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(r);
  }
  return out;
}

const ALL_REQUESTS_SHEET = 'request_all';
function Repo_getAllRequestsSheet_() {
  const ss = SS_();
  let sh = ss.getSheetByName(ALL_REQUESTS_SHEET);
  if (!sh) {
    sh = ss.insertSheet(ALL_REQUESTS_SHEET);
    // seed headers
    sh.getRange(1, 1, 1, RequestModelHeaders.length)
      .setValues([RequestModelHeaders])
      .setFontWeight('bold');
    sh.setFrozenRows(1);
  }
  return sh;
}

function Repo_writeAllRequests_(rows) {
  const sh = Repo_getAllRequestsSheet_();
  // clear everything and rewrite header + rows
  sh.clear();
  sh.getRange(1, 1, 1, RequestModelHeaders.length)
    .setValues([RequestModelHeaders])
    .setFontWeight('bold');
  if (rows && rows.length) {
    sh.getRange(2, 1, rows.length, RequestModelHeaders.length).setValues(rows);
  }
  sh.setFrozenRows(1);
  sh.autoResizeColumns(1, RequestModelHeaders.length);
}

function Repo_syncAllQueuesToMaster_() {
  const MASTER = 'request_all';
  const sh = _getOrCreateSheet_(MASTER);

  const ensure = Repo_ensureClaimStatusColumn_(sh);
  const headersOld = ensure.headers;
  const claimColOld = ensure.index; // 0-based

  const lastRow = sh.getLastRow();
  const lastCol = sh.getLastColumn();
  const prevClaim = new Map(); // key -> boolean

  if (lastRow >= 2) {
    const oldHeaderMap = _headerIndexMap_(headersOld);
    const keyIdx = oldHeaderMap['key'];
    if (keyIdx !== undefined) {
      const body = sh.getRange(2, 1, lastRow - 1, lastCol).getValues();
      for (const row of body) {
        const key = String(row[keyIdx] || '').trim().toUpperCase();
        if (!key) continue;
        const v = row[claimColOld];
        const b = (v === true) || String(v).toLowerCase() === 'true' || String(v) === '1' || String(v).toLowerCase() === 'yes';
        prevClaim.set(key, !!b);
      }
    }
  }

  // ---- NEW: build a Set of keys that have a claim in Pending/Approved
  let claimedKeys = new Set();
  try {
    claimedKeys = StarsLedger_pendingOrApprovedRefSet_(); // Set of UPPERCASE keys
  } catch (_) {
    claimedKeys = new Set();
  }

  // ---- Build fresh rows from per-queue sheets / repo
  const queueIds = Object.values(CONFIG.QUEUES).map(o => o.id);
  const agg = [];
  queueIds.forEach(id => { 
    try { 
      agg.push(...Repo_readAllObjectsForQueue_(id)); 
    } catch (_) {} 
  });

  // ============================
  // NEW: DEDUPE BY KEY
  // ============================
  const byKey = new Map(); // KEY (uppercase) -> latest obj

  for (const obj of agg) {
    const rawKey = obj.key || obj.Key || '';
    const k = String(rawKey || '').trim().toUpperCase();
    if (!k) continue;

    // last one wins: overwrite previous data for same Key
    byKey.set(k, obj);
  }

  Logger.log('[Repo_syncAllQueuesToMaster_] agg=%s uniqueKeys=%s',
    agg.length, byKey.size);

  const dedupAgg = Array.from(byKey.values());
  // ============================

  const fieldSet = new Set(headersOld);
  ['Key','Summary','Status','Updated','Project','Issue Type','Assignee','Reporter','ReporterEmail','URL','Created','Priority']
    .forEach(h => fieldSet.add(h));
  fieldSet.add('Claim Status');

  const headersNew = headersOld.slice();
  for (const h of fieldSet) {
    if (!headersNew.some(x => x.toLowerCase() === String(h).toLowerCase())) {
      headersNew.push(h);
    }
  }

  const hMap = _headerIndexMap_(headersNew);
  const colClaim = hMap['claim status']; // 0-based
  const colKey   = hMap['key'];

  const out = [];

  for (const obj of dedupAgg) {
    const row = new Array(headersNew.length).fill('');

    function put(name, val) {
      const i = hMap[String(name).toLowerCase()];
      if (i !== undefined) row[i] = val == null ? '' : val;
    }
    put('Key',           obj.key || obj.Key || '');
    put('Summary',       obj.summary || obj.Summary || '');
    put('Status',        obj.status || obj.Status || '');
    put('Updated',       obj.updated || obj.Updated || '');
    put('Project',       obj.project || obj.Project || '');
    put('Issue Type',    obj.issueType || obj['Issue Type'] || obj.type || '');
    put('Assignee',      obj.assignee || obj.Assignee || '');
    put('Reporter',      obj.reporter || obj.Reporter || '');
    put('ReporterEmail', obj.reporterEmail || obj.ReporterEmail || obj['Reporter Email'] || '');
    put('URL',           obj.url || obj.URL || '');
    put('Created',       obj.created || obj.Created || '');
    put('Priority',      obj.priority || obj.Priority || '');

    const keyValUC = String(row[colKey] || '').trim().toUpperCase();
    const wasTrue  = prevClaim.get(keyValUC) === true;
    const hasClaim = keyValUC ? claimedKeys.has(keyValUC) : false;
    row[colClaim]  = wasTrue || hasClaim;  // boolean

    out.push(row);
  }

  sh.clearContents();
  sh.getRange(1, 1, 1, headersNew.length).setValues([headersNew]);
  if (out.length) sh.getRange(2, 1, out.length, headersNew.length).setValues(out);

  // Checkbox UI on the Claim Status column
  try {
    const colA1 = colClaim + 1;
    const rng = out.length ? sh.getRange(2, colA1, out.length, 1)
                           : sh.getRange(2, colA1, Math.max(1, sh.getMaxRows()-1), 1);
    rng.insertCheckboxes();
  } catch (_) {}

  console.log(out);

  return { ok: true, sheet: MASTER, rows: out.length, headers: headersNew };
}

function listAllRequests_() {
  const ss = SS_();
  const sh = ss.getSheetByName(ALL_REQUESTS_SHEET);
  if (sh && sh.getLastRow() >= 2) {
    const values = sh.getRange(2, 1, sh.getLastRow() - 1, RequestModelHeaders.length).getValues();
    return values.map(RequestModel_fromRow);
  }
  // Fallback: aggregate from per-queue sheets
  const ids = Object.values(CONFIG.QUEUES).map(o => o.id);
  const all = [];
  ids.forEach(id => { try { all.push(...Repo_readAllObjectsForQueue_(id)); } catch (_) {} });
  return all;
}

// ===== STARS REPO =====

function _getOrCreateSheet_(name) {
  const ss = SS_();
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  return sh;
}

function _headerIndexMap_(headers) {
  const idx = {};
  headers.forEach((h, i) => idx[String(h || '').trim().toLowerCase()] = i);
  return idx;
}

function Repo_ensureClaimStatusColumn_(sh) {
  const lastRow = sh.getLastRow();
  const lastCol = sh.getLastColumn();

  // If the sheet is empty, seed a minimal header so we can append safely.
  if (lastRow < 1 || lastCol < 1) {
    sh.getRange(1, 1, 1, 1).setValues([['Key']]);
  }

  // Read the current header row
  const headerRange = sh.getRange(1, 1, 1, sh.getLastColumn());
  const headers = headerRange.getValues()[0].map(h => String(h || '').trim());

  // Build a lower-cased header index map
  const map = _headerIndexMap_(headers); // keys are lower-case

  // Look up lower-cased name
  let colIndex = map['claim status']; // 0-based

  // If missing, append it
  if (colIndex === undefined) {
    sh.getRange(1, headers.length + 1).setValue('Claim Status');
    headers.push('Claim Status');
    colIndex = headers.length - 1;
  }

  return { headers, index: colIndex };
}

function Repo_setClaimStatusForKey_(args) {
  const key = _normalizeJiraKey_(args?.key || '');
  const val = !!args?.value;
  if (!key) throw new Error('Missing key');

  const MASTER = 'request_all';
  const sh = _getOrCreateSheet_(MASTER);
  const { headers } = Repo_ensureClaimStatusColumn_(sh);
  const map = _headerIndexMap_(headers); // lower-cased keys

  const keyIdx   = map['key'];
  const claimIdx = map['claim status'];
  if (keyIdx == null || claimIdx == null) throw new Error('Master sheet missing Key / Claim Status.');

  const lastRow = sh.getLastRow();
  if (lastRow < 2) throw new Error('No data rows.');

  const keys = sh.getRange(2, keyIdx + 1, lastRow - 1, 1).getValues()
                 .map(r => _normalizeJiraKey_(r[0]));
  const pos = keys.findIndex(v => v === key);
  if (pos < 0) throw new Error('Key not found: ' + key);

  sh.getRange(2 + pos, claimIdx + 1).setValue(val);
  return { ok: true, key, value: val };
}

function Repo_refreshClaimStatusFromLedger_() {
  const ss = SS_();
  const sh = ss.getSheetByName('request_all');
  if (!sh) return { ok:false, error:'Sheet "request_all" not found.' };

  const lastRow = sh.getLastRow(), lastCol = sh.getLastColumn();
  if (lastRow < 2 || lastCol < 1) return { ok:true, rows:0, trueCount:0 };

  const header = sh.getRange(1,1,1,lastCol).getValues()[0].map(h => String(h||'').trim());
  const hIdx = {}; header.forEach((h,i)=> hIdx[String(h).toLowerCase()] = i);

  const cKey = (hIdx['key'] ?? hIdx['issue key'] ?? hIdx['jira key'] ?? hIdx['id']);
  if (cKey == null) return { ok:false, error:'Key column not found.' };

  let cClaim = hIdx['claim status'];
  if (cClaim == null) { cClaim = header.length; sh.getRange(1, cClaim+1).setValue('Claim Status'); }

  const claimSet = StarsLedger_pendingOrApprovedRefSet_();
  const keys = sh.getRange(2, cKey+1, lastRow-1, 1).getValues().map(r => _normalizeJiraKey_(r[0]));
  const out = keys.map(k => [k && claimSet.has(k)]);
  sh.getRange(2, cClaim+1, out.length, 1).setValues(out);

  const trueCount = out.reduce((s,r)=> s + (r[0] ? 1 : 0), 0);
  return { ok:true, rows: out.length, trueCount };
}

function Repo_recomputeClaimStatusForKey_(key){
  const K = _normalizeJiraKey_(key);
  if (!K) return { ok:false, error:'Bad key' };

  const ss = SS_();
  const sh = ss.getSheetByName('request_all');
  if (!sh) return { ok:false, error:'Sheet "request_all" not found.' };

  const lastRow = sh.getLastRow(), lastCol = sh.getLastColumn();
  if (lastRow < 2 || lastCol < 1) return { ok:true, key:K, updatedRows:0, flag:false };

  const header = sh.getRange(1,1,1,lastCol).getValues()[0].map(h => String(h||'').trim());
  const hIdx = {}; header.forEach((h,i)=> hIdx[String(h).toLowerCase()] = i);

  const cKey = (hIdx['key'] ?? hIdx['issue key'] ?? hIdx['jira key'] ?? hIdx['id']);
  if (cKey == null) return { ok:false, error:'Key column not found.' };

  let cClaim = hIdx['claim status'];
  if (cClaim == null) { cClaim = header.length; sh.getRange(1, cClaim+1).setValue('Claim Status'); }

  const keyVals   = sh.getRange(2, cKey+1,   lastRow-1, 1).getValues();
  const claimVals = sh.getRange(2, cClaim+1, lastRow-1, 1).getValues();

  const flag = _ledgerHasPendingOrApproved_(K);   // ← TRUE only if active remains
  let updated = 0;
  for (let i=0;i<keyVals.length;i++){
    const k = _normalizeJiraKey_(keyVals[i][0]);
    if (k === K && claimVals[i][0] !== flag){ claimVals[i][0] = flag; updated++; }
  }
  if (updated) sh.getRange(2, cClaim+1, claimVals.length, 1).setValues(claimVals);
  return { ok:true, key:K, flag, updatedRows: updated };
}

function onEdit(e){
  try{
    const sh = e && e.range && e.range.getSheet();
    const SHEET = CONFIG.STARS_LEDGER_SHEET || 'stars_ledger';
    if (!sh || sh.getName() !== SHEET) return;

    const header = sh.getRange(1,1,1,sh.getLastColumn()).getValues()[0].map(h=>String(h||'').trim());
    const idx = {}; header.forEach((h,i)=> idx[h.toLowerCase()] = i);
    const cStatus = idx['status'], cRef = idx['reference'];
    if (cStatus == null || cRef == null) return;

    if (e.range.getRow() >= 2 && (e.range.getColumn()-1) === cStatus){
      _invalidateLedgerCache_();
      const key = _normalizeJiraKey_(sh.getRange(e.range.getRow(), cRef+1).getValue());
      if (key) Repo_recomputeClaimStatusForKey_(key);
    }
  } catch(err){ Logger.log('[onEdit] ' + (err && err.stack || err)); }
}
