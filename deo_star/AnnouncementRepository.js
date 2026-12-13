function Announcements_bool_(value, fallback) {
  if (value === true || value === false) return value;
  if (value == null || value === '') return !!fallback;
  return ['1', 'true', 'yes', 'y', 'on'].includes(String(value).trim().toLowerCase());
}

function Announcements_text_(value, maxLength) {
  var text = String(value == null ? '' : value)
    .replace(/\r\n?/g, '\n')
    .trim();
  if (maxLength && text.length > maxLength) {
    throw new Error('Text exceeds the ' + maxLength + ' character limit.');
  }
  return text;
}

function Announcements_date_(value) {
  if (!value) return null;
  if (value instanceof Date && !isNaN(+value)) return value;

  var raw = String(value || '').trim();
  if (!raw) return null;

  try {
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(raw)) {
      return Utilities.parseDate(
        raw.replace('T', ' '),
        Session.getScriptTimeZone() || 'Asia/Manila',
        'yyyy-MM-dd HH:mm'
      );
    }
  } catch (_) {}

  var parsed = new Date(raw);
  return isNaN(+parsed) ? null : parsed;
}

function Announcements_iso_(value) {
  var date = Announcements_date_(value);
  if (!date) return '';
  return Utilities.formatDate(
    date,
    Session.getScriptTimeZone() || 'Asia/Manila',
    "yyyy-MM-dd'T'HH:mm:ssXXX"
  );
}

function Announcements_localInput_(value) {
  var date = Announcements_date_(value);
  if (!date) return '';
  return Utilities.formatDate(
    date,
    Session.getScriptTimeZone() || 'Asia/Manila',
    "yyyy-MM-dd'T'HH:mm"
  );
}

function Announcements_headerMap_(headers) {
  var map = Object.create(null);
  (headers || []).forEach(function (header, index) {
    map[String(header || '').trim().toLowerCase()] = index;
  });
  return map;
}

function Announcements_seedRow_() {
  var publishedAt = new Date('2026-03-31T09:00:00+08:00');
  return [
    'release-v2-7-0',
    'Holiday-aware streak tracking',
    'Daily streaks now account for weekends and configured company holidays.',
    [
      'Added holiday calendar support to improve streak tracking accuracy.',
      'Recalibrated user daily streaks using the updated weekend and holiday logic.',
      'Applied a patch reward of +10 Stars to all active users.'
    ].join('\n'),
    'Feature',
    '2.7.0',
    publishedAt,
    'Published',
    true,
    '',
    '',
    publishedAt,
    publishedAt,
    'system',
    'system'
  ];
}

function Announcements_ensureSheet_() {
  var ss = SS_();
  var sheetName = CONFIG.STARS_ANNOUNCEMENTS_SHEET || 'stars_announcements';
  var sh = ss.getSheetByName(sheetName);
  var created = false;

  if (!sh) {
    sh = ss.insertSheet(sheetName);
    created = true;
  }

  if (sh.getLastRow() < 1 || sh.getLastColumn() < 1) {
    sh.getRange(1, 1, 1, STARS_ANNOUNCEMENT_HEADERS_.length)
      .setValues([STARS_ANNOUNCEMENT_HEADERS_])
      .setFontWeight('bold');
    created = true;
  } else {
    var headers = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0]
      .map(function (header) { return String(header || '').trim(); });
    var map = Announcements_headerMap_(headers);
    var missing = STARS_ANNOUNCEMENT_HEADERS_.filter(function (header) {
      return map[String(header).toLowerCase()] == null;
    });

    if (missing.length) {
      sh.getRange(1, headers.length + 1, 1, missing.length)
        .setValues([missing])
        .setFontWeight('bold');
    }
  }

  sh.setFrozenRows(1);

  if (created && sh.getLastRow() < 2) {
    sh.getRange(2, 1, 1, STARS_ANNOUNCEMENT_HEADERS_.length)
      .setValues([Announcements_seedRow_()]);
    try {
      sh.getRange(2, 7, 1, 1).setNumberFormat('yyyy-mm-dd hh:mm');
      sh.getRange(2, 12, 1, 2).setNumberFormat('yyyy-mm-dd hh:mm');
      sh.autoResizeColumns(1, STARS_ANNOUNCEMENT_HEADERS_.length);
    } catch (_) {}
  }

  return sh;
}

