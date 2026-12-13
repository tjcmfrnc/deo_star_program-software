function _catalogReserve_(code, qty) {
  var it = _catalogFindItem_(code);
  if (!it) throw new Error('Catalog item not found: ' + code);
  if (!it.enabled) throw new Error('Catalog item is disabled: ' + it.label);

  var q = Math.max(1, Number(qty || 1));

  if (it.hasStock) {
    if (it.stock < q) {
      throw new Error('Insufficient stock for "' + it.label + '". Remaining: ' + it.stock + ', requested: ' + q + '.');
    }
    StarsCatalog_adjustStock_(it.code, -q); // reserve now
    return { changed: true, code: it.code, qty: q };
  }

  return { changed: false, code: it.code, qty: q }; // no stock tracking
}

/** Release back stock (on Reject/Cancel). */
function _catalogRelease_(code, qty) {
  var C = String(code || '').trim().toUpperCase();
  if (!C) return;

  var it = null;
  try { it = _catalogFindItem_(C); } catch (e) { it = null; }

  // Only release if item actually tracks stock
  if (it && it.hasStock) {
    var q = Math.max(1, Number(qty || 1));
    StarsCatalog_adjustStock_(C, +q);
  }
}

/** Efficient release for many entries: groups by catalogCode */
function _catalogReleaseBulk_(entries) {
  var sums = {}; // code -> qty
  (entries || []).forEach(function(e){
    var code = String(e.catalogCode || '').trim().toUpperCase();
    var qty  = Math.max(1, Number(e.qty || 1));
    if (!code) return;

    // only release if stock-tracked (avoid inflating for non-stock catalogs)
    var it = null;
    try { it = _catalogFindItem_(code); } catch(_) {}
    if (!it || !it.hasStock) return;

    sums[code] = (sums[code] || 0) + qty;
  });

  Object.keys(sums).forEach(function(code){
    StarsCatalog_adjustStock_(code, +sums[code]);
  });
}


/**
 * Get latest remaining (available) balance for a user, AFTER ledger updates.
 * Uses your existing balance util.
 */

function starsCatalogList() {
  requireSignedIn_();
  const sh = SpreadsheetApp.getActive().getSheetByName('stars_catalog'); 
  const values = sh.getDataRange().getValues();
  if (values.length < 2) return [];

  const headers = values[0].map(h => String(h || '').trim());
  const idx = Object.create(null);
  headers.forEach((h, i) => { idx[h.toLowerCase()] = i; });

  const get = (row, ...names) => {
    for (const n of names) {
      const i = idx[String(n).toLowerCase()];
      if (i != null) return row[i];
    }
    return '';
  };

  return values.slice(1)
    .filter(r => String(get(r, 'code', 'item code') || '').trim())
    .map(r => ({
      code: String(get(r, 'code', 'item code') || '').trim().toUpperCase(),
      label: String(get(r, 'label', 'display name', 'name') || '').trim(),
      description: String(get(r, 'description') || '').trim(),
      category: String(get(r, 'category') || '').trim(),
      imageUrl: String(get(r, 'image url', 'imageurl', 'image') || '').trim(),
      cost: Number(get(r, 'cost', 'stars', 'price') || 0) || 0,
      stock: Number(get(r, 'stock') || 0) || 0,
      enabled: !['false','0','no','disabled'].includes(
        String(get(r, 'enabled', 'active') ?? 'true').trim().toLowerCase()
      ),
      redeemed: Number(get(r, 'redeemed') || 0) || 0
    }));
}

