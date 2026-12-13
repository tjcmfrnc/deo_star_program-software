function starsLbYears() {
  requireSignedIn_();
  Stars_ensureSheets_();
  var ss = SS_();
  var sh = ss.getSheetByName(CONFIG.STARS_LEDGER_SHEET || 'stars_ledger');
  if (!sh) return { ok: true, years: [new Date().getFullYear()] };

  var v = sh.getDataRange().getValues();
  if (v.length < 2) return { ok: true, years: [new Date().getFullYear()] };

  var hdr = v[0].map(String);
  var tsIdx = hdr.findIndex(function(h){ return String(h||'').trim().toLowerCase() === 'timestamp'; });
  if (tsIdx < 0) return { ok: true, years: [new Date().getFullYear()] };

  var years = new Set();
  for (var r = 1; r < v.length; r++) {
    var cell = v[r][tsIdx];
    var d = (cell instanceof Date) ? cell : new Date(cell);
    if (!isNaN(+d)) years.add(d.getFullYear());
  }
  return { ok: true, years: Array.from(years).sort(function(a,b){ return b-a; }) };
}


/** Distinct ActivityLabel values with Approved entries in the given year. */
function starsLbActivities({ year } = {}) {
  requireSignedIn_();
  Stars_ensureSheets_();
  const y = Number(year) || (new Date()).getFullYear();
  const start = new Date(y, 0, 1, 0, 0, 0);
  const end   = new Date(y + 1, 0, 1, 0, 0, 0);

  const rows = _ledgerRows_();

  const set = new Set();
  rows.forEach(r => {
    if (String(r.status||'').toLowerCase() !== 'approved') return;
    const d = new Date(r.timestamp);
    if (!(d >= start && d < end)) return;
    if (String(r.activityCode||'').toUpperCase() === 'REDEEM') return; // earned-only
    const label = (r.activityLabel || '').trim();
    if (label) set.add(label);
  });
  return Array.from(set).sort((a,b)=>a.localeCompare(b));
}

/** Leaderboard, earned-only, optionally filtered by ActivityLabel (exact match). */
function starsLeaderboardByActivity({ year, activityLabel } = {}) {
  requireSignedIn_();
  Stars_ensureSheets_();
  const y = Number(year) || (new Date()).getFullYear();
  const wantLabel = String(activityLabel || '').trim().toLowerCase();

  const start = new Date(y, 0, 1, 0, 0, 0);
  const end   = new Date(y + 1, 0, 1, 0, 0, 0);

  const rows = _ledgerRows_();

  const by = {}; // email → { email, name, earned, entries }

  for (const r of rows) {
    if (String(r.status||'').trim().toLowerCase() !== 'approved') continue;
    const t = new Date(r.timestamp);
    if (!(t >= start && t < end)) continue;

    if (String(r.activityCode||'').toUpperCase() === 'REDEEM') continue;
    const v = Number(r.stars||0);
    if (v <= 0) continue;

    const lbl = String(r.activityLabel||'').trim();
    if (wantLabel && lbl.toLowerCase() !== wantLabel) continue;

    const email = String(r.userEmail||'').toLowerCase();
    if (!email) continue;
    const name = r.userName || email.split('@')[0];

    if (!by[email]) by[email] = { email, name, earned:0, entries:0 };
    by[email].earned += v;
    by[email].entries += 1;
  }

  const list = StarsGroups_attachToBoard_(
    Object.values(by).sort((a,b) => b.earned - a.earned)
      .map((u, i) => ({ rank: i+1, ...u })),
    StarsGroups_publicMap_()
  );

  return { year: y, list };
}

