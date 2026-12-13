function starsAdminWhoami() {
  var v = getViewer_();                      
  var role = _actorRole_();                  
  return {
    email: v.email || '',
    role: role,
    isAdmin: (role === 'ADMIN' || role === 'SUPER_ADMIN'),
    isSuper: (role === 'SUPER_ADMIN')
  };
}

function starsAdminListAll() {
  if (!isAdmin_()) throw new Error('Admin only.');
  var safe = _adminLedgerRows_();
  return JSON.parse(JSON.stringify(safe));
}

/** ===== Admin: approve/reject pipeline (idempotent + locked) ===== */
function Stars_adminSetStatus_(id, newStatus, note) {
  if (!id) throw new Error('Missing id');
  newStatus = String(newStatus || '').trim();
  if (!/^(Approved|Rejected)$/i.test(newStatus)) throw new Error('Bad status');

  const lock = LockService.getDocumentLock(); lock.waitLock(30000);
  try {
    const ss = SS_();
    const SHEET = CONFIG.STARS_LEDGER_SHEET || 'stars_ledger';
    const sh = ss.getSheetByName(SHEET);
    if (!sh) throw new Error(`Sheet "${SHEET}" not found.`);

    const lastRow = sh.getLastRow();
    const lastCol = sh.getLastColumn();
    if (lastRow < 2 || lastCol < 1) throw new Error('Ledger is empty');

    const header = sh.getRange(1,1,1,lastCol).getValues()[0].map(h => String(h||'').trim());
    const idx = {};
    header.forEach((h,i)=> idx[h.toLowerCase()] = i);

    const need = (name, alts=[]) => {
      const keys = [name, ...alts].map(s => String(s).toLowerCase());
      for (const k of keys) if (k in idx) return idx[k];
      throw new Error(`Header not found: ${name}`);
    };

    const opt = (name, alts=[]) => {
      const keys = [name, ...alts].map(s => String(s).toLowerCase());
      for (const k of keys) if (k in idx) return idx[k];
      return null;
    };

    const cID            = need('ID', ['Id','id']);
    const cStatus        = need('Status');
    const cApproverEmail = need('ApproverEmail');
    const cApprovalNote  = need('ApprovalNote');
    const cApprovedAt    = need('ApprovedAt');
    const cActivityCode = need('ActivityCode', ['activitycode']);
    const cUserEmail    = need('UserEmail', ['useremail']);

    const cUserName     = opt('UserName', ['username']);     
    const cStars        = opt('Stars', ['stars']);         
    const cCatalogCode  = opt('CatalogCode', ['catalogcode']);
    const cQty          = opt('Qty', ['qty', 'quantity']);


    const ids = sh.getRange(2, cID+1, lastRow-1, 1).getValues().map(r => String(r[0]||'').trim());
    const want = String(id).trim();
    const pos = ids.findIndex(v => v === want);
    if (pos < 0) throw new Error('Entry not found');
    const rowIndex = 2 + pos;

    const row = sh.getRange(rowIndex, 1, 1, lastCol).getValues()[0];

    const before = _Stars_admin_rowPayloadForClient_(row, header);

    const norm = (s) => {
      const lc = String(s||'').toLowerCase();
      if (!lc || lc === 'submitted') return 'Pending';
      if (lc === 'approved') return 'Approved';
      if (lc === 'rejected') return 'Rejected';
      return s || 'Pending';
    };

    const currentNorm = norm(row[cStatus]);
    const targetNorm  = norm(newStatus);

    if (currentNorm === targetNorm) {
      const shapedNoChange = _Stars_admin_rowPayloadForClient_(row, header);
      shapedNoChange.didChange  = false;
      shapedNoChange.prevStatus = currentNorm;
      shapedNoChange.newStatus  = targetNorm;
      return shapedNoChange;
    }

    if (currentNorm === 'Approved' && targetNorm === 'Rejected') {
      throw new Error('Entry already Approved.');
    }

    // apply mutation
    row[cStatus]        = targetNorm;
    row[cApproverEmail] = getViewer_().email || '';
    row[cApprovalNote]  = String(note || '');
    row[cApprovedAt] = (targetNorm === 'Approved' || targetNorm === 'Rejected') ? new Date() : '';
    // row[cApprovedAt] = new Date(); 

    sh.getRange(rowIndex, 1, 1, lastCol).setValues([row]);

    _invalidateLedgerCache_();

    const shaped = _Stars_admin_rowPayloadForClient_(row, header);

    shaped.didChange  = true;
    shaped.prevStatus = currentNorm;
    shaped.newStatus  = targetNorm;

    if (targetNorm === 'Rejected') {
      try {
        const was = String(before.status || '').trim().toLowerCase();
        const isRedeem = String(before.activityCode || '').toUpperCase() === 'REDEEM';
        const code = String(before.catalogCode || '').trim().toUpperCase();
        const qty  = Math.max(1, Number(before.qty || 1));

        if (isRedeem && code && !['rejected','cancelled'].includes(was)) {
          _catalogRelease_(code, qty);
        }
      } catch (_) {}
    }

    if (targetNorm === 'Approved') {
      try {
        const act = String(row[cActivityCode] || '').trim().toUpperCase();
        if (act === 'REDEEM') {
          const payload = {
            id: String(row[cID] || '').trim(),
            activityCode: 'REDEEM',
            status: 'Approved',
            catalogCode: cCatalogCode != null ? String(row[cCatalogCode] || '').trim().toUpperCase() : '',
            qty: cQty != null ? Number(row[cQty] || 1) : 1,
            stars: cStars != null ? Number(row[cStars] || 0) : 0,
            userEmail: String(row[cUserEmail] || '').trim(),
            userName: cUserName != null ? String(row[cUserName] || '').trim() : '',
            approvedAt: row[cApprovedAt] || '',
            approverEmail: row[cApproverEmail] || ''
          };
          const res = Stars_catalogConsumeOnApproval_(payload);
          __CATALOG_REDEEMED_MAP = null;
        }
      } catch (_e) {}
    }
    return shaped;

  } finally {
    try { lock.releaseLock(); } catch(e) {}
  }
}


