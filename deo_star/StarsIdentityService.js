const PROFILE_AVATAR_SHEET_ = 'user_profile_avatars';
const PROFILE_AVATAR_MAX_DATA_URL_CHARS_ = 45000;
const PROFILE_AVATAR_CUSTOM_OPTION_LIMIT_ = 12;

function resolveUserName_(email){
  email = String(email||'').trim().toLowerCase();
  if (!email) return '';

  // Cache
  const cache = CacheService.getScriptCache();
  const cacheKey = 'u_name_' + email;
  const cached = cache.get(cacheKey);
  if (cached) return cached;

  // 0) who's viewing
  const viewer = getViewer_(); // Session.getActiveUser().getEmail()
  const viewerEmail = String(viewer.email||'').trim().toLowerCase();

  // 1) Directory sheet
  try {
    const dirId = '<<YOUR_DIRECTORY_SHEET_ID>>'; 
    if (dirId) {
      const sh = SpreadsheetApp.openById(dirId).getSheetByName('Directory');
      if (sh) {
        const vals = sh.getDataRange().getValues();
        const emailColIdx = vals[0].indexOf('Email');
        const nameColIdx  = vals[0].indexOf('Name');
        if (emailColIdx >= 0 && nameColIdx >= 0) {
          for (let i = 1; i < vals.length; i++) {
            const rowEmail = String(vals[i][emailColIdx] || '').trim().toLowerCase();
            if (rowEmail === email) {
              const nm = String(vals[i][nameColIdx] || '').trim();
              if (nm) { cache.put(cacheKey, nm, 86400); return nm; }
            }
          }
        }
      }
    }
  } catch (_) {}

  try {
    if (email === viewerEmail && typeof People !== 'undefined' && People.People) {
      const me = People.People.get('people/me', { personFields: 'names' });
      const nm = (me && me.names && me.names.length &&
                 (me.names.find(n => n.metadata && n.metadata.primary) || me.names[0]).displayName) || '';
      if (nm) { cache.put(cacheKey, nm, 86400); return nm; }
    }
  } catch (_) {}

  try {
    if (typeof AdminDirectory !== 'undefined' && AdminDirectory.Users) {
      const u = AdminDirectory.Users.get(email);
      const nm = (u && u.name && (u.name.fullName || (u.name.givenName + ' ' + u.name.familyName).trim())) || '';
      if (nm) { cache.put(cacheKey, nm, 86400); return nm; }
    }
  } catch (_) {}

  const local = email.split('@')[0].replace(/[._-]+/g,' ').trim();
  const fallback = local ? titleCase_(local) : '';
  if (fallback) cache.put(cacheKey, fallback, 86400);
  return fallback;
}


function titleCase_(s){
  return String(s||'').toLowerCase().replace(/\b\w/g, c => c.toUpperCase());
}



function starsMyProfile(){
  try {
    const bal   = starsMyBalance(); // {email,name,earned,redeemed,available}
    const email = String(bal.email || '').trim().toLowerCase();

    const name  = bal.name && String(bal.name).trim()
      ? String(bal.name).trim()
      : resolveUserName_(email);  
    const rows  = Stars_readLedger_() || [];
    const mine  = rows.filter(r => String(r.userEmail||'').toLowerCase() === email);

    const normStatus = s => String(s||'').trim().toLowerCase();
    const counts = {
      total: mine.length,
      pending:   mine.filter(r => normStatus(r.status) === 'pending').length,
      approved:  mine.filter(r => normStatus(r.status) === 'approved').length,
      rejected:  mine.filter(r => normStatus(r.status) === 'rejected').length,
      redemptions: mine.filter(r => String(r.activityCode||'').toUpperCase() === 'REDEEM').length
    };
    const earningInsights = Stars_profileEarningInsights_(mine);

    const last = mine.slice().sort((a,b)=>{
      const ta = Date.parse(a.timestamp) || 0;
      const tb = Date.parse(b.timestamp) || 0;
      return tb - ta;
    })[0] || null;

    const avatarPrivilege = ProfileAvatar_stateForViewer_();
    const avatarImageUrl = avatarPrivilege && avatarPrivilege.current
      ? String(avatarPrivilege.current.imageUrl || '')
      : '';

    const payload = {
      me: {
        email,
        name,
        picture: avatarImageUrl,
        group: StarsGroups_publicForEmail_(email)
      },
      balance: {
        available: Number(bal.available||0),
        earned:    Number(bal.earned||0),
        redeemed:  Number(bal.redeemed||0)
      },
      counts,
      earningInsights,
      last,
      avatarPrivilege
    };

    const safe = JSON.parse(JSON.stringify(payload));
    return safe;
  } catch (err){
    throw err;
  }
}




