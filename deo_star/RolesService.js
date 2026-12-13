/** ===== RolesService (sheet-backed) ===== */

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

// Always respect "Enabled" by delegating to repo helpers
function RolesService_listAdmins() {
  return {
    admins: AdminRepo_getAdmins(),           // Enabled && !is_super
    superAdmins: AdminRepo_getSuperAdmins()  // Enabled && is_super
  };
}

// Upsert an admin row; new rows default Enabled=TRUE in the repo
function RolesService_addAdmin(email, isSuper = false) {
  const e = String(email || '').trim().toLowerCase();
  if (!EMAIL_RE.test(e)) throw new Error('Invalid email');

  AdminRepo_upsert(e, !!isSuper);
  return RolesService_listAdmins();
}

// Remove an ADMIN (not SUPER_ADMIN). SUPER_ADMIN calls should use removeAdmin_asSuper.
function RolesService_removeAdmin(email) {
  const e = String(email || '').trim().toLowerCase();
  if (!EMAIL_RE.test(e)) throw new Error('Invalid email');

  const supers = AdminRepo_getSuperAdmins();  // enabled, super only
  if (supers.includes(e)) {
    throw new Error('Cannot remove a SUPER_ADMIN via admin-delete');
  }

  const admins = AdminRepo_getAdmins();       // enabled, non-super only
  if (!admins.includes(e)) {
    throw new Error('Target is not an enabled ADMIN');
  }

  AdminRepo_remove(e);
  return RolesService_listAdmins();
}

// SUPER_ADMIN-only: remove an ADMIN (never a SUPER_ADMIN)
function RolesService_removeAdmin_asSuper(targetEmail, actorEmail) {
  const tgt   = String(targetEmail || '').trim().toLowerCase();
  const actor = String(actorEmail  || '').trim().toLowerCase();
  if (!EMAIL_RE.test(tgt))   throw new Error('Invalid target email');
  if (!EMAIL_RE.test(actor)) throw new Error('Invalid actor email');

  const supers = AdminRepo_getSuperAdmins();  // enabled super list

  if (!supers.includes(actor)) {
    throw new Error('Forbidden: super admin only');
  }
  if (supers.includes(tgt)) {
    throw new Error('Cannot delete a SUPER_ADMIN with this endpoint');
  }
  if (tgt === actor) {
    // optional guard — prevents a super admin from deleting their own admin entry
    throw new Error('Refusing to delete yourself');
  }

  return RolesService_removeAdmin(tgt);
}

/* ===== NEW: SUPER_ADMIN controls ===== */

/**
 * Demote a SUPER_ADMIN to ADMIN (keeps the row; sets is_super = false).
 * Rules:
 *  - Caller must be SUPER_ADMIN
 *  - Target must currently be SUPER_ADMIN
 *  - Must leave at least one SUPER_ADMIN after demotion
 *  - Self-demotion allowed only if another SUPER_ADMIN remains
 */
function RolesService_demoteSuperAdmin(targetEmail, actorEmail) {
  const tgt   = String(targetEmail || '').trim().toLowerCase();
  const actor = String(actorEmail  || '').trim().toLowerCase();
  if (!EMAIL_RE.test(tgt))   throw new Error('Invalid target email');
  if (!EMAIL_RE.test(actor)) throw new Error('Invalid actor email');

  const supers = AdminRepo_getSuperAdmins(); // enabled supers

  if (!supers.includes(actor)) throw new Error('Forbidden: super admin only');
  if (!supers.includes(tgt))   throw new Error('Target is not a SUPER_ADMIN');
  if (supers.length <= 1)      throw new Error('Cannot demote the last SUPER_ADMIN');
  if (tgt === actor && supers.length <= 1) throw new Error('Cannot demote yourself as the last SUPER_ADMIN');

  // Demote by clearing the flag (row stays, Enabled unchanged)
  AdminRepo_upsert(tgt, false);
  return RolesService_listAdmins();
}

/**
 * DELETE a SUPER_ADMIN row entirely.
 * Rules:
 *  - Caller must be SUPER_ADMIN
 *  - Target must currently be SUPER_ADMIN
 *  - Must leave at least one SUPER_ADMIN after deletion
 *  - Self-delete allowed only if another SUPER_ADMIN remains
 */
function RolesService_deleteSuperAdmin(targetEmail, actorEmail) {
  const tgt   = String(targetEmail || '').trim().toLowerCase();
  const actor = String(actorEmail  || '').trim().toLowerCase();
  if (!EMAIL_RE.test(tgt))   throw new Error('Invalid target email');
  if (!EMAIL_RE.test(actor)) throw new Error('Invalid actor email');

  const supers = AdminRepo_getSuperAdmins();

  if (!supers.includes(actor)) throw new Error('Forbidden: super admin only');
  if (!supers.includes(tgt))   throw new Error('Target is not a SUPER_ADMIN');
  if (supers.length <= 1)      throw new Error('Cannot delete the last SUPER_ADMIN');
  if (tgt === actor && supers.length <= 1) throw new Error('Cannot delete yourself as the last SUPER_ADMIN');

  AdminRepo_remove(tgt);
  return RolesService_listAdmins();
}