function starsAdminApprove({ id, note }) {
  if (!isAdmin_()) throw new Error('Admin only.');

  // Approve in the ledger.
  const r = Stars_adminSetStatus_(id, 'Approved', note);

  if (!r || r.didChange !== true) return r;

  // Recalculate balances BEFORE emailing so we read the fresh remaining balance.
  Stars_recalcBalances_();

  // --- email receipt for REDEEM entries (PDF + download link)
  try {
    const entry = _loadEntryById_(id);

    const isRedeem = String(entry.activityCode || entry.ActivityCode || '')
      .trim().toUpperCase() === 'REDEEM';

    const isApproved = String(entry.status || entry.Status || '')
      .trim().toLowerCase() === 'approved';

    if (isRedeem && isApproved) {
      const catalogMap = _getCatalogMap_();
      const remaining  = _getBalanceForUser_(entry.userEmail || entry.UserEmail);

      const mail = _buildSingleRedeemEmail_(entry, remaining, catalogMap);

      let receipt = null;
      try {
        receipt = StarsReceipts_getOrCreateRedeem_(entry, remaining, catalogMap);
      } catch (pdfErr) {
        console.error('Receipt PDF generation failed:', pdfErr && (pdfErr.stack || pdfErr));
      }

      const hasDriveLink = !!(receipt && receipt.url);
      const hasBlob      = !!(receipt && receipt.blob);

      const attachments = (!hasDriveLink && hasBlob) ? [receipt.blob] : null;

      const htmlPlus = mail.htmlBody + (
        hasDriveLink
          ? `<p style="margin-top:12px;"><b>PDF Receipt:</b> <a href="${receipt.url}">View / Download</a></p>`
          : (hasBlob
              ? `<p style="margin-top:12px;"><b>PDF Receipt:</b> Attached.</p>`
              : `<p style="margin-top:12px;color:#b45309;"><b>Note:</b> Receipt PDF unavailable. This email serves as your receipt.</p>`)
      );

      const plainPlus = mail.plainBody + (
        hasDriveLink
          ? `\n\nPDF Receipt: ${receipt.url}\n`
          : (hasBlob
              ? `\n\nPDF Receipt: (attached)\n`
              : `\n\nReceipt PDF unavailable. This email serves as your receipt.\n`)
      );

      _sendMail_(entry.userEmail, mail.subject, htmlPlus, plainPlus, attachments);
    }
  } catch (err) {
    console.error('Redeem approval email failed:', err && (err.stack || err));
    throw err;
  }

  // recompute checkbox for the affected Reference
  try {
    const entry = _loadEntryById_(id);
    const ref = String(entry.reference || '').trim().toUpperCase();
    if (/[A-Z]+-\d+/.test(ref)) Repo_recomputeClaimStatusForKey_(ref);
  } catch (_) {}

  return r;
}


