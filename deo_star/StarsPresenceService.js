const STARS_PRESENCE_HEARTBEAT_MS_ = 120000;
const STARS_PRESENCE_AVATAR_CACHE_PREFIX_ = 'deo_stars_presence_avatar_v1:';
const STARS_PRESENCE_ACTIVE_AVATAR_SET_PREFIX_ = 'deo_stars_presence_avatar_active_v1:';
const STARS_PRESENCE_AVATAR_CACHE_TTL_SECONDS_ = 600;
const STARS_PRESENCE_MAX_CUSTOM_AVATARS_ = 3;
var __STARS_PRESENCE_AVATAR_KEY_CACHE_ = {};
var __STARS_PRESENCE_AVATAR_HASH_CACHE_ = {};

function StarsPresence_safePicture_(value) {
  const picture = String(value || '').trim();
  if (!picture || picture.length > 512) return '';
  if (!/^https:\/\/(?:[a-z0-9-]+\.)?googleusercontent\.com\//i.test(picture)) return '';
  return picture;
}

function StarsPresence_displayName_(name, email) {
  return String(name || '').trim().slice(0, 100) || Auth_prettyNameFromEmail_(email) || 'DEO Stars member';
}

function StarsPresence_avatarEmailHash_(emailValue) {
  const email = PresenceRepo_normalizeEmail_(emailValue);
  if (!email) return '';
  if (__STARS_PRESENCE_AVATAR_HASH_CACHE_[email]) return __STARS_PRESENCE_AVATAR_HASH_CACHE_[email];

  const digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    email,
    Utilities.Charset.UTF_8
  );
  const hex = digest.map(function (value) {
    return ('0' + ((Number(value) + 256) % 256).toString(16)).slice(-2);
  }).join('');
  __STARS_PRESENCE_AVATAR_HASH_CACHE_[email] = hex;
  return hex;
}

function StarsPresence_avatarCacheKey_(emailValue) {
  const email = PresenceRepo_normalizeEmail_(emailValue);
  if (!email) return '';
  if (__STARS_PRESENCE_AVATAR_KEY_CACHE_[email]) {
    return __STARS_PRESENCE_AVATAR_KEY_CACHE_[email];
  }
  const hash = StarsPresence_avatarEmailHash_(email);
  if (!hash) return '';
  const key = STARS_PRESENCE_AVATAR_CACHE_PREFIX_ + hash;
  __STARS_PRESENCE_AVATAR_KEY_CACHE_[email] = key;
  return key;
}

function StarsPresence_avatarCacheRecord_(profileImage, activeWeekKey) {
  if (!profileImage || typeof profileImage !== 'object') return null;
  const type = String(profileImage.type || '').trim().toLowerCase();
  const weekKey = String(
    activeWeekKey || profileImage.activeWeekKey || profileImage.weekKey || ''
  ).trim().slice(0, 32);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(weekKey)) return null;

  if (type === 'preset') {
    const rank = Math.floor(Number(profileImage.rank || 0));
    const presetKey = String(profileImage.presetKey || '').trim();
    const preset = rank >= 1 && rank <= 3
      ? ProfileAvatar_presetMap_(rank)[presetKey]
      : null;
    if (!preset || !preset.imageUrl) return null;
    return {
      version: 1,
      type: 'preset',
      presetKey: presetKey,
      rank: rank,
      activeWeekKey: weekKey
    };
  }

  if (type === 'upload') {
    let imageUrl = '';
    try { imageUrl = ProfileAvatar_sanitizeDataUrl_(profileImage.imageUrl); }
    catch (_) { return null; }
    return {
      version: 1,
      type: 'upload',
      imageUrl: imageUrl,
      activeWeekKey: weekKey
    };
  }

  return null;
}

function StarsPresence_currentAvatarWeekKey_() {
  try {
    const ranges = _leaderboardRangeDefs_(new Date());
    return Utilities.formatDate(ranges.week.start, STARS_TZ, 'yyyy-MM-dd');
  } catch (_) {
    return '';
  }
}

