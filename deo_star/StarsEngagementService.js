const STARS_ENGAGEMENT_INACTIVE_LOGIN_DAYS_ = 14;
const STARS_ENGAGEMENT_ACTIVE_CHECKIN_DAYS_ = 7;
const STARS_ENGAGEMENT_INVITE_COOLDOWN_DAYS_ = 7;
const STARS_ENGAGEMENT_INVITE_RESERVED_LEASE_MINUTES_ = 15;
const STARS_ENGAGEMENT_INVITE_BATCH_MAX_ = 25;
const STARS_ENGAGEMENT_BOOST_BATCH_MAX_ = 50;
const STARS_ENGAGEMENT_BOOST_MIN_ = 1;
const STARS_ENGAGEMENT_BOOST_MAX_ = 100;
const STARS_ENGAGEMENT_LOGIN_CACHE_SECONDS_ = 21600;
const STARS_ENGAGEMENT_ROLLOUT_GRACE_DAYS_ = 14;
const STARS_ENGAGEMENT_ROLLOUT_PROPERTY_ = 'STARS_ENGAGEMENT_ROLLOUT_STARTED_AT';
const STARS_ENGAGEMENT_DEFAULT_SUBJECT_ = 'We miss you at DEO Stars, {{name}}';
const STARS_ENGAGEMENT_DEFAULT_BODY_ = [
  'Hi {{name}},',
  '',
  'It has been {{daysInactive}} days since your last visit to DEO Stars. Come back and see what is new.',
  '',
  '{{appUrl}}',
  '',
  'See you among the stars!'
].join('\n');
var __STARS_ENGAGEMENT_SHEETS_READY_ = false;

function StarsEngagement_sha256Hex_(value) {
  const digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    String(value || ''),
    Utilities.Charset.UTF_8
  );
  return digest.map(function (item) {
    return ('0' + ((Number(item) + 256) % 256).toString(16)).slice(-2);
  }).join('');
}

function StarsEngagement_normalizeEmail_(value) {
  const email = String(value || '').trim().toLowerCase();
  return email.length <= 254 && /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?\.[a-z]{2,63}$/i.test(email)
    ? email
    : '';
}

function StarsEngagement_memberId_(emailValue) {
  const email = StarsEngagement_normalizeEmail_(emailValue);
  return email
    ? 'member-' + StarsEngagement_sha256Hex_('deo-stars-engagement-v1|' + email).slice(0, 40)
    : '';
}

function StarsEngagement_actionId_(actionType, actorEmail, requestId, memberId) {
  const fingerprint = [
    String(actionType || '').trim().toUpperCase(),
    StarsEngagement_normalizeEmail_(actorEmail),
    String(requestId || '').trim(),
    String(memberId || '').trim()
  ].join('|');
  return 'eng-' + StarsEngagement_sha256Hex_(fingerprint).slice(0, 40);
}

function StarsEngagement_ledgerId_(actorEmail, requestId, memberId) {
  return 'eng-boost-' + StarsEngagement_sha256Hex_([
    StarsEngagement_normalizeEmail_(actorEmail),
    String(requestId || '').trim(),
    String(memberId || '').trim()
  ].join('|')).slice(0, 36);
}

function StarsEngagement_iso_(value) {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return isNaN(+date) ? null : date.toISOString();
}