function starsLeaderboardPerActivity({ year } = {}) {
  requireSignedIn_();
  Stars_ensureSheets_();
  const y = Number(year) || (new Date()).getFullYear();

  const start = new Date(y, 0, 1, 0, 0, 0);
  const end   = new Date(y + 1, 0, 1, 0, 0, 0);

  const rows = _ledgerRows_();

  const byAct = new Map(); // activityLabel -> Map(email -> {email,name,earned,entries})

  for (const r of rows) {
    if (String(r.status||'').trim().toLowerCase() !== 'approved') continue;
    const t = new Date(r.timestamp);
    if (!(t >= start && t < end)) continue;

    if (String(r.activityCode||'').toUpperCase() === 'REDEEM') continue;
    const v = Number(r.stars||0);
    if (v <= 0) continue;

    const activityLabel = String(r.activityLabel||'').trim() || '(Unlabeled)';
    const email = String(r.userEmail||'').toLowerCase();
    if (!email) continue;
    const name = r.userName || email.split('@')[0];

    if (!byAct.has(activityLabel)) byAct.set(activityLabel, new Map());
    const byUser = byAct.get(activityLabel);
    if (!byUser.has(email)) byUser.set(email, { email, name, earned:0, entries:0 });

    const u = byUser.get(email);
    u.earned += v;
    u.entries += 1;
  }

  const memberGroupMap = StarsGroups_publicMap_();
  const activities = Array.from(byAct.entries()).map(([activityLabel, byUser]) => {
    const list = StarsGroups_attachToBoard_(
      Array.from(byUser.values())
        .sort((a,b) => b.earned - a.earned)
        .map((u, i) => ({ rank: i+1, ...u })),
      memberGroupMap
    );

    const totalEarned = list.reduce((s,u)=>s+u.earned,0);
    return { activityLabel, totalEarned, list };
  }).sort((a,b) => b.totalEarned - a.totalEarned);

  return { year: y, activities };
}


const STARS_LEDGER_SHEET_NAME = 'stars_ledger'; 
function _starsGetLedgerSheet_() {
  const ss = SpreadsheetApp.getActive();
  const sh = ss.getSheetByName(STARS_LEDGER_SHEET_NAME);
  if (!sh) {
    throw new Error('Sheet "' + STARS_LEDGER_SHEET_NAME + '" not found.');
  }
  return sh;
}

function _starsMakeColIndexMap_(headers) {
  const map = {};
  headers.forEach((h, idx) => {
    const key = String(h || '').trim().toLowerCase();
    if (key) map[key] = idx;
  });
  return map;
}

function _starsMakeLedgerRowObject_(row, col) {
  const pick = (names) => {
    for (let i = 0; i < names.length; i++) {
      const key = names[i].toLowerCase();
      if (key in col) return row[col[key]];
    }
    return null;
  };

  const ts     = pick(['timestamp', 'date', 'created (iso)', 'created']);
  const email  = pick(['email', 'member email', 'reporter email', 'user email']);
  const name   = pick(['name', 'member name', 'display name', 'full name']);
  const code   = pick(['activitycode', 'activity code', 'type', 'code']);
  const label  = pick(['activitylabel', 'activity label', 'activity', 'reason', 'subtype']);
  const stars  = pick(['stars', 'points', 'amount', 'total stars']);
  const status = pick(['status', 'approval status', 'state']);
  const event  = pick(['event', 'event name', 'event key', 'program', 'campaign']);

  if (!email) return null;

  const sNum = Number(stars || 0);
  if (!sNum) return null; 
  const codeStr = String(code || '').trim().toUpperCase();
  if (codeStr === 'REDEEM') return null;

  const statusStr = String(status || '').trim().toLowerCase();
  if (statusStr && statusStr !== 'approved') {
    return null;
  }

  const tsDate = ts instanceof Date ? ts : (ts ? new Date(ts) : null);

  return {
    timestamp: tsDate,
    email: String(email).trim().toLowerCase(),
    name: String(name || '').trim(),
    code: codeStr,
    label: String(label || '').trim(),
    stars: sNum,
    eventKey: String(event || '').trim()
  };
}

