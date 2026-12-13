function Admins_ensureSheet_() {
  const ss = SS_();
  let sh = ss.getSheetByName(CONFIG.STARS_ADMINS_SHEET);
  if (!sh) {
    sh = ss.insertSheet(CONFIG.STARS_ADMINS_SHEET);
    sh.getRange(1,1,1,3).setValues([['Email','Name','Enabled']]).setFontWeight('bold');
    const seed = (CONFIG.ADMIN_EMAILS || []).filter(Boolean);
    if (seed.length) {
      const rows = seed.map(e => [e, (e.split('@')[0] || ''), true]);
      sh.getRange(2,1,rows.length,3).setValues(rows);
    }
  }
  return sh;
}

function Admins_list_() {
  const sh = Admins_ensureSheet_();
  const last = sh.getLastRow();
  if (last < 2) return [];
  const vals = sh.getRange(2,1,last-1,3).getValues();
  return vals.map(r => ({
    email: String(r[0]||'').trim(),
    name:  String(r[1]||'').trim(),
    enabled: !!r[2]
  })).filter(x => x.email);
}

function Admins_setEnabled_(email, enabled) {
  const sh = Admins_ensureSheet_();
  const last = sh.getLastRow();
  const valEmail = String(email||'').trim();
  if (!valEmail) return { ok:false, msg:'Email required' };

  let rowIdx = -1;
  if (last >= 2) {
    const emails = sh.getRange(2,1,last-1,1).getValues().map(r => String(r[0]||'').trim().toLowerCase());
    rowIdx = emails.findIndex(e => e === valEmail.toLowerCase());
    if (rowIdx >= 0) rowIdx = rowIdx + 2; 
  }

  if (rowIdx < 0) {
    const name = valEmail.split('@')[0] || '';
    sh.appendRow([valEmail, name, !!enabled]);
  } else {
    sh.getRange(rowIdx, 3).setValue(!!enabled);
  }
  return { ok:true };
}

function Admins_isAdmin_(email) {
  const list = Admins_list_();
  if (!list.length) {
    const seed = (CONFIG.ADMIN_EMAILS || []).map(s => (s||'').toLowerCase());
    return seed.includes(String(email||'').toLowerCase());
  }
  const me = String(email||'').toLowerCase();
  return list.some(x => x.enabled && String(x.email||'').toLowerCase() === me);
}

/** ===== Roles via stars_admins (Email | Name | Enabled [+ is_super]) ===== */
const ADMIN_SHEET = 'stars_admins';
function AdminRepo_getSheet_() {
  var sh = SS_().getSheetByName(ADMIN_SHEET) || SS_().insertSheet(ADMIN_SHEET);
  const lastCol = Math.max(3, sh.getLastColumn());
  const headers = sh.getRange(1, 1, 1, lastCol).getValues()[0].map(h => String(h || '').trim());
  const toKey = s => s.toLowerCase();
  const map = {};
  headers.forEach((h, i) => { map[toKey(h)] = i + 1; }); // 1-based

  // If sheet is brand new, seed the legacy headers
  const hasAnyHeader = headers.some(h => h);
  if (!hasAnyHeader) {
    sh.getRange(1, 1, 1, 3).setValues([['Email', 'Name', 'Enabled']]).setFontWeight('bold');
    map.email = 1; map.name = 2; map.enabled = 3;
  }

  // Add 'is_super' if missing; default FALSE for existing rows
  if (!map['is_super']) {
    const newCol = sh.getLastColumn() + 1;
    sh.getRange(1, newCol).setValue('is_super');
    const lastRow = sh.getLastRow();
    if (lastRow >= 2) sh.getRange(2, newCol, lastRow - 1, 1).setValue(false);
    // add checkbox validation (optional)
    const rule = SpreadsheetApp.newDataValidation().requireCheckbox().build();
    sh.getRange(2, newCol, Math.max(1, lastRow - 1), 1).setDataValidation(rule);
    map['is_super'] = newCol;
  }

  return sh;
}

function AdminRepo_headerMap_() {
  const sh = AdminRepo_getSheet_();
  const headers = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0].map(h => String(h || '').trim());
  const idx = {};
  headers.forEach((h, i) => idx[String(h).trim().toLowerCase()] = i + 1); // 1-based
  return { sh, idx };
}

function AdminRepo_listAll() {
  const { sh, idx } = AdminRepo_headerMap_();
  const lastRow = sh.getLastRow();
  if (lastRow < 2) return [];
  const lastCol = sh.getLastColumn();
  const values = sh.getRange(2, 1, lastRow - 1, lastCol).getValues();

  const cEmail   = idx['email']   || 1;
  const cName    = idx['name']    || 2;
  const cEnabled = idx['enabled'] || 3;
  const cSuper   = idx['is_super'];

  return values
    .filter(r => String(r[cEmail - 1] || '').trim())
    .map(r => ({
      email:    String(r[cEmail - 1]).trim().toLowerCase(),
      name:     String(r[cName - 1]  || '').trim(),
      enabled:  (r[cEnabled - 1] === true || String(r[cEnabled - 1]).toLowerCase() === 'true'),
      is_super: (r[cSuper   - 1] === true || String(r[cSuper   - 1]).toLowerCase() === 'true')
    }));
}

