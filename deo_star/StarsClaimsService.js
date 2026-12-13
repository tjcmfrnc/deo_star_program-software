function starsInit() {
  requireSignedIn_();
  Stars_ensureSheets_();
  return Stars_loadSettings_().list;
}

function starsGetSettings() {
  requireSignedIn_();
  return Stars_loadSettings_().list;
}

function starsSuggest({ activityCode, subtype, reference }) {
  requireSignedIn_();
  const { byCode } = Stars_loadSettings_();
  const a = byCode[activityCode];
  if (!a) throw new Error('Unknown activity code.');
  let stars = a.baseStars;
  if (activityCode === 'REDEEM') stars = 0;

  let auto = { eligible: false, reason: '' };
  if (a.source === 'JIRA' && reference) {
    const m = String(reference).match(/[A-Z]+-\d+/i);
    if (m) {
      const key = m[0].toUpperCase();
      const issue = Stars_findIssueAcrossQueues_(key);
      if (issue) {
        const st = (issue.status || '').toUpperCase();
        const isDone = /DONE|RESOLVED|CLOSED/.test(st);
        if (a.needsCompletion && !isDone) auto = { eligible: false, reason: `Issue ${key} status is "${issue.status}", not completed.` };
        else auto = { eligible: true, reason: `Issue ${key} found with status "${issue.status}".` };
      } else {
        auto = { eligible: false, reason: `Issue ${key} not found in synced sheets.` };
      }
    }
  }
  return { stars, auto };
}

// function starsGetCatalog() {
//   const list = Stars_loadCatalog_() || [];

//   return list.map(i => ({
//     code: String(i.code || i.id || '').trim().toUpperCase(),
//     label: String(i.label || i.name || '').trim(),
//     cost: Number(i.cost || i.stars || 0),
//     stock: (i.stock != null ? Number(i.stock || 0) : undefined),
//     enabled: !(i.enabled === false || String(i.enabled).toLowerCase() === 'false'),
//     icon: String(i.icon || ''),

//     ImageURL: String(i.ImageURL || i.imageURL || i.imageUrl || '').trim(),
//     Description: String(i.Description || i.description || '').trim(),
//     Category: String(i.Category || i.category || '').trim()
//   }));
// }

function Stars_normalizeRequiredClaimReference_(value) {
  const reference = _normalizeJiraKey_(value);
  if (!reference) {
    throw new Error('Resolved request reference is required.');
  }
  return reference;
}

function Stars_normalizeClaimReference_(activityCode, value) {
  const code = String(activityCode || '').trim().toUpperCase();
  if (code === 'DAILY' || code === 'DAILY_CHECKIN') {
    const reference = String(value || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(reference)) {
      throw new Error('Daily check-in date is required.');
    }
    return reference;
  }
  return Stars_normalizeRequiredClaimReference_(value);
}

function Stars_normalizeClaimProofUrl_(activityCode, value) {
  const code = String(activityCode || '').trim().toUpperCase();
  if (code === 'DAILY' || code === 'DAILY_CHECKIN') return '';

  const proofURL = String(value || '').trim();
  if (!/^https?:\/\/[^\s]+$/i.test(proofURL)) {
    throw new Error('A valid http/https proof link is required.');
  }
  return proofURL;
}

function RequestAll_assertEligibleClaimReference_(reference, viewer) {
  const result = RequestAll_queryForViewerSnapshot_(
    _requestAllSnapshot_(),
    viewer,
    { page: 1, pageSize: 1 }
  );
  const eligible = result.eligibleClaimRefs || [];
  const match = eligible.find(function (item) {
    return String(item.key || '').trim().toUpperCase() === reference;
  });
  if (!match) {
    throw new Error('Request ' + reference + ' is not an eligible resolved request for your account.');
  }
  return match;
}