function _buildLeaderboardFromRows_(rows, fromDateInclusive) {
  const users = {};

  rows.forEach(r => {
    if (fromDateInclusive && r.timestamp && r.timestamp < fromDateInclusive) return;

    const email = r.email;
    if (!email) return;

    let u = users[email];
    if (!u) {
      u = users[email] = {
        email: email,
        name: r.name || email,
        totalStars: 0,
        totalEntries: 0,
        events: {}  
      };
    }

    u.totalStars += r.stars;
    u.totalEntries++;

    const evKey = r.eventKey || r.label;
    if (evKey) {
      let ev = u.events[evKey];
      if (!ev) {
        ev = u.events[evKey] = {
          key: evKey,
          name: evKey,
          entries: 0,
          stars: 0
        };
      }
      ev.entries++;
      ev.stars += r.stars;
    }
  });

  const out = [];
  Object.keys(users).forEach(email => {
    const u = users[email];
    const eventArr = Object.keys(u.events).map(k => u.events[k]);

    const totalRounded = roundStars2_(u.totalStars);

    out.push({
      email: u.email,
      name: u.name,
      earned: totalRounded,
      totalStars: totalRounded,
      entries: u.totalEntries,
      eventsJoined: eventArr.length,
      events: eventArr
    });

  });

  out.sort((a, b) => b.earned - a.earned);
  return out;
}

function starsGetLeaderboard(params) {
  params = params || {};

  const ss = SS_();
  const sh = ss.getSheetByName('stars_ledger');
  if (!sh) {
    return { ranges: { all: [] }, events: [], activities: [] };
  }

  const values = sh.getDataRange().getValues();

  if (values.length <= 1) {
    return { ranges: { all: [] }, events: [], activities: [] };
  }

  const headers = values[0];
  const rows = values.slice(1).map((r, idx) => {
    const obj = mapRow_(headers, r);
    if (idx < 3) {
    }
    return obj;
  });

  const result = buildLeaderboardFromLedger_(rows);

  const overallCount =
    result &&
    result.ranges &&
    Array.isArray(result.ranges.all)
      ? result.ranges.all.length
      : 0;

  const eventsCount =
    Array.isArray(result.events) ? result.events.length : 0;

  const activitiesCount =
    Array.isArray(result.activities) ? result.activities.length : 0;

  return result;
}

function mapRow_(headers, row) {
  const o = {};
  headers.forEach((h, i) => {
    const key = String(h || '').trim();
    if (key) o[key] = row[i];
  });
  return o;
}