function starsAdminReject({ id, note }) {
  if (!isAdmin_()) throw new Error('Admin only.');

  const r = Stars_adminSetStatus_(id, 'Rejected', note);

  if (!r || r.didChange !== true) return r;

  _invalidateLedgerCache_();

  // Refund effect: rejected REDEEM is no longer counted → recalc now
  Stars_recalcBalances_();

  // email on REDEEM rejection (refunded) + PDF receipt
  try {
    const entry = _loadEntryById_(id);
    if (String(entry.activityCode || '').toUpperCase() === 'REDEEM' &&
        String(entry.status || '').trim().toLowerCase() === 'rejected') {

      const catalogMap = _getCatalogMap_();
      const remaining  = _getBalanceForUser_(entry.userEmail);

      const receipt = StarsReceipts_getOrCreateRedeem_(entry, remaining, catalogMap);
      const mail = _buildSingleRedeemRejectedEmail_(entry, remaining, catalogMap);

      const hasDriveLink = !!(receipt && receipt.url);
      const hasBlob      = !!(receipt && receipt.blob);

      const attachments = (!hasDriveLink && hasBlob) ? [receipt.blob] : null;

      const htmlPlus = mail.htmlBody + (
        hasDriveLink
          ? `<p style="margin-top:12px;"><b>PDF Receipt:</b> <a href="${receipt.url}">View / Download</a></p>`
          : (hasBlob
              ? `<p style="margin-top:12px;"><b>PDF Receipt:</b> Attached.</p>`
              : `<p style="margin-top:12px;color:#b45309;"><b>Note:</b> Receipt PDF unavailable. This email serves as your receipt.</p>`)
      );

      const plainPlus = mail.plainBody + (
        hasDriveLink
          ? `\n\nPDF Receipt: ${receipt.url}\n`
          : (hasBlob ? `\n\nPDF Receipt: (attached)\n` : `\n\nReceipt PDF unavailable.\n`)
      );

      _sendMail_(entry.userEmail, mail.subject, htmlPlus, plainPlus, attachments);
    }
  } catch (err) {}

  // (Optional) also recompute claim status on reject if you want parity with approve:
  try {
    const entry = _loadEntryById_(id);
    const ref = String(entry.reference || '').trim().toUpperCase();
    if (/[A-Z]+-\d+/.test(ref)) Repo_recomputeClaimStatusForKey_(ref);
  } catch (_) {}

  return r;
}


/* Bulk update for the starclaim */
function Stars_adminBulkSetStatus_(ids, newStatus, note) {
  if (!Array.isArray(ids) || !ids.length) return [];
  const out = [];
  for (const id of ids) {
    try {
      const row = Stars_adminSetStatus_(id, newStatus, note);
      out.push({ id, ok: true, row });
    } catch (e) {
      out.push({ id, ok: false, error: String(e && e.message || e) });
    }
  }
  return out;
}

function starsAdminBulkApprove({ ids, note }) {
  if (!isAdmin_()) throw new Error('Admin only.');
  const list = ids || [];

  const out = Stars_adminBulkSetStatus_(list, 'Approved', note);

  const changedIds = out
    .filter(x => x && x.ok && x.row && x.row.didChange === true)
    .map(x => x.id);

  if (!changedIds.length) {
    return { count: out.length, changed: 0 };
  }

  Stars_recalcBalances_();

  // --- email receipts for changed REDEEM rows only
  try {
    const updated = _loadEntriesByIds_(changedIds).filter(e =>
      String(e.activityCode || '').toUpperCase() === 'REDEEM' &&
      String(e.status || '').toLowerCase() === 'approved'
    );

    if (updated.length) {
      const byUser = {};
      updated.forEach(e => {
        const key = String(e.userEmail || '').toLowerCase();
        (byUser[key] = byUser[key] || []).push(e);
      });

      const catalogMap = _getCatalogMap_();

      Object.keys(byUser).forEach(email => {
        const entries = byUser[email];
        const name    = entries[0].userName || email;
        const remaining = _getBalanceForUser_(email);

        const mail = (entries.length === 1)
          ? _buildSingleRedeemEmail_(entries[0], remaining, catalogMap)
          : _buildBulkRedeemEmail_(name, email, entries, remaining, catalogMap);

        _sendMail_(email, mail.subject, mail.htmlBody, mail.plainBody);
      });
    }
  } catch (err) {}

  try {
    const updated = _loadEntriesByIds_(changedIds);
    const uniq = new Set();
    updated.forEach(e => {
      const ref = String(e.reference || '').trim().toUpperCase();
      if (/[A-Z]+-\d+/.test(ref)) uniq.add(ref);
    });
    uniq.forEach(k => { try { Repo_recomputeClaimStatusForKey_(k); } catch (_) {} });
  } catch (_) {}

  return { count: out.length, changed: changedIds.length };
}