/** By year available for leaderboard (scans Timestamp column). */

function apiMyIdentity(){
  const viewer = getViewer_();
  const email = String(viewer.email || '').trim();
  const name  = String(viewer.name || '').trim() || prettifyFromEmail_(email);
  const picture = String(viewer.picture || '');

  return { name, email, picture, nameSource: String(viewer.nameSource || '') };
}

function ProfileAvatar_rankText_(rank) {
  const n = Number(rank || 0);
  return n > 0 && n <= 99 ? String(Math.floor(n)) : '';
}

function ProfileAvatar_presets_(rank) {
  const rankText = ProfileAvatar_rankText_(rank);
  const make = function (key, label, bg1, bg2, accent) {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="360" height="360" viewBox="0 0 360 360">' +
        '<defs>' +
          '<linearGradient id="g" x1="0" y1="0" x2="1" y2="1">' +
            '<stop offset="0" stop-color="' + bg1 + '"/>' +
            '<stop offset="1" stop-color="' + bg2 + '"/>' +
          '</linearGradient>' +
          '<filter id="s" x="-20%" y="-20%" width="140%" height="140%">' +
            '<feDropShadow dx="0" dy="16" stdDeviation="16" flood-color="#0f172a" flood-opacity=".24"/>' +
          '</filter>' +
        '</defs>' +
        '<rect width="360" height="360" rx="180" fill="url(#g)"/>' +
        '<circle cx="284" cy="72" r="64" fill="#ffffff" opacity=".16"/>' +
        '<circle cx="78" cy="286" r="92" fill="#ffffff" opacity=".12"/>' +
        '<path d="M180 64l27 76 81 2-64 49 23 78-67-45-67 45 23-78-64-49 81-2z" fill="' + accent + '" filter="url(#s)"/>' +
        (rankText
          ? '<text x="180" y="220" text-anchor="middle" font-family="Arial, sans-serif" font-size="88" font-weight="900" fill="#ffffff">' + rankText + '</text>'
          : '') +
      '</svg>';

    return {
      key: key,
      label: label,
      imageUrl: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
    };
  };

  return [
    make('champion-gold', 'Champion Gold', '#f59e0b', '#7c2d12', '#fde68a'),
    make('velocity-blue', 'Velocity Blue', '#2563eb', '#0f172a', '#93c5fd'),
    make('impact-green', 'Impact Green', '#059669', '#064e3b', '#bbf7d0'),
    make('stellar-violet', 'Stellar Violet', '#7c3aed', '#312e81', '#ddd6fe'),
    make('spark-red', 'Spark Red', '#dc2626', '#7f1d1d', '#fecaca'),
    make('platinum-focus', 'Platinum Focus', '#64748b', '#111827', '#e5e7eb')
  ];
}

function ProfileAvatar_presetMap_(rank) {
  const out = {};
  ProfileAvatar_presets_(rank).forEach(function (p) {
    out[p.key] = p;
  });
  return out;
}

function ProfileAvatar_sheet_(create) {
  const ss = SS_();
  let sh = ss.getSheetByName(PROFILE_AVATAR_SHEET_);
  if (!sh && create) {
    sh = ss.insertSheet(PROFILE_AVATAR_SHEET_);
    sh.getRange(1, 1, 1, 6)
      .setValues([['WeekKey', 'Email', 'Name', 'ImageType', 'ImageValue', 'UpdatedAt']])
      .setFontWeight('bold');
    return sh;
  }
  if (!sh) return null;

  const expected = ['WeekKey', 'Email', 'Name', 'ImageType', 'ImageValue', 'UpdatedAt'];
  const width = Math.max(sh.getLastColumn(), expected.length);
  const header = sh.getRange(1, 1, 1, width).getValues()[0].map(function (h) {
    return String(h || '').trim();
  });
  let changed = false;
  expected.forEach(function (h, idx) {
    if (!header[idx]) {
      header[idx] = h;
      changed = true;
    }
  });
  if (changed) sh.getRange(1, 1, 1, expected.length).setValues([header.slice(0, expected.length)]);
  return sh;
}

