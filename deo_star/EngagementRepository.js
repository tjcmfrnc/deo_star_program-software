const STARS_ENGAGEMENT_ACTIVITY_HEADERS_ = [
  'Email', 'Name', 'FirebaseUid', 'FirstLoginAt', 'LastLoginAt', 'LoginCount', 'UpdatedAt'
];
const STARS_ENGAGEMENT_CONFIG_HEADERS_ = [
  'Key', 'Value', 'UpdatedAt', 'UpdatedBy'
];
const STARS_ENGAGEMENT_ACTION_HEADERS_ = [
  'ActionId', 'RequestId', 'ActionType', 'MemberId', 'TargetEmail', 'TargetName',
  'ActorEmail', 'RequestedAt', 'EligibilityAt', 'LastLoginAt', 'LastCheckInDate',
  'Stars', 'Reason', 'TemplateSubject', 'TemplateBody', 'Status', 'CompletedAt',
  'LedgerId', 'Error'
];

function EngagementRepo_sheetName_(configKey, fallback) {
  return String(
    (typeof CONFIG !== 'undefined' && CONFIG[configKey]) || fallback
  ).trim();
}

function EngagementRepo_ensureSheet_(sheetName, headers) {
  const ss = SS_();
  let sh = ss.getSheetByName(sheetName);
  if (!sh) sh = ss.insertSheet(sheetName);
  if (typeof sh.getMaxColumns === 'function' && sh.getMaxColumns() < headers.length) {
    sh.insertColumnsAfter(sh.getMaxColumns(), headers.length - sh.getMaxColumns());
  }

  if (sh.getLastRow() < 1) {
    sh.getRange(1, 1, 1, headers.length).setValues([headers.slice()]).setFontWeight('bold');
  } else {
    const width = Math.max(1, sh.getLastColumn());
    const current = sh.getRange(1, 1, 1, width).getValues()[0]
      .map(function (value) { return String(value || '').trim(); });
    const existing = {};
    current.forEach(function (header, index) {
      if (header) existing[header.toLowerCase()] = index + 1;
    });
    const missing = headers.filter(function (header) {
      return !existing[String(header).toLowerCase()];
    });
    if (missing.length) {
      const start = Math.max(1, sh.getLastColumn() + 1);
      if (typeof sh.getMaxColumns === 'function' && sh.getMaxColumns() < start + missing.length - 1) {
        sh.insertColumnsAfter(sh.getMaxColumns(), start + missing.length - 1 - sh.getMaxColumns());
      }
      sh.getRange(1, start, 1, missing.length).setValues([missing]);
    }
  }

  try { sh.setFrozenRows(1); } catch (_) {}
  return sh;
}

function EngagementRepo_activitySheet_() {
  return EngagementRepo_ensureSheet_(
    EngagementRepo_sheetName_('STARS_MEMBER_ACTIVITY_SHEET', 'stars_member_activity'),
    STARS_ENGAGEMENT_ACTIVITY_HEADERS_
  );
}

function EngagementRepo_configSheet_() {
  return EngagementRepo_ensureSheet_(
    EngagementRepo_sheetName_('STARS_ENGAGEMENT_CONFIG_SHEET', 'stars_engagement_config'),
    STARS_ENGAGEMENT_CONFIG_HEADERS_
  );
}

function EngagementRepo_actionsSheet_() {
  return EngagementRepo_ensureSheet_(
    EngagementRepo_sheetName_('STARS_ENGAGEMENT_ACTIONS_SHEET', 'stars_engagement_actions'),
    STARS_ENGAGEMENT_ACTION_HEADERS_
  );
}

function EngagementRepo_ensureSheets_() {
  return {
    activity: EngagementRepo_activitySheet_(),
    config: EngagementRepo_configSheet_(),
    actions: EngagementRepo_actionsSheet_()
  };
}

function EngagementRepo_headerMap_(sh) {
  const width = Math.max(1, sh.getLastColumn());
  const headers = sh.getRange(1, 1, 1, width).getValues()[0];
  const map = {};
  headers.forEach(function (header, index) {
    const key = String(header || '').trim().toLowerCase();
    if (key) map[key] = index;
  });
  return { width: width, map: map };
}

function EngagementRepo_cell_(row, map, header) {
  const index = map[String(header || '').toLowerCase()];
  return index == null ? '' : row[index];
}

function EngagementRepo_formulaSafeText_(value) {
  const text = String(value == null ? '' : value);
  const marker = '\u200B';
  if (text.charAt(0) === marker) return marker + text;
  return /^[=+\-@]/.test(text) ? marker + text : text;
}

