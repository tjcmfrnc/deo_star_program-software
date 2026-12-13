const STARS_HOLIDAYS_SHEET_NAME = 'stars_holidays';
const STARS_HOLIDAYS_HEADERS = [
  'Date',
  'Name',
  'Enabled',
  'Type',
  'DailyLoginRule',
  'Notes',
  'UpdatedAt',
  'UpdatedBy'
];
const STARS_CALENDAR_TYPES = ['Holiday', 'Company Closure', 'Operating Day'];
const STARS_CALENDAR_LOGIN_RULES = ['Paused', 'Open'];
var __STARS_CALENDAR_OVERRIDE_CACHE = null;

function Stars_calendarHeaderMap_(headers) {
  var map = Object.create(null);
  (headers || []).forEach(function (header, index) {
    map[String(header || '').trim().toLowerCase()] = index;
  });
  return map;
}

function Stars_calendarBoolean_(value, fallback) {
  if (value === true || value === false) return value;
  if (value == null || value === '') return !!fallback;
  return ['1', 'true', 'yes', 'y', 'on', 'enabled'].includes(String(value).trim().toLowerCase());
}

function Stars_calendarDate_(value) {
  if (!value) return '';
  var tz = Session.getScriptTimeZone() || 'Asia/Manila';
  if (value instanceof Date && !isNaN(+value)) {
    return Utilities.formatDate(value, tz, 'yyyy-MM-dd');
  }

  var raw = String(value || '').trim();
  var match = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (match) {
    var parsed = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    if (
      parsed.getFullYear() === Number(match[1]) &&
      parsed.getMonth() === Number(match[2]) - 1 &&
      parsed.getDate() === Number(match[3])
    ) {
      return raw;
    }
    return '';
  }

  var date = new Date(raw);
  return isNaN(+date) ? '' : Utilities.formatDate(date, tz, 'yyyy-MM-dd');
}

function Stars_calendarType_(value, fallback) {
  var raw = String(value || '').trim().toLowerCase();
  var aliases = {
    holiday: 'Holiday',
    closure: 'Company Closure',
    'company closure': 'Company Closure',
    operating: 'Operating Day',
    'operating day': 'Operating Day',
    'special operating day': 'Operating Day'
  };
  return aliases[raw] || fallback || '';
}

function Stars_calendarLoginRule_(value, fallback) {
  var raw = String(value || '').trim().toLowerCase();
  var aliases = {
    open: 'Open',
    available: 'Open',
    required: 'Open',
    paused: 'Paused',
    protected: 'Paused',
    closed: 'Paused'
  };
  return aliases[raw] || fallback || '';
}

function Stars_calendarDefaultLoginRule_(type) {
  return type === 'Operating Day' ? 'Open' : 'Paused';
}

function Stars_calendarIso_(value) {
  if (!value) return '';
  var date = value instanceof Date ? value : new Date(value);
  if (isNaN(+date)) return '';
  return Utilities.formatDate(
    date,
    Session.getScriptTimeZone() || 'Asia/Manila',
    "yyyy-MM-dd'T'HH:mm:ssXXX"
  );
}

function Stars_ensureHolidaysSheet_() {
  var ss = SS_();
  var sheetName = (typeof CONFIG !== 'undefined' && CONFIG.STARS_HOLIDAYS_SHEET)
    ? CONFIG.STARS_HOLIDAYS_SHEET
    : STARS_HOLIDAYS_SHEET_NAME;
  var sh = ss.getSheetByName(sheetName);

  if (!sh) sh = ss.insertSheet(sheetName);

  if (sh.getLastRow() < 1 || sh.getLastColumn() < 1) {
    sh.getRange(1, 1, 1, STARS_HOLIDAYS_HEADERS.length)
      .setValues([STARS_HOLIDAYS_HEADERS])
      .setFontWeight('bold');
  } else {
    var headers = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0]
      .map(function (header) { return String(header || '').trim(); });
    var map = Stars_calendarHeaderMap_(headers);
    var missing = STARS_HOLIDAYS_HEADERS.filter(function (header) {
      return map[String(header).toLowerCase()] == null;
    });
    if (missing.length) {
      sh.getRange(1, headers.length + 1, 1, missing.length)
        .setValues([missing])
        .setFontWeight('bold');
    }
  }

  sh.setFrozenRows(1);
  try {
    var currentHeaders = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
    var currentMap = Stars_calendarHeaderMap_(currentHeaders);
    if (currentMap.date != null && sh.getMaxRows() > 1) {
      sh.getRange(2, currentMap.date + 1, sh.getMaxRows() - 1, 1).setNumberFormat('yyyy-mm-dd');
    }
  } catch (_) {}
  return sh;
}

