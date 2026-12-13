function starsRedeemItem(payload) {
  Stars_ensureSheets_();
  const viewer = getViewer_();

  const lock = LockService.getDocumentLock();
  lock.waitLock(30000);
  try {
    Stars_recalcBalances_();

    const cfg = Stars_loadSettings_();
    const codeFromPayload = String(payload && payload.activityCode || 'REDEEM');
    const a = cfg.byCode[codeFromPayload] || cfg.byCode['REDEEM'];
    if (!a) throw new Error('Unknown redemption activity code.');

    const { entry, availableBefore, amount } =
      _buildRedeemEntryForUser_(viewer, payload || {}, a);

    var reserved = null;
    try {
      // Reserve stock immediately if catalog item was chosen
      if (entry.catalogCode) {
        reserved = _catalogReserve_(entry.catalogCode, entry.qty);
      }

      const id = Stars_appendLedger_(entry);
      // If redemption is auto-approved, count it immediately
      try {
        if (String(entry.status || '').trim().toLowerCase() === 'approved' && entry.catalogCode) {
          Stars_catalogConsumeOnApproval_({
            id: id,
            activityCode: 'REDEEM',
            status: 'Approved',
            catalogCode: entry.catalogCode,
            qty: entry.qty
          });
        }
      } catch (_) {}

      _invalidateLedgerCache_();
      Stars_recalcBalances_();

      return (function(){
        try {
          const ref = String(entry.reference || '').trim().toUpperCase();
          if (/[A-Z]+-\d+/.test(ref)) Repo_recomputeClaimStatusForKey_(ref);
        } catch (_) {}

        const availableAfter = Stars_getAvailableForEmail_(viewer.email);

        return {
          ok: true,
          id: id,
          status: entry.status,
          amount: amount,
          availableBefore: availableBefore,
          availableAfter: availableAfter
        };
      })();

    } catch (e) {
      // If ledger append failed AFTER reserving stock, rollback stock
      try {
        if (reserved && reserved.changed) {
          _catalogRelease_(reserved.code, reserved.qty);
        }
      } catch (_) {}
      throw e;
    }
  } finally {
    try { lock.releaseLock(); } catch (e) {}
  }
}

function _buildRedeemEntryForUser_(viewer, payload, a) {
  if (!viewer || !viewer.email) throw new Error('No viewer/email resolved.');
  if (!a) throw new Error('Activity REDEEM not configured.');

  const clean = payload || {};
  const qty = Math.max(1, Number(clean.qty || 1));

  const rawCode = String(clean.catalogCode || '').trim().toUpperCase();
  let amount = Number(clean.redeemAmount || 0);
  let subtype = clean.subtype || '';
  let catalogCode = '';

  if (rawCode) {
    var item = _catalogFindItem_(rawCode);
    if (!item) throw new Error('Catalog item not found.');
    if (!item.enabled) throw new Error('Catalog item is disabled.');

    if (item.hasStock) {
      if (item.stock < qty) {
        throw new Error(`Insufficient stock for "${item.label}". Remaining: ${item.stock}, need ${qty}.`);
      }
    }

    catalogCode = item.code;
    amount = Number(item.cost || 0) * qty;
    subtype = `${item.label} ×${qty}`;
  }

  amount = roundStars2_(amount);

  if (!amount || amount <= 0) {
    throw new Error('Provide a redemption amount > 0.');
  }

  const availableBefore = Stars_getAvailableForEmail_(viewer.email);
  if (availableBefore < amount) {
    throw new Error(`Insufficient balance. You have ${availableBefore}★, need ${amount}★.`);
  }

  const status = a.needsApproval ? 'Pending' : 'Approved';

  const entry = {
    id: Utilities.getUuid(),
    timestamp: new Date(),
    userEmail: viewer.email,
    userName: viewer.name,
    activityCode: a.code,
    activityLabel: a.label,
    subtype,
    stars: -roundStars2_(Math.abs(amount)),
    reference: clean.reference || '',
    proofURL: clean.proofURL || '',
    status,
    approverEmail: '',
    approvalNote: '',
    approvedAt: '',
    catalogCode,
    qty,

    catalogImageURL: item ? String(item.ImageURL || '') : '',
    catalogDescription: item ? String(item.Description || '') : '',
    catalogCategory: item ? String(item.Category || '') : ''
  };
  return { entry, availableBefore, amount };
}