function starsSubmitClaim(payload) {
  const code = String(payload && payload.activityCode || '')
    .trim()
    .toUpperCase();

  if (!code) {
    throw new Error('Missing activity code.');
  }

  if (code === 'REDEEM') {
    return starsRedeemItem(payload);
  }

  const reference = Stars_normalizeClaimReference_(code, payload && payload.reference);
  const proofURL = Stars_normalizeClaimProofUrl_(code, payload && payload.proofURL);

  Stars_ensureSheets_();
  const viewer = getViewer_();
  const { byCode } = Stars_loadSettings_();
  const a = byCode[code];

  if (!a) {
    throw new Error('Unknown activity code: ' + code);
  }

  const isRequestClaim = code !== 'DAILY' && code !== 'DAILY_CHECKIN';
  const claimLock = isRequestClaim ? LockService.getDocumentLock() : null;
  if (claimLock) claimLock.waitLock(30000);

  try {
    if (isRequestClaim) {
      RequestAll_assertEligibleClaimReference_(reference, viewer);
    }

    let stars  = roundStars2_(a.baseStars || 0);
    let status = a.needsApproval ? 'Pending' : 'Approved';

    const entry = {
      id: Utilities.getUuid(),
      timestamp: new Date(),
      userEmail: viewer.email,
      userName: viewer.name,

      activityCode: a.code,
      activityLabel: a.label,

      subtype: payload.subtype || '',
      stars,
      reference,
      proofURL,
      status,
      approverEmail: '',
      approvalNote: '',
      approvedAt: '',
      catalogCode: '',
      qty: 0
    };

    const id = Stars_appendLedger_(entry);
    if (entry.status === 'Approved') {
      Stars_recalcBalances_();
    }

    try {
      const ref = String(entry.reference || payload.reference || '').trim().toUpperCase();
      if (/[A-Z]+-\d+/.test(ref)) {
        Repo_recomputeClaimStatusForKey_(ref);
      }
    } catch (_) {}

    return { ok: true, id, status: entry.status };
  } finally {
    if (claimLock) claimLock.releaseLock();
  }
}


/**
 * Dedicated endpoint: handle redemption / item claim for the CURRENT user.
 * Payload may include:
 *   { activityCode?, catalogCode, qty, redeemAmount, reference, proofURL, subtype }
 */

function starsListMyLedger() {
  try {
    const viewer = getViewer_();
    const me = (viewer && viewer.email ? viewer.email : '').toLowerCase();

    const all = Stars_readLedger_();
    const arr = Array.isArray(all) ? all : (all ? [all] : []);

    const rows = arr
      .filter(e => (e.userEmail || '').toLowerCase() === me)
      .filter(e => String(e.activityCode || '').toUpperCase() !== 'REDEEM')
      .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))
     .map(e => {
       e.timestamp = Stars_toIso_(e.timestamp);
       if ('approvedAt' in e) e.approvedAt = Stars_toIso_(e.approvedAt);
       return e;
     });

    return JSON.parse(JSON.stringify(rows || []));
  } catch (err) {
    return [];
  }
}

function starsListMyLedgerPaged(args) {
  const page     = Math.max(1, Number(args?.page) || 1);
  const pageSize = Math.min(CONFIG.PAGE_SIZE_MAX, Math.max(1, Number(args?.pageSize) || 5));
  const mine = starsListMyLedger();
  const total = mine.length;
  const startIdx = (page - 1) * pageSize;
  const items = mine.slice(startIdx, startIdx + pageSize);
  console.log(items);
  return { items, total, page, pageSize };
}

function starsMyBalance() {
  Stars_recalcBalances_();
  var me = (getViewer_().email || '').toLowerCase();

  var ss = SS_();
  var sh = ss.getSheetByName(CONFIG.STARS_BALANCE_SHEET);
  if (!sh) return { email: me, name: resolveUserName_(me), earned:0, redeemed:0, available:0 };

  var last = sh.getLastRow();
  if (last < 2) return { email: me, name: resolveUserName_(me), earned:0, redeemed:0, available:0 };

  var vals = sh.getRange(2,1,last-1,5).getValues();
  var row = vals.find(function(r){ return String(r[0]||'').toLowerCase() === me; });
  if (!row) return { email: me, name: resolveUserName_(me), earned:0, redeemed:0, available:0 };

  var email = row[0];
  var name  = (row[1] && String(row[1]).trim()) || resolveUserName_(email);

  return {
    email: email,
    name:  name,
    earned:    roundStars2_(row[2]),
    redeemed:  roundStars2_(row[3]),
    available: roundStars2_(row[4])
  };

}


