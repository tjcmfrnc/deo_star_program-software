var __AUTH_REQUEST_USER = null;

function Auth_getSettings_() {
  const props = PropertiesService.getScriptProperties();
  const cfg = (typeof CONFIG !== 'undefined' && CONFIG.AUTH) ? CONFIG.AUTH : {};
  const domainsRaw = props.getProperty('AUTH_ALLOWED_EMAIL_DOMAINS');
  const domains = domainsRaw
    ? domainsRaw.split(',').map(s => s.trim().toLowerCase()).filter(Boolean)
    : (cfg.ALLOWED_EMAIL_DOMAINS || []).map(s => String(s || '').trim().toLowerCase()).filter(Boolean);

  return {
    projectId: String(props.getProperty('FIREBASE_PROJECT_ID') || cfg.FIREBASE_PROJECT_ID || '').trim(),
    apiKey: String(props.getProperty('FIREBASE_WEB_API_KEY') || cfg.FIREBASE_WEB_API_KEY || '').trim(),
    requireEmailVerified: String(
      props.getProperty('AUTH_REQUIRE_EMAIL_VERIFIED') ||
      (cfg.REQUIRE_EMAIL_VERIFIED === false ? 'false' : 'true')
    ).toLowerCase() !== 'false',
    allowedEmailDomains: domains
  };
}

function Auth_isConfigured_() {
  const s = Auth_getSettings_();
  return !!(s.projectId && s.apiKey);
}

function authGetClientConfig() {
  const s = Auth_getSettings_();
  return {
    configured: !!(s.projectId && s.apiKey),
    projectId: s.projectId,
    apiKey: s.apiKey,
    requireEmailVerified: s.requireEmailVerified,
    allowedEmailDomains: s.allowedEmailDomains
  };
}

function Auth_setupFirebase_(projectId, webApiKey, allowedDomainsCsv) {
  const props = PropertiesService.getScriptProperties();
  props.setProperty('FIREBASE_PROJECT_ID', String(projectId || '').trim());
  props.setProperty('FIREBASE_WEB_API_KEY', String(webApiKey || '').trim());
  if (allowedDomainsCsv !== undefined) {
    props.setProperty('AUTH_ALLOWED_EMAIL_DOMAINS', String(allowedDomainsCsv || '').trim());
  }
  return authGetClientConfig();
}

function Auth_setRequestUser_(user) {
  __AUTH_REQUEST_USER = user || null;
  if (typeof __VIEWER_CACHE !== 'undefined') __VIEWER_CACHE = null;
}

function Auth_clearRequestUser_() {
  __AUTH_REQUEST_USER = null;
  if (typeof __VIEWER_CACHE !== 'undefined') __VIEWER_CACHE = null;
}

function Auth_getRequestUser_() {
  return __AUTH_REQUEST_USER;
}

function Auth_requireRequestUser_() {
  if (__AUTH_REQUEST_USER && __AUTH_REQUEST_USER.email) return __AUTH_REQUEST_USER;
  throw new Error('Authentication required. Please sign in again.');
}

function Auth_assertAllowedDomain_(email, allowedDomains) {
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized) throw new Error('Authentication failed.');
  if (!allowedDomains || !allowedDomains.length) return;
  const domain = normalized.split('@')[1] || '';
  if (!allowedDomains.includes(domain)) {
    throw new Error('This email is not allowed to access XS-DEO Stars.');
  }
}