function StarsEngagement_cleanName_(value, email) {
  const clean = String(value || '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);
  return clean || Auth_prettyNameFromEmail_(email) || 'DEO Stars member';
}

function StarsEngagement_allowedEmailDomains_() {
  const settings = Auth_getSettings_();
  return settings && Array.isArray(settings.allowedEmailDomains)
    ? settings.allowedEmailDomains.slice()
    : [];
}

function StarsEngagement_allowedEmail_(emailValue, allowedDomainsValue) {
  const email = StarsEngagement_normalizeEmail_(emailValue);
  if (!email) return false;
  const domains = Array.isArray(allowedDomainsValue)
    ? allowedDomainsValue
    : StarsEngagement_allowedEmailDomains_();
  if (!domains.length) return true;
  return domains.indexOf(email.split('@')[1] || '') >= 0;
}

function StarsEngagement_ensureSheets_() {
  if (__STARS_ENGAGEMENT_SHEETS_READY_) return;
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    if (!__STARS_ENGAGEMENT_SHEETS_READY_) {
      EngagementRepo_ensureSheets_();
      __STARS_ENGAGEMENT_SHEETS_READY_ = true;
    }
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function StarsEngagement_unavailableRolloutState_() {
  return {
    known: false,
    active: true,
    startedAt: null,
    endsAt: null,
    daysRemaining: null
  };
}

function StarsEngagement_rolloutState_(nowValue, dependencies) {
  const now = nowValue instanceof Date ? nowValue : new Date(nowValue || Date.now());
  if (isNaN(+now)) return StarsEngagement_unavailableRolloutState_();
  dependencies = dependencies || {};
  let lock = null;
  try {
    const properties = dependencies.properties || PropertiesService.getScriptProperties();
    let raw = String(properties.getProperty(STARS_ENGAGEMENT_ROLLOUT_PROPERTY_) || '').trim();
    if (!raw) {
      lock = dependencies.lock || LockService.getScriptLock();
      lock.waitLock(10000);
      raw = String(properties.getProperty(STARS_ENGAGEMENT_ROLLOUT_PROPERTY_) || '').trim();
      if (!raw) {
        raw = now.toISOString();
        properties.setProperty(STARS_ENGAGEMENT_ROLLOUT_PROPERTY_, raw);
      }
    }
    const started = new Date(raw);
    if (isNaN(+started) || +started <= 0) return StarsEngagement_unavailableRolloutState_();
    const ends = new Date(+started + STARS_ENGAGEMENT_ROLLOUT_GRACE_DAYS_ * 86400000);
    const remainingMs = Math.max(0, +ends - +now);
    return {
      known: true,
      active: +now < +ends,
      startedAt: started.toISOString(),
      endsAt: ends.toISOString(),
      daysRemaining: Math.ceil(remainingMs / 86400000)
    };
  } catch (_) {
    return StarsEngagement_unavailableRolloutState_();
  } finally {
    if (lock) {
      try { lock.releaseLock(); } catch (_) {}
    }
  }
}

function StarsEngagement_parseLoginAt_(value, nowValue) {
  const date = value instanceof Date ? value : new Date(value || 0);
  const now = nowValue instanceof Date ? nowValue : new Date(nowValue || Date.now());
  if (isNaN(+date) || +date <= 0 || isNaN(+now) || +date > +now + 300000) return null;
  return date;
}

function StarsEngagement_recordAuthLogin_(user) {
  user = user || {};
  const email = StarsEngagement_normalizeEmail_(user.email);
  const loginAt = StarsEngagement_parseLoginAt_(user.lastLoginAt, new Date());
  if (!email || !loginAt || !StarsEngagement_allowedEmail_(email)) return false;

  const cacheKey = 'stars_engagement_login_v1:' + StarsEngagement_sha256Hex_(email);
  let cache = null;
  try {
    cache = CacheService.getScriptCache();
    const cachedMs = Number(cache.get(cacheKey) || 0);
    if (cachedMs >= +loginAt) return false;
  } catch (_) {
    cache = null;
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    if (cache) {
      const lockedCachedMs = Number(cache.get(cacheKey) || 0);
      if (lockedCachedMs >= +loginAt) return false;
    }
    const result = EngagementRepo_upsertAuthLogin_({
      email: email,
      name: StarsEngagement_cleanName_(user.name, email),
      uid: String(user.uid || ''),
      lastLoginAt: loginAt
    }, new Date());
    const persistedMs = Number(new Date(result && result.lastLoginAt || loginAt));
    if (cache) {
      cache.put(
        cacheKey,
        String(Number.isFinite(persistedMs) ? Math.max(+loginAt, persistedMs) : +loginAt),
        STARS_ENGAGEMENT_LOGIN_CACHE_SECONDS_
      );
    }
    return !!(result && result.advanced);
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function StarsEngagement_validateTemplate_(subjectValue, bodyValue) {
  const subject = String(subjectValue == null ? '' : subjectValue).trim();
  const body = String(bodyValue == null ? '' : bodyValue).replace(/\r\n?/g, '\n').trim();
  if (!subject) throw new Error('Invitation subject is required.');
  if (subject.length > 140) throw new Error('Invitation subject must be 140 characters or fewer.');
  if (/[\r\n]/.test(subject)) throw new Error('Invitation subject cannot contain a line break.');
  if (!body) throw new Error('Invitation body is required.');
  if (body.length > 5000) throw new Error('Invitation body must be 5,000 characters or fewer.');
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(subject + body)) {
    throw new Error('Invitation text contains unsupported control characters.');
  }
  const allowed = { name: true, appUrl: true, daysInactive: true };
  const tokens = (subject + '\n' + body).match(/{{\s*[^{}]+\s*}}/g) || [];
  tokens.forEach(function (token) {
    const name = token.replace(/[{}]/g, '').trim();
    if (!allowed[name]) throw new Error('Unsupported invitation placeholder: ' + token);
  });
  return { subject: subject, body: body };
}

function StarsEngagement_renderTemplate_(templateValue, context) {
  const template = String(templateValue == null ? '' : templateValue);
  const values = {
    name: String(context && context.name || ''),
    appUrl: String(context && context.appUrl || ''),
    daysInactive: String(context && context.daysInactive == null ? '' : context.daysInactive)
  };
  return template.replace(/{{\s*(name|appUrl|daysInactive)\s*}}/g, function (_, key) {
    return values[key];
  });
}

function StarsEngagement_escapeHtml_(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, function (character) {
    return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character];
  });
}

function StarsEngagement_mailHtml_(plainBody) {
  return '<div style="font:14px/1.6 system-ui,-apple-system,Segoe UI,Roboto,Arial,sans-serif;color:#172033">' +
    StarsEngagement_escapeHtml_(plainBody).replace(/\n/g, '<br>') +
    '</div>';
}

function StarsEngagement_dateKey_(value, timeZone) {
  if (!value) return '';
  if (value instanceof Date && !isNaN(+value)) {
    return Utilities.formatDate(
      value,
      timeZone || (typeof STARS_TZ !== 'undefined' ? STARS_TZ : 'Asia/Manila'),
      'yyyy-MM-dd'
    );
  }
  const raw = String(value || '').slice(0, 10);
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return '';
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return '';
  return raw;
}

function StarsEngagement_dateOrdinal_(dateKey) {
  const match = String(dateKey || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return NaN;
  return Math.floor(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / 86400000);
}

function StarsEngagement_classifyMember_(lastLoginValue, lastCheckInValue, nowValue, timeZone, rolloutState) {
  const now = nowValue instanceof Date ? nowValue : new Date(nowValue || Date.now());
  const tz = timeZone || (typeof STARS_TZ !== 'undefined' ? STARS_TZ : 'Asia/Manila');
  const todayKey = Utilities.formatDate(now, tz, 'yyyy-MM-dd');
  const checkKey = StarsEngagement_dateKey_(lastCheckInValue, tz);
  const checkDaysRaw = checkKey
    ? StarsEngagement_dateOrdinal_(todayKey) - StarsEngagement_dateOrdinal_(checkKey)
    : NaN;
  const futureCheckIn = Number.isFinite(checkDaysRaw) && checkDaysRaw < 0;
  const checkInDaysAgo = Number.isFinite(checkDaysRaw) ? Math.max(0, checkDaysRaw) : null;
  const active = !futureCheckIn && checkInDaysAgo != null && checkInDaysAgo < STARS_ENGAGEMENT_ACTIVE_CHECKIN_DAYS_;

  const loginDate = lastLoginValue ? new Date(lastLoginValue) : null;
  const validLogin = !!(loginDate && !isNaN(+loginDate) && +loginDate > 0);
  const futureLogin = validLogin && +loginDate > +now + 300000;
  const loginAgeMs = validLogin ? Math.max(0, +now - +loginDate) : null;
  const loginDaysAgo = loginAgeMs == null ? null : Math.floor(loginAgeMs / 86400000);
  const unknownActivityHistory = !validLogin && checkInDaysAgo == null && !futureCheckIn;
  const rolloutKnown = !!(rolloutState && rolloutState.known === true);
  const rolloutProtectsUnknown = unknownActivityHistory && (
    !rolloutKnown || rolloutState.active === true
  );

  let status = 'At risk';
  let statusReason = 'No recent daily check-in; app login was within the last 14 days.';
  if (futureCheckIn) {
    status = 'At risk';
    statusReason = 'The latest daily check-in date needs review.';
  } else if (active) {
    status = 'Active';
    statusReason = 'Daily check-in completed within the last 7 days.';
  } else if (!validLogin) {
    if (checkInDaysAgo != null && checkInDaysAgo < STARS_ENGAGEMENT_INACTIVE_LOGIN_DAYS_) {
      status = 'At risk';
      statusReason = 'Daily check-in activity was recorded within the last 14 days.';
    } else if (rolloutProtectsUnknown) {
      status = 'At risk';
      statusReason = rolloutKnown
        ? 'Activity history is still being established during the rollout grace period.'
        : 'Activity history could not be verified; invitations are temporarily disabled.';
    } else {
      status = 'Inactive';
      statusReason = 'No app login has been recorded.';
    }
  } else if (!futureLogin && loginAgeMs >= STARS_ENGAGEMENT_INACTIVE_LOGIN_DAYS_ * 86400000) {
    status = 'Inactive';
    statusReason = 'Last app login was 14 or more days ago.';
  } else if (futureLogin) {
    status = 'At risk';
    statusReason = 'The latest app login timestamp needs review.';
  }

  return {
    status: status,
    statusReason: statusReason,
    lastLoginAt: validLogin ? loginDate.toISOString() : null,
    lastCheckInDate: checkKey || null,
    loginDaysAgo: loginDaysAgo,
    checkInDaysAgo: checkInDaysAgo,
    activityHistoryUnknown: unknownActivityHistory,
    rolloutProtected: rolloutProtectsUnknown,
    active: status === 'Active',
    inactive: status === 'Inactive'
  };
}

function StarsEngagement_balanceMap_(ledgerRows) {
  const out = {};
  (ledgerRows || []).forEach(function (entry) {
    const email = StarsEngagement_normalizeEmail_(entry && entry.userEmail);
    if (!email) return;
    if (!out[email]) out[email] = { earned: 0, redeemed: 0, available: 0 };
    const status = String(entry.status || '').trim().toLowerCase();
    const code = String(entry.activityCode || '').trim().toUpperCase();
    const stars = Number(entry.stars || 0);
    if (status === 'approved') {
      if (code !== 'REDEEM' && stars > 0) out[email].earned += stars;
      if (stars < 0) out[email].redeemed += Math.abs(stars);
    } else if ((!status || status === 'pending' || status === 'submitted') && code === 'REDEEM' && stars < 0) {
      out[email].redeemed += Math.abs(stars);
    }
  });
  Object.keys(out).forEach(function (email) {
    out[email].earned = roundStars2_(out[email].earned);
    out[email].redeemed = roundStars2_(out[email].redeemed);
    out[email].available = roundStars2_(out[email].earned - out[email].redeemed);
  });
  return out;
}

function StarsEngagement_latestInviteByEmail_(actions) {
  const out = {};
  (actions || []).forEach(function (action) {
    if (!action || action.actionType !== 'INVITE' || !action.targetEmail) return;
    const timestamp = Date.parse(action.completedAt || action.requestedAt || '') || 0;
    const previous = out[action.targetEmail];
    const previousTimestamp = previous
      ? (Date.parse(previous.completedAt || previous.requestedAt || '') || 0)
      : -1;
    if (!previous || timestamp >= previousTimestamp) out[action.targetEmail] = action;
  });
  return out;
}

function StarsEngagement_latestBlockingInviteByEmail_(actions, nowValue) {
  return StarsEngagement_latestInviteByEmail_((actions || []).filter(function (action) {
    return StarsEngagement_inviteCooldown_(action, nowValue);
  }));
}

function StarsEngagement_inviteCooldown_(action, nowValue) {
  if (!action) return false;
  const status = String(action.status || '').trim().toUpperCase();
  if (['SENT', 'RESERVED', 'SENDING', 'DELIVERY_UNKNOWN'].indexOf(status) < 0) return false;
  const anchor = Date.parse(
    status === 'RESERVED'
      ? (action.requestedAt || '')
      : (action.completedAt || action.requestedAt || '')
  );
  const now = nowValue instanceof Date ? +nowValue : Number(new Date(nowValue || Date.now()));
  if (!Number.isFinite(anchor) || !Number.isFinite(now)) return status !== 'RESERVED';
  const durationMs = status === 'RESERVED'
    ? STARS_ENGAGEMENT_INVITE_RESERVED_LEASE_MINUTES_ * 60000
    : STARS_ENGAGEMENT_INVITE_COOLDOWN_DAYS_ * 86400000;
  return Math.max(0, now - anchor) < durationMs;
}

function StarsEngagement_hasOtherInviteCooldown_(actions, emailValue, nowValue, excludeActionId) {
  const email = StarsEngagement_normalizeEmail_(emailValue);
  const excluded = String(excludeActionId || '').trim();
  return (actions || []).some(function (action) {
    return action &&
      action.actionType === 'INVITE' &&
      action.targetEmail === email &&
      String(action.actionId || '').trim() !== excluded &&
      StarsEngagement_inviteCooldown_(action, nowValue);
  });
}

function StarsEngagement_readRosterSources_(strict, readers) {
  readers = readers || {
    activity: function () { return EngagementRepo_readActivity_(); },
    streaks: function () { return EngagementRepo_readStreaks_(); },
    ledger: function () { return Stars_readLedger_() || []; },
    memberships: function () { return StarsGroupMembers_list_() || []; },
    actions: function () { return EngagementRepo_readActions_(); }
  };
  const read = function (name) {
    if (strict) return readers[name]() || [];
    try { return readers[name]() || []; } catch (_) { return []; }
  };
  return {
    activity: read('activity'),
    streaks: read('streaks'),
    ledger: read('ledger'),
    memberships: read('memberships'),
    actions: read('actions')
  };
}

function StarsEngagement_loadRoster_(nowValue, actorEmail, includePictures, options) {
  const now = nowValue instanceof Date ? nowValue : new Date(nowValue || Date.now());
  options = options || {};
  const rolloutState = options.rolloutState || StarsEngagement_unavailableRolloutState_();
  const sources = StarsEngagement_readRosterSources_(!!options.strict);
  const activity = sources.activity;
  const streaks = sources.streaks;
  const ledger = sources.ledger;
  const memberships = sources.memberships;
  const actions = sources.actions;
  const allowedDomains = StarsEngagement_allowedEmailDomains_();

  const byEmail = {};
  const addKnown = function (emailValue, nameValue, priority) {
    const email = StarsEngagement_normalizeEmail_(emailValue);
    if (!email || !StarsEngagement_allowedEmail_(email, allowedDomains)) return null;
    if (!byEmail[email]) {
      byEmail[email] = { email: email, name: '', namePriority: -1, lastLoginAt: null, lastCheckInDate: null };
    }
    const item = byEmail[email];
    const name = EngagementRepo_restorePlainText_(nameValue)
      .replace(/[\r\n\t]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 100);
    if (name && Number(priority || 0) >= item.namePriority) {
      item.name = name;
      item.namePriority = Number(priority || 0);
    }
    return item;
  };

  ledger.forEach(function (entry) { addKnown(entry.userEmail, entry.userName, 1); });
  streaks.forEach(function (record) {
    const item = addKnown(record.email, record.name, 2);
    if (!item) return;
    const candidate = StarsEngagement_dateKey_(record.lastCheckInDate);
    if (candidate && (!item.lastCheckInDate || candidate > item.lastCheckInDate)) item.lastCheckInDate = candidate;
  });
  activity.forEach(function (record) {
    const item = addKnown(record.email, record.name, 3);
    if (!item) return;
    const candidateMs = Date.parse(record.lastLoginAt || '') || 0;
    const currentMs = Date.parse(item.lastLoginAt || '') || 0;
    if (candidateMs > currentMs) item.lastLoginAt = new Date(candidateMs).toISOString();
  });
  memberships.forEach(function (record) { addKnown(record.email, record.name, 4); });

  const balanceMap = StarsEngagement_balanceMap_(ledger);
  const inviteMap = StarsEngagement_latestInviteByEmail_(actions);
  const blockingInviteMap = StarsEngagement_latestBlockingInviteByEmail_(actions, now);
  let groupMap = {};
  try { groupMap = StarsGroups_publicMap_() || {}; } catch (_) {}
  const normalizedActor = StarsEngagement_normalizeEmail_(actorEmail);

  const members = Object.keys(byEmail).map(function (email) {
    const raw = byEmail[email];
    const classification = StarsEngagement_classifyMember_(
      raw.lastLoginAt,
      raw.lastCheckInDate,
      now,
      null,
      rolloutState
    );
    const latestInvite = inviteMap[email] || null;
    const cooldown = StarsEngagement_inviteCooldown_(blockingInviteMap[email] || null, now);
    return {
      id: StarsEngagement_memberId_(email),
      name: StarsEngagement_cleanName_(raw.name, email),
      email: email,
      group: groupMap[email] || null,
      status: classification.status,
      statusReason: classification.statusReason,
      lastLoginAt: classification.lastLoginAt,
      lastCheckInDate: classification.lastCheckInDate,
      loginDaysAgo: classification.loginDaysAgo,
      checkInDaysAgo: classification.checkInDaysAgo,
      activityHistoryUnknown: classification.activityHistoryUnknown,
      rolloutProtected: classification.rolloutProtected,
      lastInviteAt: latestInvite ? StarsEngagement_iso_(latestInvite.completedAt || latestInvite.requestedAt) : null,
      lastInviteStatus: latestInvite ? String(latestInvite.status || '').toLowerCase() : '',
      inviteEligible: classification.inactive && rolloutState.known === true && !cooldown,
      boostEligible: classification.active && email !== normalizedActor,
      availableStars: Number(balanceMap[email] && balanceMap[email].available || 0),
      picture: ''
    };
  }).sort(function (a, b) {
    return a.name.localeCompare(b.name) || a.email.localeCompare(b.email);
  });

  if (includePictures && members.length) {
    try {
      const imageMap = StarsPresence_cachedProfileAvatars_(members.map(function (member) { return member.email; })) || {};
      members.forEach(function (member) {
        member.picture = String(imageMap[member.email] || '');
      });
    } catch (_) {}
  }

  const byId = {};
  members.forEach(function (member) { byId[member.id] = member; });
  return { members: members, byId: byId, actions: actions, ledger: ledger };
}

function StarsEngagement_loadMutationRoster_(nowValue, actorEmail, rolloutState) {
  return StarsEngagement_loadRoster_(nowValue, actorEmail, false, {
    strict: true,
    rolloutState: rolloutState || StarsEngagement_unavailableRolloutState_()
  });
}

function StarsEngagement_summary_(members) {
  const summary = {
    total: 0,
    active: 0,
    inactive: 0,
    atRisk: 0,
    inviteEligible: 0,
    boostEligible: 0
  };
  (members || []).forEach(function (member) {
    summary.total++;
    if (member.status === 'Active') summary.active++;
    else if (member.status === 'Inactive') summary.inactive++;
    else summary.atRisk++;
    if (member.inviteEligible) summary.inviteEligible++;
    if (member.boostEligible) summary.boostEligible++;
  });
  return summary;
}

function StarsEngagement_emailTemplate_() {
  const config = EngagementRepo_readConfig_();
  const subjectRecord = config.invite_subject || null;
  const bodyRecord = config.invite_body || null;
  const template = StarsEngagement_validateTemplate_(
    subjectRecord ? subjectRecord.value : STARS_ENGAGEMENT_DEFAULT_SUBJECT_,
    bodyRecord ? bodyRecord.value : STARS_ENGAGEMENT_DEFAULT_BODY_
  );
  const subjectUpdated = Date.parse(subjectRecord && subjectRecord.updatedAt || '') || 0;
  const bodyUpdated = Date.parse(bodyRecord && bodyRecord.updatedAt || '') || 0;
  const latest = subjectUpdated >= bodyUpdated ? subjectRecord : bodyRecord;
  return {
    subject: template.subject,
    body: template.body,
    updatedAt: latest ? latest.updatedAt || null : null,
    updatedBy: latest ? latest.updatedBy || '' : ''
  };
}

function StarsEngagement_appUrl_() {
  const safeUrl = function (value) {
    const url = String(value || '').trim();
    return /^https:\/\/[^\s]{1,990}$/i.test(url) ? url : '';
  };
  try {
    const configured = safeUrl(
      PropertiesService.getScriptProperties().getProperty('STARS_APP_URL') || ''
    );
    if (configured) return configured;
  } catch (_) {}
  try {
    const deployed = safeUrl(ScriptApp.getService().getUrl() || '');
    if (deployed) return deployed;
  } catch (_) {}
  return '';
}

function StarsEngagement_mailQuota_() {
  try {
    return Math.max(0, Number(MailApp.getRemainingDailyQuota() || 0));
  } catch (_) {
    return null;
  }
}

function starsEngagementAdminBundle() {
  requireAdmin_();
  StarsEngagement_ensureSheets_();
  const now = new Date();
  const rolloutState = StarsEngagement_rolloutState_(now);
  const actor = getViewer_();
  const roster = StarsEngagement_loadRoster_(now, actor && actor.email, true, {
    strict: true,
    rolloutState: rolloutState
  });
  const remainingQuota = StarsEngagement_mailQuota_();
  return {
    serverNow: now.toISOString(),
    rules: {
      inactiveLoginDays: STARS_ENGAGEMENT_INACTIVE_LOGIN_DAYS_,
      activeCheckInDays: STARS_ENGAGEMENT_ACTIVE_CHECKIN_DAYS_,
      rolloutGraceDays: STARS_ENGAGEMENT_ROLLOUT_GRACE_DAYS_,
      rolloutGraceKnown: rolloutState.known,
      rolloutGraceActive: rolloutState.active,
      rolloutGraceStartedAt: rolloutState.startedAt,
      rolloutGraceEndsAt: rolloutState.endsAt,
      rolloutGraceDaysRemaining: rolloutState.daysRemaining,
      inviteCooldownDays: STARS_ENGAGEMENT_INVITE_COOLDOWN_DAYS_,
      inviteReservationLeaseMinutes: STARS_ENGAGEMENT_INVITE_RESERVED_LEASE_MINUTES_,
      maxInviteBatch: STARS_ENGAGEMENT_INVITE_BATCH_MAX_,
      maxBoostBatch: STARS_ENGAGEMENT_BOOST_BATCH_MAX_,
      minBoostStars: STARS_ENGAGEMENT_BOOST_MIN_,
      maxBoostStars: STARS_ENGAGEMENT_BOOST_MAX_
    },
    summary: StarsEngagement_summary_(roster.members),
    emailTemplate: StarsEngagement_emailTemplate_(),
    mail: {
      available: remainingQuota != null && remainingQuota > 0,
      remainingDailyQuota: remainingQuota,
      maxBatch: STARS_ENGAGEMENT_INVITE_BATCH_MAX_
    },
    members: roster.members
  };
}

function starsEngagementSaveInviteTemplate(payload) {
  requireAdmin_();
  StarsEngagement_ensureSheets_();
  StarsEngagement_rolloutState_(new Date());
  payload = payload || {};
  const template = StarsEngagement_validateTemplate_(payload.subject, payload.body);
  const actor = getViewer_();
  const lock = LockService.getDocumentLock();
  lock.waitLock(30000);
  try {
    EngagementRepo_saveConfig_({
      invite_subject: template.subject,
      invite_body: template.body
    }, actor && actor.email, new Date());
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
  return { ok: true, emailTemplate: StarsEngagement_emailTemplate_() };
}

function StarsEngagement_requestId_(value) {
  const requestId = String(value || '').trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._:-]{7,79}$/.test(requestId)) {
    throw new Error('A valid requestId is required.');
  }
  return requestId;
}

function StarsEngagement_memberIds_(value, maxItems) {
  if (!Array.isArray(value) || !value.length) throw new Error('Choose at least one member.');
  const out = [];
  value.forEach(function (raw) {
    const id = String(raw || '').trim();
    if (!/^member-[a-f0-9]{40}$/.test(id)) throw new Error('Invalid member selection.');
    if (out.indexOf(id) < 0) out.push(id);
  });
  if (out.length > Number(maxItems || 1)) throw new Error('Too many members selected.');
  return out;
}

function StarsEngagement_baseAction_(type, member, actorEmail, requestId, actionId, now) {
  return {
    actionId: actionId,
    requestId: requestId,
    actionType: type,
    memberId: member.id,
    targetEmail: member.email,
    targetName: member.name,
    actorEmail: actorEmail,
    requestedAt: now,
    eligibilityAt: now,
    lastLoginAt: member.lastLoginAt || '',
    lastCheckInDate: member.lastCheckInDate || '',
    stars: 0,
    reason: '',
    templateSubject: '',
    templateBody: '',
    status: 'RESERVED',
    completedAt: '',
    ledgerId: '',
    error: ''
  };
}

function StarsEngagement_existingOutcome_(action, expected) {
  if (!action) return null;
  if (expected) {
    if (expected.stars != null && Number(action.stars || 0) !== Number(expected.stars || 0)) return 'conflict';
    if (expected.reason != null && String(action.reason || '') !== String(expected.reason || '')) return 'conflict';
    if (expected.subject != null && String(action.templateSubject || '') !== String(expected.subject || '')) return 'conflict';
    if (expected.body != null && String(action.templateBody || '') !== String(expected.body || '')) return 'conflict';
  }
  const status = String(action.status || '').toUpperCase();
  if (status === 'SENT') return 'already_sent';
  if (status === 'GRANTED') return 'already_granted';
  if (status === 'RESERVED') return 'reserved';
  if (status === 'SENDING' || status === 'DELIVERY_UNKNOWN') return 'delivery_unknown';
  if (status === 'QUOTA_EXHAUSTED') return 'quota_exhausted';
  if (status === 'INELIGIBLE') return 'ineligible';
  if (status === 'FAILED') return 'failed';
  return status.toLowerCase() || 'unknown';
}

function StarsEngagement_updateActionLocked_(actionId, rowIndex, expectedStatus, patch) {
  const lock = LockService.getDocumentLock();
  lock.waitLock(30000);
  try {
    return EngagementRepo_compareAndPatchAction_(actionId, rowIndex, expectedStatus, patch || {});
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function StarsEngagement_publicActionResult_(member, actionId, status, message, extra) {
  return Object.assign({
    memberId: member ? member.id : '',
    email: member ? member.email : '',
    actionId: actionId || '',
    status: String(status || 'unknown'),
    message: String(message || '')
  }, extra || {});
}

function StarsEngagement_refreshedBundle_() {
  try {
    return starsEngagementAdminBundle();
  } catch (error) {
    console.warn(
      '[StarsEngagement_refreshedBundle_] Post-mutation refresh failed:',
      error && error.message ? error.message : error
    );
    return null;
  }
}

function starsEngagementSendInvites(payload) {
  requireAdmin_();
  StarsEngagement_ensureSheets_();
  payload = payload || {};
  const memberIds = StarsEngagement_memberIds_(payload.memberIds, STARS_ENGAGEMENT_INVITE_BATCH_MAX_);
  const requestId = StarsEngagement_requestId_(payload.requestId);
  const savedTemplate = StarsEngagement_emailTemplate_();
  const template = StarsEngagement_validateTemplate_(
    payload.subject == null ? savedTemplate.subject : payload.subject,
    payload.body == null ? savedTemplate.body : payload.body
  );
  const actor = getViewer_();
  const actorEmail = StarsEngagement_normalizeEmail_(actor && actor.email);
  const now = new Date();
  const rolloutState = StarsEngagement_rolloutState_(now);
  const results = [];
  const reservations = [];

  const lock = LockService.getDocumentLock();
  lock.waitLock(30000);
  try {
    const roster = StarsEngagement_loadMutationRoster_(now, actorEmail, rolloutState);
    const actionsById = {};
    roster.actions.forEach(function (action) { actionsById[action.actionId] = action; });

    memberIds.forEach(function (memberId) {
      const member = roster.byId[memberId];
      if (!member) {
        results.push(StarsEngagement_publicActionResult_(
          { id: memberId, email: '' },
          '',
          'unknown_member',
          'This member is no longer available.'
        ));
        return;
      }
      const actionId = StarsEngagement_actionId_('INVITE', actorEmail, requestId, memberId);
      const existing = actionsById[actionId] || null;
      if (existing) {
        const outcome = StarsEngagement_existingOutcome_(existing, {
          subject: template.subject,
          body: template.body
        });
        if (outcome === 'reserved') {
          const hasOtherCooldown = StarsEngagement_hasOtherInviteCooldown_(
            roster.actions,
            member.email,
            now,
            actionId
          );
          if (member.status !== 'Inactive' || rolloutState.known !== true || hasOtherCooldown) {
            const ineligibleError = member.status !== 'Inactive'
              ? 'Member is no longer inactive.'
              : rolloutState.known !== true
                ? 'Invitation safety state is temporarily unavailable.'
                : 'Invitation cooldown is still active.';
            EngagementRepo_compareAndPatchAction_(actionId, existing.rowIndex, 'RESERVED', {
              Status: 'INELIGIBLE',
              CompletedAt: now,
              Error: ineligibleError
            });
            results.push(StarsEngagement_publicActionResult_(
              member,
              actionId,
              'ineligible',
              ineligibleError
            ));
          } else {
            reservations.push({ member: member, actionId: actionId, rowIndex: existing.rowIndex });
          }
        } else {
          results.push(StarsEngagement_publicActionResult_(
            member,
            actionId,
            outcome,
            outcome === 'conflict'
              ? 'This requestId was already used with different invitation text.'
              : 'This invitation request has already been processed.',
            { sentAt: existing.completedAt || null }
          ));
        }
        return;
      }

      const action = StarsEngagement_baseAction_('INVITE', member, actorEmail, requestId, actionId, now);
      action.templateSubject = template.subject;
      action.templateBody = template.body;
      if (!member.inviteEligible || member.status !== 'Inactive') {
        action.status = 'INELIGIBLE';
        action.completedAt = now;
        action.error = member.status !== 'Inactive'
          ? 'Member is not inactive.'
          : rolloutState.known !== true
            ? 'Invitation safety state is temporarily unavailable.'
          : 'Invitation cooldown is still active.';
        EngagementRepo_appendAction_(action);
        results.push(StarsEngagement_publicActionResult_(member, actionId, 'ineligible', action.error));
        return;
      }

      const appended = EngagementRepo_appendAction_(action);
      reservations.push({ member: member, actionId: actionId, rowIndex: appended.rowIndex });
    });
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }

  let quota = StarsEngagement_mailQuota_();
  const quotaKnown = quota != null;
  if (!quotaKnown) quota = 0;
  const appUrl = StarsEngagement_appUrl_();

  reservations.forEach(function (reservation) {
    const member = reservation.member;
    const actionId = reservation.actionId;
    if (quota <= 0) {
      StarsEngagement_updateActionLocked_(actionId, reservation.rowIndex, 'RESERVED', {
        Status: 'QUOTA_EXHAUSTED',
        CompletedAt: new Date(),
        Error: quotaKnown ? 'Daily recipient quota exhausted.' : 'Daily recipient quota unavailable.'
      });
      results.push(StarsEngagement_publicActionResult_(
        member,
        actionId,
        quotaKnown ? 'quota_exhausted' : 'quota_unavailable',
        quotaKnown ? 'Daily email quota is exhausted.' : 'Email quota could not be checked.'
      ));
      return;
    }

    const claimed = StarsEngagement_updateActionLocked_(actionId, reservation.rowIndex, 'RESERVED', {
      Status: 'SENDING',
      Error: ''
    });
    if (!claimed || claimed.status !== 'SENDING') {
      const outcome = StarsEngagement_existingOutcome_(claimed);
      results.push(StarsEngagement_publicActionResult_(member, actionId, outcome, 'This invitation is already being processed.'));
      return;
    }
    const actionRowIndex = claimed.rowIndex || reservation.rowIndex;

    const context = {
      name: StarsEngagement_cleanName_(member.name, member.email),
      appUrl: appUrl,
      daysInactive: member.loginDaysAgo == null
        ? String(STARS_ENGAGEMENT_INACTIVE_LOGIN_DAYS_) + '+'
        : String(Math.max(STARS_ENGAGEMENT_INACTIVE_LOGIN_DAYS_, member.loginDaysAgo))
    };
    const subject = StarsEngagement_renderTemplate_(template.subject, context).trim();
    const plainBody = StarsEngagement_renderTemplate_(template.body, context).trim();
    let mailAccepted = false;
    let mailAttempted = false;
    quota--;
    try {
      if (!subject || /[\r\n]/.test(subject)) throw new Error('Rendered email subject is invalid.');
      mailAttempted = true;
      MailApp.sendEmail({
        to: member.email,
        subject: subject,
        body: plainBody,
        htmlBody: StarsEngagement_mailHtml_(plainBody),
        name: 'DEO-Star Program',
        noReply: true
      });
      mailAccepted = true;
      const completedAt = new Date();
      StarsEngagement_updateActionLocked_(actionId, actionRowIndex, 'SENDING', {
        Status: 'SENT',
        CompletedAt: completedAt,
        Error: ''
      });
      results.push(StarsEngagement_publicActionResult_(member, actionId, 'sent', 'Invitation sent.', {
        sentAt: completedAt.toISOString()
      }));
    } catch (error) {
      const finalStatus = (mailAttempted || mailAccepted) ? 'DELIVERY_UNKNOWN' : 'FAILED';
      try {
        StarsEngagement_updateActionLocked_(actionId, actionRowIndex, 'SENDING', {
          Status: finalStatus,
          CompletedAt: new Date(),
          Error: String(error && error.message || error || 'Email send failed.').slice(0, 500)
        });
      } catch (_) {}
      results.push(StarsEngagement_publicActionResult_(
        member,
        actionId,
        (mailAttempted || mailAccepted) ? 'delivery_unknown' : 'failed',
        (mailAttempted || mailAccepted)
          ? 'Delivery could not be confirmed; this member is protected from an automatic resend.'
          : 'Invitation could not be sent.'
      ));
    }
  });

  const totals = {
    requested: memberIds.length,
    sent: results.filter(function (item) { return item.status === 'sent'; }).length,
    uncertain: results.filter(function (item) { return item.status === 'delivery_unknown'; }).length,
    failed: results.filter(function (item) { return item.status === 'failed'; }).length,
    skipped: results.filter(function (item) { return ['sent', 'failed', 'delivery_unknown'].indexOf(item.status) < 0; }).length
  };
  return {
    ok: true,
    requestId: requestId,
    results: results,
    totals: totals,
    bundle: StarsEngagement_refreshedBundle_()
  };
}

function StarsEngagement_validateReason_(value) {
  const reason = String(value == null ? '' : value).replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!reason) throw new Error('A boost reason is required.');
  if (reason.length > 500) throw new Error('Boost reason must be 500 characters or fewer.');
  if (/[\u0000-\u001F\u007F]/.test(reason)) throw new Error('Boost reason contains unsupported characters.');
  return reason;
}

function StarsEngagement_boostLedgerEntry_(item, actorEmail, stars, reason, nowValue) {
  const now = nowValue instanceof Date ? nowValue : new Date(nowValue || Date.now());
  return {
    id: item.ledgerId,
    timestamp: now,
    userEmail: item.member.email,
    userName: item.member.name,
    activityCode: 'ENGAGEMENT_BOOST',
    activityLabel: 'Engagement Activity Boost',
    subtype: reason,
    stars: stars,
    reference: 'ENGAGEMENT_BOOST:' + item.actionId,
    proofURL: '',
    status: 'Approved',
    approverEmail: actorEmail,
    approvalNote: reason,
    approvedAt: now,
    catalogCode: '',
    qty: 0
  };
}

function StarsEngagement_canonicalLedgerRow_(entry) {
  entry = entry || {};
  const timestamp = entry.timestamp instanceof Date
    ? entry.timestamp
    : new Date(entry.timestamp || Date.now());
  return [
    String(entry.id || ''),
    timestamp,
    String(entry.userEmail || ''),
    EngagementRepo_formulaSafeText_(entry.userName),
    String(entry.activityCode || ''),
    EngagementRepo_formulaSafeText_(entry.activityLabel),
    EngagementRepo_formulaSafeText_(entry.subtype),
    Number(entry.stars || 0),
    EngagementRepo_formulaSafeText_(entry.reference),
    EngagementRepo_formulaSafeText_(entry.proofURL),
    String(entry.status || 'Pending'),
    String(entry.approverEmail || ''),
    EngagementRepo_formulaSafeText_(entry.approvalNote),
    entry.approvedAt || '',
    EngagementRepo_formulaSafeText_(entry.catalogCode),
    Number(entry.qty || 0)
  ];
}

function StarsEngagement_appendBoostLedgerBatch_(entries) {
  entries = Array.isArray(entries) ? entries : [];
  if (!entries.length) return 0;
  Stars_ensureSheets_();
  const sheet = SS_().getSheetByName(CONFIG.STARS_LEDGER_SHEET || 'stars_ledger');
  if (!sheet) throw new Error('stars_ledger not found');
  const rows = entries.map(StarsEngagement_canonicalLedgerRow_);
  sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, 16).setValues(rows);
  return rows.length;
}

function StarsEngagement_ledgerIdMap_(ledgerRows) {
  const out = {};
  (ledgerRows || []).forEach(function (entry) {
    const id = String(entry && entry.id || '').trim();
    if (id) out[id] = entry;
  });
  return out;
}

function StarsEngagement_writeAndVerifyBoostBatch_(entries, appendBatch, readLedger) {
  const append = appendBatch || StarsEngagement_appendBoostLedgerBatch_;
  const read = readLedger || function () { return Stars_readLedger_() || []; };
  let appendError = null;
  let persistedById = {};
  try {
    append(entries);
    (entries || []).forEach(function (entry) { persistedById[entry.id] = entry; });
  } catch (error) {
    appendError = error;
    persistedById = StarsEngagement_ledgerIdMap_(read());
  }
  return { appendError: appendError, persistedById: persistedById };
}

function starsEngagementGrantBoost(payload) {
  requireAdmin_();
  StarsEngagement_ensureSheets_();
  payload = payload || {};
  const memberIds = StarsEngagement_memberIds_(payload.memberIds, STARS_ENGAGEMENT_BOOST_BATCH_MAX_);
  const requestId = StarsEngagement_requestId_(payload.requestId);
  const stars = Number(payload.stars);
  if (!Number.isInteger(stars) || stars < STARS_ENGAGEMENT_BOOST_MIN_ || stars > STARS_ENGAGEMENT_BOOST_MAX_) {
    throw new Error('Boost Stars must be a whole number from 1 to 100.');
  }
  const reason = StarsEngagement_validateReason_(payload.reason);
  const actor = getViewer_();
  const actorEmail = StarsEngagement_normalizeEmail_(actor && actor.email);
  const now = new Date();
  const rolloutState = StarsEngagement_rolloutState_(now);
  const results = [];
  let newLedgerRows = 0;

  const lock = LockService.getDocumentLock();
  lock.waitLock(30000);
  try {
    const roster = StarsEngagement_loadMutationRoster_(now, actorEmail, rolloutState);
    const actionsById = {};
    roster.actions.forEach(function (action) { actionsById[action.actionId] = action; });
    const ledgerById = StarsEngagement_ledgerIdMap_(roster.ledger);
    const reconciledCommittedByMemberId = {};

    roster.actions.forEach(function (action) {
      if (!action || action.actionType !== 'BOOST' || action.status !== 'RESERVED') return;
      const committed = !!(action.ledgerId && ledgerById[action.ledgerId]);
      const patched = EngagementRepo_compareAndPatchAction_(
        action.actionId,
        action.rowIndex,
        'RESERVED',
        committed
          ? { Status: 'GRANTED', CompletedAt: now, LedgerId: action.ledgerId, Error: '' }
          : {
              Status: 'FAILED',
              CompletedAt: now,
              Error: 'A prior reserved boost was reconciled without a ledger row.'
            }
      );
      if (!patched || patched.status !== (committed ? 'GRANTED' : 'FAILED')) {
        throw new Error('Could not reconcile a pending engagement boost safely.');
      }
      actionsById[action.actionId] = patched;
      if (committed) {
        reconciledCommittedByMemberId[action.memberId] = patched;
      }
    });

    const pending = [];

    memberIds.forEach(function (memberId) {
      const member = roster.byId[memberId];
      if (!member) {
        results.push(StarsEngagement_publicActionResult_(
          { id: memberId, email: '' },
          '',
          'unknown_member',
          'This member is no longer available.'
        ));
        return;
      }
      const actionId = StarsEngagement_actionId_('BOOST', actorEmail, requestId, memberId);
      const ledgerId = StarsEngagement_ledgerId_(actorEmail, requestId, memberId);
      const reconciled = reconciledCommittedByMemberId[memberId] || null;
      if (reconciled && reconciled.actionId !== actionId) {
        results.push(StarsEngagement_publicActionResult_(
          member,
          reconciled.actionId,
          'already_granted',
          'A previously indeterminate boost was confirmed as granted; no duplicate boost was added.',
          { ledgerId: reconciled.ledgerId || '', stars: Number(reconciled.stars || stars) }
        ));
        return;
      }

      let action = actionsById[actionId] || null;
      if (action) {
        const outcome = StarsEngagement_existingOutcome_(action, { stars: stars, reason: reason });
        if (outcome === 'conflict') {
          results.push(StarsEngagement_publicActionResult_(member, actionId, 'conflict', 'This requestId was already used with different boost details.'));
          return;
        }
        if (ledgerById[ledgerId] && action.status !== 'GRANTED') {
          action = EngagementRepo_compareAndPatchAction_(actionId, action.rowIndex, action.status, {
            Status: 'GRANTED',
            CompletedAt: now,
            LedgerId: ledgerId,
            Error: ''
          });
          if (!action || action.status !== 'GRANTED') {
            throw new Error('Could not reconcile the engagement boost audit row.');
          }
          results.push(StarsEngagement_publicActionResult_(member, actionId, 'already_granted', 'Boost was already granted.', {
            ledgerId: ledgerId,
            stars: stars
          }));
          return;
        }
        if (outcome !== 'reserved') {
          results.push(StarsEngagement_publicActionResult_(member, actionId, outcome, 'This boost request has already been processed.', {
            ledgerId: action.ledgerId || ledgerId,
            stars: stars
          }));
          return;
        }
      }

      if (!action) {
        action = StarsEngagement_baseAction_('BOOST', member, actorEmail, requestId, actionId, now);
        action.stars = stars;
        action.reason = reason;
        action.ledgerId = ledgerId;
      }

      if (member.email === actorEmail || member.status !== 'Active' || !member.boostEligible) {
        const previousStatus = action.status;
        action.status = 'INELIGIBLE';
        action.completedAt = now;
        action.error = member.email === actorEmail
          ? 'Administrators cannot boost themselves.'
          : 'Member is not active.';
        if (actionsById[actionId]) {
          const patched = EngagementRepo_compareAndPatchAction_(actionId, action.rowIndex, previousStatus, {
            Status: action.status,
            CompletedAt: now,
            Error: action.error
          });
          if (!patched || patched.status !== 'INELIGIBLE') {
            throw new Error('Could not update the engagement boost audit row.');
          }
        } else {
          EngagementRepo_appendAction_(action);
        }
        results.push(StarsEngagement_publicActionResult_(member, actionId, 'ineligible', action.error, { stars: stars }));
        return;
      }

      if (ledgerById[ledgerId]) {
        if (actionsById[actionId]) {
          const patched = EngagementRepo_compareAndPatchAction_(actionId, action.rowIndex, action.status, {
            Status: 'GRANTED',
            CompletedAt: now,
            LedgerId: ledgerId,
            Error: ''
          });
          if (!patched || patched.status !== 'GRANTED') {
            throw new Error('Could not reconcile the engagement boost audit row.');
          }
        } else {
          action.status = 'GRANTED';
          action.completedAt = now;
          EngagementRepo_appendAction_(action);
        }
        results.push(StarsEngagement_publicActionResult_(member, actionId, 'already_granted', 'Boost was already granted.', {
          ledgerId: ledgerId,
          stars: stars
        }));
        return;
      }

      if (!actionsById[actionId]) {
        const appended = EngagementRepo_appendAction_(action);
        action.rowIndex = appended.rowIndex;
        actionsById[actionId] = action;
      }
      const resultIndex = results.length;
      results.push(null);
      pending.push({
        member: member,
        actionId: actionId,
        ledgerId: ledgerId,
        rowIndex: action.rowIndex,
        resultIndex: resultIndex
      });
    });

    if (pending.length) {
      const entries = pending.map(function (item) {
        return StarsEngagement_boostLedgerEntry_(item, actorEmail, stars, reason, now);
      });
      let writeResult = null;
      try {
        writeResult = StarsEngagement_writeAndVerifyBoostBatch_(entries);
      } catch (verificationError) {
        try { _invalidateLedgerCache_(); } catch (_) {}
        try { Stars_markBalancesDirty_(); } catch (_) {}
        throw new Error(
          'The boost ledger write could not be verified. Retry with the same requestId before starting another boost.'
        );
      }
      const appendError = writeResult.appendError;
      const persistedById = writeResult.persistedById;

      pending.forEach(function (item) {
        if (persistedById[item.ledgerId]) {
          ledgerById[item.ledgerId] = persistedById[item.ledgerId];
          newLedgerRows++;
          let audited = false;
          try {
            const patched = EngagementRepo_compareAndPatchAction_(
              item.actionId,
              item.rowIndex,
              'RESERVED',
              { Status: 'GRANTED', CompletedAt: now, LedgerId: item.ledgerId, Error: '' }
            );
            audited = !!(patched && patched.status === 'GRANTED');
          } catch (_) {}
          results[item.resultIndex] = StarsEngagement_publicActionResult_(
            item.member,
            item.actionId,
            audited ? 'granted' : 'granted_audit_pending',
            audited ? 'Boost granted.' : 'Boost was granted, but its audit update needs repair.',
            { ledgerId: item.ledgerId, stars: stars }
          );
          return;
        }

        const errorText = String(
          appendError && appendError.message || appendError || 'Ledger write failed.'
        ).slice(0, 500);
        try {
          EngagementRepo_compareAndPatchAction_(
            item.actionId,
            item.rowIndex,
            'RESERVED',
            { Status: 'FAILED', CompletedAt: now, Error: errorText }
          );
        } catch (_) {}
        results[item.resultIndex] = StarsEngagement_publicActionResult_(
          item.member,
          item.actionId,
          'failed',
          'Boost could not be granted.',
          { ledgerId: item.ledgerId, stars: stars }
        );
      });
    }

    if (newLedgerRows > 0) {
      try {
        if (typeof StarsPresence_invalidateActiveAvatarSet_ === 'function') {
          StarsPresence_invalidateActiveAvatarSet_();
        }
      } catch (_) {}
      try { _invalidateLedgerCache_(); } catch (_) {}
      try { Stars_markBalancesDirty_(); } catch (_) {}
      try {
        Stars_recalcBalances_();
        const properties = PropertiesService.getScriptProperties();
        properties.setProperty('STARS_BAL_LAST', String(Date.now()));
        properties.deleteProperty('STARS_BAL_DIRTY');
      } catch (balanceError) {
        console.error(
          '[starsEngagementGrantBoost] Balance refresh deferred:',
          balanceError && balanceError.message ? balanceError.message : balanceError
        );
      }
    }
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }

  return {
    ok: true,
    requestId: requestId,
    results: results,
    totals: {
      requested: memberIds.length,
      granted: results.filter(function (item) { return ['granted', 'granted_audit_pending'].indexOf(item.status) >= 0; }).length,
      alreadyGranted: results.filter(function (item) { return item.status === 'already_granted'; }).length,
      auditPending: results.filter(function (item) { return item.status === 'granted_audit_pending'; }).length,
      failed: results.filter(function (item) { return item.status === 'failed'; }).length,
      skipped: results.filter(function (item) { return ['ineligible', 'unknown_member', 'conflict'].indexOf(item.status) >= 0; }).length,
      starsGranted: results.filter(function (item) { return ['granted', 'granted_audit_pending'].indexOf(item.status) >= 0; }).length * stars
    },
    bundle: StarsEngagement_refreshedBundle_()
  };
}