function Stars_profileEarningInsights_(rows, nowValue) {
  const entries = Array.isArray(rows) ? rows : [];
  const parsedNow = nowValue instanceof Date ? nowValue : new Date(nowValue || Date.now());
  const nowMs = isNaN(+parsedNow) ? Date.now() : +parsedNow;
  const dayMs = 24 * 60 * 60 * 1000;
  const recentStart = nowMs - (30 * dayMs);
  const previousStart = nowMs - (60 * dayMs);
  const statusOf = row => String(row && row.status || '').trim().toLowerCase();
  const starsOf = row => Math.max(0, Number(row && row.stars || 0));
  const isClaim = row => {
    const code = String(row && row.activityCode || '').trim().toUpperCase();
    const label = String(row && row.activityLabel || '').trim().toUpperCase();
    if (!code || code === 'REDEEM') return false;
    if (code === 'DAILY' || code === 'DAILY_CHECKIN' || label.includes('DAILY CHECK-IN')) return false;

    const subtype = String(row && row.subtype || '').toLowerCase();
    const reference = String(row && row.reference || '').trim();
    const status = statusOf(row);
    return !!reference || subtype.includes('claim') || status === 'pending' || status === 'submitted' || status === 'rejected';
  };

  const claims = entries.filter(isClaim);
  const approved = claims.filter(row => statusOf(row) === 'approved');
  const rejected = claims.filter(row => statusOf(row) === 'rejected');
  const pending = claims.filter(row => {
    const status = statusOf(row);
    return status === 'pending' || status === 'submitted';
  });
  const decidedClaims = approved.length + rejected.length;

  let approvedStarsLast30Days = 0;
  let approvedStarsPrevious30Days = 0;
  approved.forEach(row => {
    const occurredAt = new Date(row.approvedAt || row.timestamp || 0);
    const occurredMs = +occurredAt;
    if (!occurredMs || occurredMs > nowMs) return;
    if (occurredMs >= recentStart) {
      approvedStarsLast30Days += starsOf(row);
    } else if (occurredMs >= previousStart) {
      approvedStarsPrevious30Days += starsOf(row);
    }
  });

  const round2 = value => Math.round((Number(value) || 0) * 100) / 100;
  const approvedStars = approved.reduce((sum, row) => sum + starsOf(row), 0);

  return {
    totalClaims: claims.length,
    approvedClaims: approved.length,
    rejectedClaims: rejected.length,
    pendingClaims: pending.length,
    decidedClaims,
    approvalRate: decidedClaims ? Math.round((approved.length / decidedClaims) * 1000) / 10 : null,
    pendingStars: round2(pending.reduce((sum, row) => sum + starsOf(row), 0)),
    averageApprovedStars: approved.length ? round2(approvedStars / approved.length) : 0,
    approvedStarsLast30Days: round2(approvedStarsLast30Days),
    approvedStarsPrevious30Days: round2(approvedStarsPrevious30Days)
  };
}



function starsBootstrapProfile(args) {
  args = args || {};
  var myqPage     = Math.max(1, Number(args.myqPage || 1));
  var myqPageSize = Math.min(CONFIG.PAGE_SIZE_MAX, Math.max(1, Number(args.myqPageSize || 10)));

  var ledgerPage     = Math.max(1, Number(args.ledgerPage || 1));
  var ledgerPageSize = Math.max(1, Number(args.ledgerPageSize || 5));

  var identity    = apiMyIdentity();
  var whoami      = starsAdminWhoami();
  var profile     = starsMyProfile();
  var balance     = starsMyBalance();
  var myRedeemedByCatalog = _myRedeemedQtyByCatalog_(redemptions);
  var redemptions = starsListMyRedemptions();
  var myRequests  = listRequestsAssignedToMe({
    page: myqPage,
    pageSize: myqPageSize,
    search: String(args.myqSearch || '').trim(),
    status: String(args.myqStatus || '').trim()
  });
  var settings    = starsGetSettings();
  var catalog     = starsGetCatalog();
  var announcements = [];
  try {
    announcements = starsAnnouncementsListPublished({ limit: 20 });
  } catch (announcementErr) {
    console.warn('[starsBootstrapProfile] announcements unavailable:', announcementErr);
  }
  var calendar = null;
  try {
    calendar = Stars_calendarMonth_({
      year: args.calendarYear,
      month: args.calendarMonth
    });
  } catch (calendarErr) {
    console.warn('[starsBootstrapProfile] calendar unavailable:', calendarErr);
  }
  var ledgerPageObj = starsListMyLedgerPaged({
    page: ledgerPage,
    pageSize: ledgerPageSize
  });

  var build = Utilities.formatDate(
    new Date(),
    STARS_TZ,
    STARS_ISO_FMT
  );


  return {
    ok: true,
    build,
    identity,
    whoami,
    profile,
    balance,
    myRedeemedByCatalog,
    redemptions,
    ledgerPage: ledgerPageObj,
    myQueue: {
      source: 'request_all',
      statuses: Array.isArray(myRequests?.statuses) ? myRequests.statuses : [],
      eligibleClaimRefs: Array.isArray(myRequests?.eligibleClaimRefs) ? myRequests.eligibleClaimRefs : [],
      page: myRequests || { items: [], total: 0, page: 1, pageSize: myqPageSize }
    },

    catalog: Array.isArray(catalog) ? catalog : [],
    announcements: Array.isArray(announcements) ? announcements : [],
    calendar: calendar,

    stars: {
      activities: Array.isArray(settings) ? settings : [],
      catalog: Array.isArray(catalog) ? catalog : []
    }
  };
}


