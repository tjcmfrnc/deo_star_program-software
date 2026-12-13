function Stars_ensureSheets_() {
  const ss = SS_();

  // --- Settings ---
  let set = ss.getSheetByName(CONFIG.STARS_SETTINGS_SHEET);
  if (!set) {
    set = ss.insertSheet(CONFIG.STARS_SETTINGS_SHEET);
    set.getRange(1,1,1,6)
      .setValues([['Code','Label','BaseStars','NeedsApproval','NeedsCompletion','Source']])
      .setFontWeight('bold');
    if (CONFIG.DEFAULT_ACTIVITIES?.length) {
      set.getRange(2,1,CONFIG.DEFAULT_ACTIVITIES.length,6)
        .setValues(CONFIG.DEFAULT_ACTIVITIES);
    }
  }

  // --- Ledger: add CatalogCode + Qty if missing ---
  let led = ss.getSheetByName(CONFIG.STARS_LEDGER_SHEET);
  if (!led) {
    led = ss.insertSheet(CONFIG.STARS_LEDGER_SHEET);
    led.getRange(1,1,1,16).setValues([[
      'ID','Timestamp','UserEmail','UserName','ActivityCode','ActivityLabel','Subtype','Stars',
      'Reference','ProofURL','Status','ApproverEmail','ApprovalNote','ApprovedAt','CatalogCode','Qty'
    ]]).setFontWeight('bold');
  } else {
    const hdr = led.getRange(1,1,1,Math.max(led.getLastColumn(), 14))
                   .getValues()[0]
                   .map(h => String(h||'').trim());
    const want = [
      'ID','Timestamp','UserEmail','UserName','ActivityCode','ActivityLabel','Subtype','Stars',
      'Reference','ProofURL','Status','ApproverEmail','ApprovalNote','ApprovedAt','CatalogCode','Qty'
    ];
    let changed = false;
    for (let i = 0; i < want.length; i++) {
      if (!hdr[i]) { changed = true; }
    }
    if (hdr.length < want.length) {
      led.getRange(1, hdr.length+1, 1, want.length - hdr.length)
         .setValues([want.slice(hdr.length)]);
      changed = true;
    }
    const nowHdr = led.getRange(1,1,1,Math.max(led.getLastColumn(), want.length)).getValues()[0];
    let wrote = false;
    for (let i=0;i<want.length;i++){
      if (!String(nowHdr[i]||'').trim()) {
        nowHdr[i] = want[i];
        wrote = true;
      }
    }
    if (wrote) {
      led.getRange(1,1,1,want.length).setValues([nowHdr]);
      changed = true;
    }
    if (changed) led.setFrozenRows(1);
  }

  try {
    led.getRange(1, 2, led.getMaxRows(), 1).setNumberFormat('yyyy-mm-dd hh:mm:ss');

    // ApprovedAt is column 14 in your canonical header
    led.getRange(1, 14, led.getMaxRows(), 1).setNumberFormat('yyyy-mm-dd hh:mm:ss');
  } catch (_) {}

  // --- Balance ---
  let bal = ss.getSheetByName(CONFIG.STARS_BALANCE_SHEET);
  if (!bal) {
    bal = ss.insertSheet(CONFIG.STARS_BALANCE_SHEET);
    bal.getRange(1,1,1,5)
       .setValues([['UserEmail','UserName','StarsEarned','StarsRedeemed','StarsAvailable']])
       .setFontWeight('bold');
  }

  // --- Catalog: schema = Code | Label | Cost | Stock | Enabled | ImageURL | Description | Category | Redeemed ---
  let cat = ss.getSheetByName(CONFIG.STARS_CATALOG_SHEET);
  if (!cat) {
    cat = ss.insertSheet(CONFIG.STARS_CATALOG_SHEET);
    // New sheets: full 9-column header
    cat.getRange(1,1,1,9)
       .setValues([[
         'Code','Label','Cost','Stock','Enabled','ImageURL','Description','Category','Redeemed'
       ]])
       .setFontWeight('bold');

    if (CONFIG.DEFAULT_CATALOG?.length) {
      // Seed from legacy [Code, Item, CostStars, Active]
      const mapped = CONFIG.DEFAULT_CATALOG.map(r => [
        r[0],                  // Code
        r[1],                  // Item -> Label
        Number(r[2]||0),       // CostStars -> Cost
        0,                     // Stock
        !!r[3],                // Active -> Enabled
        '',                    // ImageURL
        '',                    // Description
        '',                    // Category
        0                      // Redeemed (start at 0)
      ]);
      cat.getRange(2,1,mapped.length,9).setValues(mapped);
    }
  } else {
    // migrate legacy headers if needed (first 5 core columns)
    const lastCol = Math.max(5, cat.getLastColumn());
    const hdrFull = cat.getRange(1,1,1,lastCol)
                       .getValues()[0]
                       .map(h => String(h||'').trim());
    const core = hdrFull.slice(0,5);
    const wantCore = ['Code','Label','Cost','Stock','Enabled'];

    if (core.join('|') !== wantCore.join('|')) {
      // Support legacy [Code, Item, CostStars, Active]
      const idx = {};
      hdrFull.forEach((h,i)=> idx[h.toLowerCase()] = i+1);

      // Add missing columns for Stock / Enabled (legacy)
      if (!idx['stock']) {
        const newCol = cat.getLastColumn() + 1;
        cat.getRange(1, newCol).setValue('Stock');
        const lastRow = cat.getLastRow();
        if (lastRow >= 2) {
          cat.getRange(2, newCol, lastRow-1, 1).setValue(0);
        }
      }
      if (!idx['enabled'] && !idx['active']) {
        const newCol = cat.getLastColumn() + 1;
        cat.getRange(1, newCol).setValue('Enabled');
        const lastRow = cat.getLastRow();
        if (lastRow >= 2) {
          cat.getRange(2, newCol, lastRow-1, 1).setValue(true);
        }
      }
      // Rename the first 5 headers to the canonical set
      cat.getRange(1,1,1,5).setValues([wantCore]);
    }

    // Ensure UI columns exist: ImageURL, Description, Category, Redeemed
    const hdr2 = cat.getRange(1,1,1,cat.getLastColumn())
                    .getValues()[0]
                    .map(h => String(h||'').trim());
    const idx2 = {};
    hdr2.forEach((h,i) => { idx2[String(h).toLowerCase()] = i + 1; }); // 1-based

    const ensureCol = (name, defaultValue) => {
      const key = String(name).toLowerCase();
      if (!idx2[key]) {
        const col = cat.getLastColumn() + 1;
        cat.getRange(1, col).setValue(name);
        const lastRow = cat.getLastRow();
        if (lastRow >= 2 && defaultValue !== undefined) {
          cat.getRange(2, col, lastRow - 1, 1).setValue(defaultValue);
        }
        idx2[key] = col;
      }
    };

    ensureCol('ImageURL', '');
    ensureCol('Description', '');
    ensureCol('Category', '');
    ensureCol('Redeemed', 0);
  }
}