function ProfileAvatar_weekContext_() {
  const ranges = _leaderboardRangeDefs_(new Date());
  const resetAt = new Date(ranges.week.start);
  resetAt.setDate(resetAt.getDate() + 7);

  const entries = _leaderboardApprovedEntries_(_ledgerRows_());
  const weekBoard = _leaderboardBoardFromEntries_(
    _leaderboardEntriesInRange_(entries, ranges.week.start, ranges.week.end)
  );

  const topThree = weekBoard.slice(0, 3).map(function (u) {
    return {
      rank: u.rank,
      name: u.name,
      email: String(u.email || '').toLowerCase(),
      earned: u.earned
    };
  });

  return {
    weekKey: Utilities.formatDate(ranges.week.start, STARS_TZ, 'yyyy-MM-dd'),
    weekStart: Stars_toIso_(ranges.week.start),
    weekEnd: Stars_toIso_(resetAt),
    topThree: topThree
  };
}

function ProfileAvatar_sanitizeDataUrl_(dataUrl) {
  const s = String(dataUrl || '').trim();
  if (!s) throw new Error('Missing image upload.');
  if (s.length > PROFILE_AVATAR_MAX_DATA_URL_CHARS_) {
    throw new Error('Image is too large. Please use a smaller square image.');
  }
  if (!/^data:image\/(png|jpe?g|webp);base64,[A-Za-z0-9+/=]+$/i.test(s)) {
    throw new Error('Unsupported image format. Please upload JPG, PNG, or WEBP.');
  }
  return s;
}

function ProfileAvatar_recordToClient_(record, rank) {
  if (!record) return null;
  const type = String(record.imageType || '').toLowerCase();
  const value = String(record.imageValue || '');
  let imageUrl = '';
  let presetKey = '';
  let uploadKey = '';

  if (type === 'preset') {
    const preset = ProfileAvatar_presetMap_(rank)[value];
    if (!preset) return null;
    imageUrl = preset.imageUrl;
    presetKey = preset.key;
  } else if (type === 'upload') {
    try {
      imageUrl = ProfileAvatar_sanitizeDataUrl_(value);
      uploadKey = ProfileAvatar_uploadKey_(value);
    } catch (e) {
      return null;
    }
  } else {
    return null;
  }

  return {
    type: type,
    presetKey: presetKey,
    uploadKey: uploadKey,
    rank: Number(rank || 0) || null,
    imageUrl: imageUrl,
    updatedAt: record.updatedAt || '',
    weekKey: record.weekKey || ''
  };
}

function ProfileAvatar_uploadKey_(imageValue) {
  const raw = String(imageValue || '');
  try {
    const digest = Utilities.computeDigest(
      Utilities.DigestAlgorithm.SHA_256,
      raw,
      Utilities.Charset.UTF_8
    );
    return 'upload-' + Utilities.base64EncodeWebSafe(digest).replace(/=+$/g, '').slice(0, 22);
  } catch (e) {
    return 'upload-' + raw.length + '-' + (raw.charCodeAt(0) || 0) + '-' + (raw.charCodeAt(raw.length - 1) || 0);
  }
}

function ProfileAvatar_customAvatarOptionsForEmail_(email, limit) {
  const target = String(email || '').trim().toLowerCase();
  const max = Math.max(1, Number(limit || PROFILE_AVATAR_CUSTOM_OPTION_LIMIT_));
  const sh = ProfileAvatar_sheet_(false);
  const byKey = {};
  if (!target || !sh || sh.getLastRow() < 2) return [];

  const values = sh.getRange(2, 1, sh.getLastRow() - 1, 6).getValues();
  values.forEach(function (row, idx) {
    const rowEmail = String(row[1] || '').trim().toLowerCase();
    const imageType = String(row[3] || '').trim().toLowerCase();
    if (rowEmail !== target || imageType !== 'upload') return;

    const imageValue = String(row[4] || '');
    let imageUrl = '';
    try {
      imageUrl = ProfileAvatar_sanitizeDataUrl_(imageValue);
    } catch (e) {
      return;
    }

    const rawUpdated = row[5];
    const updatedMs = rawUpdated instanceof Date
      ? rawUpdated.getTime()
      : (Date.parse(rawUpdated) || 0);
    const key = ProfileAvatar_uploadKey_(imageValue);
    const record = {
      key: key,
      label: 'Custom upload',
      imageUrl: imageUrl,
      updatedAt: Stars_toIso_(rawUpdated),
      weekKey: String(row[0] || '').trim(),
      _updatedMs: updatedMs,
      _rowIndex: idx
    };

    const prev = byKey[key];
    if (!prev ||
        record._updatedMs > prev._updatedMs ||
        (record._updatedMs === prev._updatedMs && record._rowIndex > prev._rowIndex)) {
      byKey[key] = record;
    }
  });

  return Object.keys(byKey)
    .map(function (key) { return byKey[key]; })
    .sort(function (a, b) {
      return (b._updatedMs - a._updatedMs) || (b._rowIndex - a._rowIndex);
    })
    .slice(0, max)
    .map(function (item) {
      return {
        key: item.key,
        label: item.label,
        imageUrl: item.imageUrl,
        updatedAt: item.updatedAt,
        weekKey: item.weekKey
      };
    });
}