function Announcements_rowToObject_(row, headers) {
  var map = Announcements_headerMap_(headers);
  var get = function (name) {
    var index = map[String(name || '').toLowerCase()];
    return index == null ? '' : row[index];
  };
  var details = String(get('Details') || '').replace(/\r\n?/g, '\n').trim();

  return {
    id: String(get('ID') || '').trim(),
    title: String(get('Title') || '').trim(),
    summary: String(get('Summary') || '').trim(),
    details: details,
    items: details.split('\n').map(function (line) {
      return line.replace(/^\s*[-*]\s*/, '').trim();
    }).filter(Boolean),
    category: String(get('Category') || 'General').trim() || 'General',
    version: String(get('Version') || '').trim().replace(/^v/i, ''),
    publishAt: Announcements_iso_(get('PublishAt')),
    publishAtLocal: Announcements_localInput_(get('PublishAt')),
    status: String(get('Status') || 'Draft').trim() || 'Draft',
    pinned: Announcements_bool_(get('Pinned'), false),
    actionLabel: String(get('ActionLabel') || '').trim(),
    actionUrl: String(get('ActionURL') || '').trim(),
    createdAt: Announcements_iso_(get('CreatedAt')),
    updatedAt: Announcements_iso_(get('UpdatedAt')),
    createdBy: String(get('CreatedBy') || '').trim(),
    updatedBy: String(get('UpdatedBy') || '').trim()
  };
}

function Announcements_readAll_() {
  var sh = Announcements_ensureSheet_();
  var lastRow = sh.getLastRow();
  var lastCol = sh.getLastColumn();
  if (lastRow < 2 || lastCol < 1) return [];

  var values = sh.getRange(1, 1, lastRow, lastCol).getValues();
  var headers = values[0];
  return values.slice(1)
    .map(function (row) { return Announcements_rowToObject_(row, headers); })
    .filter(function (item) { return !!item.id; });
}

function Announcements_sort_(items) {
  return (items || []).slice().sort(function (a, b) {
    if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
    var publishDiff = +(Announcements_date_(b.publishAt) || 0) - +(Announcements_date_(a.publishAt) || 0);
    if (publishDiff) return publishDiff;
    return +(Announcements_date_(b.updatedAt) || 0) - +(Announcements_date_(a.updatedAt) || 0);
  });
}

function Announcements_listPublished_(limit) {
  var now = Date.now();
  var requested = Number(limit);
  var max = Number.isFinite(requested)
    ? Math.min(20, Math.max(1, Math.floor(requested)))
    : 6;
  return Announcements_sort_(Announcements_readAll_().filter(function (item) {
    var publishTime = +(Announcements_date_(item.publishAt) || 0);
    return String(item.status || '').toLowerCase() === 'published' &&
      (!publishTime || publishTime <= now);
  })).slice(0, max);
}

function Announcements_listAdmin_() {
  var statusRank = { published: 0, draft: 1, archived: 2 };
  return Announcements_readAll_().sort(function (a, b) {
    var aRank = statusRank[String(a.status || '').toLowerCase()];
    var bRank = statusRank[String(b.status || '').toLowerCase()];
    if (aRank == null) aRank = 9;
    if (bRank == null) bRank = 9;
    if (aRank !== bRank) return aRank - bRank;
    return +(Announcements_date_(b.updatedAt) || 0) - +(Announcements_date_(a.updatedAt) || 0);
  });
}

function Announcements_getById_(id) {
  var wanted = String(id || '').trim();
  if (!wanted) return null;
  return Announcements_readAll_().find(function (item) {
    return item.id === wanted;
  }) || null;
}

