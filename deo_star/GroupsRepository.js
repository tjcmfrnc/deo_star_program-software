const STARS_GROUPS_SHEET_ = 'stars_groups';
const STARS_GROUP_MEMBERS_SHEET_ = 'stars_group_members';
const STARS_GROUPS_HEADER_ = [
  'GroupId', 'Name', 'Code', 'Color', 'Icon', 'Enabled',
  'CreatedAt', 'UpdatedAt', 'UpdatedBy'
];
const STARS_GROUP_MEMBERS_HEADER_ = [
  'Email', 'Name', 'GroupId', 'UpdatedAt', 'UpdatedBy'
];
const STARS_GROUP_ICON_OPTIONS_ = [
  'fa-people-group',
  'fa-star',
  'fa-bolt',
  'fa-rocket',
  'fa-gem',
  'fa-shield-halved',
  'fa-lightbulb',
  'fa-trophy'
];
const STARS_GROUP_PUBLIC_CACHE_KEY_ = 'stars_member_group_public_v1';
var __STARS_GROUP_PUBLIC_MAP_CACHE_ = null;

function StarsGroups_bool_(value, fallback) {
  if (value === true) return true;
  if (value === false) return false;
  const text = String(value == null ? '' : value).trim().toLowerCase();
  if (!text) return fallback !== false;
  if (/^(true|1|yes|y|on)$/.test(text)) return true;
  if (/^(false|0|no|n|off)$/.test(text)) return false;
  return fallback !== false;
}

function StarsGroups_iso_(value) {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(value);
  return isNaN(+date) ? '' : date.toISOString();
}

function StarsGroups_ensureSheet_(sheetName, headers) {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(sheetName);
  if (!sh) sh = ss.insertSheet(sheetName);

  if (sh.getMaxColumns() < headers.length) {
    sh.insertColumnsAfter(sh.getMaxColumns(), headers.length - sh.getMaxColumns());
  }

  const range = sh.getRange(1, 1, 1, headers.length);
  const current = sh.getLastRow() >= 1 ? range.getValues()[0] : [];
  const next = headers.slice();
  const changed = headers.some(function (header, index) {
    return String(current[index] || '').trim() !== header;
  });
  if (changed || sh.getLastRow() < 1) range.setValues([next]);
  try { sh.setFrozenRows(1); } catch (_) {}
  return sh;
}

function StarsGroups_ensureSheets_() {
  return {
    groups: StarsGroups_ensureSheet_(STARS_GROUPS_SHEET_, STARS_GROUPS_HEADER_),
    members: StarsGroups_ensureSheet_(STARS_GROUP_MEMBERS_SHEET_, STARS_GROUP_MEMBERS_HEADER_)
  };
}

function StarsGroups_codeFromName_(name) {
  const words = String(name || '').toUpperCase().match(/[A-Z0-9]+/g) || [];
  const raw = words.length > 1
    ? words.map(function (word) { return word.charAt(0); }).join('')
    : (words[0] || 'GROUP');
  return raw.slice(0, 12);
}

function StarsGroups_normalizeCode_(value, name) {
  const code = String(value || StarsGroups_codeFromName_(name))
    .trim()
    .toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9_-]{0,11}$/.test(code)) {
    throw new Error('Group code must use 1-12 letters, numbers, underscores, or hyphens.');
  }
  return code;
}

function StarsGroups_normalizeColor_(value) {
  const color = String(value || '#2563EB').trim().toUpperCase();
  if (!/^#[0-9A-F]{6}$/.test(color)) {
    throw new Error('Choose a valid six-digit group color.');
  }
  return color;
}

function StarsGroups_normalizeIcon_(value) {
  const icon = String(value || 'fa-people-group').trim().toLowerCase();
  return STARS_GROUP_ICON_OPTIONS_.indexOf(icon) >= 0 ? icon : 'fa-people-group';
}

function StarsGroups_publicGroup_(group) {
  if (!group) return null;
  return {
    id: String(group.id || ''),
    name: String(group.name || ''),
    code: String(group.code || ''),
    color: String(group.color || '#2563EB'),
    icon: StarsGroups_normalizeIcon_(group.icon)
  };
}