function Stars_loadCatalog_() {
  Stars_ensureSheets_();
  const sh = SS_().getSheetByName(CONFIG.STARS_CATALOG_SHEET);
  const last = sh.getLastRow();
  if (last < 2) return [];

  // Read a wider header row so we can pick up optional UI columns
  const header = sh
    .getRange(1, 1, 1, Math.max(9, sh.getLastColumn()))  // 9 to cover all: Code..Redeemed
    .getValues()[0]
    .map(h => String(h || '').trim());

  const idx = {};
  header.forEach((h, i) => (idx[String(h).toLowerCase()] = i));

  const getIdx = (...names) => {
    for (const n of names) {
      const k = String(n).toLowerCase();
      if (idx[k] != null) return idx[k]; // 0-based
    }
    return -1;
  };

  // Core columns (existing behavior)
  const cCode   = getIdx('Code');
  const cItem   = getIdx('Item', 'Label', 'Name');
  const cCost   = getIdx('CostStars', 'Cost', 'Price');
  const cActive = getIdx('Enabled', 'Active');
  const cStock  = getIdx('Stock', 'StockOnHand', 'OnHand', 'Stock On Hand');

  const cCategory    = getIdx('Category', 'Group', 'Type');
  const cDescription = getIdx('Description', 'Desc', 'Details');
  const cImage       = getIdx('ImageURL', 'Image Url', 'Image', 'ImageLink', 'Image Link', 'Icon');
  const cRedeemed    = getIdx('Redeemed');  

  const rows = sh
    .getRange(2, 1, last - 1, sh.getLastColumn())
    .getValues()
    .map(r => {
      const enabled  = (cActive >= 0)
        ? (r[cActive] === true || String(r[cActive]).toLowerCase() === 'true')
        : true;
      const stock    = (cStock    >= 0) ? Number(r[cStock]    || 0) : 0;
      const redeemed = (cRedeemed >= 0) ? Number(r[cRedeemed] || 0) : 0;

      return {
        code:  cCode  >= 0 ? String(r[cCode]  || '').trim().toUpperCase() : '',
        label: cItem  >= 0 ? String(r[cItem]  || '').trim() : '',
        cost:  cCost  >= 0 ? Number(r[cCost]  || 0) : 0,
        enabled,
        stock,

        // ---- Extra UI fields (optional; may be empty) ----
        category:    cCategory    >= 0 ? String(r[cCategory]    || '').trim() : '',
        description: cDescription >= 0 ? String(r[cDescription] || '').trim() : '',
        imageUrl:    cImage       >= 0 ? String(r[cImage]       || '').trim() : '',

        // ---- New tracking field ----
        redeemed     // numeric counter from the sheet
      };
    });
  return rows.filter(x => x.code && x.label && x.cost > 0 && x.enabled);
}