function Stars_calendarRowToObject_(row, headers) {
  var map = Stars_calendarHeaderMap_(headers);
  var get = function (name) {
    var index = map[String(name || '').toLowerCase()];
    return index == null ? '' : row[index];
  };
  var date = Stars_calendarDate_(get('Date'));
  if (!date) return null;

  var type = Stars_calendarType_(get('Type'), 'Holiday');
  var dailyLoginRule = Stars_calendarLoginRule_(
    get('DailyLoginRule'),
    Stars_calendarDefaultLoginRule_(type)
  );
  var name = String(get('Name') || '').trim() || type;

  return {
    date: date,
    name: name,
    enabled: Stars_calendarBoolean_(get('Enabled'), false),
    type: type,
    dailyLoginRule: dailyLoginRule,
    dailyLoginOpen: dailyLoginRule === 'Open',
    streakProtected: dailyLoginRule === 'Paused',
    notes: String(get('Notes') || '').trim(),
    updatedAt: Stars_calendarIso_(get('UpdatedAt')),
    updatedBy: String(get('UpdatedBy') || '').trim()
  };
}

function Stars_calendarReadAll_() {
  var sh = Stars_ensureHolidaysSheet_();
  var lastRow = sh.getLastRow();
  var lastCol = sh.getLastColumn();
  if (lastRow < 2 || lastCol < 1) return [];

  var values = sh.getRange(1, 1, lastRow, lastCol).getValues();
  var headers = values[0];
  var byDate = Object.create(null);
  values.slice(1).forEach(function (row) {
    var item = Stars_calendarRowToObject_(row, headers);
    if (item) byDate[item.date] = item;
  });
  return Object.keys(byDate).map(function (date) { return byDate[date]; }).sort(function (a, b) {
    return a.date.localeCompare(b.date);
  });
}

function Stars_clearCalendarCache_() {
  __STARS_CALENDAR_OVERRIDE_CACHE = null;
}

function Stars_loadCalendarOverrideMap_() {
  if (__STARS_CALENDAR_OVERRIDE_CACHE) return __STARS_CALENDAR_OVERRIDE_CACHE;
  var map = Object.create(null);
  Stars_calendarReadAll_().forEach(function (item) {
    if (item.enabled) map[item.date] = item;
  });
  __STARS_CALENDAR_OVERRIDE_CACHE = map;
  return map;
}

function Stars_resolveCalendarDateWithMap_(dateStr, overrides) {
  var date = Stars_calendarDate_(dateStr);
  var parsed = Stars_dateFromYMD_(date);
  if (!date || !parsed) throw new Error('Calendar date must use yyyy-MM-dd.');

  var weekend = Stars_isWeekendDate_(parsed);
  var override = overrides && overrides[date] ? overrides[date] : null;
  var type = override
    ? Stars_calendarType_(override.type, 'Holiday')
    : (weekend ? 'Weekend' : 'Operating Day');
  var dailyLoginRule = override
    ? Stars_calendarLoginRule_(override.dailyLoginRule, Stars_calendarDefaultLoginRule_(type))
    : (weekend ? 'Paused' : 'Open');
  var dailyLoginOpen = dailyLoginRule === 'Open';
  var defaultName = type === 'Weekend' ? 'Weekend' : type;

  return {
    date: date,
    dayOfWeek: parsed.getDay(),
    weekday: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][parsed.getDay()],
    weekend: weekend,
    configured: !!override,
    type: type,
    name: override && override.name ? String(override.name) : defaultName,
    operationDay: type === 'Operating Day',
    holiday: type === 'Holiday',
    companyClosure: type === 'Company Closure',
    dailyLoginRule: dailyLoginRule,
    dailyLoginOpen: dailyLoginOpen,
    streakProtected: !dailyLoginOpen,
    nonWorkingDay: !dailyLoginOpen,
    notes: override && override.notes ? String(override.notes) : ''
  };
}