function starsListMyRedemptions() {
  try {
    const me = getViewer_(); // {email,name}
    const email = String(me.email || '').toLowerCase();
    const rows = _ledgerRows_();


    const mine = rows
      .filter(r =>
        String(r.userEmail || '').toLowerCase() === email &&
        String(r.activityCode || '').toUpperCase() === 'REDEEM'
      )
      .map(r => ({
        id: r.id || '',
        // timestamp: r.timestamp instanceof Date
        //   ? r.timestamp.toISOString()
        //   : (r.timestamp ? String(r.timestamp) : ''),
        timestamp: Stars_toIso_(r.timestamp),
        userEmail: r.userEmail || '',
        userName: r.userName || '',
        activityCode: String(r.activityCode || '').toUpperCase(),
        activityLabel: r.activityLabel || '',
        subtype: r.subtype || '',
        stars: Number(r.stars || 0),
        reference: r.reference || '',
        proofURL: r.proofURL || '',
        status: r.status || '',
        approverEmail: r.approverEmail || '',
        approvalNote: r.approvalNote || '',
        // approvedAt: r.approvedAt || '',
        approvedAt: Stars_toIso_(r.approvedAt),
        catalogCode: r.catalogCode || '',
        qty: Number(r.qty || 1),
        catalogImageURL: r.catalogImageURL || '',
        catalogDescription: r.catalogDescription || '',
        catalogCategory: r.catalogCategory || '',
      }))
      .sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp));

    const safe = JSON.parse(JSON.stringify(mine)); // strip any non-serializable bits
    return safe; // always an array
  } catch (e) {
    return []; // never null
  }
}


function starsCancelMyRedemption({ id, note } = {}) {
  if (!id) throw new Error('Missing id');

  const viewer = getViewer_(); // {email,name}
  const me = String(viewer.email || '').trim().toLowerCase();

  const lock = LockService.getDocumentLock();
  lock.waitLock(30000);

  try {
    const ss = SS_();
    const SHEET = CONFIG.STARS_LEDGER_SHEET || 'stars_ledger';
    const sh = ss.getSheetByName(SHEET);
    if (!sh) throw new Error(`Sheet "${SHEET}" not found.`);

    const lastRow = sh.getLastRow();
    const lastCol = sh.getLastColumn();
    if (lastRow < 2) throw new Error('Ledger is empty');

    // headers → index
    const header = sh.getRange(1, 1, 1, lastCol).getValues()[0].map(h => String(h || '').trim());
    const idx = {};
    header.forEach((h, i) => (idx[String(h || '').toLowerCase()] = i));

    const need = (name, alts = []) => {
      const keys = [name, ...alts].map(s => String(s).toLowerCase());
      for (const k of keys) if (k in idx) return idx[k];
      throw new Error(`Header not found: ${name}`);
    };

    const opt = (name, alts = []) => {
      const keys = [name, ...alts].map(s => String(s).toLowerCase());
      for (const k of keys) if (k in idx) return idx[k];
      return null;
    };

    const cID            = need('ID', ['Id', 'id']);
    const cUserEmail     = need('UserEmail', ['userEmail', 'Email', 'email']);
    const cActivityCode  = need('ActivityCode', ['activitycode']);
    const cStatus        = need('Status', ['status']);
    const cApprovalNote  = need('ApprovalNote', ['approvalnote']);
    const cApproverEmail = need('ApproverEmail', ['approveremail']);
    const cApprovedAt    = need('ApprovedAt', ['approvedat']);


    const cCatalogCode   = opt('CatalogCode', ['catalogcode']);
    const cQty           = opt('Qty', ['qty', 'quantity']);

    // find row by ID (fast enough for moderate size; you already use this pattern)
    const ids = sh.getRange(2, cID + 1, lastRow - 1, 1)
      .getValues()
      .map(r => String(r[0] || '').trim());

    const want = String(id).trim();
    const pos = ids.findIndex(v => v === want);
    if (pos < 0) throw new Error('Entry not found');

    const rowIndex = 2 + pos;
    const row = sh.getRange(rowIndex, 1, 1, lastCol).getValues()[0];

    // ownership + type + status checks
    const owner = String(row[cUserEmail] || '').trim().toLowerCase();
    if (owner !== me) throw new Error('You can only cancel your own redemption.');

    const act = String(row[cActivityCode] || '').trim().toUpperCase();
    if (act !== 'REDEEM') throw new Error('Only redemptions can be cancelled.');

    const prevStatusLc = String(row[cStatus] || '').trim().toLowerCase();
    if (prevStatusLc !== 'pending' && prevStatusLc !== '' && prevStatusLc !== 'submitted') {
      throw new Error('Only pending redemptions can be cancelled.');
    }

    // Capture catalog info BEFORE writing (columns are unchanged, but clearer & safer)
    const catCode = (cCatalogCode != null ? String(row[cCatalogCode] || '').trim().toUpperCase() : '');

    let qtyVal = 1;
    if (cQty != null) {
      qtyVal = Number(row[cQty] || 1);
    } else {
      // fallback: parse "×N" from subtype if you store it like "Item ×3"
      const subtype = String(row[idx['subtype']] || '');
      const m = subtype.match(/×\s*(\d+)/i);
      qtyVal = m ? Number(m[1]) : 1;
    }
    qtyVal = Math.max(1, Math.floor(qtyVal || 1));

    // apply mutation
    row[cStatus]        = 'Cancelled';
    row[cApprovalNote]  = String(note ? `Cancelled by user: ${note}` : 'Cancelled by user');
    row[cApproverEmail] = viewer.email || '';
    row[cApprovedAt]    = ''; // stays blank since it was never approved

    sh.getRange(rowIndex, 1, 1, lastCol).setValues([row]);

    // Clear caches + recalc balances (Cancelled should no longer count)
    _invalidateLedgerCache_();

    // Release reserved stock (ONLY if you already reserved/deducted stock at submit-time)
    try {
      if (catCode) _catalogRelease_(catCode, qtyVal);
    } catch (_) {}

    Stars_recalcBalances_();

    // Shape row for downstream consumers (email / stock / client)
    const shaped = _Stars_admin_rowPayloadForClient_(row, header);

    // If you reuse "reference" for checkbox/claim status, recompute it
    try {
      const entry = _loadEntryById_(id);
      const ref = String(entry.reference || '').trim().toUpperCase();
      if (/[A-Z]+-\d+/.test(ref)) Repo_recomputeClaimStatusForKey_(ref);
    } catch (_) {}

    return shaped;

  } finally {
    try { lock.releaseLock(); } catch (e) {}
  }
}