function Stars_catalogListRaw_() {
  // same as Stars_loadCatalog_ but returns ALL rows (enabled or not)
  Stars_ensureSheets_();
  const sh = SS_().getSheetByName(CONFIG.STARS_CATALOG_SHEET);
  const last = sh.getLastRow();
  if (last < 2) return [];

  const header = sh.getRange(1,1,1,Math.max(5, sh.getLastColumn())).getValues()[0].map(h => String(h||'').trim());
  const idx = {}; header.forEach((h,i)=> idx[String(h).toLowerCase()] = i);
  const gi = (n)=> idx[String(n).toLowerCase()] ?? -1;

  const cCode   = gi('Code');
  const cItem   = gi('Item')>=0?gi('Item'):gi('Label');
  const cCost   = gi('CostStars')>=0?gi('CostStars'):gi('Cost');
  const cActive = gi('Enabled')>=0?gi('Enabled'):gi('Active');
  const cStock  = (gi('StockOnHand')>=0?gi('StockOnHand'): (gi('Stock')>=0?gi('Stock'): -1));

  return sh.getRange(2,1,last-1,sh.getLastColumn()).getValues().map(r => ({
    code:  cCode>=0 ? String(r[cCode] || '').trim().toUpperCase() : '',
    label: cItem>=0 ? String(r[cItem] || '').trim() : '',
    cost:  cCost>=0 ? Number(r[cCost] || 0) : 0,
    enabled: (cActive >= 0) ? (r[cActive] === true || String(r[cActive]).toLowerCase() === 'true') : true,
    stock:   (cStock  >= 0) ? Number(r[cStock] || 0) : 0
  }));
}

function StarsCatalogAdjustStock_internal_(code, delta) {
  const sh = SS_().getSheetByName(CONFIG.STARS_CATALOG_SHEET);
  const last = sh.getLastRow();
  if (last < 2) return;

  const header = sh.getRange(1,1,1,Math.max(5, sh.getLastColumn()))
                   .getValues()[0]
                   .map(h => String(h||'').trim());
  const idx = {}; header.forEach((h,i)=> idx[String(h).toLowerCase()] = i); // 0-based

  // IMPORTANT: use ?? so index 0 is not treated as "missing"
  const cCode  = (idx['code'] ?? -1);
  const cStock = (idx['stock'] ?? idx['stockonhand'] ?? idx['stock on hand'] ?? -1);
  if (cCode < 0 || cStock < 0) return;

  const codes = sh.getRange(2, cCode+1, last-1, 1).getValues()
                  .map(v => String(v[0]||'').trim().toUpperCase());
  const want = String(code||'').trim().toUpperCase();
  const pos = codes.findIndex(v => v === want);
  if (pos < 0) return;

  const r = 2 + pos;
  const cur = Number(sh.getRange(r, cStock+1).getValue() || 0);
  const next = Math.max(0, cur + Number(delta||0));
  sh.getRange(r, cStock+1).setValue(next);
}


