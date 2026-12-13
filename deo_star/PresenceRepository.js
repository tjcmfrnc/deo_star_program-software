const STARS_PRESENCE_CACHE_KEY_ = 'deo_stars_presence_v1';
const STARS_PRESENCE_CACHE_TTL_SECONDS_ = 600;
const STARS_PRESENCE_ACTIVE_WINDOW_MS_ = 180000;
const STARS_PRESENCE_MAX_USERS_ = 120;
const STARS_PRESENCE_CACHE_MAX_BYTES_ = 85000;

function PresenceRepo_emptyState_() {
  return { version: 1, entries: {}, truncated: false, truncatedAtMs: 0 };
}

function PresenceRepo_normalizeEmail_(value) {
  const email = String(value || '').trim().toLowerCase();
  if (!email || email.length > 254 || !/^[^@\s]+@[^@\s]+$/.test(email)) return '';
  return email;
}

function PresenceRepo_trimText_(value, maxLength) {
  return String(value || '').trim().slice(0, Math.max(0, Number(maxLength || 0)));
}

function PresenceRepo_utf8ByteLength_(value) {
  const text = String(value == null ? '' : value);
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code <= 0x7f) {
      bytes += 1;
    } else if (code <= 0x7ff) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        i += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

function PresenceRepo_parseState_(raw) {
  let parsed = raw;
  if (typeof raw === 'string') {
    try { parsed = JSON.parse(raw || '{}'); }
    catch (_) { parsed = null; }
  }

  const source = parsed && typeof parsed === 'object' && parsed.entries && typeof parsed.entries === 'object'
    ? parsed.entries
    : {};
  const entries = {};

  Object.keys(source).forEach(function (sourceKey) {
    const item = source[sourceKey];
    if (!item || typeof item !== 'object') return;
    const email = PresenceRepo_normalizeEmail_(item.email || sourceKey);
    const lastSeenMs = Number(item.lastSeenMs || 0);
    if (!email || !Number.isFinite(lastSeenMs) || lastSeenMs <= 0) return;

    entries[email] = {
      id: PresenceRepo_trimText_(item.id, 80),
      email: email,
      name: PresenceRepo_trimText_(item.name, 100),
      picture: PresenceRepo_trimText_(item.picture, 512),
      lastSeenMs: Math.floor(lastSeenMs)
    };
  });

  const truncatedAtMs = Number(parsed && parsed.truncatedAtMs || 0);
  return {
    version: 1,
    entries: entries,
    truncated: !!(parsed && parsed.truncated),
    truncatedAtMs: Number.isFinite(truncatedAtMs) && truncatedAtMs > 0
      ? Math.floor(truncatedAtMs)
      : 0
  };
}

function PresenceRepo_pruneState_(state, nowMs, activeWindowMs) {
  const parsed = PresenceRepo_parseState_(state);
  const now = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const windowMs = Math.max(30000, Number(activeWindowMs || STARS_PRESENCE_ACTIVE_WINDOW_MS_));
  const cutoff = now - windowMs;
  const futureLimit = now + 60000;
  const entries = {};
  const candidates = Object.keys(parsed.entries)
    .map(function (email) { return parsed.entries[email]; })
    .filter(function (item) {
      return item.lastSeenMs >= cutoff && item.lastSeenMs <= futureLimit;
    })
    .sort(function (a, b) {
      return (b.lastSeenMs - a.lastSeenMs) || a.email.localeCompare(b.email);
    });

  candidates
    .slice(0, STARS_PRESENCE_MAX_USERS_)
    .forEach(function (item) {
      entries[item.email] = item;
    });

  const overCapacity = candidates.length > STARS_PRESENCE_MAX_USERS_;
  const priorTruncationActive = parsed.truncated === true &&
    parsed.truncatedAtMs > 0 &&
    parsed.truncatedAtMs >= cutoff;

  return {
    version: 1,
    entries: entries,
    truncated: overCapacity || priorTruncationActive,
    truncatedAtMs: overCapacity
      ? Math.floor(now)
      : (priorTruncationActive ? parsed.truncatedAtMs : 0)
  };
}