function starsCatalogUpsert(payload) {
  if (!isAdmin_()) throw new Error('Admin only.');

  var p = payload || {};

  var out = {};
  Object.keys(p).forEach(function(k){ out[k] = p[k]; });

  var code = String(out.code || out.id || '').trim().toUpperCase();
  if (code) out.code = code;

  out.ImageURL     = _firstNonBlank_(out.ImageURL, out.imageURL, out.imageUrl);
  out.Description  = _firstNonBlank_(out.Description, out.description);
  out.Category     = _firstNonBlank_(out.Category, out.category);

  if (code) {
    var existing = StarsCatalog_getByCode_(code);
    if (existing) {
      if (!String(out.ImageURL || '').trim())    out.ImageURL = existing.ImageURL || '';
      if (!String(out.Description || '').trim()) out.Description = existing.Description || '';
      if (!String(out.Category || '').trim())    out.Category = existing.Category || '';
    }
  }

  StarsCatalog_upsert_(out);

  __CATALOG_REDEEMED_MAP = null;
  __CATALOG_ITEMS_CACHE = null;
  __CATALOG_CLIENT_CACHE = null;
  return starsCatalogList();
}


function starsCatalogAdjustStock(args) {
  if (!isAdmin_()) throw new Error('Admin only.');
  const code = String(args?.code || '').trim().toUpperCase();
  const delta = Number(args?.delta || 0);
  if (!code) throw new Error('Missing code');
  const newStock = StarsCatalog_adjustStock_(code, delta);
  __CATALOG_ITEMS_CACHE = null;
  __CATALOG_CLIENT_CACHE = null;
  return { ok: true, code, stock: newStock };
}

function starsCatalogDelete(args) {
  if (!isAdmin_()) throw new Error('Admin only.');
  const code = String(args?.code || '').trim().toUpperCase();
  if (!code) throw new Error('Missing code');
  StarsCatalog_delete_(code);
  __CATALOG_ITEMS_CACHE = null;
  __CATALOG_CLIENT_CACHE = null;
  return { ok: true };
}


function getAdminCatalog() {
  requireAdmin_();
  const items = starsCatalogList() || [];
  return items.map(i => ({
    id:       String(i.code || i.id || '').trim().toUpperCase(),
    name:     String(i.label || i.name || '').trim(),
    stars:    Number(i.cost || i.stars || 0),
    stock:    (i.stock != null ? Number(i.stock || 0) : 0),
    redeemed: Number(i.redeemed || 0),
    active:   !!(i.enabled != null ? i.enabled : i.active),
    icon:     String(i.icon || ''),
    ImageURL: String(i.ImageURL || i.imageURL || i.imageUrl || ''),
    Description: String(i.Description || i.description || ''),
    Category: String(i.Category || i.category || '')
  }));
}


var __CATALOG_CONSUMED_ID_SET = null;
function _catalogConsumeSheet_() {
  const ss = SS_();
  const name = (typeof CONFIG !== 'undefined' && CONFIG.STARS_CATALOG_CONSUME_SHEET)
    ? CONFIG.STARS_CATALOG_CONSUME_SHEET
    : 'stars_catalog_consume';

  const headers = [
    'ledgerId',
    'consumedAt',
    'userEmail',
    'userName',
    'catalogCode',
    'qty',
    'stars',
    'approvedAt',
    'approverEmail'
  ];

  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.appendRow(headers);
    return sh;
  }

  // ensure the first N headers match (non-destructive to extra columns)
  const lastCol = Math.max(sh.getLastColumn(), headers.length);
  const row = sh.getRange(1, 1, 1, lastCol).getValues()[0];
  let changed = false;

  headers.forEach((h, i) => {
    if (String(row[i] || '').trim() !== h) {
      row[i] = h;
      changed = true;
    }
  });

  if (changed) sh.getRange(1, 1, 1, lastCol).setValues([row]);
  return sh;
}

function _catalogConsumedIdSet_() {
  if (__CATALOG_CONSUMED_ID_SET) return __CATALOG_CONSUMED_ID_SET;

  const sh = _catalogConsumeSheet_();
  const lastRow = sh.getLastRow();
  const lastCol = Math.max(sh.getLastColumn(), 1);

  const header = sh.getRange(1, 1, 1, lastCol).getValues()[0]
    .map(h => String(h || '').trim().toLowerCase());

  const cLedgerId = header.indexOf('ledgerid');
  const set = new Set();

  if (cLedgerId >= 0 && lastRow >= 2) {
    const ids = sh.getRange(2, cLedgerId + 1, lastRow - 1, 1).getValues();
    ids.forEach(r => {
      const v = String(r[0] || '').trim();
      if (v) set.add(v);
    });
  }

  __CATALOG_CONSUMED_ID_SET = set;
  return set;
}