function Stars_getAvailableForEmail_(email){ 
  Stars_recalcBalances_();
  const bal = SS_().getSheetByName(CONFIG.STARS_BALANCE_SHEET);
  const last = bal.getLastRow();
  if (last < 2) return 0;
  const vals = bal.getRange(2,1,last-1,5).getValues();
  const row = vals.find(r => String(r[0]||'').toLowerCase() === String(email||'').toLowerCase());
  return row ? Number(row[4]||0) : 0;
}

function Stars_loadSettings_() {
  Stars_ensureSheets_();

  const sh = SS_().getSheetByName(CONFIG.STARS_SETTINGS_SHEET);
  if (!sh) {
    throw new Error('Stars settings sheet not found: ' + CONFIG.STARS_SETTINGS_SHEET);
  }

  const last = sh.getLastRow();
  const vals = last < 2
    ? []
    : sh.getRange(2, 1, last - 1, 6).getValues();

  const items = vals
    .map(r => {
      const code = String(r[0] || '').trim().toUpperCase();
      if (!code) return null; // skip empty rows

      return {
        code: code,
        label: r[1] || code,
        baseStars: Number(r[2]) || 0,
        needsApproval: !!r[3],
        needsCompletion: !!r[4],
        source: r[5] || ''
      };
    })
    .filter(Boolean);

  const byCode = {};
  items.forEach(a => {
    byCode[a.code] = a;
  });

  return { list: items, byCode };
}


function Stars_appendLedger_(entry) {
  Stars_ensureSheets_();
  const led = SS_().getSheetByName(CONFIG.STARS_LEDGER_SHEET);
  const id = entry.id || Utilities.getUuid();

  const ts = (entry.timestamp instanceof Date)
    ? entry.timestamp
    : new Date(entry.timestamp || Date.now());

  // Ensure we write all 16 columns in the correct order
  const row = [
    id, ts,
    entry.userEmail||'', entry.userName||'',
    entry.activityCode||'', entry.activityLabel||'',
    entry.subtype||'',
    Number(entry.stars||0),
    entry.reference||'', entry.proofURL||'',
    entry.status||'Pending',
    entry.approverEmail||'',
    entry.approvalNote||'',
    entry.approvedAt||'',
    entry.catalogCode || '',
    Number(entry.qty || 0)
  ];
  led.appendRow(row);
  const affectsWeeklyRanking = String(entry.status || '').trim().toLowerCase() === 'approved' &&
    String(entry.activityCode || '').trim().toUpperCase() !== 'REDEEM' &&
    Number(entry.stars || 0) > 0;
  if (affectsWeeklyRanking) {
    try {
      if (typeof StarsPresence_invalidateActiveAvatarSet_ === 'function') {
        StarsPresence_invalidateActiveAvatarSet_();
      }
    } catch (_) {}
  }
  return id;
}


// ==== Spreadsheet helpers ====

function getSheet_(name) { return SS_().getSheetByName(name); }