function Stars_resolveCalendarDate_(dateStr) {
  return Stars_resolveCalendarDateWithMap_(dateStr, Stars_loadCalendarOverrideMap_());
}

function Stars_calendarMonth_(args) {
  args = args || {};
  var today = Stars_today_().dateOnly;
  var todayParts = today.split('-');
  var year = Number(args.year || todayParts[0]);
  var month = Number(args.month || todayParts[1]);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new Error('Calendar year is invalid.');
  if (!Number.isInteger(month) || month < 1 || month > 12) throw new Error('Calendar month is invalid.');

  var count = new Date(year, month, 0).getDate();
  var map = Stars_loadCalendarOverrideMap_();
  var days = [];
  var pad = function (value) { return String(value).padStart(2, '0'); };
  for (var day = 1; day <= count; day++) {
    days.push(Stars_resolveCalendarDateWithMap_(year + '-' + pad(month) + '-' + pad(day), map));
  }

  return {
    ok: true,
    year: year,
    month: month,
    today: today,
    firstWeekday: days.length ? days[0].dayOfWeek : 0,
    days: days,
    summary: {
      operatingDays: days.filter(function (item) { return item.operationDay; }).length,
      holidaysAndClosures: days.filter(function (item) { return item.holiday || item.companyClosure; }).length,
      dailyLoginOpenDays: days.filter(function (item) { return item.dailyLoginOpen; }).length,
      streakProtectedDays: days.filter(function (item) { return item.streakProtected; }).length
    }
  };
}

function Stars_calendarUpsert_(payload, actorEmail) {
  var input = payload || {};
  var date = Stars_calendarDate_(input.date);
  var originalDate = Stars_calendarDate_(input.originalDate);
  var name = String(input.name || '').trim();
  var type = Stars_calendarType_(input.type, '');
  var dailyLoginRule = Stars_calendarLoginRule_(input.dailyLoginRule, '');
  var notes = String(input.notes || '').trim();

  if (!date) throw new Error('Calendar date is required.');
  if (!name) throw new Error('Calendar label is required.');
  if (name.length > 100) throw new Error('Calendar label must be 100 characters or fewer.');
  if (!STARS_CALENDAR_TYPES.includes(type)) throw new Error('Calendar date type is invalid.');
  if (!STARS_CALENDAR_LOGIN_RULES.includes(dailyLoginRule)) throw new Error('Daily login rule is invalid.');
  if (notes.length > 500) throw new Error('Calendar notes must be 500 characters or fewer.');

  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var sh = Stars_ensureHolidaysSheet_();
    var lastCol = sh.getLastColumn();
    var headers = sh.getRange(1, 1, 1, lastCol).getValues()[0];
    var map = Stars_calendarHeaderMap_(headers);
    var lastRow = sh.getLastRow();
    var rows = lastRow >= 2 ? sh.getRange(2, 1, lastRow - 1, lastCol).getValues() : [];
    var dateColumn = map.date;
    var rowIndex = -1;
    var duplicateIndex = -1;

    rows.forEach(function (row, index) {
      var rowDate = Stars_calendarDate_(row[dateColumn]);
      if (rowDate === (originalDate || date) && rowIndex < 0) rowIndex = index + 2;
      if (rowDate === date && duplicateIndex < 0) duplicateIndex = index + 2;
    });
    if (originalDate && originalDate !== date && duplicateIndex >= 2 && duplicateIndex !== rowIndex) {
      throw new Error('A calendar rule already exists for ' + date + '.');
    }
    if (rowIndex < 2 && duplicateIndex >= 2) rowIndex = duplicateIndex;
    if (rowIndex < 2) rowIndex = lastRow + 1;

    var row = rowIndex <= lastRow
      ? sh.getRange(rowIndex, 1, 1, lastCol).getValues()[0]
      : new Array(lastCol).fill('');
    var set = function (header, value) {
      var index = map[String(header || '').toLowerCase()];
      if (index == null) throw new Error('Calendar sheet missing header "' + header + '".');
      row[index] = value;
    };
    set('Date', date);
    set('Name', name);
    set('Enabled', Stars_calendarBoolean_(input.enabled, true));
    set('Type', type);
    set('DailyLoginRule', dailyLoginRule);
    set('Notes', notes);
    set('UpdatedAt', new Date());
    set('UpdatedBy', String(actorEmail || '').trim().toLowerCase() || 'system');
    sh.getRange(rowIndex, 1, 1, lastCol).setValues([row]);
    try { sh.getRange(rowIndex, map.date + 1).setNumberFormat('yyyy-mm-dd'); } catch (_) {}

    Stars_clearCalendarCache_();
    return Stars_calendarRowToObject_(row, headers);
  } finally {
    lock.releaseLock();
  }
}