function PresenceRepo_assignIds_(state) {
  const normalized = PresenceRepo_parseState_(state);
  const used = {};

  Object.keys(normalized.entries).sort().forEach(function (email) {
    const item = normalized.entries[email];
    let id = PresenceRepo_trimText_(item.id, 80);
    if (!id || used[id]) {
      do {
        id = 'presence-' + Utilities.getUuid();
      } while (used[id]);
    }
    item.id = id;
    used[id] = true;
  });

  return normalized;
}

function PresenceRepo_fitForCache_(state) {
  const normalized = PresenceRepo_parseState_(state);
  let serialized = JSON.stringify(normalized);

  if (PresenceRepo_utf8ByteLength_(serialized) > STARS_PRESENCE_CACHE_MAX_BYTES_) {
    Object.keys(normalized.entries).forEach(function (email) {
      normalized.entries[email].picture = '';
    });
    serialized = JSON.stringify(normalized);
  }

  if (PresenceRepo_utf8ByteLength_(serialized) > STARS_PRESENCE_CACHE_MAX_BYTES_) {
    const oldestFirst = Object.keys(normalized.entries).sort(function (a, b) {
      const left = normalized.entries[a];
      const right = normalized.entries[b];
      return (left.lastSeenMs - right.lastSeenMs) || b.localeCompare(a);
    });
    const seenTimes = oldestFirst.map(function (email) {
      return normalized.entries[email].lastSeenMs;
    });
    normalized.truncated = true;
    normalized.truncatedAtMs = seenTimes.length
      ? Math.max.apply(null, seenTimes)
      : Date.now();
    serialized = JSON.stringify(normalized);

    while (oldestFirst.length && PresenceRepo_utf8ByteLength_(serialized) > STARS_PRESENCE_CACHE_MAX_BYTES_) {
      delete normalized.entries[oldestFirst.shift()];
      serialized = JSON.stringify(normalized);
    }
  }

  return { state: normalized, serialized: serialized };
}

function PresenceRepo_read_() {
  const cache = CacheService.getScriptCache();
  return PresenceRepo_parseState_(cache.get(STARS_PRESENCE_CACHE_KEY_));
}

function PresenceRepo_write_(state) {
  const cache = CacheService.getScriptCache();
  const fitted = PresenceRepo_fitForCache_(state);
  const normalized = fitted.state;
  const keys = Object.keys(normalized.entries);
  if (!keys.length) {
    cache.remove(STARS_PRESENCE_CACHE_KEY_);
    return normalized;
  }

  cache.put(
    STARS_PRESENCE_CACHE_KEY_,
    fitted.serialized,
    STARS_PRESENCE_CACHE_TTL_SECONDS_
  );
  return normalized;
}

function PresenceRepo_touch_(entry, nowMs) {
  const email = PresenceRepo_normalizeEmail_(entry && entry.email);
  if (!email) throw new Error('A valid signed-in email is required for presence.');
  const requestedNow = Number.isFinite(Number(nowMs)) ? Math.floor(Number(nowMs)) : Date.now();
  const lock = LockService.getScriptLock();
  lock.waitLock(5000);
  try {
    const rawState = PresenceRepo_read_();
    const previous = rawState.entries[email] || null;
    const now = Math.max(requestedNow, Number(previous && previous.lastSeenMs || 0));
    const state = PresenceRepo_pruneState_(rawState, now, STARS_PRESENCE_ACTIVE_WINDOW_MS_);
    const current = state.entries[email] || previous;
    state.entries[email] = {
      id: PresenceRepo_trimText_(current && current.id, 80),
      email: email,
      name: PresenceRepo_trimText_(entry.name, 100),
      picture: PresenceRepo_trimText_(entry.picture, 512),
      lastSeenMs: now
    };

    const identified = PresenceRepo_assignIds_(state);
    return PresenceRepo_write_(
      PresenceRepo_pruneState_(identified, now, STARS_PRESENCE_ACTIVE_WINDOW_MS_)
    );
  } finally {
    lock.releaseLock();
  }
}