function buildLeaderboardFromLedger_(rows) {
  const entries = _leaderboardApprovedEntries_(rows);
  const ranges = _leaderboardRangeDefs_(new Date());

  const allBoard = _decorateLeaderboardBoard_(
    _leaderboardBoardFromEntries_(entries),
    null
  );

  const weekBoard = _decorateLeaderboardBoard_(
    _leaderboardBoardFromEntries_(_leaderboardEntriesInRange_(entries, ranges.week.start, ranges.week.end)),
    _leaderboardBoardFromEntries_(_leaderboardEntriesInRange_(entries, ranges.week.prevStart, ranges.week.start))
  );

  const monthBoard = _decorateLeaderboardBoard_(
    _leaderboardBoardFromEntries_(_leaderboardEntriesInRange_(entries, ranges.month.start, ranges.month.end)),
    _leaderboardBoardFromEntries_(_leaderboardEntriesInRange_(entries, ranges.month.prevStart, ranges.month.start))
  );

  const yearBoard = _decorateLeaderboardBoard_(
    _leaderboardBoardFromEntries_(_leaderboardEntriesInRange_(entries, ranges.year.start, ranges.year.end)),
    _leaderboardBoardFromEntries_(_leaderboardEntriesInRange_(entries, ranges.year.prevStart, ranges.year.start))
  );

  const weekKey = Utilities.formatDate(ranges.week.start, STARS_TZ, 'yyyy-MM-dd');
  const activeProfileImages = ProfileAvatar_activeImageMap_(weekBoard.slice(0, 3), weekKey);
  const memberGroupMap = StarsGroups_publicMap_();

  ProfileAvatar_attachToBoard_(allBoard, activeProfileImages);
  ProfileAvatar_attachToBoard_(weekBoard, activeProfileImages);
  ProfileAvatar_attachToBoard_(monthBoard, activeProfileImages);
  ProfileAvatar_attachToBoard_(yearBoard, activeProfileImages);
  StarsGroups_attachToBoard_(allBoard, memberGroupMap);
  StarsGroups_attachToBoard_(weekBoard, memberGroupMap);
  StarsGroups_attachToBoard_(monthBoard, memberGroupMap);
  StarsGroups_attachToBoard_(yearBoard, memberGroupMap);

  return {
    ranges: {
      all: allBoard,
      allTime: allBoard,
      lifetime: allBoard,
      week: weekBoard,
      thisWeek: weekBoard,
      '7d': weekBoard,
      month: monthBoard,
      thisMonth: monthBoard,
      '30d': monthBoard,
      year: yearBoard,
      thisYear: yearBoard,
      ytd: yearBoard
    },
    rangeMeta: {
      week: _leaderboardRangeMeta_(ranges.week),
      month: _leaderboardRangeMeta_(ranges.month),
      year: _leaderboardRangeMeta_(ranges.year)
    },
    insights: _leaderboardGlobalInsights_(allBoard, weekBoard, monthBoard),
    events: _leaderboardEventsFromEntries_(entries, activeProfileImages, memberGroupMap),
    activities: _leaderboardActivitiesFromEntries_(entries, activeProfileImages, memberGroupMap)
  };
}

function _leaderboardApprovedEntries_(rows) {
  return (rows || []).map(function (r) {
    const status = String(r.status || r.Status || '').trim().toLowerCase();
    if (status !== 'approved') return null;

    const email = String(r.userEmail || r.UserEmail || '').trim().toLowerCase();
    if (!email) return null;

    const code = String(r.activityCode || r.ActivityCode || '').trim().toUpperCase();
    if (code === 'REDEEM') return null;

    const stars = roundStars2_(r.stars || r.Stars || 0);
    if (!isFinite(stars) || stars <= 0) return null;

    const timestamp =
      _leaderboardDate_(r.approvedAt || r.ApprovedAt) ||
      _leaderboardDate_(r.timestamp || r.Timestamp);
    const activityLabel = String(r.activityLabel || r.ActivityLabel || code || 'Activity').trim();
    const reference = String(r.reference || r.Reference || '').trim();

    return {
      timestamp,
      email,
      name: String(r.userName || r.UserName || '').trim() || email,
      code,
      stars,
      activityLabel,
      reference,
      eventKey: reference || activityLabel || code
    };
  }).filter(Boolean);
}

function _leaderboardDate_(raw) {
  if (!raw) return null;
  const d = raw instanceof Date ? raw : new Date(raw);
  return isNaN(+d) ? null : d;
}

function _leaderboardRangeDefs_(now) {
  const end = new Date(now || Date.now());
  const today = new Date(end.getFullYear(), end.getMonth(), end.getDate());

  const weekStart = new Date(today);
  weekStart.setDate(today.getDate() - ((today.getDay() + 6) % 7)); // Monday start.

  const prevWeekStart = new Date(weekStart);
  prevWeekStart.setDate(weekStart.getDate() - 7);

  const monthStart = new Date(end.getFullYear(), end.getMonth(), 1);
  const prevMonthStart = new Date(end.getFullYear(), end.getMonth() - 1, 1);

  const yearStart = new Date(end.getFullYear(), 0, 1);
  const prevYearStart = new Date(end.getFullYear() - 1, 0, 1);

  return {
    week: { start: weekStart, prevStart: prevWeekStart, end },
    month: { start: monthStart, prevStart: prevMonthStart, end },
    year: { start: yearStart, prevStart: prevYearStart, end }
  };
}

