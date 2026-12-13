function Stars_dateFromYMD_(s) {
  if (!s) return null;
  var m = String(s).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function Stars_isWeekendDate_(d) {
  if (!(d instanceof Date) || isNaN(d)) return false;
  var day = d.getDay(); // 0 = Sun, 6 = Sat
  return day === 0 || day === 6;
}

// Given "yyyy-MM-dd"
function Stars_isWeekend_(dateStr) {
  var d = Stars_dateFromYMD_(dateStr);
  return d ? Stars_isWeekendDate_(d) : false;
}

// Get today's date in script timezone, as "yyyy-MM-dd"
function Stars_today_() {
  const tz = Session.getScriptTimeZone() || 'Asia/Manila';
  const now = new Date();
  const dateOnly = Utilities.formatDate(now, tz, 'yyyy-MM-dd');
  return { now, dateOnly };
}

// Diff in days between two date-like values (d2 - d1),
// tolerant to ISO strings or Date objects.
// only care about the calendar date (yyyy-MM-dd).
function Stars_diffDays_(d1Raw, d2Raw) {
  if (!d1Raw || !d2Raw) return NaN;

  const s1 = String(d1Raw).slice(0, 10); // "2025-11-28" from ISO or plain
  const s2 = String(d2Raw).slice(0, 10);

  const d1 = new Date(s1 + 'T00:00:00');
  const d2 = new Date(s2 + 'T00:00:00');

  if (isNaN(d1.getTime()) || isNaN(d2.getTime())) return NaN;

  const ms = d2.getTime() - d1.getTime();
  return Math.round(ms / (1000 * 60 * 60 * 24));
}

function Stars_ensureStreaksSheet_() {
  const ss = SS_(); 
  let sh = ss.getSheetByName(STARS_STREAKS_SHEET_NAME);
  if (!sh) {
    sh = ss.insertSheet(STARS_STREAKS_SHEET_NAME);
    sh.appendRow(STARS_STREAKS_HEADERS);
    return sh;
  }

  const maxCols = STARS_STREAKS_HEADERS.length;
  const headerRange = sh.getRange(1, 1, 1, maxCols);
  const headerVals = headerRange.getValues()[0];

  let changed = false;
  STARS_STREAKS_HEADERS.forEach((h, i) => {
    if (headerVals[i] !== h) {
      headerVals[i] = h;
      changed = true;
    }
  });
  if (changed) headerRange.setValues([headerVals]);

  return sh;
}

function Stars_getStreakRecord_(email) {
  const sh = Stars_ensureStreaksSheet_();
  const lastRow = sh.getLastRow();
  const width   = STARS_STREAKS_HEADERS.length;

  if (lastRow < 2) {
    return { sheet: sh, rowIndex: null, record: null };
  }

  const data = sh.getRange(2, 1, lastRow - 1, width).getValues();
  const normEmail = String(email || '').trim().toLowerCase();

  for (let i = 0; i < data.length; i++) {
    const row = data[i];
    const rowEmail = String(row[0] || '').trim().toLowerCase();
    if (rowEmail === normEmail) {
      const record = {
        userEmail: row[0] || '',
        userName: row[1] || '',
        lastCheckDate: row[2] || '',
        currentStreak: Number(row[3] || 0),
        longestStreak: Number(row[4] || 0),
        updatedAt: row[5] || ''
      };
      return { sheet: sh, rowIndex: i + 2, record: record };
    }
  }

  return { sheet: sh, rowIndex: null, record: null };
}

function Stars_updateStreakRecordForToday_(viewer, todayStr) {
  const email = String(viewer.email || '').trim();
  const name  = viewer.name || viewer.email || '';

  const { sheet, rowIndex, record } = Stars_getStreakRecord_(email);

  let prevDateStr = '';
  if (record && record.lastCheckDate) {
    const raw = record.lastCheckDate;

    if (raw instanceof Date) {
      const tz = Session.getScriptTimeZone() || 'Asia/Manila';
      prevDateStr = Utilities.formatDate(raw, tz, 'yyyy-MM-dd');
    } else {
      const s = String(raw || '');
      prevDateStr = s.length >= 10 ? s.slice(0, 10) : s;
    }
  }

  // --- 1) If already checked in today → NO new streak, NO new stars ---
  if (prevDateStr === todayStr) {
    const current = record ? Number(record.currentStreak || 0) : 0;
    const longest = record ? Number(record.longestStreak || 0) : 0;
    return {
      alreadyChecked: true,
      currentStreak: current,
      longestStreak: longest,
      lastCheckDate: todayStr
    };
  }

  // --- 2) Compute streak from the next date whose login rule is open ---
  let current = 1;
  let longest = 1;

  if (prevDateStr) {
    const expectedNext = Stars_nextBusinessDateStr_(prevDateStr);

    if (expectedNext === todayStr) {
      current = (record && record.currentStreak ? Number(record.currentStreak) : 0) + 1;
      longest = Math.max(current, record ? Number(record.longestStreak || 0) : 0);
    } else {
      current = 1;
      longest = Math.max(1, record ? Number(record.longestStreak || 0) : 0);
    }
  }

  const now = new Date();
  const rowValues = [
    email,
    name,
    todayStr,  // always stored as yyyy-MM-dd
    current,
    longest,
    now
  ];

  if (rowIndex) {
    sheet.getRange(rowIndex, 1, 1, rowValues.length).setValues([rowValues]);
  } else {
    sheet.appendRow(rowValues);
  }

  return {
    alreadyChecked: false,
    currentStreak: current,
    longestStreak: longest,
    lastCheckDate: todayStr
  };
}

function starsGetDailyStatus() {
  if (typeof Stars_ensureSheets_ === 'function') {
    Stars_ensureSheets_();
  }

  const viewer = getViewer_();
  if (!viewer || !viewer.email) {
    throw new Error('Cannot determine current user.');
  }

  const { dateOnly } = Stars_today_(); // { now, dateOnly: 'yyyy-MM-dd' }
  const calendarDay = Stars_resolveCalendarDate_(dateOnly);
  const isWeekend = !!calendarDay.weekend;
  const isNonWorkingDay = !!calendarDay.nonWorkingDay;
  const lookup = Stars_getStreakRecord_(viewer.email) || {};
  const record = lookup.record || null;

  let checkedToday   = false;
  let currentStreak  = 0;
  let longestStreak  = 0;
  let lastCheckDate  = null;

  if (record) {
    let raw = record.lastCheckDate;
    let normalized = '';

    if (raw instanceof Date) {
      const tz = Session.getScriptTimeZone() || 'Asia/Manila';
      normalized = Utilities.formatDate(raw, tz, 'yyyy-MM-dd');
    } else {
      const s = String(raw || '');
      normalized = s.length >= 10 ? s.slice(0, 10) : s;
    }

    lastCheckDate  = normalized || null;
    currentStreak  = Number(record.currentStreak || 0);
    longestStreak  = Number(record.longestStreak || 0);

    // Has already checked in today?
    checkedToday   = (normalized === dateOnly);
  }

  const result = {
    ok: true,
    today: dateOnly,
    weekend: isWeekend,
    holiday: !!calendarDay.holiday,
    companyClosure: !!calendarDay.companyClosure,
    operationDay: !!calendarDay.operationDay,
    dailyLoginRule: calendarDay.dailyLoginRule,
    streakProtected: !!calendarDay.streakProtected,
    calendarDay: calendarDay,
    nonWorkingDay: isNonWorkingDay,
    checkedToday: checkedToday,
    canCheckIn: !!calendarDay.dailyLoginOpen && !checkedToday,
    currentStreak: currentStreak,
    longestStreak: longestStreak,
    lastCheckDate: lastCheckDate
  };

  return result;
}

function starsDailyCheckIn() {
  Stars_ensureSheets_ && Stars_ensureSheets_();
  const viewer = getViewer_();
  if (!viewer || !viewer.email) {
    throw new Error('Cannot determine current user.');
  }

  const { dateOnly } = Stars_today_();  // "yyyy-MM-dd"
  const calendarDay = Stars_resolveCalendarDate_(dateOnly);

  if (!calendarDay.dailyLoginOpen) {
    // Just return current streak info without mutating anything
    const streakInfo = Stars_getStreakRecord_(viewer.email) || {};
    const rec = streakInfo.record || null;

    const streak = {
      alreadyChecked: false,
      currentStreak: rec ? Number(rec.currentStreak || 0) : 0,
      longestStreak: rec ? Number(rec.longestStreak || 0) : 0,
      lastCheckDate: rec ? (rec.lastCheckDate || null) : null
    };

    const result = {
      ok: true,
      // weekend: true,
      alreadyCheckedIn: false,
      weekend: !!calendarDay.weekend,
      holiday: !!calendarDay.holiday,
      companyClosure: !!calendarDay.companyClosure,
      operationDay: !!calendarDay.operationDay,
      dailyLoginRule: calendarDay.dailyLoginRule,
      streakProtected: !!calendarDay.streakProtected,
      calendarDay: calendarDay,
      nonWorkingDay: true,
      message: calendarDay.name + ': daily check-in is paused and your streak is protected.',
      streak: streak
    };

    return result;
  }

  const streak = Stars_updateStreakRecordForToday_(viewer, dateOnly);

  if (streak.alreadyChecked) {
    const result = {
      ok: true,
      alreadyCheckedIn: true,
      message: 'You have already checked in today.',
      streak: streak
    };
    return result;
  }

  const payload = {
    activityCode: 'DAILY',
    subtype: 'Daily Check-in',
    reference: dateOnly,
    proofURL: ''
  };

  const entry = starsSubmitClaim(payload); 

  const result = {
    ok: true,
    alreadyCheckedIn: false,
    message: 'Daily check-in recorded.',
    streak: streak,
    entry: entry
  };
  return result;
}