function starsAdminBulkReject({ ids, note }) {
  if (!isAdmin_()) throw new Error('Admin only.');

  const out = Stars_adminBulkSetStatus_(ids || [], 'Rejected', note);

  const changedIds = out
    .filter(x => x && x.ok && x.row && x.row.didChange === true)
    .map(x => x.id);

  if (!changedIds.length) {
    return { count: out.length, changed: 0 };
  }

  _invalidateLedgerCache_();
  Stars_recalcBalances_();

  // email on changed REDEEM rejections only
  try {
    const updated = _loadEntriesByIds_(changedIds).filter(e =>
      String(e.activityCode || '').toUpperCase() === 'REDEEM' &&
      String(e.status || '').trim().toLowerCase() === 'rejected'
    );

    if (updated.length) {
      const byUser = {};
      updated.forEach(e => {
        const key = String(e.userEmail || '').toLowerCase();
        (byUser[key] = byUser[key] || []).push(e);
      });

      const catalogMap = _getCatalogMap_();

      Object.keys(byUser).forEach(email => {
        const entries = byUser[email];
        const name = entries[0].userName || email;
        const remaining = _getBalanceForUser_(email);

        const mail = (entries.length === 1)
          ? _buildSingleRedeemRejectedEmail_(entries[0], remaining, catalogMap)
          : _buildBulkRedeemRejectedEmail_(name, email, entries, remaining, catalogMap);

        _sendMail_(email, mail.subject, mail.htmlBody, mail.plainBody);
      });
    }
  } catch (err) {}

  // (Optional) recompute claim status for changed ids
  try {
    const updated = _loadEntriesByIds_(changedIds);
    const uniq = new Set();
    updated.forEach(e => {
      const ref = String(e.reference || '').trim().toUpperCase();
      if (/[A-Z]+-\d+/.test(ref)) uniq.add(ref);
    });
    uniq.forEach(k => { try { Repo_recomputeClaimStatusForKey_(k); } catch (_) {} });
  } catch (_) {}

  return { count: out.length, changed: changedIds.length };
}




function starsAdminDirectoryList() {
  if (!isAdmin_()) throw new Error('Admin only.');

  Admins_ensureSheet_();

  let list = Admins_list_();

  if (!list || !list.length) {
    const seeds = (CONFIG.ADMIN_EMAILS || [])
      .filter(Boolean)
      .map(e => ({ email: e, name: (String(e).split('@')[0] || ''), enabled: true }));

    const me = getViewer_().email || '';
    if (me) {
      const meIsAdmin = Admins_isAdmin_(me); // falls back to CONFIG.ADMIN_EMAILS when sheet is empty
      const already = seeds.some(s => String(s.email).toLowerCase() === me.toLowerCase());
      if (meIsAdmin && !already) {
        seeds.push({ email: me, name: (me.split('@')[0] || ''), enabled: true });
      }
    }
    list = seeds;
  }
  return list;
}


function starsAdminDirectoryToggle({ email, enabled }) {
  if (!isAdmin_()) throw new Error('Admin only.');
  return Admins_setEnabled_(email, !!enabled);
}

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('XSDEO')
    .addItem('Open dashboard', 'openSidebar')
    .addItem('Sync selected queue', 'syncXSDEO')
    .addItem('Sync all queues', 'syncXSDEOAll')
    .addItem('Rebuild "request_all"', 'Repo_syncAllQueuesToMaster_')
    .addItem('Init Stars sheets', 'starsInit')
    .addToUi();
}