function ProfileAvatar_recordsForWeek_(weekKey) {
  const sh = ProfileAvatar_sheet_(false);
  const out = {};
  if (!sh || sh.getLastRow() < 2) return out;

  const values = sh.getRange(2, 1, sh.getLastRow() - 1, 6).getValues();
  values.forEach(function (row) {
    const wk = String(row[0] || '').trim();
    const email = String(row[1] || '').trim().toLowerCase();
    if (!wk || wk !== weekKey || !email) return;
    out[email] = {
      weekKey: wk,
      email: email,
      name: String(row[2] || ''),
      imageType: String(row[3] || ''),
      imageValue: String(row[4] || ''),
      updatedAt: Stars_toIso_(row[5])
    };
  });
  return out;
}

function ProfileAvatar_latestRecordsForEmails_(emails) {
  const allowed = {};
  (emails || []).forEach(function (email) {
    const e = String(email || '').trim().toLowerCase();
    if (e) allowed[e] = true;
  });
  if (!Object.keys(allowed).length) return {};

  const sh = ProfileAvatar_sheet_(false);
  const out = {};
  if (!sh || sh.getLastRow() < 2) return out;

  const values = sh.getRange(2, 1, sh.getLastRow() - 1, 6).getValues();
  values.forEach(function (row, idx) {
    const email = String(row[1] || '').trim().toLowerCase();
    if (!email || !allowed[email]) return;

    const rawUpdated = row[5];
    const updatedMs = rawUpdated instanceof Date
      ? rawUpdated.getTime()
      : (Date.parse(rawUpdated) || 0);

    const record = {
      weekKey: String(row[0] || '').trim(),
      email: email,
      name: String(row[2] || ''),
      imageType: String(row[3] || ''),
      imageValue: String(row[4] || ''),
      updatedAt: Stars_toIso_(rawUpdated),
      _updatedMs: updatedMs,
      _rowIndex: idx
    };

    const prev = out[email];
    if (!prev ||
        record._updatedMs > prev._updatedMs ||
        (record._updatedMs === prev._updatedMs && record._rowIndex > prev._rowIndex)) {
      out[email] = record;
    }
  });

  return out;
}

function ProfileAvatar_activeImageMap_(topUsers, weekKey) {
  const allowed = {};
  (topUsers || []).forEach(function (item, idx) {
    const email = (item && typeof item === 'object') ? item.email : item;
    const e = String(email || '').trim().toLowerCase();
    if (!e) return;
    allowed[e] = Number((item && typeof item === 'object' && item.rank) || idx + 1) || idx + 1;
  });

  const records = ProfileAvatar_latestRecordsForEmails_(Object.keys(allowed));
  const out = {};
  Object.keys(records).forEach(function (email) {
    if (!allowed[email]) return;
    const client = ProfileAvatar_recordToClient_(records[email], allowed[email]);
    if (client && client.imageUrl) out[email] = client;
  });
  try {
    if (typeof StarsPresence_cacheActiveProfileImages_ === 'function') {
      StarsPresence_cacheActiveProfileImages_(topUsers, out, weekKey);
    }
  } catch (err) {
    console.warn('[ProfileAvatar_activeImageMap_] presence avatar cache unavailable:', err && err.message ? err.message : err);
  }
  return out;
}

function ProfileAvatar_refreshPresenceAvatarCache_() {
  const ctx = ProfileAvatar_weekContext_();
  ProfileAvatar_activeImageMap_(ctx.topThree, ctx.weekKey);
  return true;
}