function StarsPresence_activeAvatarSetCacheKey_(activeWeekKey) {
  const weekKey = String(activeWeekKey || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(weekKey)
    ? STARS_PRESENCE_ACTIVE_AVATAR_SET_PREFIX_ + weekKey
    : '';
}

function StarsPresence_activeAvatarSetRecord_(topUsers, activeWeekKey, resolved) {
  const weekKey = String(activeWeekKey || '').trim();
  if (!StarsPresence_activeAvatarSetCacheKey_(weekKey)) return null;
  const memberHashes = [];
  (Array.isArray(topUsers) ? topUsers : [])
    .slice(0, STARS_PRESENCE_MAX_CUSTOM_AVATARS_)
    .forEach(function (item) {
      const email = item && typeof item === 'object' ? item.email : item;
      const hash = StarsPresence_avatarEmailHash_(email);
      if (hash && memberHashes.indexOf(hash) < 0) memberHashes.push(hash);
    });
  return {
    version: 1,
    activeWeekKey: weekKey,
    memberHashes: memberHashes,
    resolved: resolved === true
  };
}

function StarsPresence_parseActiveAvatarSetRecord_(raw, expectedWeekKey) {
  let record = raw;
  if (typeof raw === 'string') {
    try { record = JSON.parse(raw || '{}'); }
    catch (_) { return null; }
  }
  if (!record || typeof record !== 'object') return null;
  if (Number(record.version) !== 1) return null;
  const weekKey = String(record.activeWeekKey || '').trim();
  if (!weekKey || weekKey !== String(expectedWeekKey || '').trim()) return null;
  const hashes = Array.isArray(record.memberHashes) ? record.memberHashes : [];
  if (hashes.length > STARS_PRESENCE_MAX_CUSTOM_AVATARS_) return null;
  const memberHashes = [];
  for (let index = 0; index < hashes.length; index++) {
    const hash = String(hashes[index] || '').trim().toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(hash) || memberHashes.indexOf(hash) >= 0) return null;
    memberHashes.push(hash);
  }
  return {
    version: 1,
    activeWeekKey: weekKey,
    memberHashes: memberHashes,
    resolved: record.resolved === true
  };
}

function StarsPresence_sameActiveAvatarMembers_(left, right) {
  const a = left && Array.isArray(left.memberHashes) ? left.memberHashes : [];
  const b = right && Array.isArray(right.memberHashes) ? right.memberHashes : [];
  return a.length === b.length && a.every(function (hash, index) {
    return hash === b[index];
  });
}

function StarsPresence_cacheActiveAvatarSet_(topUsers, activeWeekKey, resolved) {
  const record = StarsPresence_activeAvatarSetRecord_(topUsers, activeWeekKey, resolved);
  if (!record) return false;
  const cacheKey = StarsPresence_activeAvatarSetCacheKey_(record.activeWeekKey);
  const cache = CacheService.getScriptCache();
  const previous = StarsPresence_parseActiveAvatarSetRecord_(
    cache.get(cacheKey),
    record.activeWeekKey
  );
  if (previous) {
    previous.memberHashes.forEach(function (hash) {
      if (record.memberHashes.indexOf(hash) >= 0) return;
      cache.remove(STARS_PRESENCE_AVATAR_CACHE_PREFIX_ + hash);
    });
    if (previous.resolved &&
        !record.resolved &&
        StarsPresence_sameActiveAvatarMembers_(previous, record)) {
      return true;
    }
  }
  cache.put(cacheKey, JSON.stringify(record), STARS_PRESENCE_AVATAR_CACHE_TTL_SECONDS_);
  return true;
}

function StarsPresence_readActiveAvatarSet_() {
  const weekKey = StarsPresence_currentAvatarWeekKey_();
  const cacheKey = StarsPresence_activeAvatarSetCacheKey_(weekKey);
  if (!cacheKey) return null;
  try {
    return StarsPresence_parseActiveAvatarSetRecord_(
      CacheService.getScriptCache().get(cacheKey),
      weekKey
    );
  } catch (_) {
    return null;
  }
}

function StarsPresence_invalidateActiveAvatarSet_() {
  const weekKey = StarsPresence_currentAvatarWeekKey_();
  const cacheKey = StarsPresence_activeAvatarSetCacheKey_(weekKey);
  if (!cacheKey) return false;
  try {
    CacheService.getScriptCache().remove(cacheKey);
    return true;
  } catch (_) {
    return false;
  }
}

function StarsPresence_isActiveAvatarMember_(emailValue, activeSet) {
  if (!activeSet || !Array.isArray(activeSet.memberHashes)) return false;
  const hash = StarsPresence_avatarEmailHash_(emailValue);
  return !!hash && activeSet.memberHashes.indexOf(hash) >= 0;
}