function _safeFileName_(s) {
  return String(s || '').replace(/[^\w\- .()]+/g, '_').slice(0, 140);
}

function StarsReceipts_makeRedeemPdf_(entry, balanceAfter, catalogMap) {
  const tz = Session.getScriptTimeZone() || 'Asia/Manila';

  const statusRaw = String(entry.status || '').trim() || 'Pending';
  const statusLc = statusRaw.toLowerCase();
  const isRejected = (statusLc === 'rejected');
  const isApproved = (statusLc === 'approved');

  // Single source of truth for qty/label/cost/total
  const calc = Stars_redeemSnapshot_(entry, catalogMap) || {};
  const qty = Math.max(1, Number(calc.qty ?? entry.qty ?? 1) || 1);

  const rawTotal = Number(calc.total ?? entry.stars ?? 0) || 0;
  const total = Math.abs(rawTotal);

  const rawCostPer = Number(calc.costPer ?? 0) || 0;
  const costPer = Math.abs(rawCostPer);

  const catLabel = String(calc.label || entry.subtype || 'Redeem');

  // Display cost per (only meaningful for non-rejected receipts)
  const shownCostPer =
    costPer > 0 ? costPer :
    (qty > 1 ? Math.round((total / qty) * 100) / 100 : total);

  const ts = entry.timestamp ? new Date(entry.timestamp) : new Date();
  const createdWhen = Utilities.formatDate(ts, tz, 'MMM d, yyyy h:mm a');

  const reviewedRaw = entry.approvedAt || '';
  const reviewedDate = reviewedRaw ? new Date(reviewedRaw) : null;
  const reviewedWhen = (reviewedDate && !isNaN(+reviewedDate))
    ? Utilities.formatDate(reviewedDate, tz, 'MMM d, yyyy h:mm a')
    : '';

  const shortId = String(entry.id || '').slice(0, 8);

  const title = _safeFileName_(
    `DEO-Stars ${isRejected ? 'Rejection Notice' : 'Receipt'} - ${statusRaw} - ${shortId}`
  );

  const doc = DocumentApp.create(title);
  const body = doc.getBody();

  body.appendParagraph('XS-DEO STARS').setHeading(DocumentApp.ParagraphHeading.HEADING1);

  const header2 = isRejected
    ? 'Token Claim Rejection Notice'
    : 'Token Claim Receipt (REDEEM)';
  body.appendParagraph(header2).setHeading(DocumentApp.ParagraphHeading.HEADING2);

  if (isRejected) {
    body.appendParagraph(
      'Your token claim (Redemption) request was rejected. The reserved stars have been refunded back to your balance.'
    );
  } else if (isApproved) {
    body.appendParagraph(
      'Your token claim (Redemption) request was approved. The redeemed stars have been applied to your transaction. Item token can be claim everyday from 10:00AM-5:00PM @5th floor training room 2 and look for Mr Terrence Jefferson Cimafranca'
    );
  } else {
    body.appendParagraph('This document summarizes your token claim (Redemption) request.');
  }

  body.appendParagraph('');

  const metaRows = [
    ['Transaction ID', String(entry.id || '')],
    ['Member', String(entry.userName || entry.userEmail || '')],
    ['Email', String(entry.userEmail || '')],
    ['Reference', String(entry.reference || '')],
    ['Status', statusRaw],
    ['Created At', createdWhen],
    ['Reviewed At', reviewedWhen],
    ['Approver', String(entry.approverEmail || '')],
    ['Note', String(entry.approvalNote || '')],
    [isRejected ? 'Refunded Stars' : 'Redeemed Stars', `${total}★`]
  ];

  const meta = body.appendTable(metaRows);
  for (let r = 0; r < meta.getNumRows(); r++) {
    meta.getRow(r).getCell(0).editAsText().setBold(true);
  }

  body.appendParagraph('');

  // Item table differs for Rejected vs Approved/others
  let table;
  if (isRejected) {
    table = body.appendTable([
      ['Item', 'Qty', 'Refunded'],
      [catLabel, String(qty), `${total}★`]
    ]);
  } else {
    table = body.appendTable([
      ['Item', 'Qty', 'Cost', 'Total'],
      [catLabel, String(qty), `${shownCostPer}★`, `${total}★`]
    ]);
  }

  const hdrRow = table.getRow(0);
  for (let c = 0; c < hdrRow.getNumCells(); c++) {
    hdrRow.getCell(c).editAsText().setBold(true);
  }

  body.appendParagraph('');

  const balLabel = isRejected ? 'Updated Balance' : 'Remaining Balance';
  body.appendParagraph(`${balLabel}: ${Number(balanceAfter || 0)}★`).setBold(true);

  body.appendParagraph('');
  body.appendParagraph('This is an automated document generated by the DEO Star system.')
    .setFontSize(9)
    .setForegroundColor('#666666');

  doc.saveAndClose();

  const docFile = DriveApp.getFileById(doc.getId());
  const pdfBlob = docFile.getAs(MimeType.PDF);
  pdfBlob.setName(_safeFileName_(`${title}.pdf`));

  try { docFile.setTrashed(true); } catch (_) {}

  let pdfFile = null;
  try {
    const folder = StarsReceipts_folder_();
    pdfFile = folder.createFile(pdfBlob);

    try {
      pdfFile.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.VIEW);
    } catch (permErr) {
      console.error('Receipt permission setup failed:', permErr && (permErr.stack || permErr));
    }

    try {
      StarsReceipts_upsert_(entry.id, pdfFile.getId(), statusRaw);
    } catch (mapErr) {
      console.error('Receipt mapping upsert failed:', mapErr && (mapErr.stack || mapErr));
    }

  } catch (storeErr) {
    console.error('Receipt PDF storage failed:', storeErr && (storeErr.stack || storeErr));
  }

  return {
    fileId: pdfFile ? pdfFile.getId() : '',
    url: pdfFile ? pdfFile.getUrl() : '',
    downloadUrl: pdfFile ? `https://drive.google.com/uc?export=download&id=${pdfFile.getId()}` : '',
    blob: pdfBlob
  };
}