function ProfileAvatar_attachToBoard_(board, imageMap) {
  (board || []).forEach(function (u) {
    const email = String(u.email || '').toLowerCase();
    if (imageMap[email]) u.profileImage = imageMap[email];
  });
  return board;
}

function ProfileAvatar_stateForViewer_() {
  const viewer = requireSignedIn_();
  const email = String(viewer.email || '').trim().toLowerCase();
  const ctx = ProfileAvatar_weekContext_();
  const match = ctx.topThree.find(function (u) { return u.email === email; }) || null;
  const records = ProfileAvatar_latestRecordsForEmails_([email]);
  const current = match ? ProfileAvatar_recordToClient_(records[email], match.rank) : null;
  const customAvatars = match
    ? ProfileAvatar_customAvatarOptionsForEmail_(email, PROFILE_AVATAR_CUSTOM_OPTION_LIMIT_)
    : [];

  const state = {
    ok: true,
    eligible: !!match,
    rank: match ? match.rank : null,
    weekKey: ctx.weekKey,
    weekStart: ctx.weekStart,
    weekEnd: ctx.weekEnd,
    topThree: ctx.topThree,
    presets: ProfileAvatar_presets_(match ? match.rank : null),
    customAvatars: customAvatars,
    current: current,
    maxDataUrlChars: PROFILE_AVATAR_MAX_DATA_URL_CHARS_
  };
  try {
    if (typeof StarsPresence_cacheActiveAvatarSet_ === 'function') {
      StarsPresence_cacheActiveAvatarSet_(ctx.topThree, state.weekKey, false);
    }
    if (typeof StarsPresence_cacheProfileAvatarForEmail_ === 'function') {
      StarsPresence_cacheProfileAvatarForEmail_(email, state.current, state.weekKey);
    }
  } catch (err) {
    console.warn('[ProfileAvatar_stateForViewer_] presence avatar cache unavailable:', err && err.message ? err.message : err);
  }
  return state;
}

function starsGetProfileAvatarState() {
  return ProfileAvatar_stateForViewer_();
}

function starsSetProfileAvatar(payload) {
  payload = payload || {};
  const viewer = requireSignedIn_();
  const email = String(viewer.email || '').trim().toLowerCase();
  const name = String(viewer.name || '').trim() || prettifyFromEmail_(email);
  const state = ProfileAvatar_stateForViewer_();
  if (!state.eligible) {
    throw new Error('Profile image customization is reserved for this week\'s top 3.');
  }

  const mode = String(payload.mode || '').trim().toLowerCase();
  let imageType = '';
  let imageValue = '';

  if (mode === 'preset') {
    const presetKey = String(payload.presetKey || '').trim();
    const preset = ProfileAvatar_presetMap_(state.rank)[presetKey];
    if (!preset) throw new Error('Unknown profile image preset.');
    imageType = 'preset';
    imageValue = preset.key;
  } else if (mode === 'upload') {
    imageType = 'upload';
    imageValue = ProfileAvatar_sanitizeDataUrl_(payload.imageDataUrl);
  } else {
    throw new Error('Choose a preset or upload an image.');
  }

  const updatedAt = new Date();
  const row = [state.weekKey, email, name, imageType, imageValue, updatedAt];
  const sh = ProfileAvatar_sheet_(true);
  sh.appendRow(row);

  SpreadsheetApp.flush();

  const savedCurrent = ProfileAvatar_recordToClient_({
    weekKey: state.weekKey,
    email: email,
    name: name,
    imageType: imageType,
    imageValue: imageValue,
    updatedAt: Stars_toIso_(updatedAt)
  }, state.rank);

  const out = ProfileAvatar_stateForViewer_();
  if (!out.current && savedCurrent) out.current = savedCurrent;
  return out;
}

function starsResetProfileAvatar() {
  const viewer = requireSignedIn_();
  const email = String(viewer.email || '').trim().toLowerCase();
  const state = ProfileAvatar_stateForViewer_();
  if (!state.eligible) {
    throw new Error('Profile image customization is reserved for this week\'s top 3.');
  }

  const sh = ProfileAvatar_sheet_(false);
  if (sh && sh.getLastRow() >= 2) {
    const values = sh.getRange(2, 1, sh.getLastRow() - 1, 6).getValues();
    for (let i = values.length - 1; i >= 0; i--) {
      const em = String(values[i][1] || '').trim().toLowerCase();
      if (em === email) {
        sh.deleteRow(i + 2);
      }
    }
    SpreadsheetApp.flush();
  }

  const out = ProfileAvatar_stateForViewer_();
  out.current = null;
  return out;
}