function starsAdminDebug() {
  const ss = SS_();
  const SHEET = CONFIG.STARS_LEDGER_SHEET || 'stars_ledger';
  const sh = ss.getSheetByName(SHEET);
  const resp = {
    spreadsheetName: ss.getName(),
    spreadsheetId: ss.getId(),
    targetSheet: SHEET,
    hasSheet: !!sh,
    sheetNames: ss.getSheets().map(s => s.getName()),
    rowCount: sh ? sh.getLastRow() : 0,
    colCount: sh ? sh.getLastColumn() : 0,
    sampleHeaders: sh ? sh.getRange(1,1,1,Math.max(1,sh.getLastColumn())).getValues()[0] : []
  };
  try {
    const rows = Stars_readLedger_();
    resp.readCount = rows.length;
    resp.sampleFirst = rows.slice(0,3);
  } catch(e) {
    resp.readError = String(e && e.message || e);
  }
  return resp;
}


function _actorEmail_() {
  return String(getViewer_().email || '').trim().toLowerCase();
}

function _actorRole_() {
  const me = _actorEmail_();
  if (!me) return 'MEMBER';
  if (AdminRepo_getSuperAdmins().includes(me)) return 'SUPER_ADMIN';
  if (AdminRepo_getAdmins().includes(me)) return 'ADMIN';
  return 'MEMBER';
}

function _requireSuper_() {
  if (_actorRole_() !== 'SUPER_ADMIN') throw new Error('Forbidden: super admin only');
}

function _ok_(data, meta) { return { ok: true, data, meta }; }
function _fail_(message) { return { ok: false, error: { message: String(message || 'Error') } }; }


function listAdmins_secure() {
  try {
    const role = _actorRole_();
    const admins      = AdminRepo_getAdmins();       // enabled && !is_super
    const superAdmins = AdminRepo_getSuperAdmins();  // enabled && is_super
    return _ok_({ admins, superAdmins }, { role });
  } catch (e) { return _fail_(e.message); }
}

function addAdmin_secure(payload) {
  try {
    _requireSuper_();
    const email = String(payload?.email || '').trim().toLowerCase();
    const isSuper = !!payload?.isSuper;
    if (!/@/.test(email)) throw new Error('Invalid email');

    AdminRepo_upsert(email, isSuper); // new rows default Enabled=TRUE in repo
    return listAdmins_secure();
  } catch (e) { return _fail_(e.message); }
}

function removeAdmin_secure(payload) {
  try {
    _requireSuper_();
    const email = String(payload?.email || '').trim().toLowerCase();
    if (!/@/.test(email)) throw new Error('Invalid email');

    // Will throw if target is a super or not an enabled admin
    RolesService_removeAdmin(email);
    return listAdmins_secure();
  } catch (e) { return _fail_(e.message); }
}

function demoteSuperAdmin_secure(payload) {
  try {
    _requireSuper_();
    const target = String(payload?.email || '').trim().toLowerCase();
    if (!/@/.test(target)) throw new Error('Invalid email');

    const supers = AdminRepo_getSuperAdmins();
    if (!supers.includes(target)) throw new Error('Target is not a SUPER_ADMIN');
    if (supers.length <= 1) throw new Error('Cannot demote the last SUPER_ADMIN');

    AdminRepo_upsert(target, false); // flip is_super to false
    return listAdmins_secure();
  } catch (e) { return _fail_(e.message); }
}

function deleteSuperAdmin_secure(payload) {
  try {
    _requireSuper_();
    const actor  = _actorEmail_();
    const target = String(payload?.email || '').trim().toLowerCase();
    if (!/@/.test(target)) throw new Error('Invalid email');
    if (target === actor) throw new Error('Refusing to delete yourself');

    const supers = AdminRepo_getSuperAdmins();
    if (!supers.includes(target)) throw new Error('Target is not a SUPER_ADMIN');
    if (supers.length <= 1) throw new Error('Cannot delete the last SUPER_ADMIN');

    AdminRepo_remove(target);
    return listAdmins_secure();
  } catch (e) { return _fail_(e.message); }
}


/** Member can cancel their own pending redemption. */