function StarsReceipts_getOrCreateRedeem_(entry, balanceAfter, catalogMap) {
  const id = String(entry && entry.id || '').trim();
  if (!id) throw new Error('Missing entry id');

  let existing = null;
  try { existing = StarsReceipts_get_(id); } catch (_) { existing = null; }

  const status = String(entry.status || 'Pending').trim().toLowerCase();
  if (existing && existing.fileId && String(existing.status || '').trim().toLowerCase() === status) {
    try {
      const f = DriveApp.getFileById(existing.fileId);
      return {
        fileId: existing.fileId,
        url: f.getUrl(),
        downloadUrl: `https://drive.google.com/uc?export=download&id=${existing.fileId}`,
        blob: f.getBlob()
      };
    } catch (e) {
      // Stale mapping or no access -> regenerate
      console.error('Existing receipt file not usable, regenerating:', e && (e.stack || e));
    }
  }

  return StarsReceipts_makeRedeemPdf_(entry, balanceAfter, catalogMap);
}


function _getBalanceForUser_(email) {
  try {
    return Number(Stars_getAvailableForEmail_(String(email || '').toLowerCase()) || 0);
  } catch (e) {
    try {
      const bal = starsMyBalanceFor_(String(email || '').toLowerCase());
      return Number(bal && bal.available || 0);
    } catch (_) {
      return 0;
    }
  }
}

/**
 * Helper: read someone else's balance (clone of starsMyBalance but parameterized).
 */
function starsMyBalanceFor_(email) {
  Stars_recalcBalances_();
  var ss = SS_();
  var sh = ss.getSheetByName(CONFIG.STARS_BALANCE_SHEET);
  var last = sh ? sh.getLastRow() : 0;
  if (!sh || last < 2) return { email: email, name:'', earned:0, redeemed:0, available:0 };

  var vals = sh.getRange(2,1,last-1,5).getValues();
  var row = vals.find(function(r){ return String(r[0]||'').toLowerCase() === String(email||'').toLowerCase(); });
  if (!row) return { email: email, name:'', earned:0, redeemed:0, available:0 };

  return {
    email: row[0],
    name: row[1],
    earned:    roundStars2_(row[2]),
    redeemed:  roundStars2_(row[3]),
    available: roundStars2_(row[4])
  };

}