function _leaderboardRangeMeta_(range) {
  return {
    start: Stars_toIso_(range.start),
    prevStart: Stars_toIso_(range.prevStart),
    end: Stars_toIso_(range.end)
  };
}

function _leaderboardEntriesInRange_(entries, start, end) {
  return (entries || []).filter(function (e) {
    if (!e.timestamp) return false;
    if (start && e.timestamp < start) return false;
    if (end && e.timestamp >= end) return false;
    return true;
  });
}

function _leaderboardBoardFromEntries_(entries) {
  const members = {};

  (entries || []).forEach(function (e) {
    let m = members[e.email];
    if (!m) {
      m = members[e.email] = {
        email: e.email,
        name: e.name || e.email,
        earned: 0,
        entries: 0,
        scoreReachedAt: null,
        events: {},
        activities: {}
      };
    }

    m.earned += e.stars;
    m.entries += 1;
    const earnedAt = _leaderboardDate_(e.timestamp);
    if (earnedAt && (!m.scoreReachedAt || earnedAt > m.scoreReachedAt)) {
      m.scoreReachedAt = earnedAt;
    }
    if (e.eventKey) m.events[e.eventKey] = true;
    if (e.code) m.activities[e.code] = true;
  });

  return Object.values(members)
    .map(function (m) {
      m.earned = roundStars2_(m.earned);
      return m;
    })
    .sort(function (a, b) {
      const scoreDifference = b.earned - a.earned;
      if (scoreDifference) return scoreDifference;

      const aReachedAt = a.scoreReachedAt ? +a.scoreReachedAt : Number.POSITIVE_INFINITY;
      const bReachedAt = b.scoreReachedAt ? +b.scoreReachedAt : Number.POSITIVE_INFINITY;
      if (aReachedAt !== bReachedAt) return aReachedAt - bReachedAt;

      return String(a.name || '').localeCompare(String(b.name || '')) ||
        String(a.email || '').localeCompare(String(b.email || ''));
    })
    .map(function (m, idx) {
      const earned = m.earned;
      return {
        rank: idx + 1,
        name: m.name,
        email: m.email,
        earned,
        totalStars: earned,
        scoreReachedAt: m.scoreReachedAt ? Stars_toIso_(m.scoreReachedAt) : '',
        entries: m.entries,
        eventsJoined: Object.keys(m.events).length,
        activitiesJoined: Object.keys(m.activities).length,
        avgStarsPerEntry: m.entries ? roundStars2_(earned / m.entries) : 0
      };
    });
}

function _decorateLeaderboardBoard_(board, previousBoard) {
  const rows = Array.isArray(board) ? board : [];
  const total = rows.length;
  const previous = {};

  (previousBoard || []).forEach(function (u) {
    previous[String(u.email || '').toLowerCase()] = {
      rank: Number(u.rank || 0),
      earned: roundStars2_(u.earned || u.totalStars || 0)
    };
  });

  return rows.map(function (u, idx) {
    const rank = idx + 1;
    const earned = roundStars2_(u.earned || u.totalStars || 0);
    const ahead = idx > 0 ? rows[idx - 1] : null;
    const behind = idx + 1 < rows.length ? rows[idx + 1] : null;
    const prev = previous[String(u.email || '').toLowerCase()] || null;
    const percentile = total ? Math.max(1, Math.ceil((rank / total) * 100)) : 100;
    const rankDelta = prev && prev.rank ? (prev.rank - rank) : null;
    const earnedDelta = prev ? roundStars2_(earned - prev.earned) : null;
    const starsToNext = ahead ? Math.max(0, roundStars2_((ahead.earned || ahead.totalStars || 0) - earned)) : 0;
    const leadOverNext = behind ? Math.max(0, roundStars2_(earned - (behind.earned || behind.totalStars || 0))) : 0;
    const bragTags = [];

    if (rank === 1) bragTags.push('Top spot');
    else if (rank <= 3) bragTags.push('Podium');
    if (total >= 10 && percentile <= 10) bragTags.push('Top 10%');
    if (rankDelta != null && rankDelta > 0) bragTags.push('Rising +' + rankDelta);
    if (u.entries >= 5) bragTags.push('Consistent');

    return Object.assign({}, u, {
      rank,
      earned,
      totalStars: earned,
      percentile,
      previousRank: prev ? prev.rank : null,
      previousEarned: prev ? prev.earned : null,
      rankDelta,
      earnedDelta,
      starsToNext,
      nextRankName: ahead ? String(ahead.name || ahead.email || '') : '',
      leadOverNext,
      challengerName: behind ? String(behind.name || behind.email || '') : '',
      bragTags
    });
  });
}