function AdminRepo_findRow_(email) {
  const { sh, idx } = AdminRepo_headerMap_();
  const lastRow = sh.getLastRow();
  if (lastRow < 2) return -1;
  const cEmail = idx['email'] || 1;
  const emails = sh.getRange(2, cEmail, lastRow - 1, 1).getValues()
                   .map(v => String(v[0] || '').trim().toLowerCase());
  const e = String(email || '').trim().toLowerCase();
  const pos = emails.findIndex(x => x === e);
  return pos >= 0 ? (2 + pos) : -1;
}

// Upsert: preserve Name/Enabled if row exists; set Enabled=TRUE for new rows
function AdminRepo_upsert(email, isSuper) {
  const lock = LockService.getScriptLock(); lock.waitLock(5000);
  try {
    const { sh, idx } = AdminRepo_headerMap_();
    const row = AdminRepo_findRow_(email);
    const cEmail   = idx['email']   || 1;
    const cName    = idx['name']    || 2;
    const cEnabled = idx['enabled'] || 3;
    const cSuper   = idx['is_super'];

    const e = String(email || '').trim().toLowerCase();
    if (!/@/.test(e)) throw new Error('Invalid email');

    if (row > 0) {
      // just update is_super flag
      sh.getRange(row, cSuper).setValue(!!isSuper);
    } else {
      const name = e.split('@')[0] || '';
      const lastCol = sh.getLastColumn();
      const blank = Array.from({ length: lastCol }, () => '');
      blank[cEmail - 1]   = e;
      blank[cName  - 1]   = name;
      blank[cEnabled - 1] = true;      // default Enabled=TRUE
      blank[cSuper   - 1] = !!isSuper; // new flag
      sh.appendRow(blank);
    }
    return AdminRepo_listAll();
  } finally { lock.releaseLock(); }
}

function AdminRepo_remove(email) {
  const lock = LockService.getScriptLock(); lock.waitLock(5000);
  try {
    const { sh } = AdminRepo_headerMap_();
    const row = AdminRepo_findRow_(email);
    if (row < 0) throw new Error('Admin not found: ' + email);
    sh.deleteRow(row);
    return AdminRepo_listAll();
  } finally { lock.releaseLock(); }
}

// Only count Enabled users
function AdminRepo_getAdmins() {
  return AdminRepo_listAll()
    .filter(x => x.enabled && !x.is_super)
    .map(x => x.email);
}
function AdminRepo_getSuperAdmins() {
  return AdminRepo_listAll()
    .filter(x => x.enabled && x.is_super)
    .map(x => x.email);
}

function bootstrapSuperOnce() {
  AdminRepo_bootstrapSuper('tbcimafranca@xinyxsemicon.com');  
  Logger.log('Bootstrapped SUPER_ADMIN');
}

function AdminRepo_bootstrapSuper(email) {
  return AdminRepo_upsert(email, true);
}

function _Stars_admin_rowPayloadForClient_(row, header) {
  const get = (name, alts=[]) => {
    const keys = [name, ...alts].map(s => String(s).toLowerCase());
    const lc = header.map(h => h.toLowerCase());
    for (let i=0;i<keys.length;i++){
      const k = lc.indexOf(keys[i]);
      if (k !== -1) return row[k];
    }
    return '';
  };

  const tz = Session.getScriptTimeZone() || 'Asia/Manila';
  const toIso = (v) => {
    if (!v) return '';
    const d = (v instanceof Date) ? v : new Date(v);
    if (isNaN(d)) return '';
    return Utilities.formatDate(d, tz, "yyyy-MM-dd'T'HH:mm:ssXXX");
  };

  return {
    id:            String(get('ID', ['Id','id'])||'').trim(),
    timestamp:     toIso(get('Timestamp')),
    userEmail:     String(get('UserEmail', ['userEmail','Email'])||'').trim(),
    userName:      String(get('UserName', ['userName','Name'])||'').trim(),
    activityCode:  String(get('ActivityCode')||'').trim(),
    activityLabel: String(get('ActivityLabel')||'').trim(),
    subtype:       String(get('Subtype')||'').trim(),
    stars:         Number(get('Stars')||0),
    reference:     String(get('Reference')||'').trim(),
    proofURL:      String(get('ProofURL', ['ProofUrl','proofUrl'])||'').trim(),
    status:        String(get('Status')||'').trim() || 'Pending',
    approverEmail: String(get('ApproverEmail')||'').trim(),
    approvalNote:  String(get('ApprovalNote')||'').trim(),
    approvedAt:    toIso(get('ApprovedAt')),
    catalogCode:   String(get('CatalogCode')||'').trim().toUpperCase(),
    qty:           Number(get('Qty')||0)
  };
}