function EngagementRepo_restorePlainText_(value) {
  const text = String(value == null ? '' : value);
  const marker = '\u200B';
  if (text.slice(0, 2) === marker + marker) return text.slice(1);
  if (text.charAt(0) === marker && /^[=+\-@]/.test(text.slice(1))) return text.slice(1);
  return text;
}

function EngagementRepo_setCell_(row, map, header, value) {
  const index = map[String(header || '').toLowerCase()];
  if (index == null) throw new Error('Engagement sheet header missing: ' + header);
  const textHeaders = {
    name: true,
    targetname: true,
    value: true,
    reason: true,
    templatesubject: true,
    templatebody: true,
    error: true
  };
  row[index] = textHeaders[String(header || '').toLowerCase()]
    ? EngagementRepo_formulaSafeText_(value)
    : value;
}

function EngagementRepo_dateIso_(value) {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(value);
  return isNaN(+date) ? '' : date.toISOString();
}

function EngagementRepo_readActivity_() {
  const sh = EngagementRepo_activitySheet_();
  const meta = EngagementRepo_headerMap_(sh);
  if (sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, meta.width).getValues()
    .map(function (row, offset) {
      return {
        rowIndex: offset + 2,
        email: String(EngagementRepo_cell_(row, meta.map, 'Email') || '').trim().toLowerCase(),
        name: EngagementRepo_restorePlainText_(EngagementRepo_cell_(row, meta.map, 'Name')).trim(),
        firebaseUid: String(EngagementRepo_cell_(row, meta.map, 'FirebaseUid') || '').trim(),
        firstLoginAt: EngagementRepo_dateIso_(EngagementRepo_cell_(row, meta.map, 'FirstLoginAt')),
        lastLoginAt: EngagementRepo_dateIso_(EngagementRepo_cell_(row, meta.map, 'LastLoginAt')),
        loginCount: Math.max(0, Number(EngagementRepo_cell_(row, meta.map, 'LoginCount') || 0)),
        updatedAt: EngagementRepo_dateIso_(EngagementRepo_cell_(row, meta.map, 'UpdatedAt'))
      };
    })
    .filter(function (item) { return !!item.email; });
}

function EngagementRepo_nextLoginRecord_(current, identity, observedAtValue) {
  current = current || null;
  identity = identity || {};
  const email = String(identity.email || '').trim().toLowerCase();
  const loginAt = identity.lastLoginAt instanceof Date
    ? identity.lastLoginAt
    : new Date(identity.lastLoginAt || 0);
  const observedAt = observedAtValue instanceof Date
    ? observedAtValue
    : new Date(observedAtValue || Date.now());
  if (!email || isNaN(+loginAt) || +loginAt <= 0 || isNaN(+observedAt)) {
    return { advanced: false, record: current };
  }
  const previous = current && current.lastLoginAt ? new Date(current.lastLoginAt) : null;
  if (previous && !isNaN(+previous) && +loginAt <= +previous) {
    return { advanced: false, record: current };
  }
  const firstCandidate = current && current.firstLoginAt ? new Date(current.firstLoginAt) : null;
  const firstLoginAt = firstCandidate && !isNaN(+firstCandidate) ? firstCandidate : loginAt;
  return {
    advanced: true,
    record: {
      email: email,
      name: String(identity.name || '').trim().slice(0, 100),
      firebaseUid: String(identity.uid || '').trim().slice(0, 160),
      firstLoginAt: firstLoginAt.toISOString(),
      lastLoginAt: loginAt.toISOString(),
      loginCount: current ? Math.max(0, Number(current.loginCount || 0)) + 1 : 1,
      updatedAt: observedAt.toISOString()
    }
  };
}