function StarsCatalog_incrementRedeemed_(catalogCode, qty) {
  const code = String(catalogCode || '').trim().toUpperCase();
  const add  = Math.max(1, Math.floor(Number(qty || 1) || 1));
  if (!code) throw new Error('Missing catalogCode');

  const ss = SS_();
  const sheetName = (CONFIG && CONFIG.STARS_CATALOG_SHEET) ? CONFIG.STARS_CATALOG_SHEET : 'stars_catalog';
  const sh = ss.getSheetByName(sheetName);
  if (!sh) throw new Error(`Sheet "${sheetName}" not found.`);

  const lastRow = sh.getLastRow();
  const lastCol = sh.getLastColumn();
  if (lastRow < 2) throw new Error('Catalog is empty.');

  const header = sh.getRange(1, 1, 1, lastCol).getValues()[0]
    .map(h => String(h || '').trim());
  const idx = {};
  header.forEach((h, i) => idx[String(h).trim().toLowerCase()] = i);

  const cCode     = idx['code'];
  const cRedeemed = idx['redeemed'];

  if (cCode == null) throw new Error('stars_catalog missing "Code" header.');
  if (cRedeemed == null) throw new Error('stars_catalog missing "Redeemed" header.');

  // Find the row with matching Code
  const codes = sh.getRange(2, cCode + 1, lastRow - 1, 1).getValues();
  const pos = codes.findIndex(r => String(r[0] || '').trim().toUpperCase() === code);
  if (pos < 0) throw new Error(`Catalog code not found: ${code}`);

  const rowIndex = 2 + pos;
  const cell = sh.getRange(rowIndex, cRedeemed + 1);
  const cur = Number(cell.getValue() || 0) || 0;
  const next = cur + add;

  cell.setValue(next);
  return { code, redeemed: next };
}

function Stars_catalogConsumeOnApproval_(entry) {
  try {
    if (!entry) return { ok: true, skipped: true, reason: 'no_entry' };

    const id   = String(entry.id || entry.ID || '').trim();
    const act  = String(entry.activityCode || '').trim().toUpperCase();
    const st   = String(entry.status || '').trim().toLowerCase();
    const code = String(entry.catalogCode || '').trim().toUpperCase();

    if (!id) return { ok: true, skipped: true, reason: 'missing_id' };
    if (act !== 'REDEEM') return { ok: true, skipped: true, reason: 'not_redeem' };
    if (st !== 'approved') return { ok: true, skipped: true, reason: 'not_approved' };
    if (!code) return { ok: true, skipped: true, reason: 'no_catalog_code' };

    // Dedupe: if already logged, do nothing
    const consumed = _catalogConsumedIdSet_();
    if (consumed.has(id)) {
      return { ok: true, skipped: true, reason: 'already_consumed' };
    }

    const qty = Math.max(1, Math.floor(Number(entry.qty || 1) || 1));
    const now = new Date();

    let approvedAt = '';
    try {
      const raw = entry.approvedAt || '';
      const d = raw instanceof Date ? raw : (raw ? new Date(raw) : null);
      approvedAt = (d && !isNaN(d)) ? d : '';
    } catch (_) { approvedAt = ''; }

    const sh = _catalogConsumeSheet_();
    sh.appendRow([
      id,
      now,
      String(entry.userEmail || ''),
      String(entry.userName || ''),
      code,
      qty,
      Number(entry.stars || 0),
      approvedAt,
      String(entry.approverEmail || _actorEmail_() || '')
    ]);

    // mark in-memory dedupe set
    consumed.add(id);

    // ===== NEW: update Redeemed counter immediately (no rebuild needed) =====
    try {
      StarsCatalog_incrementRedeemed_(code, qty);
      __CATALOG_ITEMS_CACHE = null;
      __CATALOG_CLIENT_CACHE = null;
    } catch (_) {}

    // Optional: mark dirty so the scheduled rebuild can verify consistency
    try { StarsCatalog_markRedeemedDirty_(); } catch (_) {}

    return { ok: true, skipped: false, reason: 'logged' };

  } catch (e) {
    return { ok: false, skipped: true, reason: String(e && e.message || e) };
  }
}