function StarsGroups_list_() {
  const sh = StarsGroups_ensureSheet_(STARS_GROUPS_SHEET_, STARS_GROUPS_HEADER_);
  const lastRow = sh.getLastRow();
  if (lastRow < 2) return [];

  return sh.getRange(2, 1, lastRow - 1, STARS_GROUPS_HEADER_.length).getValues()
    .map(function (row) {
      return {
        id: String(row[0] || '').trim(),
        name: String(row[1] || '').trim(),
        code: String(row[2] || '').trim().toUpperCase(),
        color: /^#[0-9A-F]{6}$/i.test(String(row[3] || '').trim())
          ? String(row[3]).trim().toUpperCase()
          : '#2563EB',
        icon: StarsGroups_normalizeIcon_(row[4]),
        enabled: StarsGroups_bool_(row[5], true),
        createdAt: StarsGroups_iso_(row[6]),
        updatedAt: StarsGroups_iso_(row[7]),
        updatedBy: String(row[8] || '').trim().toLowerCase()
      };
    })
    .filter(function (group) { return !!(group.id && group.name); })
    .sort(function (a, b) { return a.name.localeCompare(b.name); });
}

function StarsGroupMembers_list_() {
  const sh = StarsGroups_ensureSheet_(STARS_GROUP_MEMBERS_SHEET_, STARS_GROUP_MEMBERS_HEADER_);
  const lastRow = sh.getLastRow();
  if (lastRow < 2) return [];

  return sh.getRange(2, 1, lastRow - 1, STARS_GROUP_MEMBERS_HEADER_.length).getValues()
    .map(function (row) {
      return {
        email: String(row[0] || '').trim().toLowerCase(),
        name: String(row[1] || '').trim(),
        groupId: String(row[2] || '').trim(),
        updatedAt: StarsGroups_iso_(row[3]),
        updatedBy: String(row[4] || '').trim().toLowerCase()
      };
    })
    .filter(function (member) { return !!member.email; });
}

function StarsGroups_buildPublicMap_(groups, memberships) {
  const enabledById = {};
  (groups || []).forEach(function (group) {
    if (!group || !group.enabled || !group.id) return;
    enabledById[String(group.id)] = StarsGroups_publicGroup_(group);
  });

  const out = {};
  (memberships || []).forEach(function (member) {
    const email = String(member && member.email || '').trim().toLowerCase();
    const group = enabledById[String(member && member.groupId || '')];
    if (email && group) out[email] = group;
  });
  return out;
}

function StarsGroups_invalidateCache_() {
  __STARS_GROUP_PUBLIC_MAP_CACHE_ = null;
  try { CacheService.getScriptCache().remove(STARS_GROUP_PUBLIC_CACHE_KEY_); } catch (_) {}
}

function StarsGroups_publicMap_() {
  if (__STARS_GROUP_PUBLIC_MAP_CACHE_) return __STARS_GROUP_PUBLIC_MAP_CACHE_;

  try {
    const cached = CacheService.getScriptCache().get(STARS_GROUP_PUBLIC_CACHE_KEY_);
    if (cached) {
      __STARS_GROUP_PUBLIC_MAP_CACHE_ = JSON.parse(cached);
      return __STARS_GROUP_PUBLIC_MAP_CACHE_;
    }
  } catch (_) {}

  const map = StarsGroups_buildPublicMap_(StarsGroups_list_(), StarsGroupMembers_list_());
  __STARS_GROUP_PUBLIC_MAP_CACHE_ = map;
  try {
    CacheService.getScriptCache().put(
      STARS_GROUP_PUBLIC_CACHE_KEY_,
      JSON.stringify(map),
      300
    );
  } catch (_) {}
  return map;
}

function StarsGroups_publicForEmail_(email) {
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized) return null;
  return StarsGroups_publicMap_()[normalized] || null;
}