function _buildSingleRedeemEmail_(entry, balanceAfter, catalogMap) {
  const calc = Stars_redeemSnapshot_(entry, catalogMap);
  const ts = entry.approvedAt ? new Date(entry.approvedAt) : new Date();
  const when = Utilities.formatDate(ts, 'Asia/Manila', 'MMM d, yyyy h:mm a');

  const subject = `Redemption approved: ${calc.label} ×${calc.qty} (${calc.total}★)`;

  const htmlBody = `
    <div style="font:14px/1.5 system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial;">
      <p>Hi ${entry.userName || entry.userEmail},</p>
      <p>Your redemption has been <b>approved</b>.</p>

      <table style="border-collapse:collapse;min-width:420px;margin:12px 0;border:1px solid #eee;">
        <tr style="background:#f7f7f7">
          <th style="text-align:left;padding:8px;border-bottom:1px solid #eee;">Item</th>
          <th style="text-align:right;padding:8px;border-bottom:1px solid #eee;">Qty</th>
          <th style="text-align:right;padding:8px;border-bottom:1px solid #eee;">Cost</th>
          <th style="text-align:right;padding:8px;border-bottom:1px solid #eee;">Total</th>
        </tr>
        <tr>
          <td style="padding:8px;border-bottom:1px solid #eee;">${_esc(calc.label)}</td>
          <td style="padding:8px;border-bottom:1px solid #eee;text-align:right;">${calc.qty}</td>
          <td style="padding:8px;border-bottom:1px solid #eee;text-align:right;">${calc.costPer}★</td>
          <td style="padding:8px;border-bottom:1px solid #eee;text-align:right;"><b>${calc.total}★</b></td>
        </tr>
      </table>

      <p><b>Remaining balance:</b> ${balanceAfter}★</p>
      <p><b>Approved on:</b> ${when}</p>
      ${entry.approvalNote ? `<p><b>Note:</b> ${_esc(entry.approvalNote)}</p>` : ''}

      <p style="color:#6b7280;font-size:12px;margin-top:18px;">This is an automated message from the DEO-STAR system.</p>
    </div>
  `;

  const plainBody =
`Hi ${entry.userName || entry.userEmail},

Your redemption has been approved.

Item: ${calc.label}
Qty: ${calc.qty}
Cost: ${calc.costPer}★
Total: ${calc.total}★

Remaining balance: ${balanceAfter}★
Approved on: ${when}
${entry.approvalNote ? ('Note: ' + entry.approvalNote) : ''}

— DEO-Star System`;

  return { subject, htmlBody, plainBody };
}

function _buildBulkRedeemEmail_(userName, userEmail, entries, balanceAfter, catalogMap) {
  const rows = entries.map(e => {
    const cat = catalogMap[e.catalogCode] || { label: e.subtype || 'Redeem', cost: Math.abs(Number(e.stars)||0) };
    const qty = Number(e.qty || 1);
    const costPer = Number(cat.cost || Math.abs(Number(e.stars||0)));
    const when = Utilities.formatDate(new Date(e.timestamp || Date.now()), 'Asia/Manila', 'MMM d, yyyy h:mm a');
    const calc = Stars_redeemSnapshot_(e, catalogMap);
    return {
      label: calc.label,
      qty: calc.qty,
      costPer: calc.costPer,
      total: calc.total,
      when,
      note: e.approvalNote || ''
    };
  });

  const subject = `${rows.length} redemption${rows.length>1?'s':''} approved (${rows.reduce((s,r)=>s+r.total,0)}★ total)`;

  const table = rows.map(r => `
    <tr>
      <td style="padding:8px;border-bottom:1px solid #eee;">${_esc(r.label)}</td>
      <td style="padding:8px;border-bottom:1px solid #eee;text-align:right;">${r.qty}</td>
      <td style="padding:8px;border-bottom:1px solid #eee;text-align:right;">${r.costPer}★</td>
      <td style="padding:8px;border-bottom:1px solid #eee;text-align:right;"><b>${r.total}★</b></td>
      <td style="padding:8px;border-bottom:1px solid #eee;color:#6b7280;">${r.when}</td>
    </tr>`).join('');

  const htmlBody = `
    <div style="font:14px/1.5 system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial;">
      <p>Hi ${userName || userEmail},</p>
      <p>Your redemptions have been <b>approved</b>.</p>

      <table style="border-collapse:collapse;min-width:520px;margin:12px 0;border:1px solid #eee;">
        <tr style="background:#f7f7f7">
          <th style="text-align:left;padding:8px;border-bottom:1px solid #eee;">Item</th>
          <th style="text-align:right;padding:8px;border-bottom:1px solid #eee;">Qty</th>
          <th style="text-align:right;padding:8px;border-bottom:1px solid #eee;">Cost</th>
          <th style="text-align:right;padding:8px;border-bottom:1px solid #eee;">Total</th>
          <th style="text-align:left;padding:8px;border-bottom:1px solid #eee;">Approved</th>
        </tr>
        ${table}
      </table>

      <p><b>Remaining balance:</b> ${balanceAfter}★</p>
      <p style="color:#6b7280;font-size:12px;margin-top:18px;">This is an automated message from the DEO-Star system.</p>
    </div>
  `;

  const lines = rows.map(r =>
    `- ${r.label}  qty:${r.qty}  cost:${r.costPer}★  total:${r.total}★  approved:${r.when}`
  ).join('\n');

  const plainBody =
`Hi ${userName || userEmail},

Your redemptions have been approved:

${lines}

Remaining balance: ${balanceAfter}★

— DEO-Star System`;

  return { subject, htmlBody, plainBody };
}