function Announcements_upsert_(payload, actorEmail) {
  var input = payload || {};
  var title = Announcements_text_(input.title, 120);
  var summary = Announcements_text_(input.summary, 360);
  var details = Announcements_text_(input.details, 4000);
  if (!title) throw new Error('Announcement title is required.');
  if (!summary) throw new Error('Announcement summary is required.');

  var categories = ['Feature', 'Improvement', 'Maintenance', 'Program', 'General'];
  var categoryRaw = Announcements_text_(input.category || 'General', 30).toLowerCase();
  var category = categories.find(function (item) {
    return item.toLowerCase() === categoryRaw;
  }) || 'General';

  var statuses = ['Draft', 'Published', 'Archived'];
  var statusRaw = Announcements_text_(input.status || 'Draft', 20).toLowerCase();
  var status = statuses.find(function (item) {
    return item.toLowerCase() === statusRaw;
  });
  if (!status) throw new Error('Invalid announcement status.');

  var version = Announcements_text_(input.version, 30).replace(/^v/i, '');
  if (version && !/^[0-9A-Za-z][0-9A-Za-z._-]*$/.test(version)) {
    throw new Error('Version may contain only letters, numbers, periods, underscores, and hyphens.');
  }

  var actionLabel = Announcements_text_(input.actionLabel, 40);
  var actionUrl = Announcements_text_(input.actionUrl, 500);
  if (actionUrl && !/^https?:\/\//i.test(actionUrl)) {
    throw new Error('Action URL must start with http:// or https://.');
  }
  if (actionLabel && !actionUrl) {
    throw new Error('Add an action URL or clear the action label.');
  }

  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var sh = Announcements_ensureSheet_();
    var lastCol = sh.getLastColumn();
    var headers = sh.getRange(1, 1, 1, lastCol).getValues()[0];
    var map = Announcements_headerMap_(headers);
    var id = String(input.id || '').trim();
    var lastRow = sh.getLastRow();
    var rowIndex = lastRow + 1;

    if (id && lastRow >= 2) {
      var idColumn = map.id;
      var ids = sh.getRange(2, idColumn + 1, lastRow - 1, 1).getDisplayValues()
        .map(function (row) { return String(row[0] || '').trim(); });
      var found = ids.indexOf(id);
      if (found >= 0) rowIndex = found + 2;
    }

    var existingRow = rowIndex <= lastRow
      ? sh.getRange(rowIndex, 1, 1, lastCol).getValues()[0]
      : new Array(lastCol).fill('');
    var existing = rowIndex <= lastRow
      ? Announcements_rowToObject_(existingRow, headers)
      : null;

    if (!existing) id = Utilities.getUuid();

    var hasPublishAt = Object.prototype.hasOwnProperty.call(input, 'publishAt') ||
      Object.prototype.hasOwnProperty.call(input, 'publishAtLocal');
    var publishRaw = input.publishAt || input.publishAtLocal || '';
    var publishAt = Announcements_date_(publishRaw);
    if (hasPublishAt && publishRaw && !publishAt) {
      throw new Error('Publish date is invalid.');
    }
    if (!hasPublishAt && !publishAt && existing && existing.publishAt) {
      publishAt = Announcements_date_(existing.publishAt);
    }
    if (!publishAt && status === 'Published') publishAt = new Date();

    var now = new Date();
    var actor = String(actorEmail || '').trim().toLowerCase() || 'system';
    var row = existingRow.slice();
    while (row.length < headers.length) row.push('');
    var set = function (name, value) {
      var index = map[String(name || '').toLowerCase()];
      if (index == null) throw new Error('Announcements sheet missing header "' + name + '".');
      row[index] = value;
    };

    set('ID', id);
    set('Title', title);
    set('Summary', summary);
    set('Details', details);
    set('Category', category);
    set('Version', version);
    set('PublishAt', publishAt || '');
    set('Status', status);
    set('Pinned', Announcements_bool_(input.pinned, existing && existing.pinned));
    set('ActionLabel', actionLabel);
    set('ActionURL', actionUrl);
    set('CreatedAt', existing && existing.createdAt ? Announcements_date_(existing.createdAt) : now);
    set('UpdatedAt', now);
    set('CreatedBy', existing && existing.createdBy ? existing.createdBy : actor);
    set('UpdatedBy', actor);

    sh.getRange(rowIndex, 1, 1, lastCol).setValues([row]);
    try {
      sh.getRange(rowIndex, map.publishat + 1).setNumberFormat('yyyy-mm-dd hh:mm');
      sh.getRange(rowIndex, map.createdat + 1, 1, 2).setNumberFormat('yyyy-mm-dd hh:mm');
    } catch (_) {}

    return Announcements_rowToObject_(row, headers);
  } finally {
    lock.releaseLock();
  }
}

function Announcements_setStatus_(id, status, actorEmail) {
  var current = Announcements_getById_(id);
  if (!current) throw new Error('Announcement not found.');
  current.status = status;
  return Announcements_upsert_(current, actorEmail);
}