// ==== Robust ledger reader (by header text, with diagnostics) ====
function Stars_readLedger_() {
  const SHEET = CONFIG.STARS_LEDGER_SHEET || 'stars_ledger';
  const ss = SS_();
  const sh = ss.getSheetByName(SHEET);
  if (!sh) throw new Error(`Sheet "${SHEET}" not found in "${ss.getName()}".`);

  const lastRow = sh.getLastRow(), lastCol = sh.getLastColumn();
  if (lastRow < 2 || lastCol < 1) return [];

  const data    = sh.getRange(1, 1, lastRow, lastCol).getValues();
  const headers = data[0].map(h => String(h || '').trim());
  const headersLc = headers.map(h => h.toLowerCase());

  const getIdx = (aliases) => {
    for (const a of aliases) {
      const i = headersLc.indexOf(String(a).toLowerCase());
      if (i !== -1) return i;
    }
    return -1;
  };

  const col = {
    id:            getIdx(['id','ID']),
    timestamp:     getIdx(['timestamp','Timestamp']),
    userEmail:     getIdx(['userEmail','UserEmail','email','Email']),
    userName:      getIdx(['userName','UserName','name','Name']),
    activityCode:  getIdx(['activityCode','ActivityCode']),
    activityLabel: getIdx(['activityLabel','ActivityLabel']),
    subtype:       getIdx(['subtype','Subtype']),
    stars:         getIdx(['stars','Stars']),
    reference:     getIdx(['reference','Reference']),
    proofURL:      getIdx(['proofURL','ProofURL','proofUrl','ProofUrl']),
    status:        getIdx(['status','Status']),
    approverEmail: getIdx(['approverEmail','ApproverEmail']),
    approvalNote:  getIdx(['approvalNote','ApprovalNote']),
    approvedAt:    getIdx(['approvedAt','ApprovedAt']),
    catalogCode:   getIdx(['catalogcode','CatalogCode']),
    qty:           getIdx(['qty','Qty'])
  };

  const requiredKeys = ['id','timestamp','userEmail','userName','activityCode','activityLabel','stars','status'];
  const missing = requiredKeys.filter(k => col[k] === -1);
  if (missing.length) {
    throw new Error(`Missing required header(s): ${missing.join(', ')}. Found: ${headers.join(' | ')}`);
  }

  const out = [];
  for (let r = 1; r < data.length; r++) {
    const row = data[r];
    const id = String(row[col.id] || '').trim();
    if (!id) continue;

    out.push({
      id,
      timestamp:     row[col.timestamp],
      userEmail:     col.userEmail     !== -1 ? String(row[col.userEmail] || '').trim() : '',
      userName:      col.userName      !== -1 ? String(row[col.userName]  || '').trim() : '',
      activityCode:  col.activityCode  !== -1 ? String(row[col.activityCode]  || '').trim() : '',
      activityLabel: col.activityLabel !== -1 ? String(row[col.activityLabel] || '').trim() : '',
      subtype:       col.subtype       !== -1 ? String(row[col.subtype] || '').trim() : '',
      stars:         col.stars         !== -1 ? Number(row[col.stars] || 0) : 0,
      reference:     col.reference     !== -1 ? String(row[col.reference] || '').trim() : '',
      proofURL:      col.proofURL      !== -1 ? String(row[col.proofURL]  || '').trim() : '',
      status:        col.status        !== -1 ? String(row[col.status] || 'Pending').trim() : 'Pending',
      approverEmail: col.approverEmail !== -1 ? String(row[col.approverEmail] || '').trim() : '',
      approvalNote:  col.approvalNote  !== -1 ? String(row[col.approvalNote]  || '').trim() : '',
      approvedAt:    col.approvedAt    !== -1 ? row[col.approvedAt] : '',
      catalogCode:   col.catalogCode   !== -1 ? String(row[col.catalogCode] || '').trim().toUpperCase() : '',
      qty:           col.qty           !== -1 ? Number(row[col.qty] || 0) : 0
    });
  }
  return out;
}



function Stars_writeLedger_(rows) {
  Stars_ensureSheets_();
  const ss = SS_();
  const sh = ss.getSheetByName(CONFIG.STARS_LEDGER_SHEET || 'stars_ledger');
  if (!sh) throw new Error('stars_ledger not found');

  // Keep formats; only clear values
  sh.clearContents();

  const headers = [
    'ID','Timestamp','UserEmail','UserName','ActivityCode','ActivityLabel','Subtype','Stars',
    'Reference','ProofURL','Status','ApproverEmail','ApprovalNote','ApprovedAt','CatalogCode','Qty'
  ];
  sh.getRange(1,1,1,headers.length).setValues([headers]).setFontWeight('bold');

  if (rows && rows.length) {
    const arr = rows.map(e => ([
      e.id,
      e.timestamp,                     // must be Date (or a datetime string)
      e.userEmail,
      e.userName,
      e.activityCode,
      e.activityLabel,
      e.subtype,
      Number(e.stars||0),
      e.reference,
      e.proofURL,
      e.status,
      e.approverEmail,
      e.approvalNote,
      e.approvedAt,
      e.catalogCode || '',
      Number(e.qty || 0)
    ]));
    sh.getRange(2,1,arr.length,headers.length).setValues(arr);

    // Re-apply datetime formatting
    sh.getRange(2, 2, arr.length, 1).setNumberFormat('yyyy-mm-dd hh:mm:ss');   // Timestamp
    sh.getRange(2,14, arr.length, 1).setNumberFormat('yyyy-mm-dd hh:mm:ss');   // ApprovedAt
  }

  sh.setFrozenRows(1);
  try {
    if (typeof StarsPresence_invalidateActiveAvatarSet_ === 'function') {
      StarsPresence_invalidateActiveAvatarSet_();
    }
  } catch (_) {}
}