/** Minimal HTML escape for email bodies */
function _esc(s){ return String(s || '').replace(/[&<>"']/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m])); }

/** Email receipt files only; Drive URLs are kept for the system's archive. */
function StarsReceipts_sendRedeemEmail_(entries, balanceAfter, catalogMap) {
  if (!Array.isArray(entries) || !entries.length) throw new Error('Missing redemption entries.');

  const recipient = String(entries[0].userEmail || '').trim().toLowerCase();
  const status = String(entries[0].status || '').trim().toLowerCase();
  if (!/^[^@\s,;<>]+@[^@\s,;<>]+$/.test(recipient)) throw new Error('Invalid receipt recipient.');
  if (!['approved', 'rejected'].includes(status)) throw new Error('Receipt requires a reviewed redemption.');
  if (entries.some(entry =>
    String(entry.userEmail || '').trim().toLowerCase() !== recipient ||
    String(entry.activityCode || '').trim().toUpperCase() !== 'REDEEM' ||
    String(entry.status || '').trim().toLowerCase() !== status
  )) {
    throw new Error('Receipt entries must belong to the same requester and review status.');
  }

  const name = entries[0].userName || recipient;
  const rejected = status === 'rejected';
  const mail = entries.length === 1
    ? (rejected
        ? _buildSingleRedeemRejectedEmail_(entries[0], balanceAfter, catalogMap)
        : _buildSingleRedeemEmail_(entries[0], balanceAfter, catalogMap))
    : (rejected
        ? _buildBulkRedeemRejectedEmail_(name, recipient, entries, balanceAfter, catalogMap)
        : _buildBulkRedeemEmail_(name, recipient, entries, balanceAfter, catalogMap));

  const attachments = [];
  const unavailable = [];
  entries.forEach(entry => {
    try {
      const receipt = StarsReceipts_getOrCreateRedeem_(entry, balanceAfter, catalogMap);
      if (!receipt || !receipt.blob) throw new Error('Receipt PDF unavailable.');
      attachments.push(receipt.blob);
    } catch (err) {
      unavailable.push(String(entry.id || 'unknown'));
      console.error('Receipt PDF unavailable for ' + entry.id + ':', err && (err.stack || err));
    }
  });

  const notes = [];
  if (attachments.length) notes.push(attachments.length === 1
    ? 'Your PDF receipt is attached.'
    : 'Your ' + attachments.length + ' PDF receipts are attached.');
  if (unavailable.length) notes.push(
    'Receipt PDF unavailable for transaction(s): ' + unavailable.join(', ') +
    '. The transaction details are included in this email.'
  );

  _sendMail_(recipient, mail.subject,
    mail.htmlBody + '<p style="margin-top:12px;">' + notes.map(_esc).join('<br>') + '</p>',
    mail.plainBody + '\n\n' + notes.join('\n') + '\n', attachments);
}

function _sendMail_(to, subject, htmlBody, plainBody, attachments){
  const opts = {
    to: to,
    subject: subject,
    htmlBody: htmlBody,
    body: plainBody,
    name: 'DEO-Star Program',
    noReply: true
  };
  if (attachments && attachments.length) opts.attachments = attachments;
  MailApp.sendEmail(opts);
}


function Stars_markBalancesDirty_() {
  try {
    PropertiesService.getScriptProperties().setProperty('STARS_BAL_DIRTY', '1');
  } catch (_) {}
}

function Stars_recalcBalancesIfStale_(maxAgeSec) {
  var sp = PropertiesService.getScriptProperties();
  var now = Date.now();
  var dirty = (sp.getProperty('STARS_BAL_DIRTY') === '1');
  var last  = Number(sp.getProperty('STARS_BAL_LAST') || 0);

  // If not dirty and recently recalculated, skip.
  if (!dirty && last && (now - last) < (Number(maxAgeSec || 60) * 1000)) return;

  Stars_recalcBalances_();
  sp.setProperty('STARS_BAL_LAST', String(now));
  sp.deleteProperty('STARS_BAL_DIRTY');
}

function _ledgerIdMap_() {
  if (__LEDGER_ID_MAP) return __LEDGER_ID_MAP;
  var map = new Map();
  _adminLedgerRows_().forEach(function(e){
    map.set(String(e.id).trim(), e);
  });
  __LEDGER_ID_MAP = map;
  return map;
}

function _loadEntryById_(id) {
  var want = String(id || '').trim();
  if (!want) throw new Error('Missing id');
  var m = _ledgerIdMap_();
  var e = m.get(want);
  if (!e) throw new Error('Entry not found');
  return e;
}

function _loadEntriesByIds_(ids) {
  var m = _ledgerIdMap_();
  return (ids || []).map(function(id){
    return m.get(String(id || '').trim());
  }).filter(Boolean);
}



function _myRedeemedQtyByCatalog_(redemptions) {
  var by = {};
  (redemptions || []).forEach(function (r) {
    var code = String(r.catalogCode || '').trim().toUpperCase();
    if (!code) return;

    var qty = Math.max(1, Number(r.qty || 1));
    var st  = String(r.status || '').trim().toLowerCase();

    if (!by[code]) by[code] = { approved:0, pending:0, rejected:0, cancelled:0, total:0 };

    if (st === 'approved') by[code].approved += qty;
    else if (st === 'rejected') by[code].rejected += qty;
    else if (st === 'cancelled') by[code].cancelled += qty;
    else by[code].pending += qty; // pending/submitted/blank treated as pending

    by[code].total += qty;
  });
  return by;
}


/**
 * Returns the full name of the currently signed-in Google user.
 * Uses the OpenID Connect userinfo endpoint (People API setup ).
 */

function _buildSingleRedeemRejectedEmail_(entry, balanceAfter, catalogMap) {
  const cat = catalogMap[entry.catalogCode] || {
    label: entry.subtype || 'Redeem',
    cost: Math.abs(Number(entry.stars) || 0)
  };

  const calc = Stars_redeemSnapshot_(entry, catalogMap);
  const qty = calc.qty;
  const total = calc.total;
  const tsRaw = entry.approvedAt || entry.timestamp || Date.now();
  const when  = Utilities.formatDate(new Date(tsRaw), 'Asia/Manila', 'MMM d, yyyy h:mm a');

  const subject = `Redemption rejected: ${cat.label} ×${qty} (${total}★ refunded)`;

  const htmlBody = `
    <div style="font:14px/1.5 system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial;">
      <p>Hi ${_esc(entry.userName || entry.userEmail)},</p>
      <p>Your redemption request has been <b>rejected</b>. The reserved stars have been <b>refunded</b> to your balance.</p>

      <table style="border-collapse:collapse;min-width:420px;margin:12px 0;border:1px solid #eee;">
        <tr style="background:#f7f7f7">
          <th style="text-align:left;padding:8px;border-bottom:1px solid #eee;">Item</th>
          <th style="text-align:right;padding:8px;border-bottom:1px solid #eee;">Qty</th>
          <th style="text-align:right;padding:8px;border-bottom:1px solid #eee;">Refunded</th>
        </tr>
        <tr>
          <td style="padding:8px;border-bottom:1px solid #eee;">${_esc(cat.label)}</td>
          <td style="padding:8px;border-bottom:1px solid #eee;text-align:right;">${qty}</td>
          <td style="padding:8px;border-bottom:1px solid #eee;text-align:right;"><b>${total}★</b></td>
        </tr>
      </table>

      <p><b>Updated balance:</b> ${balanceAfter}★</p>
      <p><b>Reviewed on:</b> ${when}</p>
      ${entry.approvalNote ? `<p><b>Note:</b> ${_esc(entry.approvalNote)}</p>` : ''}

      <p style="color:#6b7280;font-size:12px;margin-top:18px;">This is an automated message from the DEO-STAR system.</p>
    </div>
  `;

  const plainBody =
`Hi ${entry.userName || entry.userEmail},

Your redemption request was rejected. The reserved stars have been refunded.

Item: ${cat.label}
Qty: ${qty}
Refunded: ${total}★

Updated balance: ${balanceAfter}★
Reviewed on: ${when}
${entry.approvalNote ? ('Note: ' + entry.approvalNote) : ''}

— DEO-Star System`;

  return { subject, htmlBody, plainBody };
}

function _buildBulkRedeemRejectedEmail_(userName, userEmail, entries, balanceAfter, catalogMap) {
  const rows = entries.map(e => {
    const cat = catalogMap[e.catalogCode] || { label: e.subtype || 'Redeem' };
    const qty = Number(e.qty || 1) || 1;
    const refunded = Math.abs(Number(e.stars) || 0);
    const when = Utilities.formatDate(new Date(e.approvedAt || e.timestamp || Date.now()), 'Asia/Manila', 'MMM d, yyyy h:mm a');
    return { label: cat.label, qty, refunded, when };
  });

  const totalRefunded = rows.reduce((s, r) => s + r.refunded, 0);
  const subject = `${rows.length} redemption${rows.length>1?'s':''} rejected (${totalRefunded}★ refunded)`;

  const table = rows.map(r => `
    <tr>
      <td style="padding:8px;border-bottom:1px solid #eee;">${_esc(r.label)}</td>
      <td style="padding:8px;border-bottom:1px solid #eee;text-align:right;">${r.qty}</td>
      <td style="padding:8px;border-bottom:1px solid #eee;text-align:right;"><b>${r.refunded}★</b></td>
      <td style="padding:8px;border-bottom:1px solid #eee;color:#6b7280;">${r.when}</td>
    </tr>`).join('');

  const htmlBody = `
    <div style="font:14px/1.5 system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial;">
      <p>Hi ${_esc(userName || userEmail)},</p>
      <p>The following redemption request(s) were <b>rejected</b>. Reserved stars have been <b>refunded</b>.</p>

      <table style="border-collapse:collapse;min-width:520px;margin:12px 0;border:1px solid #eee;">
        <tr style="background:#f7f7f7">
          <th style="text-align:left;padding:8px;border-bottom:1px solid #eee;">Item</th>
          <th style="text-align:right;padding:8px;border-bottom:1px solid #eee;">Qty</th>
          <th style="text-align:right;padding:8px;border-bottom:1px solid #eee;">Refunded</th>
          <th style="text-align:left;padding:8px;border-bottom:1px solid #eee;">Reviewed</th>
        </tr>
        ${table}
      </table>

      <p><b>Total refunded:</b> ${totalRefunded}★</p>
      <p><b>Updated balance:</b> ${balanceAfter}★</p>

      <p style="color:#6b7280;font-size:12px;margin-top:18px;">This is an automated message from the DEO-Star system.</p>
    </div>
  `;

  const lines = rows.map(r =>
    `- ${r.label}  qty:${r.qty}  refunded:${r.refunded}★  reviewed:${r.when}`
  ).join('\n');

  const plainBody =
`Hi ${userName || userEmail},

These redemption request(s) were rejected and refunded:

${lines}

Total refunded: ${totalRefunded}★
Updated balance: ${balanceAfter}★

— DEO-Star System`;

  return { subject, htmlBody, plainBody };
}


const STARS_RECEIPTS_SHEET = 'stars_receipts'; // ledgerId | fileId | status | createdAt
function StarsReceipts_ensureSheet_() {
  const ss = SS_();
  let sh = ss.getSheetByName(STARS_RECEIPTS_SHEET);
  if (!sh) {
    sh = ss.insertSheet(STARS_RECEIPTS_SHEET);
    sh.appendRow(['ledgerId','fileId','status','createdAt']);
    sh.setFrozenRows(1);
  } else if (sh.getLastRow() < 1) {
    sh.appendRow(['ledgerId','fileId','status','createdAt']);
    sh.setFrozenRows(1);
  }
  return sh;
}

function StarsReceipts_get_(ledgerId) {
  const id = String(ledgerId || '').trim();
  if (!id) return null;

  const sh = StarsReceipts_ensureSheet_();
  const last = sh.getLastRow();
  if (last < 2) return null;

  const values = sh.getRange(2, 1, last - 1, 4).getValues();
  const pos = values.findIndex(r => String(r[0] || '').trim() === id);
  if (pos < 0) return null;

  return {
    ledgerId: String(values[pos][0] || '').trim(),
    fileId:   String(values[pos][1] || '').trim(),
    status:   String(values[pos][2] || '').trim(),
    createdAt: values[pos][3] || ''
  };
}

function StarsReceipts_upsert_(ledgerId, fileId, status) {
  const id = String(ledgerId || '').trim();
  const fid = String(fileId || '').trim();
  if (!id || !fid) return;

  const sh = StarsReceipts_ensureSheet_();
  const last = sh.getLastRow();
  const now = new Date();

  if (last >= 2) {
    const ids = sh.getRange(2, 1, last - 1, 1).getValues().map(r => String(r[0] || '').trim());
    const pos = ids.findIndex(x => x === id);
    if (pos >= 0) {
      sh.getRange(2 + pos, 2, 1, 3).setValues([[fid, String(status || ''), now]]);
      return;
    }
  }
  sh.appendRow([id, fid, String(status || ''), now]);
}

function StarsReceipts_folder_() {
  const sp = PropertiesService.getScriptProperties();
  const propKey = 'STARS_RECEIPTS_FOLDER_ID';

  let folderId = (typeof CONFIG !== 'undefined' && CONFIG.RECEIPTS_FOLDER_ID)
    ? String(CONFIG.RECEIPTS_FOLDER_ID || '').trim()
    : String(sp.getProperty(propKey) || '').trim();

  let folder = null;
  if (folderId) {
    try { folder = DriveApp.getFolderById(folderId); } catch (_) { folder = null; }
  }

  if (!folder) {
    folder = DriveApp.createFolder('DEO-STARS Receipts');
    sp.setProperty(propKey, folder.getId());
  }
  return folder;
}

function starsGetRedeemReceiptLink({ id } = {}) {
  const ledgerId = String(id || '').trim();
  if (!ledgerId) throw new Error('Missing id');

  const viewer = getViewer_();
  const me = String(viewer.email || '').trim().toLowerCase();

  const entry = _loadEntryById_(ledgerId);

  const owner = String(entry.userEmail || '').trim().toLowerCase();
  if (owner !== me && !isAdmin_()) throw new Error('Forbidden');

  if (String(entry.activityCode || '').toUpperCase() !== 'REDEEM') {
    throw new Error('Receipt download is only available for REDEEM entries.');
  }

  Stars_recalcBalances_();
  const remaining = _getBalanceForUser_(entry.userEmail);
  const catalogMap = _getCatalogMap_();

  const receipt = StarsReceipts_getOrCreateRedeem_(entry, remaining, catalogMap);

  return {
    ok: true,
    fileId: receipt.fileId,
    url: receipt.url,
    downloadUrl: receipt.downloadUrl
  };
}