function starsAnalytics({ year } = {}) {
  requireSignedIn_();
  Stars_ensureSheets_();
  const y = Number(year) || (new Date()).getFullYear();
  const start = new Date(y, 0, 1, 0, 0, 0);
  const end   = new Date(y + 1, 0, 1, 0, 0, 0);

  const rows = _ledgerRows_();


  let total = 0;
  const byUser = new Map();     
  const byAct  = new Map();    
  const byMonth = new Array(12).fill(0); // 0..11

  for (const r of rows) {
    if (String(r.status||'').trim().toLowerCase() !== 'approved') continue;
    const t = new Date(r.timestamp);
    if (!(t >= start && t < end)) continue;

    if (String(r.activityCode||'').toUpperCase() === 'REDEEM') continue;

    const v = roundStars2_(r.stars);
    if (v <= 0) continue;

    total += v;

    // by user
    const email = String(r.userEmail||'').toLowerCase();
    const name  = r.userName || (email ? email.split('@')[0] : '—');
    if (!byUser.has(email)) byUser.set(email, { name, email, total:0, entries:0 });
    const u = byUser.get(email);
    u.total += v;
    u.entries += 1;

    // by activity
    const label = (r.activityLabel || '(Unlabeled)').trim();
    if (!byAct.has(label)) byAct.set(label, { label, total:0, entries:0 });
    const a = byAct.get(label);
    a.total += v;
    a.entries += 1;

    // by month
    const m = t.getMonth(); // 0..11
    byMonth[m] += v;
  }

  const participants = byUser.size;
  const avgPerUser = participants ? Math.round((total / participants) * 10) / 10 : 0;

  const monthly = byMonth.map((v, i) => ({
    month: `${y}-${String(i+1).padStart(2,'0')}`,
    total: v
  }));

  const byActivity = Array.from(byAct.values())
    .sort((a,b) => b.total - a.total)
    .slice(0, 12); // cap for clarity

  const topUsers = Array.from(byUser.values())
    .sort((a,b) => b.total - a.total)
    .slice(0, 10);

  return {
    year: y,
    totals: { totalStars: total, participants, avgPerUser },
    monthly,
    byActivity,
    topUsers
  };
}

function StarsLedger_pendingOrApprovedRefSet_() {
  try {
    const rows = _ledgerRows_(); 

    const set = new Set();
    rows.forEach(r => {
      const st = String(r.status || '').trim().toLowerCase();
      if (st !== 'pending' && st !== 'approved' && st !== 'submitted') return;

      const ref = _normalizeJiraKey_(r.reference || '');
      if (!ref) return;

      set.add(ref); 
    });

    return set;
  } catch (e) {
    return new Set();
  }
}

