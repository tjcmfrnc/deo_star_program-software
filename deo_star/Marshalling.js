
// ---- Globals (must be first) ----
// Create or reuse the global bag for input schemas
if (typeof Schemas === 'undefined') {
  var Schemas = {};
}

// Define MARSHAL once. If you already defined MARSHAL elsewhere, this guard prevents redefinition.
if (typeof MARSHAL === 'undefined') {
  var MARSHAL = (function () {
    const toStr  = v => (v == null ? '' : String(v));
    const toNum  = v => { const n = Number(v); if (Number.isNaN(n)) throw new Error('Expected number'); return n; };
    const toInt  = v => { const n = toNum(v); if (!Number.isInteger(n)) throw new Error('Expected integer'); return n; };
    const toBool = v => { if (v === true || v === false) return v; const s = String(v).toLowerCase();
      if (['1','true','yes','y'].includes(s)) return true; if (['0','false','no','n'].includes(s)) return false; throw new Error('Expected boolean'); };
    const toDate = v => { if (v instanceof Date && !isNaN(v)) return v; const d = new Date(v); if (isNaN(d)) throw new Error('Expected date'); return d; };
    const oneOf = (allowed) => (v) => { const s = toStr(v);
      if (!allowed.map(x=>String(x).toLowerCase()).includes(s.toLowerCase())) { throw new Error(`Expected one of: ${allowed.join(', ')}`); }
      return s; };
    const optional = (coercer, def=null) => (v) => (v===undefined || v===null || v==='') ? def : coercer(v);
    const arrayOf = (coercer) => (v) => { if (!Array.isArray(v)) throw new Error('Expected array'); return v.map(coercer); };
    const validate = (schema, input, label='payload') => { const out={}, errors=[];
      for (const k of Object.keys(schema)) { const fn=schema[k]; try { out[k]=fn(input?input[k]:undefined); } catch(e){ errors.push(`${label}.${k}: ${e.message}`); } }
      if (errors.length){ const err=new Error('ValidationError'); err.details=errors; throw err; } return out; };
    const ok   = (data, meta={}) => ({ ok:true, data, meta });
    const fail = (message, details=[]) => ({ ok:false, error:{ message, details } });
    const cleanStr = (s) => toStr(s).trim().replace(/\s+/g,' ').replace(/[<>&]/g, m => ({'<':'&lt;','>':'&gt;','&':'&amp;'}[m]));
    const iso = (d) => Utilities.formatDate(d, 'Asia/Manila', "yyyy-MM-dd'T'HH:mm:ss");
    return { toStr,toNum,toInt,toBool,toDate, oneOf,optional,arrayOf, validate, ok,fail, cleanStr, iso };
  })();
}

function getCurrentUserRole_() {
  const email = (getViewer_().email || '').toLowerCase();
  const supers = AdminRepo_getSuperAdmins();
  const admins = AdminRepo_getAdmins();
  const isSuper = supers.includes(email);
  const isAdmin = isSuper || admins.includes(email);
  return { email, role: isSuper ? 'SUPER_ADMIN' : (isAdmin ? 'ADMIN' : 'MEMBER') };
}

Object.assign(Schemas, {
  listApprovalsParams: {
    page:     MARSHAL.optional(MARSHAL.toInt, 1),
    pageSize: MARSHAL.optional(MARSHAL.toInt, 20),
    search:   MARSHAL.optional(MARSHAL.toStr, ''),
    status:   MARSHAL.optional(MARSHAL.oneOf(['', 'Pending','Approved','Rejected']), ''),
    queueId:  MARSHAL.optional(MARSHAL.toInt, null),
  },
  decideParams: {
    requestId: MARSHAL.toStr,
    decision:  MARSHAL.oneOf(['Approve','Reject']),
    note:      MARSHAL.optional(MARSHAL.toStr, ''),
  },
  adminEmail: { email: MARSHAL.toStr },
  addAdmin:   { email: MARSHAL.toStr, isSuper: MARSHAL.optional(MARSHAL.toBool, false) }
});


function api_listAdmins_secure() {
  try {
    const roleInfo = getCurrentUserRole_();
    if (roleInfo.role === 'MEMBER') throw new Error('Forbidden');
    const res = RolesService_listAdmins();
    return MARSHAL.ok(res, { role: roleInfo.role });
  } catch (e) { return MARSHAL.fail(e.message || 'Server error'); }
}

function api_addAdmin_secure(raw){
  return guardAndMarshalRequest_(
    raw,
    Schemas.addAdmin,
    (params, roleInfo) => {
      if (roleInfo.role !== 'SUPER_ADMIN') throw new Error('Forbidden: super admin only');
      const out = RolesService_addAdmin(params.email, params.isSuper);
      return { data: out, meta: { role: roleInfo.role } };
    },
    _ => x => x // passthrough
  );
}

function api_removeAdmin_secure(raw){
  return guardAndMarshalRequest_(
    raw,
    Schemas.adminEmail,
    (params, roleInfo) => {
      if (roleInfo.role !== 'SUPER_ADMIN') throw new Error('Forbidden: super admin only');
      const out = RolesService_removeAdmin_asSuper(params.email, roleInfo.email);
      return { data: out, meta: { role: roleInfo.role } };
    },
    _ => x => x // passthrough
  );

  
}


function testSchemasInit() {
  // should log your keys without throwing
  Logger.log(Object.keys(Schemas)); 
  // should validate fine
  const clean = MARSHAL.validate(Schemas.listApprovalsParams, { page:'2', status:'Pending' }, 'params');
  Logger.log(JSON.stringify(clean));
}