var __CATALOG_REDEEMED_MAP = null;
function _catalogRedeemedMap_() {
  if (__CATALOG_REDEEMED_MAP) return __CATALOG_REDEEMED_MAP;

  const ss = SS_();
  const map = Object.create(null);

  // 1) Prefer "Redeemed" column in the catalog sheet
  try {
    const catSheetName =
      (typeof CONFIG !== 'undefined' && CONFIG.STARS_CATALOG_SHEET)
        ? CONFIG.STARS_CATALOG_SHEET
        : 'stars_catalog';

    const sh = ss.getSheetByName(catSheetName);
    if (sh && sh.getLastRow() >= 2) {
      const lastRow = sh.getLastRow();
      const lastCol = sh.getLastColumn();

      const hdr = sh.getRange(1, 1, 1, lastCol).getValues()[0]
        .map(h => String(h || '').trim().toLowerCase());

      const cCode = hdr.indexOf('code');
      const cRed  = hdr.indexOf('redeemed');

      if (cCode >= 0 && cRed >= 0) {
        const vals = sh.getRange(2, 1, lastRow - 1, lastCol).getValues();
        vals.forEach(r => {
          const code = String(r[cCode] || '').trim().toUpperCase();
          if (!code) return;
          map[code] = Number(r[cRed] || 0);
        });

        __CATALOG_REDEEMED_MAP = map;
        return map;
      }
    }
  } catch (_) {}

  try {
    const logName =
      (typeof CATALOG_REDEEM_LOG_SHEET !== 'undefined')
        ? CATALOG_REDEEM_LOG_SHEET
        : 'catalog_redeem_log';

    const sh = ss.getSheetByName(logName);
    if (sh && sh.getLastRow() >= 2) {
      const lastRow = sh.getLastRow();
      const lastCol = sh.getLastColumn();

      const hdr = sh.getRange(1, 1, 1, lastCol).getValues()[0]
        .map(h => String(h || '').trim().toLowerCase());

      const cCode = hdr.indexOf('catalogcode');
      const cQty  = hdr.indexOf('qty');

      if (cCode >= 0) {
        const vals = sh.getRange(2, 1, lastRow - 1, lastCol).getValues();
        vals.forEach(r => {
          const code = String(r[cCode] || '').trim().toUpperCase();
          if (!code) return;
          const qty = Math.max(1, Math.floor(Number(r[cQty] || 1)));
          map[code] = (map[code] || 0) + qty;
        });
      }
    }
  } catch (_) {}

  try {
    const sh = ss.getSheetByName('stars_catalog_consume');
    if (sh && sh.getLastRow() >= 2) {
      const lastRow = sh.getLastRow();
      const lastCol = sh.getLastColumn();

      const hdr = sh.getRange(1, 1, 1, lastCol).getValues()[0]
        .map(h => String(h || '').trim().toLowerCase());

      const cCode = hdr.indexOf('catalogcode');
      const cQty  = hdr.indexOf('qty');

      if (cCode >= 0) {
        const vals = sh.getRange(2, 1, lastRow - 1, lastCol).getValues();
        vals.forEach(r => {
          const code = String(r[cCode] || '').trim().toUpperCase();
          if (!code) return;
          const qty = Math.max(1, Math.floor(Number(r[cQty] || 1)));
          map[code] = (map[code] || 0) + qty;
        });
      }
    }
  } catch (_) {}

  __CATALOG_REDEEMED_MAP = map;
  return map;
}