function _adminLedgerRows_() {
  if (__ADMIN_LEDGER_CACHE) return __ADMIN_LEDGER_CACHE;

  var rows = _ledgerRows_() || [];
  var pick = function(r, keys){
    for (var i=0; i<keys.length; i++){
      var k = keys[i];
      if (r && r[k] != null && String(r[k]).trim() !== '') return r[k];
    }
    return '';
  };

  var out = rows
    .filter(function(r){ return String(pick(r, ['id','ID','Id']) || '').trim(); })
    .map(function(r){
      var rawStatus = String(pick(r, ['status','Status']) || 'Pending').trim();
      var lc = rawStatus.toLowerCase();
      var status = (!lc || lc === 'submitted') ? 'Pending'
                 : (lc === 'approved') ? 'Approved'
                 : (lc === 'rejected') ? 'Rejected'
                 : rawStatus;

      return {
        id: String(pick(r, ['id','ID','Id']) || '').trim(),
        timestamp: Stars_toIso_(pick(r, ['timestamp','Timestamp'])),
        userEmail: String(pick(r, ['userEmail','UserEmail','email','Email']) || '').trim(),
        userName:  String(pick(r, ['userName','UserName','name','Name']) || '').trim(),
        activityCode:  String(pick(r, ['activityCode','ActivityCode']) || '').trim(),
        activityLabel: String(pick(r, ['activityLabel','ActivityLabel']) || '').trim(),
        subtype:       String(pick(r, ['subtype','Subtype']) || '').trim(),
        stars: Number(pick(r, ['stars','Stars']) || 0),
        reference: String(pick(r, ['reference','Reference']) || '').trim(),
        proofURL:  String(pick(r, ['proofURL','ProofURL']) || '').trim(),
        status: status,
        approverEmail: String(pick(r, ['approverEmail','ApproverEmail']) || '').trim(),
        approvalNote:  String(pick(r, ['approvalNote','ApprovalNote']) || '').trim(),
        approvedAt: Stars_toIso_(pick(r, ['approvedAt','ApprovedAt'])),
        catalogCode: String(pick(r, ['catalogCode','CatalogCode']) || '').trim(),
        qty: (pick(r, ['qty','Qty']) != null ? Number(pick(r, ['qty','Qty']) || 1) : undefined),
        catalogImageURL: String(pick(r, ['catalogImageURL','CatalogImageURL']) || '').trim(),
        catalogDescription: String(pick(r, ['catalogDescription','CatalogDescription']) || '').trim(),
        catalogCategory: String(pick(r, ['catalogCategory','CatalogCategory']) || '').trim(),
      };
    })
    .sort(function(a,b){
      return new Date(b.timestamp || 0) - new Date(a.timestamp || 0);
    });

  __ADMIN_LEDGER_CACHE = out;
  return out;
}


function getAdminApprovals() {
  const claims = Repo_getPendingClaims();      
  const redemptions = Repo_getPendingRedeems();

  return {
    claims,
    redemptions
  };
}


function getAdminDirectory() {
  const users = DirectoryRepo_getAll(); 

  return users.map(u => ({
    name: u.name,
    email: u.email,
    role: u.role, 
    stars: Number(u.stars) || 0,
    joined: u.joined
  }));
}

function Repo_getPendingClaims() {
  if (!isAdmin_()) throw new Error('Admin only.');

  const all = starsAdminListAll() || [];

  const pending = all.filter(e =>
    String(e.status || '').toLowerCase() === 'pending' &&
    String(e.activityCode || '').toUpperCase() !== 'REDEEM'
  );

  return pending;
}

function DirectoryRepo_getAll() {
  return starsAdminDirectoryList();
}

function DirectoryRepo_setEnabled(email, enabled) {
  if (typeof email === 'object' && email !== null) {
    return starsAdminDirectoryToggle({ 
      email: email.email, 
      enabled: !!email.enabled 
    });
  }
  return starsAdminDirectoryToggle({ email, enabled: !!enabled });
}

function DirectoryRepo_toggle(payload) {
  return DirectoryRepo_setEnabled(payload);
}

function Repo_getPendingRedeems(args) {
  args = args || {};
  const search = String(args.search || '').trim().toLowerCase();

  const all = starsAdminListAll() || [];

  let rows = all.filter(e =>
    String(e.activityCode || '').toUpperCase() === 'REDEEM' &&
    String(e.status || '').toLowerCase() === 'pending'
  );

  if (search) {
    rows = rows.filter(e => {
      const hay = [
        e.userEmail,
        e.userName,
        e.activityLabel,
        e.subtype,
        e.reference,
        String(e.stars || ''),
        e.catalogCode
      ].join(' ').toLowerCase();
      return hay.includes(search);
    });
  }

  return rows;
}