function Auth_prettyNameFromEmail_(email) {
  const local = String(email || '').split('@')[0] || '';
  return local.replace(/[._-]+/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map(w => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

function Auth_directoryUserFullName_(user) {
  const name = user && user.name ? user.name : {};
  const fullName = String(name.fullName || '').trim();
  if (fullName) return fullName;
  return [name.givenName, name.familyName]
    .map(value => String(value || '').trim())
    .filter(Boolean)
    .join(' ');
}

function Auth_chooseDisplayName_(directoryName, firebaseName, email) {
  return String(directoryName || '').trim() ||
    String(firebaseName || '').trim() ||
    Auth_prettyNameFromEmail_(email);
}

function Auth_directoryDisplayNameForEmail_(email) {
  const normalized = String(email || '').trim().toLowerCase();
  if (!normalized) return '';

  const cache = CacheService.getScriptCache();
  const cacheKey = 'auth_directory_name_' + normalized;
  const cached = cache.get(cacheKey);
  if (cached != null) return cached === '__missing__' ? '' : cached;

  let fullName = '';
  try {
    if (typeof AdminDirectory !== 'undefined' && AdminDirectory.Users) {
      fullName = Auth_directoryUserFullName_(AdminDirectory.Users.get(normalized));
    }
  } catch (err) {
    console.warn(
      '[Auth_directoryDisplayNameForEmail_] Workspace lookup unavailable for ' + normalized + ':',
      err && err.message ? err.message : err
    );
  }

  cache.put(cacheKey, fullName || '__missing__', fullName ? 21600 : 900);
  return fullName;
}

function Auth_resolveDisplayName_(firebaseUser, email) {
  const directoryName = Auth_directoryDisplayNameForEmail_(email);
  const firebaseName = String(firebaseUser && firebaseUser.displayName || '').trim();
  return {
    name: Auth_chooseDisplayName_(directoryName, firebaseName, email),
    source: directoryName ? 'workspace_directory' : (firebaseName ? 'firebase' : 'email')
  };
}

function Auth_decodeJwtPayload_(token) {
  const parts = String(token || '').split('.');
  if (parts.length < 2) throw new Error('Sign in expired or invalid. Please sign in again.');
  let payload = parts[1].replace(/-/g, '+').replace(/_/g, '/');
  while (payload.length % 4) payload += '=';
  const bytes = Utilities.base64Decode(payload);
  return JSON.parse(Utilities.newBlob(bytes).getDataAsString('UTF-8') || '{}');
}

function Auth_assertFirebaseClaims_(idToken, projectId) {
  const claims = Auth_decodeJwtPayload_(idToken);
  const now = Math.floor(Date.now() / 1000);
  if (String(claims.aud || '') !== String(projectId || '')) {
    throw new Error('Sign in expired or invalid. Please sign in again.');
  }
  if (String(claims.iss || '') !== 'https://securetoken.google.com/' + projectId) {
    throw new Error('Sign in expired or invalid. Please sign in again.');
  }
  if (!claims.sub || String(claims.sub).length > 128) {
    throw new Error('Sign in expired or invalid. Please sign in again.');
  }
  if (Number(claims.exp || 0) <= now || Number(claims.iat || 0) > now + 300) {
    throw new Error('Sign in expired or invalid. Please sign in again.');
  }
  return claims;
}

function Auth_lookupFirebaseUser_(idToken) {
  const token = String(idToken || '').trim();
  if (!token) throw new Error('Authentication required. Please sign in again.');

  const settings = Auth_getSettings_();
  if (!settings.projectId || !settings.apiKey) {
    throw new Error('Authentication is not configured. Set FIREBASE_PROJECT_ID and FIREBASE_WEB_API_KEY in Script Properties.');
  }

  Auth_assertFirebaseClaims_(token, settings.projectId);

  const resp = UrlFetchApp.fetch(
    'https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + encodeURIComponent(settings.apiKey),
    {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify({ idToken: token }),
      muteHttpExceptions: true
    }
  );

  const code = resp.getResponseCode();
  let body = {};
  try {
    body = JSON.parse(resp.getContentText() || '{}');
  } catch (e) {
    body = {};
  }

  if (code !== 200 || !body.users || !body.users.length) {
    throw new Error('Sign in expired or invalid. Please sign in again.');
  }

  const u = body.users[0] || {};
  if (u.disabled) throw new Error('This account is disabled.');

  const email = String(u.email || '').trim().toLowerCase();
  Auth_assertAllowedDomain_(email, settings.allowedEmailDomains);

  const emailVerified = u.emailVerified === true || String(u.emailVerified).toLowerCase() === 'true';
  if (settings.requireEmailVerified && !emailVerified) {
    throw new Error('Please verify your email before opening XS-DEO Stars.');
  }

  const resolvedName = Auth_resolveDisplayName_(u, email);
  const lastLoginMs = Number(u.lastLoginAt || 0);
  const lastLoginAt = Number.isFinite(lastLoginMs) && lastLoginMs > 0
    ? new Date(lastLoginMs).toISOString()
    : '';

  return {
    uid: String(u.localId || ''),
    email,
    name: resolvedName.name,
    nameSource: resolvedName.source,
    picture: String(u.photoUrl || ''),
    lastLoginAt,
    emailVerified,
    provider: 'firebase'
  };
}

function Auth_roleForEmail_(email) {
  const normalized = String(email || '').trim().toLowerCase();
  const supers = AdminRepo_getSuperAdmins();
  const admins = AdminRepo_getAdmins();
  const isSuper = supers.includes(normalized);
  const isAdmin = isSuper || admins.includes(normalized);
  return {
    email: normalized,
    role: isSuper ? 'SUPER_ADMIN' : (isAdmin ? 'ADMIN' : 'MEMBER'),
    isAdmin,
    isSuper
  };
}

function Auth_publicFunctionMap_() {
  return {
    addAdmin_secure: true,
    api_addAdmin_secure: true,
    api_approveApproval_secure: true,
    api_getProfileCoverImage: true,
    api_listApprovals_secure: true,
    api_rejectApproval_secure: true,
    api_submitClaim_secure: true,
    apiMyIdentity: true,
    deleteSuperAdmin_secure: true,
    demoteSuperAdmin_secure: true,
    getMeta: true,
    listAdmins_secure: true,
    listAllRequests_raw: true,
    listMyRequestStatuses_sheet: true,
    listRequests: true,
    listRequestsAssignedToMe: true,
    listRequestsForMe_sheet: true,
    removeAdmin_secure: true,
    starsAdminApprove: true,
    starsAdminBulkApprove: true,
    starsAdminBulkReject: true,
    starsAdminListAll: true,
    starsAdminReject: true,
    starsAdminsDelete: true,
    starsAdminsList: true,
    starsAdminsSave: true,
    starsAdminWhoami: true,
    starsAnnouncementsAdminList: true,
    starsAnnouncementsListPublished: true,
    starsAnnouncementsSave: true,
    starsAnnouncementsSetStatus: true,
    starsAnalytics: true,
    starsBootstrapProfile: true,
    starsCalendarAdminList: true,
    starsCalendarDelete: true,
    starsCalendarGetMonth: true,
    starsCalendarSave: true,
    starsCancelMyRedemption: true,
    starsCatalogAdjustStock: true,
    starsCatalogDelete: true,
    starsCatalogList: true,
    starsCatalogSetEnabled: true,
    starsCatalogUpsert: true,
    starsDailyCheckIn: true,
    starsGetCatalog: true,
    starsGetDailyStatus: true,
    starsGameGetDashboard: true,
    starsGamesAdminBundle: true,
    starsGamesAdminSetEnabled: true,
    starsEngagementAdminBundle: true,
    starsEngagementGrantBoost: true,
    starsEngagementSaveInviteTemplate: true,
    starsEngagementSendInvites: true,
    starsGameStart: true,
    starsGameSubmit: true,
    starsDeleteProfileAvatarUpload: true,
    starsGetLeaderboard: true,
    starsGetProfileAvatarState: true,
    starsGetRedeemReceiptLink: true,
    starsGetSettings: true,
    starsGroupMemberAssign: true,
    starsGroupMemberRemove: true,
    starsGroupsAdminBundle: true,
    starsGroupsDelete: true,
    starsGroupsSave: true,
    starsInit: true,
    starsLbYears: true,
    starsLeaderboardByActivity: true,
    starsLeaderboardPerActivity: true,
    starsListMyLedger: true,
    starsListMyLedgerPaged: true,
    starsListMyRedemptions: true,
    starsMyBalance: true,
    starsMyProfile: true,
    starsPresenceHeartbeat: true,
    starsRedeemItem: true,
    starsResetProfileAvatar: true,
    starsSetProfileAvatar: true,
    starsSnakeFinish: true,
    starsSnakeSetRecordHeart: true,
    starsSnakeStart: true,
    starsSubmitClaim: true,
    starsSuggest: true,
    syncXSDEO: true,
    syncXSDEOAll: true
  };
}

function Auth_assertPublicFunction_(fnName) {
  const name = String(fnName || '').trim();
  if (!name || !Auth_publicFunctionMap_()[name]) {
    throw new Error('Server method is not allowed.');
  }
  const fn = globalThis[name];
  if (typeof fn !== 'function') {
    throw new Error('Server method not found: ' + name);
  }
  return fn;
}

function authCall(idToken, fnName, args) {
  const user = Auth_lookupFirebaseUser_(idToken);
  const fn = Auth_assertPublicFunction_(fnName);
  Auth_setRequestUser_(user);
  try {
    try {
      if (typeof StarsEngagement_recordAuthLogin_ === 'function') {
        StarsEngagement_recordAuthLogin_(user);
      }
    } catch (engagementErr) {
      console.warn(
        '[authCall] Member login observation failed:',
        engagementErr && engagementErr.message ? engagementErr.message : engagementErr
      );
    }
    return args === undefined ? fn() : fn(args);
  } finally {
    Auth_clearRequestUser_();
  }
}

function guardAndMarshalRequest_(raw, schema, handler, presenterFactory) {
  const roleInfo = getCurrentUserRole_();
  const params = MARSHAL.validate(schema, raw || {}, 'payload');
  const out = handler(params, roleInfo);
  const presenter = typeof presenterFactory === 'function' ? presenterFactory(roleInfo) : null;
  const data = presenter ? presenter(out.data) : out.data;
  return MARSHAL.ok(data, out.meta || { role: roleInfo.role });
}