function starsCatalogSetEnabled({ code, enabled } = {}) {
  if (!isAdmin_()) throw new Error('Admin only.');
  code = String(code || '').trim();
  if (!code) throw new Error('Missing code');

  const ss = SS_();
  const sh = ss.getSheetByName('stars_catalog');
  if (!sh) throw new Error('Sheet "stars_catalog" not found');

  const lastRow = sh.getLastRow();
  const lastCol = sh.getLastColumn();
  if (lastRow < 2) return [];

  const header = sh.getRange(1, 1, 1, lastCol).getValues()[0].map(h => String(h || '').trim());
  const idx = Object.create(null);
  header.forEach((h, i) => idx[h.toLowerCase()] = i);

  const cCode    = idx['code'];
  const cEnabled = idx['enabled'];
  if (cCode == null) throw new Error('Missing "Code" column');
  if (cEnabled == null) throw new Error('Missing "Enabled" column');

  const values = sh.getRange(2, 1, lastRow - 1, lastCol).getValues();

  let foundRow = -1;
  for (let r = 0; r < values.length; r++) {
    const rowCode = String(values[r][cCode] || '').trim();
    if (rowCode.toUpperCase() === code.toUpperCase()) {
      foundRow = r;
      break;
    }
  }
  if (foundRow < 0) throw new Error('Catalog item not found: ' + code);

  sh.getRange(foundRow + 2, cEnabled + 1).setValue(!!enabled);
  return starsCatalogList(); 
}