const STARS_ADMINS_SHEET  = 'stars_admins';  
const STARS_ADMINS_HEADER = ['Email', 'Name', 'Enabled', 'is_super'];
function StarsAdmins_ensureSheet_() {
  const ss = SpreadsheetApp.getActive();
  let sh = ss.getSheetByName(STARS_ADMINS_SHEET);

  if (!sh) {
    sh = ss.insertSheet(STARS_ADMINS_SHEET);
    sh.appendRow(STARS_ADMINS_HEADER);
    Logger.log('[StarsAdmins_ensureSheet_] created sheet "%s" with header %s',
               STARS_ADMINS_SHEET, JSON.stringify(STARS_ADMINS_HEADER));
    return sh;
  }

  // Make sure header row matches expected columns
  const maxCols = STARS_ADMINS_HEADER.length;
  const headerRange = sh.getRange(1, 1, 1, maxCols);
  const values = headerRange.getValues()[0];

  let changed = false;
  STARS_ADMINS_HEADER.forEach((expected, i) => {
    if (values[i] !== expected) {
      values[i] = expected;
      changed = true;
    }
  });

  if (changed) {
    headerRange.setValues([values]);
    Logger.log('[StarsAdmins_ensureSheet_] fixed header row → %s',
               JSON.stringify(values));
  }

  return sh;
}

function StarsAdmins_list_() {
  const sh = StarsAdmins_ensureSheet_();
  const lastRow = sh.getLastRow();
  if (lastRow < 2) {
    Logger.log('[StarsAdmins_list_] no rows found.');
    return [];
  }

  const width = STARS_ADMINS_HEADER.length;
  const values = sh.getRange(2, 1, lastRow - 1, width).getValues();
  const out = [];

  for (let i = 0; i < values.length; i++) {
    const [email, name, enabledCell, isSuperCell] = values[i];
    if (!email) continue;

    const enabled =
      enabledCell === true ||
      String(enabledCell).toLowerCase() === 'true';

    const isSuper =
      isSuperCell === true ||
      String(isSuperCell).toLowerCase() === 'true';

    out.push({
      email: String(email).trim().toLowerCase(),
      name:  String(name || '').trim(),
      enabled,
      isSuper
    });
  }

  Logger.log('[StarsAdmins_list_] %s admins → %s',
             out.length, JSON.stringify(out));
  return out;
}

function StarsAdmins_upsert_(payload) {
  payload = payload || {};
  const email = String(payload.email || '').trim().toLowerCase();
  if (!email) throw new Error('Missing email');

  let name = String(payload.name || '').trim();
  if (!name) {
    const local = email.split('@')[0] || '';
    name = local || email;
  }

  const enabled = (payload.enabled === undefined || payload.enabled === null)
    ? true
    : !!payload.enabled;

  const isSuper = !!payload.isSuper;

  const sh   = StarsAdmins_ensureSheet_();
  const lock = LockService.getDocumentLock();
  lock.waitLock(30000);

  try {
    const lastRow = sh.getLastRow();
    let targetRow = null;

    if (lastRow >= 2) {
      const emails = sh.getRange(2, 1, lastRow - 1, 1).getValues();
      for (let i = 0; i < emails.length; i++) {
        const rowEmail = String(emails[i][0] || '').trim().toLowerCase();
        if (rowEmail === email) {
          targetRow = 2 + i;
          break;
        }
      }
    }

    const rowValues = [[email, name, enabled, isSuper]];

    if (targetRow) {
      sh.getRange(targetRow, 1, 1, STARS_ADMINS_HEADER.length).setValues(rowValues);
      Logger.log('[StarsAdmins_upsert_] UPDATED row %s → %s',
                 targetRow, JSON.stringify(rowValues[0]));
    } else {
      sh.appendRow(rowValues[0]);
      Logger.log('[StarsAdmins_upsert_] INSERTED new row → %s',
                 JSON.stringify(rowValues[0]));
    }

    return { email, name, enabled, isSuper };
  } finally {
    try { lock.releaseLock(); } catch (e) {}
  }
}

function StarsAdmins_delete_(email) {
  email = String(email || '').trim().toLowerCase();
  if (!email) throw new Error('Missing email');

  const sh = StarsAdmins_ensureSheet_();
  const lastRow = sh.getLastRow();
  if (lastRow < 2) {
    Logger.log('[StarsAdmins_delete_] sheet empty, nothing to delete for %s', email);
    return { deleted: false };
  }

  const lock = LockService.getDocumentLock();
  lock.waitLock(30000);

  try {
    const emails = sh.getRange(2, 1, lastRow - 1, 1).getValues();
    for (let i = 0; i < emails.length; i++) {
      const rowEmail = String(emails[i][0] || '').trim().toLowerCase();
      if (rowEmail === email) {
        const rowIndex = 2 + i;
        sh.deleteRow(rowIndex);
        Logger.log('[StarsAdmins_delete_] DELETED email=%s at row %s', email, rowIndex);
        return { deleted: true };
      }
    }

    Logger.log('[StarsAdmins_delete_] email not found: %s', email);
    return { deleted: false };
  } finally {
    try { lock.releaseLock(); } catch (e) {}
  }
}