function StarsPresence_resolveActiveAvatarSet_() {
  let activeSet = StarsPresence_readActiveAvatarSet_();
  if (activeSet && activeSet.resolved) return activeSet;

  let lock = null;
  let locked = false;
  try {
    lock = LockService.getScriptLock();
    lock.waitLock(5000);
    locked = true;

    activeSet = StarsPresence_readActiveAvatarSet_();
    if (activeSet && activeSet.resolved) return activeSet;
    if (typeof ProfileAvatar_refreshPresenceAvatarCache_ !== 'function') return null;

    ProfileAvatar_refreshPresenceAvatarCache_();
    activeSet = StarsPresence_readActiveAvatarSet_();
    return activeSet && activeSet.resolved ? activeSet : null;
  } catch (_) {
    return null;
  } finally {
    if (locked && lock) {
      try { lock.releaseLock(); } catch (_) {}
    }
  }
}

function StarsPresence_normalizeCachedAvatarRecord_(raw) {
  let record = raw;
  if (typeof raw === 'string') {
    try { record = JSON.parse(raw || '{}'); }
    catch (_) { return null; }
  }
  if (!record || typeof record !== 'object') return null;
  const activeWeekKey = String(record.activeWeekKey || '').trim();
  const currentWeekKey = StarsPresence_currentAvatarWeekKey_();
  if (!activeWeekKey || (currentWeekKey && activeWeekKey !== currentWeekKey)) return null;
  return StarsPresence_avatarCacheRecord_(record, activeWeekKey);
}

function StarsPresence_avatarFromCacheRecord_(raw) {
  const record = StarsPresence_normalizeCachedAvatarRecord_(raw);
  if (!record) return null;

  const type = String(record.type || '').trim().toLowerCase();
  if (type === 'preset') {
    const rank = Math.floor(Number(record.rank || 0));
    const presetKey = String(record.presetKey || '').trim();
    const preset = rank >= 1 && rank <= 3
      ? ProfileAvatar_presetMap_(rank)[presetKey]
      : null;
    if (!preset || !preset.imageUrl) return null;
    return { type: 'preset', imageUrl: preset.imageUrl };
  }

  if (type === 'upload') {
    try {
      return {
        type: 'upload',
        imageUrl: ProfileAvatar_sanitizeDataUrl_(record.imageUrl)
      };
    } catch (_) {
      return null;
    }
  }

  return null;
}

function StarsPresence_cacheProfileAvatarForEmail_(emailValue, profileImage, activeWeekKey) {
  const cacheKey = StarsPresence_avatarCacheKey_(emailValue);
  if (!cacheKey) return false;
  const cache = CacheService.getScriptCache();
  const record = StarsPresence_avatarCacheRecord_(profileImage, activeWeekKey);
  if (!record) {
    cache.remove(cacheKey);
    return false;
  }
  cache.put(cacheKey, JSON.stringify(record), STARS_PRESENCE_AVATAR_CACHE_TTL_SECONDS_);
  return true;
}

function StarsPresence_clearProfileAvatarForEmail_(emailValue) {
  const cacheKey = StarsPresence_avatarCacheKey_(emailValue);
  if (!cacheKey) return false;
  CacheService.getScriptCache().remove(cacheKey);
  return true;
}

function StarsPresence_refreshProfileAvatarCacheForEmail_(emailValue) {
  const cacheKey = StarsPresence_avatarCacheKey_(emailValue);
  if (!cacheKey) return false;
  const cache = CacheService.getScriptCache();
  const activeSet = StarsPresence_readActiveAvatarSet_();
  if (!activeSet) return false;
  if (!StarsPresence_isActiveAvatarMember_(emailValue, activeSet)) {
    cache.remove(cacheKey);
    return false;
  }
  const raw = cache.get(cacheKey);
  if (raw == null) return false;

  const record = StarsPresence_normalizeCachedAvatarRecord_(raw);
  if (!record) {
    cache.remove(cacheKey);
    return false;
  }

  cache.put(cacheKey, JSON.stringify(record), STARS_PRESENCE_AVATAR_CACHE_TTL_SECONDS_);
  return true;
}