function _normKey_(s) {
  // normalize header keys: "Image URL" -> "imageurl", "image_url" -> "imageurl"
  return String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function _pickIdx_(idxMap, names) {
  for (var i = 0; i < names.length; i++) {
    var k = _normKey_(names[i]);
    if (k in idxMap) return idxMap[k];
  }
  return -1;
}

function _firstNonBlank_() {
  for (var i = 0; i < arguments.length; i++) {
    var v = arguments[i];
    if (v == null) continue;
    var s = String(v).trim();
    if (s) return s;
  }
  return '';
}

function StarsCatalog_getByCode_(code) {
  var C = String(code || '').trim().toUpperCase();
  if (!C) return null;

  var ss = SS_();
  var sheetName =
    (typeof CONFIG !== 'undefined' && CONFIG.STARS_CATALOG_SHEET)
      ? CONFIG.STARS_CATALOG_SHEET
      : 'stars_catalog';

  var sh = ss.getSheetByName(sheetName);
  if (!sh) return null;

  var lastRow = sh.getLastRow();
  var lastCol = sh.getLastColumn();
  if (lastRow < 2 || lastCol < 1) return null;

  var header = sh.getRange(1, 1, 1, lastCol).getValues()[0].map(String);
  var idx = {};
  header.forEach(function (h, i) {
    var nk = _normKey_(h);
    if (nk) idx[nk] = i;
  });

  var cCode = _pickIdx_(idx, ['Code', 'code', 'ID', 'id']);
  if (cCode < 0) return null;

  // Find row position using Code column only (fast)
  var codes = sh.getRange(2, cCode + 1, lastRow - 1, 1).getValues();
  var pos = -1;
  for (var r = 0; r < codes.length; r++) {
    var v = String(codes[r][0] || '').trim().toUpperCase();
    if (v === C) { pos = r; break; }
  }
  if (pos < 0) return null;

  var row = sh.getRange(2 + pos, 1, 1, lastCol).getValues()[0];

  var cImg  = _pickIdx_(idx, ['ImageURL', 'Image Url', 'Image_URL', 'imageURL', 'imageUrl']);
  var cDesc = _pickIdx_(idx, ['Description', 'description', 'Desc', 'Details']);
  var cCat  = _pickIdx_(idx, ['Category', 'category']);

  return {
    code: C,
    ImageURL: (cImg  >= 0 ? String(row[cImg]  || '').trim() : ''),
    Description: (cDesc >= 0 ? String(row[cDesc] || '').trim() : ''),
    Category: (cCat  >= 0 ? String(row[cCat]  || '').trim() : '')
  };
}

function StarsCatalog_markRedeemedDirty_() {
  try {
    PropertiesService.getScriptProperties().setProperty('CAT_REDEEM_DIRTY', '1');
  } catch (_) {}
}

function StarsCatalog_rebuildRedeemedFromLedgerIfStale_(maxAgeSec) {
  const sp = PropertiesService.getScriptProperties();
  const now = Date.now();

  const dirty = (sp.getProperty('CAT_REDEEM_DIRTY') === '1');
  const last  = Number(sp.getProperty('CAT_REDEEM_LAST') || 0);

  const maxMs = Math.max(10, Number(maxAgeSec || 300)) * 1000;
  if (!dirty && last && (now - last) < maxMs) return { ok: true, skipped: true, reason: 'fresh' };

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    // re-check after lock
    const now2 = Date.now();
    const dirty2 = (sp.getProperty('CAT_REDEEM_DIRTY') === '1');
    const last2  = Number(sp.getProperty('CAT_REDEEM_LAST') || 0);
    if (!dirty2 && last2 && (now2 - last2) < maxMs) return { ok: true, skipped: true, reason: 'fresh_after_lock' };

    const res = StarsCatalog_rebuildRedeemedFromLedger(); // your existing heavy rebuild

    sp.setProperty('CAT_REDEEM_LAST', String(Date.now()));
    sp.deleteProperty('CAT_REDEEM_DIRTY');

    __CATALOG_ITEMS_CACHE = null;
    __CATALOG_CLIENT_CACHE = null;

    return { ok: true, skipped: false, result: res };

  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function StarsCatalog_rebuildRedeemedFromLedger() {
  Stars_ensureSheets_();

  const rows = _ledgerRows_() || [];
  const totals = new Map();
  const seenIds = new Set();

  rows.forEach(r => {
    const act = String(r.activityCode || '').trim().toUpperCase();
    const st  = String(r.status || '').trim().toLowerCase();
    if (act !== 'REDEEM') return;
    if (st !== 'approved') return;

    const id = String(r.id || '').trim();
    if (!id || seenIds.has(id)) return;
    seenIds.add(id);

    const code = String(r.catalogCode || '').trim().toUpperCase();
    if (!code) return;

    const qty = Math.max(1, Math.floor(Number(r.qty || 1) || 1));
    totals.set(code, (totals.get(code) || 0) + qty);
  });

  const ss = SS_();
  const sheetName = (CONFIG && CONFIG.STARS_CATALOG_SHEET) ? CONFIG.STARS_CATALOG_SHEET : 'stars_catalog';
  const sh = ss.getSheetByName(sheetName);
  if (!sh) throw new Error(`Sheet "${sheetName}" not found.`);

  const lastRow = sh.getLastRow();
  const lastCol = sh.getLastColumn();
  if (lastRow < 2) return { ok: true, updated: 0 };

  const header = sh.getRange(1, 1, 1, lastCol).getValues()[0].map(h => String(h || '').trim());
  const idx = {};
  header.forEach((h, i) => idx[String(h).trim().toLowerCase()] = i);

  const cCode     = idx['code'];
  const cRedeemed = idx['redeemed'];
  if (cCode == null) throw new Error('stars_catalog missing "Code" header.');
  if (cRedeemed == null) throw new Error('stars_catalog missing "Redeemed" header.');

  const data = sh.getRange(2, 1, lastRow - 1, lastCol).getValues();
  let updated = 0;

  data.forEach((row, i) => {
    const code = String(row[cCode] || '').trim().toUpperCase();
    const val = totals.get(code) || 0;
    if (Number(row[cRedeemed] || 0) !== val) {
      row[cRedeemed] = val;
      updated++;
    }
  });

  sh.getRange(2, 1, lastRow - 1, lastCol).setValues(data);
  return { ok: true, updated, distinctItems: totals.size };
}

var __CATALOG_ITEMS_CACHE = null;
function _catalogItems_() {
  if (__CATALOG_ITEMS_CACHE) return __CATALOG_ITEMS_CACHE;
  __CATALOG_ITEMS_CACHE = starsCatalogList() || [];
  return __CATALOG_ITEMS_CACHE;
}

var __CATALOG_CLIENT_CACHE = null;
function starsGetCatalog(args) {
  args = args || {};
  var includeDisabled = (args.includeDisabled !== false); // default true

  // cache only for includeDisabled=true (common path)
  if (includeDisabled && __CATALOG_CLIENT_CACHE) return __CATALOG_CLIENT_CACHE;

  // Source of truth: admin list already includes redeemed + enabled + stock
  var raw = starsCatalogList(); 
  raw = Array.isArray(raw) ? raw : [];

  var list = raw.map(function (i) {
    var code = String(i.code || '').trim().toUpperCase();

    return {
      // ===== existing member fields (keep stable) =====
      code: code,
      label: String(i.label || '').trim(),
      cost: Number(i.cost || 0) || 0,

      // keep your current semantics:
      stock: (i.stock != null ? Number(i.stock || 0) : undefined),
      enabled: !(i.enabled === false || String(i.enabled).toLowerCase() === 'false'),

      // icon is optional in your sheet; safe default
      icon: String(i.icon || ''),

      // preserve your existing "ImageURL/Description/Category" casing
      ImageURL: String(i.imageUrl || i.ImageURL || '').trim(),
      Description: String(i.description || i.Description || '').trim(),
      Category: String(i.category || i.Category || '').trim(),

      // ===== NEW: redeemed count (global, from sheet column Redeemed) =====
      redeemed: Number(i.redeemed || 0) || 0
    };
  });

  if (!includeDisabled) {
    list = list.filter(function (x) { return !!x.enabled; });
  }

  if (includeDisabled) __CATALOG_CLIENT_CACHE = list;
  return list;
}

function _getCatalogMap_() {
  const list = _catalogItems_();
  const map = {};
  list.forEach(i => {
    const code = String(i.code || '').trim().toUpperCase();
    if (!code) return;
    map[code] = {
      code,
      label: String(i.label || code),
      cost: Number(i.cost || 0),
      ImageURL: String(i.imageUrl || i.ImageURL || '').trim(),
      Description: String(i.description || i.Description || '').trim(),
      Category: String(i.category || i.Category || '').trim()
    };
  });
  return map;
}

function _catalogFindItem_(code) {
  const C = String(code || '').trim().toUpperCase();
  if (!C) return null;

  const items = _catalogItems_();
  const raw = items.find(x => String(x.code || '').trim().toUpperCase() === C);
  if (!raw) return null;

  return {
    code: C,
    label: String(raw.label || C),
    cost: Number(raw.cost || 0),
    enabled: !!raw.enabled,
    hasStock: raw.stock != null,              // stock-tracked if column exists
    stock: (raw.stock != null ? Number(raw.stock || 0) : null),

    ImageURL: String(raw.imageUrl || '').trim(),
    Description: String(raw.description || '').trim(),
    Category: String(raw.category || '').trim()
  };
}

function StarsCatalog_rebuildRedeemedFromLedger_trigger_() {
  // rebuild if dirty or older than 1 hour
  StarsCatalog_rebuildRedeemedFromLedgerIfStale_(3600);
}

function StarsCatalog_installRedeemRebuildTrigger_() {
  const handler = 'StarsCatalog_rebuildRedeemedFromLedger_trigger_';

  // remove duplicates
  ScriptApp.getProjectTriggers().forEach(t => {
    if (t.getHandlerFunction && t.getHandlerFunction() === handler) {
      ScriptApp.deleteTrigger(t);
    }
  });

  ScriptApp.newTrigger(handler).timeBased().everyHours(1).create();
}