function starsDeleteProfileAvatarUpload(payload) {
  payload = payload || {};
  const viewer = requireSignedIn_();
  const email = String(viewer.email || '').trim().toLowerCase();
  const uploadKey = String(payload.uploadKey || '').trim();
  if (!email) throw new Error('Authentication required. Please sign in again.');
  if (!uploadKey || uploadKey.indexOf('upload-') !== 0) {
    throw new Error('Choose an uploaded avatar to delete.');
  }

  const sh = ProfileAvatar_sheet_(false);
  let deleted = 0;
  if (sh && sh.getLastRow() >= 2) {
    const values = sh.getRange(2, 1, sh.getLastRow() - 1, 6).getValues();
    for (let i = values.length - 1; i >= 0; i--) {
      const rowEmail = String(values[i][1] || '').trim().toLowerCase();
      const imageType = String(values[i][3] || '').trim().toLowerCase();
      const imageValue = String(values[i][4] || '');
      if (rowEmail !== email || imageType !== 'upload') continue;
      if (ProfileAvatar_uploadKey_(imageValue) !== uploadKey) continue;
      sh.deleteRow(i + 2);
      deleted += 1;
    }
    if (deleted) SpreadsheetApp.flush();
  }

  return {
    ok: true,
    deleted: deleted,
    state: ProfileAvatar_stateForViewer_()
  };
}

function prettifyFromEmail_(email) {
  const local = String(email||'').split('@')[0];
  if (!local) return '';
  return local.replace(/[._-]+/g,' ')
              .split(/\s+/).filter(Boolean)
              .map(w=>w.charAt(0).toUpperCase()+w.slice(1))
              .join(' ');
}


function listRequestsForMe_sheet(args) {
  return listRequestsAssignedToMe(args || {});
}


function listMyRequestStatuses_sheet() {
  var result = listRequestsAssignedToMe({ page: 1, pageSize: 1 });
  return { statuses: result.statuses || [] };
}


function api_getProfileCoverImage() {
  // 1) Who is the current user?
  var viewer = (typeof getViewer_ === 'function') ? getViewer_() : null;
  if (!viewer || !viewer.email) {
    throw new Error('Cannot determine current user.');
  }

  var email = String(viewer.email).trim().toLowerCase();

  // 2) Try to read from "profiles" sheet
  var ss   = SpreadsheetApp.getActive();
  var sh   = ss.getSheetByName('profiles');   
  var url  = '';
  var src  = 'default';

  if (sh) {
    var values = sh.getDataRange().getValues();
    if (values.length > 1) {
      var header = values[0].map(function (h) {
        return String(h || '').trim().toLowerCase().replace(/\s+/g, '');
      });

      // Try to find email + cover columns by header name
      var emailCol = header.indexOf('email');
      if (emailCol < 0) {
        emailCol = header.indexOf('useremail');
      }

      var coverCol = header.indexOf('coverimageurl');
      if (coverCol < 0) coverCol = header.indexOf('coverurl');
      if (coverCol < 0) coverCol = header.indexOf('cover');
      if (coverCol < 0) coverCol = header.indexOf('bannerurl');

      if (emailCol >= 0 && coverCol >= 0) {
        for (var r = 1; r < values.length; r++) {
          var rowEmail = String(values[r][emailCol] || '').trim().toLowerCase();
          if (!rowEmail) continue;
          if (rowEmail === email) {
            var candidate = String(values[r][coverCol] || '').trim();
            if (candidate) {
              url = candidate;
              src = 'profiles';
            }
            break;
          }
        }
      }
    }
  }

  // 3) Fallback if no URL found in sheet
  if (!url) {
    url = 'https://images.unsplash.com/photo-1521737604893-d14cc237f11d?auto=format&fit=crop&w=1600&q=80';
    src = 'default';

    // (per-user avatar style background):
    // var name = viewer.name || viewer.email;
    // url = 'https://ui-avatars.com/api/?background=002395&color=ffffff&size=512&name=' +
    //       encodeURIComponent(name);
    // src = 'ui-avatars';
  }

  return {
    ok: true,
    imageUrl: url,
    email: email,
    source: src
  };
}

function roundStars2_(v) {
  var n = Number(v || 0);
  return Math.round(n * 100) / 100;   // 2 decimal places
}