function EngagementRepo_upsertAuthLogin_(identity, observedAtValue) {
  identity = identity || {};
  const email = String(identity.email || '').trim().toLowerCase();
  const loginAt = identity.lastLoginAt instanceof Date
    ? identity.lastLoginAt
    : new Date(identity.lastLoginAt || 0);
  if (!email || isNaN(+loginAt) || +loginAt <= 0) {
    return { advanced: false, lastLoginAt: '' };
  }

  const sh = EngagementRepo_activitySheet_();
  const meta = EngagementRepo_headerMap_(sh);
  const observedAt = observedAtValue instanceof Date ? observedAtValue : new Date(observedAtValue || Date.now());
  let rowIndex = -1;
  let currentRow = null;

  if (sh.getLastRow() >= 2) {
    const rows = sh.getRange(2, 1, sh.getLastRow() - 1, meta.width).getValues();
    rows.some(function (row, offset) {
      const rowEmail = String(EngagementRepo_cell_(row, meta.map, 'Email') || '').trim().toLowerCase();
      if (rowEmail !== email) return false;
      rowIndex = offset + 2;
      currentRow = row;
      return true;
    });
  }

  const current = currentRow ? {
    firstLoginAt: EngagementRepo_dateIso_(EngagementRepo_cell_(currentRow, meta.map, 'FirstLoginAt')),
    lastLoginAt: EngagementRepo_dateIso_(EngagementRepo_cell_(currentRow, meta.map, 'LastLoginAt')),
    loginCount: Math.max(0, Number(EngagementRepo_cell_(currentRow, meta.map, 'LoginCount') || 0))
  } : null;
  const next = EngagementRepo_nextLoginRecord_(current, identity, observedAt);
  if (!next.advanced) {
    return { advanced: false, lastLoginAt: current && current.lastLoginAt || '' };
  }
  const nextRecord = next.record;
  const row = currentRow || Array(meta.width).fill('');
  EngagementRepo_setCell_(row, meta.map, 'Email', nextRecord.email);
  EngagementRepo_setCell_(row, meta.map, 'Name', nextRecord.name);
  EngagementRepo_setCell_(row, meta.map, 'FirebaseUid', nextRecord.firebaseUid);
  EngagementRepo_setCell_(row, meta.map, 'FirstLoginAt', new Date(nextRecord.firstLoginAt));
  EngagementRepo_setCell_(row, meta.map, 'LastLoginAt', new Date(nextRecord.lastLoginAt));
  EngagementRepo_setCell_(row, meta.map, 'LoginCount', nextRecord.loginCount);
  EngagementRepo_setCell_(row, meta.map, 'UpdatedAt', new Date(nextRecord.updatedAt));

  if (rowIndex >= 2) sh.getRange(rowIndex, 1, 1, meta.width).setValues([row]);
  else sh.appendRow(row);
  return { advanced: true, lastLoginAt: nextRecord.lastLoginAt, loginCount: nextRecord.loginCount };
}

function EngagementRepo_readConfig_() {
  const sh = EngagementRepo_configSheet_();
  const meta = EngagementRepo_headerMap_(sh);
  if (sh.getLastRow() < 2) return {};
  const out = {};
  sh.getRange(2, 1, sh.getLastRow() - 1, meta.width).getValues().forEach(function (row) {
    const key = String(EngagementRepo_cell_(row, meta.map, 'Key') || '').trim().toLowerCase();
    if (!key) return;
    out[key] = {
      value: EngagementRepo_restorePlainText_(EngagementRepo_cell_(row, meta.map, 'Value')),
      updatedAt: EngagementRepo_dateIso_(EngagementRepo_cell_(row, meta.map, 'UpdatedAt')),
      updatedBy: String(EngagementRepo_cell_(row, meta.map, 'UpdatedBy') || '').trim().toLowerCase()
    };
  });
  return out;
}

function EngagementRepo_saveConfig_(values, actorEmail, nowValue) {
  const sh = EngagementRepo_configSheet_();
  const meta = EngagementRepo_headerMap_(sh);
  const now = nowValue instanceof Date ? nowValue : new Date(nowValue || Date.now());
  const actor = String(actorEmail || '').trim().toLowerCase();
  const existing = {};
  if (sh.getLastRow() >= 2) {
    sh.getRange(2, 1, sh.getLastRow() - 1, meta.width).getValues().forEach(function (row, offset) {
      const key = String(EngagementRepo_cell_(row, meta.map, 'Key') || '').trim().toLowerCase();
      if (key) existing[key] = { rowIndex: offset + 2, row: row };
    });
  }

  Object.keys(values || {}).forEach(function (rawKey) {
    const key = String(rawKey || '').trim().toLowerCase();
    if (!key) return;
    const found = existing[key];
    const row = found ? found.row : Array(meta.width).fill('');
    EngagementRepo_setCell_(row, meta.map, 'Key', key);
    EngagementRepo_setCell_(row, meta.map, 'Value', String(values[rawKey] == null ? '' : values[rawKey]));
    EngagementRepo_setCell_(row, meta.map, 'UpdatedAt', now);
    EngagementRepo_setCell_(row, meta.map, 'UpdatedBy', actor);
    if (found) sh.getRange(found.rowIndex, 1, 1, meta.width).setValues([row]);
    else sh.appendRow(row);
  });
  return EngagementRepo_readConfig_();
}