function StarsPresence_cacheActiveProfileImages_(topUsers, imageMap, activeWeekKey) {
  const users = Array.isArray(topUsers) ? topUsers.slice(0, STARS_PRESENCE_MAX_CUSTOM_AVATARS_) : [];
  users.forEach(function (item) {
    const email = PresenceRepo_normalizeEmail_(item && typeof item === 'object' ? item.email : item);
    if (!email) return;
    const image = imageMap && imageMap[email] ? imageMap[email] : null;
    StarsPresence_cacheProfileAvatarForEmail_(email, image, activeWeekKey);
  });
  StarsPresence_cacheActiveAvatarSet_(users, activeWeekKey, true);
}

function StarsPresence_cachedProfileAvatars_(emails) {
  const activeSet = StarsPresence_resolveActiveAvatarSet_();
  if (!activeSet) return {};
  const orderedEmails = [];
  const emailByKey = {};
  (emails || []).forEach(function (emailValue) {
    const email = PresenceRepo_normalizeEmail_(emailValue);
    if (!StarsPresence_isActiveAvatarMember_(email, activeSet)) return;
    const key = StarsPresence_avatarCacheKey_(email);
    if (!email || !key || emailByKey[key]) return;
    orderedEmails.push(email);
    emailByKey[key] = email;
  });
  if (!orderedEmails.length) return {};

  const keys = Object.keys(emailByKey);
  let cached = {};
  try { cached = CacheService.getScriptCache().getAll(keys) || {}; }
  catch (_) { return {}; }

  const out = {};
  let uploadCount = 0;
  orderedEmails.forEach(function (email) {
    const key = StarsPresence_avatarCacheKey_(email);
    if (!Object.prototype.hasOwnProperty.call(cached, key)) return;
    const avatar = StarsPresence_avatarFromCacheRecord_(cached[key]);
    if (!avatar || !avatar.imageUrl) {
      try { CacheService.getScriptCache().remove(key); } catch (_) {}
      return;
    }
    if (avatar.type === 'upload') {
      if (uploadCount >= STARS_PRESENCE_MAX_CUSTOM_AVATARS_) return;
      uploadCount++;
    }
    out[email] = avatar.imageUrl;
  });
  return out;
}

function StarsPresence_toClient_(state, viewerEmail, nowMs) {
  const now = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const viewer = PresenceRepo_normalizeEmail_(viewerEmail);
  const active = PresenceRepo_pruneState_(state, now, STARS_PRESENCE_ACTIVE_WINDOW_MS_);
  const cachedProfileAvatars = StarsPresence_cachedProfileAvatars_(Object.keys(active.entries));

  return Object.keys(active.entries)
    .map(function (email) {
      const item = active.entries[email];
      return {
        id: PresenceRepo_trimText_(item.id, 80),
        name: StarsPresence_displayName_(item.name, email),
        picture: cachedProfileAvatars[email] || StarsPresence_safePicture_(item.picture),
        isSelf: email === viewer,
        status: 'online',
        _lastSeenMs: item.lastSeenMs
      };
    })
    .filter(function (item) { return !!item.id; })
    .sort(function (a, b) {
      if (a.isSelf !== b.isSelf) return a.isSelf ? -1 : 1;
      return (b._lastSeenMs - a._lastSeenMs) || a.name.localeCompare(b.name);
    })
    .map(function (item) {
      delete item._lastSeenMs;
      return item;
    });
}

function StarsPresence_payload_(state, viewerEmail, nowMs) {
  const now = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const active = PresenceRepo_pruneState_(state, now, STARS_PRESENCE_ACTIVE_WINDOW_MS_);
  const users = StarsPresence_toClient_(active, viewerEmail, now);
  return {
    ok: true,
    onlineCount: users.length,
    users: users,
    truncated: active.truncated === true,
    heartbeatAfterMs: STARS_PRESENCE_HEARTBEAT_MS_,
    expiresAfterMs: STARS_PRESENCE_ACTIVE_WINDOW_MS_
  };
}

function starsPresenceHeartbeat() {
  const viewer = requireSignedIn_();
  const email = PresenceRepo_normalizeEmail_(viewer && viewer.email);
  if (!email) throw new Error('Authentication required. Please sign in again.');

  try {
    StarsPresence_refreshProfileAvatarCacheForEmail_(email);
  } catch (err) {
    console.warn('[starsPresenceHeartbeat] profile avatar cache refresh unavailable:', err && err.message ? err.message : err);
  }

  const now = Date.now();
  const state = PresenceRepo_touch_({
    email: email,
    name: StarsPresence_displayName_(viewer.name, email),
    picture: StarsPresence_safePicture_(viewer.picture)
  }, now);
  return StarsPresence_payload_(state, email, now);
}