function StarsGroups_save_(payload, actorEmail) {
  payload = payload || {};
  const name = String(payload.name || '').trim();
  if (name.length < 2 || name.length > 60) {
    throw new Error('Group name must be between 2 and 60 characters.');
  }

  const id = String(payload.id || '').trim() || ('grp_' + Utilities.getUuid());
  const code = StarsGroups_normalizeCode_(payload.code, name);
  const color = StarsGroups_normalizeColor_(payload.color);
  const icon = StarsGroups_normalizeIcon_(payload.icon);
  const enabled = StarsGroups_bool_(payload.enabled, true);
  const actor = String(actorEmail || '').trim().toLowerCase() || 'system';
  const lock = LockService.getDocumentLock();
  lock.waitLock(30000);

  try {
    const sh = StarsGroups_ensureSheet_(STARS_GROUPS_SHEET_, STARS_GROUPS_HEADER_);
    const groups = StarsGroups_list_();
    groups.forEach(function (group) {
      if (group.id === id) return;
      if (group.name.toLowerCase() === name.toLowerCase()) {
        throw new Error('A group with this name already exists.');
      }
      if (group.code.toUpperCase() === code) {
        throw new Error('A group with this code already exists.');
      }
    });

    const existing = groups.find(function (group) { return group.id === id; }) || null;
    const now = new Date();
    const createdAt = existing && existing.createdAt ? new Date(existing.createdAt) : now;
    const row = [id, name, code, color, icon, enabled, createdAt, now, actor];
    let targetRow = -1;

    if (sh.getLastRow() >= 2) {
      const ids = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues();
      ids.some(function (entry, index) {
        if (String(entry[0] || '').trim() !== id) return false;
        targetRow = index + 2;
        return true;
      });
    }

    if (targetRow >= 2) {
      sh.getRange(targetRow, 1, 1, row.length).setValues([row]);
    } else {
      sh.appendRow(row);
    }

    StarsGroups_invalidateCache_();
    return {
      id: id,
      name: name,
      code: code,
      color: color,
      icon: icon,
      enabled: enabled,
      createdAt: StarsGroups_iso_(createdAt),
      updatedAt: StarsGroups_iso_(now),
      updatedBy: actor
    };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function StarsGroups_delete_(groupId) {
  const id = String(groupId || '').trim();
  if (!id) throw new Error('Group is required.');
  const lock = LockService.getDocumentLock();
  lock.waitLock(30000);

  try {
    const sheets = StarsGroups_ensureSheets_();
    let deleted = false;
    let unassigned = 0;

    if (sheets.groups.getLastRow() >= 2) {
      const ids = sheets.groups.getRange(2, 1, sheets.groups.getLastRow() - 1, 1).getValues();
      for (let index = ids.length - 1; index >= 0; index--) {
        if (String(ids[index][0] || '').trim() !== id) continue;
        sheets.groups.deleteRow(index + 2);
        deleted = true;
        break;
      }
    }

    if (deleted && sheets.members.getLastRow() >= 2) {
      const memberships = sheets.members
        .getRange(2, 1, sheets.members.getLastRow() - 1, STARS_GROUP_MEMBERS_HEADER_.length)
        .getValues();
      for (let index = memberships.length - 1; index >= 0; index--) {
        if (String(memberships[index][2] || '').trim() !== id) continue;
        sheets.members.deleteRow(index + 2);
        unassigned++;
      }
    }

    StarsGroups_invalidateCache_();
    return { deleted: deleted, unassigned: unassigned };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function StarsGroupMembers_assign_(payload, actorEmail) {
  payload = payload || {};
  const email = String(payload.email || '').trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Enter a valid member email.');
  }

  const groupId = String(payload.groupId || '').trim();
  const group = StarsGroups_list_().find(function (item) { return item.id === groupId; });
  if (!group) throw new Error('Choose an existing group.');

  const name = String(payload.name || '').trim().slice(0, 100);
  const actor = String(actorEmail || '').trim().toLowerCase() || 'system';
  const lock = LockService.getDocumentLock();
  lock.waitLock(30000);

  try {
    const sh = StarsGroups_ensureSheet_(STARS_GROUP_MEMBERS_SHEET_, STARS_GROUP_MEMBERS_HEADER_);
    const now = new Date();
    const row = [email, name, groupId, now, actor];
    let targetRow = -1;

    if (sh.getLastRow() >= 2) {
      const emails = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues();
      emails.some(function (entry, index) {
        if (String(entry[0] || '').trim().toLowerCase() !== email) return false;
        targetRow = index + 2;
        return true;
      });
    }

    if (targetRow >= 2) {
      sh.getRange(targetRow, 1, 1, row.length).setValues([row]);
    } else {
      sh.appendRow(row);
    }

    StarsGroups_invalidateCache_();
    return {
      email: email,
      name: name,
      groupId: groupId,
      group: StarsGroups_publicGroup_(group),
      updatedAt: StarsGroups_iso_(now),
      updatedBy: actor
    };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function StarsGroupMembers_remove_(emailValue) {
  const email = String(emailValue || '').trim().toLowerCase();
  if (!email) throw new Error('Member email is required.');
  const lock = LockService.getDocumentLock();
  lock.waitLock(30000);

  try {
    const sh = StarsGroups_ensureSheet_(STARS_GROUP_MEMBERS_SHEET_, STARS_GROUP_MEMBERS_HEADER_);
    if (sh.getLastRow() < 2) return { removed: false, email: email };
    const emails = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues();
    for (let index = emails.length - 1; index >= 0; index--) {
      if (String(emails[index][0] || '').trim().toLowerCase() !== email) continue;
      sh.deleteRow(index + 2);
      StarsGroups_invalidateCache_();
      return { removed: true, email: email };
    }
    return { removed: false, email: email };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}