function EngagementRepo_actionFromRow_(row, map, rowIndex) {
  return {
    rowIndex: rowIndex,
    actionId: String(EngagementRepo_cell_(row, map, 'ActionId') || '').trim(),
    requestId: String(EngagementRepo_cell_(row, map, 'RequestId') || '').trim(),
    actionType: String(EngagementRepo_cell_(row, map, 'ActionType') || '').trim().toUpperCase(),
    memberId: String(EngagementRepo_cell_(row, map, 'MemberId') || '').trim(),
    targetEmail: String(EngagementRepo_cell_(row, map, 'TargetEmail') || '').trim().toLowerCase(),
    targetName: EngagementRepo_restorePlainText_(EngagementRepo_cell_(row, map, 'TargetName')).trim(),
    actorEmail: String(EngagementRepo_cell_(row, map, 'ActorEmail') || '').trim().toLowerCase(),
    requestedAt: EngagementRepo_dateIso_(EngagementRepo_cell_(row, map, 'RequestedAt')),
    eligibilityAt: EngagementRepo_dateIso_(EngagementRepo_cell_(row, map, 'EligibilityAt')),
    lastLoginAt: EngagementRepo_dateIso_(EngagementRepo_cell_(row, map, 'LastLoginAt')),
    lastCheckInDate: String(EngagementRepo_cell_(row, map, 'LastCheckInDate') || '').slice(0, 10),
    stars: Number(EngagementRepo_cell_(row, map, 'Stars') || 0),
    reason: EngagementRepo_restorePlainText_(EngagementRepo_cell_(row, map, 'Reason')),
    templateSubject: EngagementRepo_restorePlainText_(EngagementRepo_cell_(row, map, 'TemplateSubject')),
    templateBody: EngagementRepo_restorePlainText_(EngagementRepo_cell_(row, map, 'TemplateBody')),
    status: String(EngagementRepo_cell_(row, map, 'Status') || '').trim().toUpperCase(),
    completedAt: EngagementRepo_dateIso_(EngagementRepo_cell_(row, map, 'CompletedAt')),
    ledgerId: String(EngagementRepo_cell_(row, map, 'LedgerId') || '').trim(),
    error: EngagementRepo_restorePlainText_(EngagementRepo_cell_(row, map, 'Error')).slice(0, 500)
  };
}

function EngagementRepo_readActions_() {
  const sh = EngagementRepo_actionsSheet_();
  const meta = EngagementRepo_headerMap_(sh);
  if (sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, meta.width).getValues()
    .map(function (row, offset) {
      return EngagementRepo_actionFromRow_(row, meta.map, offset + 2);
    })
    .filter(function (action) { return !!action.actionId; });
}

function EngagementRepo_actionRow_(action, map, width) {
  const row = Array(width).fill('');
  const values = {
    ActionId: action.actionId,
    RequestId: action.requestId,
    ActionType: action.actionType,
    MemberId: action.memberId,
    TargetEmail: action.targetEmail,
    TargetName: action.targetName,
    ActorEmail: action.actorEmail,
    RequestedAt: action.requestedAt,
    EligibilityAt: action.eligibilityAt,
    LastLoginAt: action.lastLoginAt,
    LastCheckInDate: action.lastCheckInDate,
    Stars: Number(action.stars || 0),
    Reason: action.reason,
    TemplateSubject: action.templateSubject,
    TemplateBody: action.templateBody,
    Status: action.status,
    CompletedAt: action.completedAt,
    LedgerId: action.ledgerId,
    Error: String(action.error || '').slice(0, 500)
  };
  Object.keys(values).forEach(function (header) {
    EngagementRepo_setCell_(row, map, header, values[header] == null ? '' : values[header]);
  });
  return row;
}

function EngagementRepo_appendAction_(action) {
  const sh = EngagementRepo_actionsSheet_();
  const meta = EngagementRepo_headerMap_(sh);
  sh.appendRow(EngagementRepo_actionRow_(action || {}, meta.map, meta.width));
  return {
    actionId: String(action && action.actionId || ''),
    rowIndex: sh.getLastRow()
  };
}