function RequestAll_claimStatusMap_() {
  if (__CLAIMMAP_CACHE) return __CLAIMMAP_CACHE;

  var map = new Map();
  try {
    var snap = _requestAllSnapshot_();
    var idx = snap.idx;
    var rows = snap.rows;

    var cKey = idx['key'];
    var cClaim = idx['claim status'];
    if (cKey == null || cClaim == null) {
      __CLAIMMAP_CACHE = map;
      return map;
    }

    rows.forEach(function (row) {
      var key = String(row[cKey] || '').trim().toUpperCase();
      if (!key) return;
      var v = row[cClaim];
      var b = (v === true) ||
              String(v).toLowerCase() === 'true' ||
              String(v) === '1' ||
              String(v).toLowerCase() === 'yes';
      map.set(key, !!b);
    });
  } catch (e) {}

  __CLAIMMAP_CACHE = map;
  return map;
}

function refsResolvedEligibleForClaim() {
  return listRequestsAssignedToMe({ page: 1, pageSize: 1 }).eligibleClaimRefs || [];
}

function activityClaimReferenceCandidates() {
  try { Repo_refreshClaimStatusFromLedger_(); } catch (_) {}

  const ss = SS_();
  const sh = ss.getSheetByName('request_all');
  if (!sh || sh.getLastRow() < 2) return [];

  const values = sh.getDataRange().getValues();
  const header = values[0].map(String);
  const idx = {}; header.forEach((h,i)=> idx[String(h||'').trim().toLowerCase()] = i);

  const cKey   = idx['key'];
  const cSum   = (idx['summary'] ?? idx['title'] ?? idx['subject'] ?? -1);
  const cClaim = idx['claim status'];

  const out = [];
  for (let r = 1; r < values.length; r++) {
    const key = _normalizeJiraKey_(cKey != null ? values[r][cKey] : '');
    if (!key) continue;

    const summary = cSum >= 0 ? String(values[r][cSum] || '') : '';
    const raw = (cClaim != null ? values[r][cClaim] : false);
    const claimStatus = (raw === true) || /^[\s]*(true|1|yes)[\s]*$/i.test(String(raw));

    if (!claimStatus) out.push({ key, summary, claimStatus: false });
  }

  out.sort((a,b)=> a.key.localeCompare(b.key));
  return out;
}

function _ledgerHasPendingOrApproved_(key){
  const K = _normalizeJiraKey_(key);
  if (!K) return false;
  const rows = _ledgerRows_();

  return rows.some(r =>
    _isActiveClaimStatus_(r.status) &&
    String(r.activityCode||'').toUpperCase() !== 'REDEEM' &&
    _normalizeJiraKey_(r.reference) === K
  );
}

function StarsLedger_pendingOrApprovedRefSet_ForUser_(email) {
  const want = String(email || '').trim().toLowerCase();
  const rows = _ledgerRows_();

  const set = new Set();
  rows.forEach(r => {
    if (String(r.userEmail || '').trim().toLowerCase() !== want) return;
    if (!_isActiveClaimStatus_(r.status)) return;                  
    if (String(r.activityCode || '').toUpperCase() === 'REDEEM') return;
    const key = _normalizeJiraKey_(r.reference);
    if (key) set.add(key);
  });
  return set;
}

function starsBootstrapApp(args) {
  args = args || {};
  var year = Number(args.year || 0) || (new Date()).getFullYear();
  var profileBundle = starsBootstrapProfile({
    myqPage:        args.myqPage        || 1,
    myqPageSize:    args.myqPageSize    || 5,
    ledgerPage:     args.ledgerPage     || 1,
    ledgerPageSize: args.ledgerPageSize || 5,
    myqSearch:      args.myqSearch      || '',
    myqStatus:      args.myqStatus      || ''
  });

  var lbYearsObj = starsLbYears(); // { ok: true, years: [...] }
  var analytics  = starsAnalytics({ year: year });
  var perAct     = starsLeaderboardPerActivity({ year: year }); // { year, activities: [...] }
  var actLabels  = starsLbActivities({ year: year });           // ["Training", "Ticket Handling", ...]

  var claimActivities = [];
  try {
    var allActs =
      profileBundle &&
      profileBundle.stars &&
      Array.isArray(profileBundle.stars.activities)
        ? profileBundle.stars.activities
        : [];

    claimActivities = allActs.filter(function (a) {
      var code  = String(a.code  || '').toUpperCase();
      var label = String(a.label || '').toLowerCase();

      if (code === 'DAILY') return false;
      if (label.indexOf('daily check') >= 0) return false;
      return true;
    });
  } catch (e) {
    claimActivities = [];
  }

  var claims = {
    eligibleResolved: refsResolvedEligibleForClaim(),
    referenceCandidates: activityClaimReferenceCandidates(),
    activities: claimActivities
  };

  var adminBlock = null;
  try {
    var who = profileBundle && profileBundle.whoami;
    var isAdmin = !!(who && (who.isAdmin || who.isSuper));
    if (isAdmin) {
      adminBlock = {
        // Full ledger table for moderation
        ledger:   starsAdminListAll(),
        // Full catalog (enabled + disabled + stock)
        catalog:  starsCatalogList(),
        // Roles via secure API
        admins:   listAdmins_secure(),
        // Directory sheet-backed admins (Email | Name | Enabled)
        directory: starsAdminDirectoryList()
      };
    }
  } catch (e) {
    adminBlock = null;
  }

  var build = Utilities.formatDate(
    new Date(),
    STARS_TZ,
    STARS_ISO_FMT
  );

  return {
    ok: true,
    build: build,
    year: year,

    profileBundle: profileBundle,

    leaderboard: {
      years:       Array.isArray(lbYearsObj && lbYearsObj.years) ? lbYearsObj.years : [],
      analytics:   analytics,  
      perActivity: perAct,    
      activityLabels: actLabels 
    },
    claims: claims,
    admin: adminBlock
  };
}