function _leaderboardGlobalInsights_(allBoard, weekBoard, monthBoard) {
  const rising = (weekBoard || [])
    .filter(function (u) { return Number(u.rankDelta || 0) > 0; })
    .sort(function (a, b) {
      return (b.rankDelta || 0) - (a.rankDelta || 0) || (b.earned || 0) - (a.earned || 0);
    })
    .slice(0, 3)
    .map(function (u) {
      return {
        rank: u.rank,
        name: u.name,
        email: u.email,
        earned: u.earned,
        rankDelta: u.rankDelta,
        group: u.group || null
      };
    });

  return {
    totalMembers: (allBoard || []).length,
    activeThisWeek: (weekBoard || []).length,
    activeThisMonth: (monthBoard || []).length,
    topOverall: (allBoard || [])[0] || null,
    topThisWeek: (weekBoard || [])[0] || null,
    topThisMonth: (monthBoard || [])[0] || null,
    risingThisWeek: rising
  };
}

function _leaderboardEventsFromEntries_(entries, imageMap, groupMap) {
  const events = {};

  (entries || []).forEach(function (e) {
    if (String(e.code || '').indexOf('EV_') !== 0) return;

    const eventKey = e.reference || e.code;
    const eventLabel = e.reference
      ? (e.activityLabel || 'Event') + ' ' + e.reference
      : (e.activityLabel || e.code);

    let ev = events[eventKey];
    if (!ev) {
      ev = events[eventKey] = {
        eventKey,
        label: eventLabel,
        totalEntries: 0,
        entries: []
      };
    }
    ev.totalEntries += 1;
    ev.entries.push(e);
  });

  return Object.values(events)
    .map(function (ev) {
      return {
        key: ev.eventKey,
        label: ev.label,
        totalEntries: ev.totalEntries,
        leaderboard: StarsGroups_attachToBoard_(
          ProfileAvatar_attachToBoard_(
            _decorateLeaderboardBoard_(_leaderboardBoardFromEntries_(ev.entries), null),
            imageMap || {}
          ),
          groupMap || {}
        )
      };
    })
    .sort(function (a, b) {
      return b.totalEntries - a.totalEntries || String(a.label || '').localeCompare(String(b.label || ''));
    });
}

function _leaderboardActivitiesFromEntries_(entries, imageMap, groupMap) {
  const activities = {};

  (entries || []).forEach(function (e) {
    if (!e.code) return;

    let act = activities[e.code];
    if (!act) {
      act = activities[e.code] = {
        code: e.code,
        label: e.activityLabel || e.code,
        entries: []
      };
    }
    act.entries.push(e);
  });

  return Object.values(activities)
    .map(function (act) {
      return {
        code: act.code,
        label: act.label,
        leaderboard: StarsGroups_attachToBoard_(
          ProfileAvatar_attachToBoard_(
            _decorateLeaderboardBoard_(_leaderboardBoardFromEntries_(act.entries), null),
            imageMap || {}
          ),
          groupMap || {}
        )
      };
    })
    .sort(function (a, b) {
      return String(a.label || '').localeCompare(String(b.label || ''));
    });
}