function EngagementRepo_compareAndPatchAction_(actionId, rowIndexValue, expectedStatus, patch) {
  const want = String(actionId || '').trim();
  if (!want) throw new Error('Missing engagement action ID.');
  const sh = EngagementRepo_actionsSheet_();
  const meta = EngagementRepo_headerMap_(sh);
  const lastRow = sh.getLastRow();
  if (lastRow < 2) return null;

  let rowIndex = Math.floor(Number(rowIndexValue || 0));
  let row = null;
  if (rowIndex >= 2 && rowIndex <= lastRow) {
    const candidate = sh.getRange(rowIndex, 1, 1, meta.width).getValues()[0];
    if (String(EngagementRepo_cell_(candidate, meta.map, 'ActionId') || '').trim() === want) {
      row = candidate;
    }
  }

  if (!row) {
    const actionIds = sh.getRange(2, (meta.map.actionid == null ? 0 : meta.map.actionid) + 1, lastRow - 1, 1)
      .getValues();
    const offset = actionIds.findIndex(function (entry) {
      return String(entry[0] || '').trim() === want;
    });
    if (offset < 0) return null;
    rowIndex = offset + 2;
    row = sh.getRange(rowIndex, 1, 1, meta.width).getValues()[0];
  }

  const current = EngagementRepo_actionFromRow_(row, meta.map, rowIndex);
  if (expectedStatus && current.status !== String(expectedStatus || '').trim().toUpperCase()) {
    return current;
  }
  Object.keys(patch || {}).forEach(function (header) {
    EngagementRepo_setCell_(row, meta.map, header, patch[header]);
  });
  sh.getRange(rowIndex, 1, 1, meta.width).setValues([row]);
  return EngagementRepo_actionFromRow_(row, meta.map, rowIndex);
}

function EngagementRepo_updateAction_(actionId, patch) {
  const want = String(actionId || '').trim();
  if (!want) throw new Error('Missing engagement action ID.');
  const sh = EngagementRepo_actionsSheet_();
  const meta = EngagementRepo_headerMap_(sh);
  if (sh.getLastRow() < 2) throw new Error('Engagement action not found.');
  const rows = sh.getRange(2, 1, sh.getLastRow() - 1, meta.width).getValues();
  let rowOffset = -1;
  rows.some(function (row, offset) {
    if (String(EngagementRepo_cell_(row, meta.map, 'ActionId') || '').trim() !== want) return false;
    rowOffset = offset;
    return true;
  });
  if (rowOffset < 0) throw new Error('Engagement action not found.');

  const row = rows[rowOffset];
  Object.keys(patch || {}).forEach(function (header) {
    EngagementRepo_setCell_(row, meta.map, header, patch[header]);
  });
  sh.getRange(rowOffset + 2, 1, 1, meta.width).setValues([row]);
  return EngagementRepo_actionFromRow_(row, meta.map, rowOffset + 2);
}

function EngagementRepo_findAction_(actionId) {
  const want = String(actionId || '').trim();
  return EngagementRepo_readActions_().find(function (action) {
    return action.actionId === want;
  }) || null;
}

function EngagementRepo_readStreaks_() {
  const sheetName = typeof STARS_STREAKS_SHEET_NAME !== 'undefined'
    ? STARS_STREAKS_SHEET_NAME
    : 'stars_streaks';
  const sh = SS_().getSheetByName(sheetName);
  if (!sh || sh.getLastRow() < 2) return [];
  const width = Math.max(6, sh.getLastColumn());
  const header = sh.getRange(1, 1, 1, width).getValues()[0]
    .map(function (value) { return String(value || '').trim().toLowerCase(); });
  const index = {};
  header.forEach(function (value, offset) { if (value) index[value] = offset; });
  return sh.getRange(2, 1, sh.getLastRow() - 1, width).getValues().map(function (row) {
    const emailIndex = index.useremail == null ? 0 : index.useremail;
    const nameIndex = index.username == null ? 1 : index.username;
    const dateIndex = index.lastcheckdate == null ? 2 : index.lastcheckdate;
    let dateValue = row[dateIndex];
    if (dateValue instanceof Date && !isNaN(+dateValue)) {
      dateValue = Utilities.formatDate(
        dateValue,
        typeof STARS_TZ !== 'undefined' ? STARS_TZ : 'Asia/Manila',
        'yyyy-MM-dd'
      );
    } else {
      dateValue = String(dateValue || '').slice(0, 10);
    }
    return {
      email: String(row[emailIndex] || '').trim().toLowerCase(),
      name: String(row[nameIndex] || '').trim(),
      lastCheckInDate: dateValue
    };
  }).filter(function (item) { return !!item.email; });
}