function api_submitClaim_secure(raw) {
  try {
    var payload = raw || {};

    var code = String(payload.activityCode || '').trim();
    if (!code) throw new Error('Missing activityCode.');

    var claimPayload = {
      activityCode: code,
      subtype: payload.subtype || '',
      reference: payload.reference || '',
      proofURL: payload.proofURL || ''
    };

    var res = starsSubmitClaim(claimPayload); 

    if (!res || res.ok === false) {
      var msg =
        (res && res.error && res.error.message) ||
        'Submit claim failed.';
      throw new Error(msg);
    }

    return {
      ok: true,
      id: res.id,
      status: res.status || 'Pending'
    };

  } catch (e) {
    return {
      ok: false,
      error: { message: e && e.message ? e.message : String(e) }
    };
  }
}

const REQUEST_ALL_SHEET = 'request_all';  
function Stars_getPendingRequestReferencesForUser_(email) {
  const ss   = SS_();
  const sh   = ss.getSheetByName(REQUEST_ALL_SHEET);
  if (!sh) return [];

  const values = sh.getDataRange().getValues();
  if (values.length < 2) return [];

  const header = values[0].map(String);
  const rows   = values.slice(1);

  const col = {
    key:          header.indexOf('RequestKey'),      
    summary:      header.indexOf('RequestSummary'), 
    status:       header.indexOf('Status'),
    reporterEmail:header.indexOf('Reporter Email'),
    claimStatus:  header.indexOf('Claim Status'),
    viewUrl:      header.indexOf('View URL')        
  };

  const emailLc = (email || '').toString().trim().toLowerCase();
  const out = [];

  rows.forEach(r => {
    const claimVal = col.claimStatus >= 0 ? r[col.claimStatus] : '';

    const claimStr = String(claimVal).trim().toLowerCase();
    const isClaimed =
      claimVal === true ||
      claimStr === 'true' ||
      claimStr === 'yes'  ||
      claimStr === '1';

    if (isClaimed) return;

    const repEmail = col.reporterEmail >= 0
      ? String(r[col.reporterEmail] || '').toLowerCase()
      : '';

    if (emailLc && repEmail && repEmail !== emailLc) {
      return;
    }

    const key     = col.key     >= 0 ? r[col.key]     : '';
    const summary = col.summary >= 0 ? r[col.summary] : '';
    const status  = col.status  >= 0 ? r[col.status]  : '';
    const url     = col.viewUrl >= 0 ? r[col.viewUrl] : '';

    out.push({
      key: key,
      summary: summary,
      status: status,
      reporterEmail: repEmail,
      claimStatus: false,   // explicit
      viewUrl: url
    });
  });

  return out;
}

const STARS_STREAKS_SHEET_NAME = 'stars_streaks';
const STARS_STREAKS_HEADERS = [
  'userEmail',
  'userName',
  'lastCheckDate',
  'currentStreak',
  'longestStreak',
  'updatedAt'
];