function api_listApprovals_secure(raw) {
  try {
    // 1) Role guard
    const roleInfo = getCurrentUserRole_();
    if (roleInfo.role === 'MEMBER') throw new Error('Forbidden');

    // 2) Validate input
    const params = MARSHAL.validate(Schemas.listApprovalsParams, raw || {}, 'params');
    // Schemas.listApprovalsParams already has: '', 'Pending','Approved','Rejected'

    // 3) returns rows where each row has a *string* status:
    //    'Pending' | 'Approved' | 'Rejected'
    const result = ApprovalsService_list(params); 
    // e.g. result = { items: [ { id, memberName, status, ... } ], total: 10 }

    // 4) Attach status options for the filter (meta)
    const meta = {
      role: roleInfo.role,
      statusOptions: [
        { value: '',        label: 'All statuses' },
        { value: 'Pending', label: 'Pending' },
        { value: 'Approved',label: 'Approved' },
        { value: 'Rejected',label: 'Rejected' }
      ]
    };

    return MARSHAL.ok(result, meta);
  } catch (e) {
    return MARSHAL.fail(e.message || 'Server error');
  }
}

function ApprovalsService_list(params) {
  params = params || {};

  var page = Math.max(1, Number(params.page || 1));
  var pageSize = Math.min(
    CONFIG.PAGE_SIZE_MAX || 50,
    Math.max(1, Number(params.pageSize || 20))
  );
  var statusFilter = String(params.status || '').trim().toLowerCase();
  var search = String(params.search || '').trim().toLowerCase();

  var all = starsAdminListAll() || [];

  var list = all.slice();

  if (statusFilter) {
    list = list.filter(function (row) {
      var s = String(row.status || '').trim().toLowerCase();
      return s === statusFilter;
    });
  }

  // Search filter
  if (search) {
    list = list.filter(function (row) {
      var hay = [
        row.userEmail,
        row.userName,
        row.activityLabel,
        row.subtype,
        row.reference,
        row.approvalNote,
        row.id
      ].join(' ').toLowerCase();
      return hay.indexOf(search) >= 0;
    });
  }

  // Paging
  var total = list.length;
  var start = (page - 1) * pageSize;
  var end   = Math.min(start + pageSize, total);
  var items = start < total ? list.slice(start, end) : [];

  console.log(items)
  return {
    items: items,
    total: total,
    page: page,
    pageSize: pageSize
  };
}

function api_approveApproval_secure(raw) {
  try {
    // Check role
    const roleInfo = getCurrentUserRole_();
    if (roleInfo.role === 'MEMBER') throw new Error('Forbidden');

    const p = raw || {};
    const id   = String(p.id || '').trim();
    const note = String(p.note || '').trim();
    if (!id) throw new Error('Missing id');

    const result = starsAdminApprove({ id, note });
    return MARSHAL.ok(result, { role: roleInfo.role });
  } catch (e) {
    return MARSHAL.fail(e.message || 'Server error');
  }
}

function api_rejectApproval_secure(raw) {
  try {
    const roleInfo = getCurrentUserRole_();
    if (roleInfo.role === 'MEMBER') throw new Error('Forbidden');

    const p = raw || {};
    const id   = String(p.id || '').trim();
    const note = String(p.note || '').trim();
    if (!id) throw new Error('Missing id');

    const result = starsAdminReject({ id, note });
    return MARSHAL.ok(result, { role: roleInfo.role });
  } catch (e) {
    return MARSHAL.fail(e.message || 'Server error');
  }
}


function listAllRequests_raw() {
  requireAdmin_();
  const ss = SS_();
  const sh = ss.getSheetByName('request_all');
  if (!sh) return [];

  const values = sh.getDataRange().getValues();
  if (values.length < 2) return [];

  const header = values[0].map(h => String(h || '').trim());
  const out = [];

  for (let r = 1; r < values.length; r++) {
    const row = values[r];
    const obj = {};
    header.forEach((h, i) => {
      obj[h] = row[i];
    });
    out.push(obj);
  }
  return out;
}

function starsAdminsList() {
  requireAdmin_();               
  return StarsAdmins_list_();
}

function starsAdminsSave(payload) {
  _requireSuper_();
  return StarsAdmins_upsert_(payload || {});
}

function starsAdminsDelete(payload) {
  _requireSuper_();
  const email = payload && payload.email;
  return StarsAdmins_delete_(email);
}
