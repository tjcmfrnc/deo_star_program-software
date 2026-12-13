function StarsCatalog_ensureSheet_(){
  Stars_ensureSheets_();
  return SS_().getSheetByName(CONFIG.STARS_CATALOG_SHEET);
}

function StarsCatalog_upsert_(item) {
  if (!item) throw new Error('Missing item');

  const sh = StarsCatalog_ensureSheet_();

  const lock = LockService.getDocumentLock();
  lock.waitLock(30000);
  try {
    const lastCol = sh.getLastColumn();
    if (lastCol < 1) throw new Error('Catalog sheet has no headers.');

    const headers = sh.getRange(1, 1, 1, lastCol).getValues()[0]
      .map(h => String(h || '').trim().toLowerCase());

    // required column (throws if missing)
    function colReq(name) {
      const i = headers.indexOf(name);
      if (i < 0) throw new Error(`Stars catalog missing header "${name}"`);
      return i + 1;
    }

    // optional/aliased column (throws if none found)
    function colAny(names) {
      for (const n of names) {
        const i = headers.indexOf(String(n).toLowerCase());
        if (i >= 0) return i + 1;
      }
      throw new Error(`Stars catalog missing header (any of): ${names.join(', ')}`);
    }

    const cCode    = colReq('code');
    const cLabel   = colReq('label');
    const cCost    = colReq('cost');
    const cStock   = colReq('stock');
    const cEnabled = colReq('enabled');

    const cImageUrl    = colAny(['imageurl', 'image_url', 'image url']);
    const cDescription = colAny(['description', 'desc']);
    const cCategory    = colAny(['category', 'cat']);

    const code = String(item.code || '').trim().toUpperCase();
    if (!code) throw new Error('Missing code');

    const costN = Number(item.cost);
    const cost  = Number.isFinite(costN) ? costN : 0;

    const stockN = Number(item.stock);
    const stock  = Number.isFinite(stockN) ? Math.max(0, stockN) : 0;

    const enabled = (function parseBool(v, def) {
      if (v === true || v === false) return v;
      if (v == null) return def;
      const s = String(v).trim().toLowerCase();
      if (['1','true','yes','y','on'].includes(s)) return true;
      if (['0','false','no','n','off',''].includes(s)) return false;
      return def;
    })(item.enabled, true);

    const imageUrl    = String(item.imageURL ?? item.imageUrl ?? '').trim();
    const description = String(item.description ?? '').trim();
    const category    = String(item.category ?? '').trim();

    // Find existing row by scanning CODE column
    const lastRow = sh.getLastRow();
    let rowIdx = lastRow + 1;

    if (lastRow >= 2) {
      const codes = sh.getRange(2, cCode, lastRow - 1, 1).getDisplayValues()
        .map(r => String(r[0] || '').trim().toUpperCase());

      const pos = codes.findIndex(x => x === code);
      if (pos >= 0) rowIdx = 2 + pos;
    } else {
      rowIdx = 2;
    }

    // Update full row (preserve other columns)
    const row = (rowIdx <= lastRow)
      ? sh.getRange(rowIdx, 1, 1, lastCol).getValues()[0]
      : new Array(lastCol).fill('');

    row[cCode - 1]        = code;
    row[cLabel - 1]       = String(item.label || '').trim();
    row[cCost - 1]        = cost;
    row[cStock - 1]       = stock;
    row[cEnabled - 1]     = enabled;

    // NEW writes
    row[cImageUrl - 1]    = imageUrl;
    row[cDescription - 1] = description;
    row[cCategory - 1]    = category;

    sh.getRange(rowIdx, 1, 1, lastCol).setValues([row]);

  } finally {
    lock.releaseLock();
  }
}


function StarsCatalog_delete_(code){
  const sh = StarsCatalog_ensureSheet_();
  const headers = sh.getRange(1,1,1,sh.getLastColumn()).getValues()[0].map(h=>String(h||'').trim().toLowerCase());
  const cCode = headers.indexOf('code') + 1;
  const lastRow = sh.getLastRow();
  if (lastRow < 2) throw new Error('Catalog empty');

  const codes = sh.getRange(2, cCode, lastRow-1, 1).getValues().map(r => String(r[0]||'').trim().toUpperCase());
  const want = String(code||'').trim().toUpperCase();
  const pos = codes.findIndex(x => x === want);
  if (pos < 0) throw new Error('Item not found');
  sh.deleteRow(2 + pos);
}

function StarsCatalog_adjustStock_(code, delta){
  const sh = StarsCatalog_ensureSheet_();
  const headers = sh.getRange(1,1,1,sh.getLastColumn()).getValues()[0].map(h=>String(h||'').trim().toLowerCase());
  const cCode = headers.indexOf('code') + 1;
  const cStock = headers.indexOf('stock') + 1;
  const lastRow = sh.getLastRow();
  if (lastRow < 2) throw new Error('Catalog empty');

  const codes = sh.getRange(2, cCode, lastRow-1, 1).getValues().map(r => String(r[0]||'').trim().toUpperCase());
  const want = String(code||'').trim().toUpperCase();
  const pos = codes.findIndex(x => x === want);
  if (pos < 0) throw new Error('Item not found');

  const rowIdx = 2 + pos;
  const cur = Number(sh.getRange(rowIdx, cStock).getValue() || 0);
  const next = Math.max(0, cur + Number(delta||0));
  sh.getRange(rowIdx, cStock).setValue(next);
  return next;
}

// ===== ANNOUNCEMENTS REPO =====
var STARS_ANNOUNCEMENT_HEADERS_ = [
  'ID',
  'Title',
  'Summary',
  'Details',
  'Category',
  'Version',
  'PublishAt',
  'Status',
  'Pinned',
  'ActionLabel',
  'ActionURL',
  'CreatedAt',
  'UpdatedAt',
  'CreatedBy',
  'UpdatedBy'
];


function StarsCatalog_list_(){
  return Stars_catalogListRaw_(); 
}

function CatalogRepo_getAllItems() {
  // Admin gate (same style as starsCatalogList)
  if (!isAdmin_()) throw new Error('Admin only.');
  // Return full catalog (enabled + disabled + stock)
  return StarsCatalog_list_(); // wraps Stars_catalogListRaw_()
}