function Stars_calendarDelete_(dateValue) {
  var date = Stars_calendarDate_(dateValue);
  if (!date) throw new Error('Calendar date is required.');

  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var sh = Stars_ensureHolidaysSheet_();
    var lastRow = sh.getLastRow();
    if (lastRow < 2) return false;
    var headers = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
    var dateIndex = Stars_calendarHeaderMap_(headers).date;
    var dates = sh.getRange(2, dateIndex + 1, lastRow - 1, 1).getValues();
    var found = dates.findIndex(function (row) { return Stars_calendarDate_(row[0]) === date; });
    if (found < 0) return false;
    sh.deleteRow(found + 2);
    Stars_clearCalendarCache_();
    return true;
  } finally {
    lock.releaseLock();
  }
}

function starsCalendarGetMonth(args) {
  requireSignedIn_();
  return Stars_calendarMonth_(args || {});
}

function starsCalendarAdminList() {
  requireAdmin_();
  return Stars_calendarReadAll_();
}

function starsCalendarSave(payload) {
  requireAdmin_();
  var viewer = getViewer_();
  var item = Stars_calendarUpsert_(payload || {}, viewer && viewer.email);
  return { ok: true, item: item, items: Stars_calendarReadAll_() };
}

function starsCalendarDelete(payload) {
  requireAdmin_();
  var deleted = Stars_calendarDelete_(payload && payload.date);
  return { ok: true, deleted: deleted, items: Stars_calendarReadAll_() };
}

function Stars_loadHolidaySet_() {
  var set = new Set();
  Stars_calendarReadAll_().forEach(function (item) {
    if (item.enabled && (item.type === 'Holiday' || item.type === 'Company Closure')) set.add(item.date);
  });
  return set;
}

function Stars_isHoliday_(dateStr) {
  return !!Stars_resolveCalendarDate_(dateStr).holiday;
}

function Stars_isNonWorkingDate_(dateStr) {
  return !!Stars_resolveCalendarDate_(dateStr).nonWorkingDay;
}

function Stars_isNonWorkingDateObj_(d) {
  if (!(d instanceof Date) || isNaN(+d)) return false;
  var tz = Session.getScriptTimeZone() || 'Asia/Manila';
  var ymd = Utilities.formatDate(d, tz, 'yyyy-MM-dd');
  return !!Stars_resolveCalendarDate_(ymd).streakProtected;
}

function Stars_nextBusinessDateStr_(dateStr) {
  var d = Stars_dateFromYMD_(dateStr);
  if (!d) return dateStr;

  do {
    d.setDate(d.getDate() + 1);
  } while (Stars_isNonWorkingDateObj_(d));

  var tz = Session.getScriptTimeZone() || 'Asia/Manila';
  return Utilities.formatDate(d, tz, 'yyyy-MM-dd');
}