function Stars_recalcBalances_(fallbackNameResolver) {
  Stars_ensureSheets_();

  const ss = SS_();
  const ledger = Stars_readLedger_() || [];

  const byEmail = new Map();

  const normStatus = s => String(s || '').trim().toLowerCase();
  const normCode   = s => String(s || '').trim().toUpperCase();

  ledger.forEach(e => {
    const email = String(e.userEmail || '').trim().toLowerCase();
    if (!email) return;

    // Background jobs can supply a fallback without requiring an interactive viewer.
    const name = String(e.userName || '').trim() ||
      (typeof fallbackNameResolver === 'function' ? fallbackNameResolver(email) : resolveUserName_(email)) || email;

    const status = normStatus(e.status);
    const code   = normCode(e.activityCode);
    const stars  = Number(e.stars || 0);

    // Active claim statuses for "reservation"
    const isPendingLike = (status === 'pending' || status === 'submitted' || status === '');
    const isApproved    = (status === 'approved');

    let row = byEmail.get(email);
    if (!row) {
      row = { email, name, earned: 0, redeemed: 0 };
      byEmail.set(email, row);
    } else if (!row.name && name) {
      row.name = name;
    }

    // 1) Earned stars only become real when Approved (non-REDEEM)
    if (isApproved) {
      if (code !== 'REDEEM' && stars > 0) row.earned += stars;

      // Any approved negative stars reduce balance (covers REDEEM + future penalty adjustments)
      if (stars < 0) row.redeemed += Math.abs(stars);
      return;
    }

    // 2) Reservation: Pending/Submtted REDEEM deducts immediately
    if (isPendingLike) {
      if (code === 'REDEEM' && stars < 0) {
        row.redeemed += Math.abs(stars);
      }
      return;
    }

    // 3) Rejected/Cancelled/etc: ignored → refund happens automatically
  });

  // Write to balance sheet (Email | Name | Earned | Redeemed | Available)
  const BAL = CONFIG.STARS_BALANCE_SHEET || 'stars_balance';
  let sh = ss.getSheetByName(BAL);
  if (!sh) sh = ss.insertSheet(BAL);

  const header = ['Email', 'Name', 'Earned', 'Redeemed', 'Available'];
  sh.clearContents();
  sh.getRange(1, 1, 1, header.length).setValues([header]).setFontWeight('bold');

  const rows = Array.from(byEmail.values())
    .sort((a, b) => (a.name || a.email).localeCompare(b.name || b.email))
    .map(u => {
      const earned = roundStars2_(u.earned);
      const redeemed = roundStars2_(u.redeemed);
      const available = roundStars2_(earned - redeemed);
      return [u.email, u.name, earned, redeemed, available];
    });

  if (rows.length) sh.getRange(2, 1, rows.length, header.length).setValues(rows);
  sh.setFrozenRows(1);
}


function Stars_findIssueAcrossQueues_(issueKey) {
  const ids = Object.values(CONFIG.QUEUES).map(x=>x.id);
  for (const q of ids) {
    const rows = Repo_readAllObjectsForQueue_(q);
    const hit = rows.find(r => String(r.key || r.issueKey).toUpperCase() === String(issueKey).toUpperCase());
    if (hit) return hit;
  }
  return null;
}

// ===== Admin Directory (sheet-backed) =====
