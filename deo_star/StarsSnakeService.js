const STARS_SNAKE_RECORD_FEED_LIMIT_ = 3;
const STARS_SNAKE_RECORD_REVISION_PROPERTY_ = 'STARS_SNAKE_RECORD_REVISION';
const STARS_SNAKE_RECORD_EMPTY_BACKFILL_PROPERTY_ = 'STARS_SNAKE_RECORD_EMPTY_BACKFILL';
var __STARS_SNAKE_MEMBER_HASH_CACHE_ = {};

function SnakeGame_config_() {
  return StarsGameConfig_get_(STARS_SNAKE_GAME_KEY_, true);
}

function SnakeGame_sha256Hex_(value) {
  const digest = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    String(value || ''),
    Utilities.Charset.UTF_8
  );
  return digest.map(function (item) {
    return ('0' + ((Number(item) + 256) % 256).toString(16)).slice(-2);
  }).join('');
}

function SnakeGame_memberHash_(emailValue) {
  const email = String(emailValue || '').trim().toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return '';
  if (__STARS_SNAKE_MEMBER_HASH_CACHE_[email]) return __STARS_SNAKE_MEMBER_HASH_CACHE_[email];
  const hash = SnakeGame_sha256Hex_(email);
  __STARS_SNAKE_MEMBER_HASH_CACHE_[email] = hash;
  return hash;
}

function SnakeGame_recordRevision_() {
  try {
    return Math.max(0, Number(
      PropertiesService.getScriptProperties().getProperty(STARS_SNAKE_RECORD_REVISION_PROPERTY_) || 0
    ));
  } catch (_) {
    return 0;
  }
}

function SnakeGame_nextRecordRevision_(nowValue, floorValue) {
  const nowMs = +(nowValue instanceof Date ? nowValue : new Date(nowValue || Date.now())) || Date.now();
  return Math.max(
    nowMs,
    SnakeGame_recordRevision_() + 1,
    Math.max(0, Number(floorValue || 0)) + 1
  );
}

function SnakeGame_commitRecordRevision_(revisionValue) {
  const revision = Math.max(0, Number(revisionValue || 0));
  if (!revision) return SnakeGame_recordRevision_();
  PropertiesService.getScriptProperties().setProperty(
    STARS_SNAKE_RECORD_REVISION_PROPERTY_,
    String(revision)
  );
  return revision;
}

function SnakeGame_globalRecordScore_(players) {
  return (players || []).reduce(function (best, player) {
    return Math.max(best, Math.max(0, Number(player && player.bestScore || 0)));
  }, 0);
}

function SnakeGame_isNewGlobalRecord_(scoreValue, players) {
  const score = Math.max(0, Number(scoreValue || 0));
  return score > SnakeGame_globalRecordScore_(players);
}

function SnakeGame_runAchievementId_(runIdValue) {
  const runId = String(runIdValue || '').trim().toLowerCase();
  if (!/^[a-z0-9-]{8,80}$/.test(runId)) return '';
  return 'snake-record-' + runId;
}

function SnakeGame_backfillAchievement_(players, nowValue, revisionValue) {
  const champion = SnakeGame_rankPlayers_(players)[0] || null;
  if (!champion) return null;
  const unlockedAt = champion.bestAchievedAt || nowValue || new Date();
  const fingerprint = [
    String(champion.userEmail || '').trim().toLowerCase(),
    Math.max(0, Number(champion.bestScore || 0)),
    Math.max(STARS_SNAKE_INITIAL_LENGTH_, Number(champion.bestLength || STARS_SNAKE_INITIAL_LENGTH_)),
    Stars_toIso_(unlockedAt)
  ].join('|');
  return {
    achievementId: 'snake-backfill-' + SnakeGame_sha256Hex_(fingerprint).slice(0, 32),
    userEmail: String(champion.userEmail || '').trim().toLowerCase(),
    userName: String(champion.userName || '').trim(),
    score: Math.max(0, Number(champion.bestScore || 0)),
    length: Math.max(STARS_SNAKE_INITIAL_LENGTH_, Number(champion.bestLength || STARS_SNAKE_INITIAL_LENGTH_)),
    previousScore: 0,
    unlockedAt: unlockedAt,
    revision: Math.max(0, Number(revisionValue || 0))
  };
}

function SnakeGame_runAchievement_(player, scoreValue, lengthValue, previousScoreValue, unlockedAt, revisionValue) {
  const achievementId = SnakeGame_runAchievementId_(player && player.runId);
  if (!achievementId) return null;
  return {
    achievementId: achievementId,
    userEmail: String(player && player.userEmail || '').trim().toLowerCase(),
    userName: String(player && player.userName || '').trim(),
    score: Math.max(0, Number(scoreValue || 0)),
    length: Math.max(STARS_SNAKE_INITIAL_LENGTH_, Number(lengthValue || STARS_SNAKE_INITIAL_LENGTH_)),
    previousScore: Math.max(0, Number(previousScoreValue || 0)),
    unlockedAt: unlockedAt || new Date(),
    revision: Math.max(0, Number(revisionValue || 0))
  };
}

function SnakeGame_indexReactions_(reactionRows) {
  const byKey = {};
  (reactionRows || []).forEach(function (reaction) {
    const achievementId = String(reaction && reaction.achievementId || '').trim();
    const memberHash = String(reaction && reaction.memberHash || '').trim().toLowerCase();
    if (!achievementId || !/^[a-f0-9]{64}$/.test(memberHash)) return;
    const key = achievementId + '|' + memberHash;
    const candidateRevision = Math.max(0, Number(reaction.revision || 0));
    const candidateUpdated = +(new Date(reaction.updatedAt || 0)) || 0;
    const candidateRow = Math.max(0, Number(reaction._rowIndex || 0));
    const previous = byKey[key];
    if (!previous ||
        candidateRevision > previous._sortRevision ||
        (candidateRevision === previous._sortRevision && candidateUpdated > previous._sortUpdated) ||
        (candidateRevision === previous._sortRevision && candidateUpdated === previous._sortUpdated &&
          candidateRow > previous._sortRow)) {
      byKey[key] = Object.assign({}, reaction, {
        achievementId: achievementId,
        memberHash: memberHash,
        hearted: reaction.hearted === true,
        _sortRevision: candidateRevision,
        _sortUpdated: candidateUpdated,
        _sortRow: candidateRow
      });
    }
  });
  return byKey;
}

function SnakeGame_reactionStats_(reactionRows, achievementIds, viewerHash) {
  const allowed = {};
  (achievementIds || []).forEach(function (id) {
    const normalized = String(id || '').trim();
    if (normalized) allowed[normalized] = true;
  });
  const out = {};
  Object.keys(allowed).forEach(function (id) {
    out[id] = { heartCount: 0, viewerHearted: false };
  });
  const index = SnakeGame_indexReactions_(reactionRows);
  Object.keys(index).forEach(function (key) {
    const reaction = index[key];
    if (!allowed[reaction.achievementId] || !reaction.hearted) return;
    out[reaction.achievementId].heartCount++;
    if (viewerHash && reaction.memberHash === viewerHash) {
      out[reaction.achievementId].viewerHearted = true;
    }
  });
  return out;
}

function SnakeGame_maxRecordRevision_(achievementRows, reactionRows, baseRevision) {
  let revision = Math.max(0, Number(baseRevision || 0));
  (achievementRows || []).forEach(function (item) {
    revision = Math.max(revision, Math.max(0, Number(item && item.revision || 0)));
  });
  (reactionRows || []).forEach(function (item) {
    revision = Math.max(revision, Math.max(0, Number(item && item.revision || 0)));
  });
  return revision;
}

function SnakeGame_recordFeedData_(players, viewerEmail, achievementRows, reactionRows, baseRevision) {
  const viewerHash = SnakeGame_memberHash_(viewerEmail);
  const currentScore = SnakeGame_globalRecordScore_(players);
  const latest = (achievementRows || []).slice().sort(function (a, b) {
    return ((+new Date(b.unlockedAt || 0)) - (+new Date(a.unlockedAt || 0))) ||
      (Number(b.revision || 0) - Number(a.revision || 0)) ||
      String(b.achievementId || '').localeCompare(String(a.achievementId || ''));
  }).slice(0, STARS_SNAKE_RECORD_FEED_LIMIT_);
  const stats = SnakeGame_reactionStats_(reactionRows, latest.map(function (item) {
    return item.achievementId;
  }), viewerHash);
  return {
    revision: SnakeGame_maxRecordRevision_(achievementRows, reactionRows, baseRevision),
    count: (achievementRows || []).length,
    items: latest.map(function (item) {
      const itemStats = stats[item.achievementId] || { heartCount: 0, viewerHearted: false };
      return Object.assign({}, item, {
        isCurrentRecord: Number(item.score || 0) === currentScore && currentScore > 0,
        heartCount: itemStats.heartCount,
        viewerHearted: itemStats.viewerHearted
      });
    })
  };
}

function SnakeGame_speedMs_(foodCountValue) {
  const foodCount = Math.max(0, Number(foodCountValue || 0));
  return Math.max(70, 140 - Math.floor(foodCount / 5) * 8);
}

function SnakeGame_rankPlayers_(players) {
  return (players || []).filter(function (player) {
    return Number(player && player.bestScore || 0) > 0 && !!player.userEmail;
  }).slice().sort(function (a, b) {
    const aAt = +(new Date(a.bestAchievedAt || 0)) || Number.POSITIVE_INFINITY;
    const bAt = +(new Date(b.bestAchievedAt || 0)) || Number.POSITIVE_INFINITY;
    return Number(b.bestScore || 0) - Number(a.bestScore || 0) ||
      aAt - bAt ||
      String(a.userName || a.userEmail).localeCompare(String(b.userName || b.userEmail)) ||
      String(a.userEmail || '').localeCompare(String(b.userEmail || ''));
  }).map(function (player, index) {
    return Object.assign({}, player, { rank: index + 1 });
  });
}

function SnakeGame_publicRankedPlayer_(player, profileImageMap, groupMap) {
  const email = String(player.userEmail || '').trim().toLowerCase();
  const imageUrl = String(profileImageMap && profileImageMap[email] || '').trim();
  const publicGroup = groupMap && Object.prototype.hasOwnProperty.call(groupMap, email)
    ? groupMap[email]
    : StarsGroups_publicForEmail_(email);
  return {
    rank: Number(player.rank || 0),
    email: email,
    name: String(player.userName || '').trim() || prettifyFromEmail_(player.userEmail),
    score: Math.max(0, Number(player.bestScore || 0)),
    length: Math.max(STARS_SNAKE_INITIAL_LENGTH_, Number(player.bestLength || STARS_SNAKE_INITIAL_LENGTH_)),
    achievedAt: Stars_toIso_(player.bestAchievedAt),
    group: publicGroup || null,
    profileImage: imageUrl ? { imageUrl: imageUrl } : null
  };
}

function SnakeGame_backfillRecordHistoryUnlocked_(players, nowValue) {
  const existing = StarsSnake_readAchievements_();
  if (existing.length) return existing;
  const revision = SnakeGame_nextRecordRevision_(nowValue);
  const backfill = SnakeGame_backfillAchievement_(players, nowValue, revision);
  const props = PropertiesService.getScriptProperties();
  if (!backfill) {
    props.setProperty(STARS_SNAKE_RECORD_EMPTY_BACKFILL_PROPERTY_, 'none');
    return [];
  }
  StarsSnake_writeAchievement_(backfill);
  SnakeGame_commitRecordRevision_(revision);
  props.deleteProperty(STARS_SNAKE_RECORD_EMPTY_BACKFILL_PROPERTY_);
  return [backfill];
}

function SnakeGame_ensureRecordHistory_(players, achievementRows, nowValue) {
  const existing = Array.isArray(achievementRows) ? achievementRows : StarsSnake_readAchievements_();
  if (existing.length) return existing;

  const candidate = SnakeGame_backfillAchievement_(players, nowValue, 0);
  const props = PropertiesService.getScriptProperties();
  if (!candidate && props.getProperty(STARS_SNAKE_RECORD_EMPTY_BACKFILL_PROPERTY_) === 'none') {
    return [];
  }

  const lock = LockService.getDocumentLock();
  lock.waitLock(30000);
  try {
    const currentPlayers = StarsSnake_readPlayers_();
    return SnakeGame_backfillRecordHistoryUnlocked_(currentPlayers, new Date());
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function SnakeGame_readRecordFeed_(players, viewerEmail, nowValue) {
  let achievements = StarsSnake_readAchievements_();
  achievements = SnakeGame_ensureRecordHistory_(players, achievements, nowValue);

  let lastSnapshot = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const revisionBefore = SnakeGame_recordRevision_();
    achievements = StarsSnake_readAchievements_();
    const reactions = StarsSnake_readAchievementReactions_();
    const revisionAfter = SnakeGame_recordRevision_();
    if (revisionBefore === revisionAfter) {
      return SnakeGame_recordFeedData_(
        players,
        viewerEmail,
        achievements,
        reactions,
        revisionAfter
      );
    }
    lastSnapshot = SnakeGame_recordFeedData_(
      players,
      viewerEmail,
      achievements,
      reactions,
      revisionBefore
    );
    lastSnapshot.revision = Math.min(revisionBefore, revisionAfter);
  }
  return lastSnapshot || { revision: SnakeGame_recordRevision_(), count: 0, items: [] };
}

function SnakeGame_publicRecordAchievement_(achievement, profileImageMap, groupMap, viewerEmail) {
  const email = String(achievement && achievement.userEmail || '').trim().toLowerCase();
  const imageUrl = String(profileImageMap && profileImageMap[email] || '').trim();
  const publicGroup = groupMap && Object.prototype.hasOwnProperty.call(groupMap, email)
    ? groupMap[email]
    : StarsGroups_publicForEmail_(email);
  return {
    id: String(achievement && achievement.achievementId || ''),
    name: String(achievement && achievement.userName || '').trim() || prettifyFromEmail_(email),
    email: email,
    score: Math.max(0, Number(achievement && achievement.score || 0)),
    length: Math.max(
      STARS_SNAKE_INITIAL_LENGTH_,
      Number(achievement && achievement.length || STARS_SNAKE_INITIAL_LENGTH_)
    ),
    previousScore: Math.max(0, Number(achievement && achievement.previousScore || 0)),
    unlockedAt: Stars_toIso_(achievement && achievement.unlockedAt),
    isCurrentRecord: achievement && achievement.isCurrentRecord === true,
    heartCount: Math.max(0, Number(achievement && achievement.heartCount || 0)),
    viewerHearted: achievement && achievement.viewerHearted === true,
    group: publicGroup || null,
    profileImage: imageUrl ? { imageUrl: imageUrl } : null
  };
}

function SnakeGame_dashboardForViewer_(
  viewer,
  nowValue,
  playerRows,
  configValue,
  achievementRows,
  reactionRows,
  recordRevisionValue
) {
  const now = nowValue instanceof Date ? nowValue : new Date(nowValue || Date.now());
  const config = configValue || SnakeGame_config_();
  const players = Array.isArray(playerRows) ? playerRows : StarsSnake_readPlayers_();
  const ranked = SnakeGame_rankPlayers_(players);
  const email = String(viewer && viewer.email || '').trim().toLowerCase();
  const player = players.find(function (item) { return item.userEmail === email; }) || null;
  const rankedPlayer = ranked.find(function (item) { return item.userEmail === email; }) || null;
  const hallPlayers = ranked.slice(0, 10);
  const hallEmails = hallPlayers.map(function (item) { return item.userEmail; });
  const recordFeed = Array.isArray(achievementRows)
    ? SnakeGame_recordFeedData_(players, email, achievementRows, reactionRows || [], recordRevisionValue)
    : SnakeGame_readRecordFeed_(players, email, now);
  const recordEmails = recordFeed.items.map(function (item) { return item.userEmail; });
  const imageEmails = hallEmails.concat(recordEmails).filter(function (item, index, all) {
    return item && all.indexOf(item) === index;
  });
  const groupMap = StarsGroups_publicMap_();
  let profileImageMap = {};
  try {
    if (typeof StarsPresence_cachedProfileAvatars_ === 'function') {
      profileImageMap = StarsPresence_cachedProfileAvatars_(imageEmails) || {};
    }
  } catch (err) {
    console.warn('[SnakeGame_dashboardForViewer_] profile avatars unavailable:', err && err.message ? err.message : err);
  }

  return {
    key: STARS_SNAKE_GAME_KEY_,
    title: 'Starlight Snake',
    enabled: !!config.enabled,
    serverNow: Stars_toIso_(now),
    updatedAt: Stars_toIso_(config.updatedAt),
    updatedBy: String(config.updatedBy || ''),
    rules: {
      boardSize: STARS_SNAKE_BOARD_SIZE_,
      initialLength: STARS_SNAKE_INITIAL_LENGTH_,
      pointsPerFood: STARS_SNAKE_POINTS_PER_FOOD_,
      durationSeconds: STARS_SNAKE_RUN_DURATION_MS_ / 1000
    },
    viewer: {
      bestScore: player ? Number(player.bestScore || 0) : 0,
      bestLength: player ? Number(player.bestLength || STARS_SNAKE_INITIAL_LENGTH_) : STARS_SNAKE_INITIAL_LENGTH_,
      rank: rankedPlayer ? Number(rankedPlayer.rank || 0) : 0,
      runsPlayed: player ? Number(player.runsPlayed || 0) : 0
    },
    metrics: {
      rankedPlayers: ranked.length,
      totalRuns: players.reduce(function (sum, item) { return sum + Number(item.runsPlayed || 0); }, 0),
      topScore: ranked.length ? Number(ranked[0].bestScore || 0) : 0
    },
    recordAchievementCount: recordFeed.count,
    recordRevision: recordFeed.revision,
    recordAchievements: recordFeed.items.map(function (item) {
      return SnakeGame_publicRecordAchievement_(item, profileImageMap, groupMap, email);
    }),
    hallOfFame: hallPlayers.map(function (item) {
      return SnakeGame_publicRankedPlayer_(item, profileImageMap, groupMap);
    })
  };
}

function SnakeGame_pointKey_(point) {
  return Number(point && point.x) + ',' + Number(point && point.y);
}

function SnakeGame_foodFor_(seed, foodIndex, snake) {
  const occupied = {};
  (snake || []).forEach(function (point) { occupied[SnakeGame_pointKey_(point)] = true; });
  const available = [];
  for (let y = 0; y < STARS_SNAKE_BOARD_SIZE_; y++) {
    for (let x = 0; x < STARS_SNAKE_BOARD_SIZE_; x++) {
      if (!occupied[x + ',' + y]) available.push({ x: x, y: y });
    }
  }
  if (!available.length) return null;
  const index = StarsGame_hash_(String(seed || '') + '|food|' + Number(foodIndex || 0)) % available.length;
  return available[index];
}

function SnakeGame_initialState_(seed) {
  const center = Math.floor(STARS_SNAKE_BOARD_SIZE_ / 2);
  const snake = [];
  for (let index = 0; index < STARS_SNAKE_INITIAL_LENGTH_; index++) {
    snake.push({ x: center - index, y: center });
  }
  return {
    snake: snake,
    direction: 'R',
    food: SnakeGame_foodFor_(seed, 0, snake),
    foodCount: 0,
    score: 0,
    step: 0,
    collided: false,
    won: false,
    minimumDurationMs: 0
  };
}

function SnakeGame_replay_(seed, stepValue, turnsValue) {
  const steps = Number(stepValue);
  if (!Number.isInteger(steps) || steps < 0 || steps > STARS_SNAKE_MAX_STEPS_) {
    throw new Error('Snake run has an invalid step count.');
  }
  const turns = Array.isArray(turnsValue) ? turnsValue : [];
  if (turns.length > STARS_SNAKE_MAX_TURNS_) throw new Error('Snake run has too many direction changes.');

  const turnByStep = {};
  turns.forEach(function (turn) {
    const step = Number(turn && turn.step);
    const direction = String(turn && turn.direction || '').trim().toUpperCase();
    if (!Number.isInteger(step) || step < 1 || step > steps || !STARS_SNAKE_DIRECTIONS_[direction]) {
      throw new Error('Snake run contains an invalid direction change.');
    }
    if (turnByStep[step]) throw new Error('Snake run contains duplicate direction changes.');
    turnByStep[step] = direction;
  });

  const state = SnakeGame_initialState_(seed);
  for (let step = 1; step <= steps; step++) {
    state.minimumDurationMs += SnakeGame_speedMs_(state.foodCount);
    const nextDirection = turnByStep[step];
    if (nextDirection) {
      if (STARS_SNAKE_DIRECTIONS_[state.direction].opposite === nextDirection) {
        throw new Error('Snake run contains a reverse direction change.');
      }
      state.direction = nextDirection;
    }

    const vector = STARS_SNAKE_DIRECTIONS_[state.direction];
    const head = state.snake[0];
    const nextHead = { x: head.x + vector.x, y: head.y + vector.y };
    const ate = !!state.food && nextHead.x === state.food.x && nextHead.y === state.food.y;
    const collisionBody = ate ? state.snake : state.snake.slice(0, -1);
    const hitWall = nextHead.x < 0 || nextHead.y < 0 ||
      nextHead.x >= STARS_SNAKE_BOARD_SIZE_ || nextHead.y >= STARS_SNAKE_BOARD_SIZE_;
    const hitSelf = collisionBody.some(function (point) {
      return point.x === nextHead.x && point.y === nextHead.y;
    });

    state.step = step;
    if (hitWall || hitSelf) {
      state.collided = true;
      break;
    }

    state.snake.unshift(nextHead);
    if (ate) {
      state.foodCount++;
      state.score = state.foodCount * STARS_SNAKE_POINTS_PER_FOOD_;
      state.food = SnakeGame_foodFor_(seed, state.foodCount, state.snake);
      if (!state.food) {
        state.won = true;
        break;
      }
    } else {
      state.snake.pop();
    }
  }
  return state;
}

function SnakeGame_publicRun_(player) {
  return {
    id: String(player.runId || ''),
    seed: String(player.runSeed || ''),
    startedAt: Stars_toIso_(player.runStartedAt),
    expiresAt: Stars_toIso_(player.runExpiresAt),
    boardSize: STARS_SNAKE_BOARD_SIZE_,
    initialLength: STARS_SNAKE_INITIAL_LENGTH_,
    pointsPerFood: STARS_SNAKE_POINTS_PER_FOOD_
  };
}

function SnakeGame_writeRecordAchievementUnlocked_(achievement, nowValue) {
  if (!achievement || !achievement.achievementId) return null;
  const achievements = StarsSnake_readAchievements_();
  const existing = achievements.find(function (item) {
    return item.achievementId === achievement.achievementId;
  }) || null;
  if (existing) return existing;

  const revision = SnakeGame_nextRecordRevision_(
    nowValue,
    SnakeGame_maxRecordRevision_(achievements, [], 0)
  );
  const record = Object.assign({}, achievement, { revision: revision });
  record._rowIndex = StarsSnake_writeAchievement_(record);
  SnakeGame_commitRecordRevision_(revision);
  try {
    PropertiesService.getScriptProperties().deleteProperty(STARS_SNAKE_RECORD_EMPTY_BACKFILL_PROPERTY_);
  } catch (_) {}
  return record;
}

function SnakeGame_recordAchievementForRun_(player, score, length, previousScore, nowValue) {
  return SnakeGame_runAchievement_(player, score, length, previousScore, nowValue, 0);
}

function starsSnakeStart() {
  const viewer = requireSignedIn_();
  const now = new Date();
  const lock = LockService.getDocumentLock();
  lock.waitLock(30000);
  let run = null;
  try {
    const config = SnakeGame_config_();
    if (!config.enabled) throw new Error('Starlight Snake is currently disabled by an administrator.');

    const email = String(viewer.email || '').trim().toLowerCase();
    const players = StarsSnake_readPlayers_();
    const player = players.find(function (item) { return item.userEmail === email; }) || {
      userEmail: email,
      userName: '',
      bestScore: 0,
      bestLength: STARS_SNAKE_INITIAL_LENGTH_,
      bestAchievedAt: '',
      runsPlayed: 0,
      lastScore: 0,
      lastLength: STARS_SNAKE_INITIAL_LENGTH_,
      lastFinishedAt: ''
    };
    player.userName = String(viewer.name || '').trim() || player.userName || prettifyFromEmail_(email);
    player.runId = Utilities.getUuid();
    player.runSeed = Utilities.getUuid().replace(/-/g, '');
    player.runStartedAt = now;
    player.runExpiresAt = new Date(+now + STARS_SNAKE_RUN_DURATION_MS_);
    player.runStatus = 'Active';
    player.updatedAt = now;
    StarsSnake_writePlayer_(player, player._rowIndex);
    run = SnakeGame_publicRun_(player);
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }

  return {
    serverNow: Stars_toIso_(new Date()),
    run: run,
    snake: SnakeGame_dashboardForViewer_(viewer, new Date())
  };
}

function starsSnakeFinish(payload) {
  const viewer = requireSignedIn_();
  const now = new Date();
  const runId = String(payload && (payload.runId || payload.id) || '').trim();
  if (!runId) throw new Error('Snake run ID is required.');

  const lock = LockService.getDocumentLock();
  lock.waitLock(30000);
  let verified = null;
  try {
    const email = String(viewer.email || '').trim().toLowerCase();
    const players = StarsSnake_readPlayers_();
    const player = players.find(function (item) { return item.userEmail === email; });
    if (!player || player.runId !== runId) throw new Error('This Snake run is no longer active.');

    if (String(player.runStatus || '').toLowerCase() === 'completed') {
      const achievementId = SnakeGame_runAchievementId_(player.runId);
      const existingAchievement = achievementId
        ? StarsSnake_readAchievements_().find(function (item) {
          return item.achievementId === achievementId;
        })
        : null;
      verified = {
        score: Number(player.lastScore || 0),
        length: Number(player.lastLength || STARS_SNAKE_INITIAL_LENGTH_),
        personalBest: Number(player.bestScore || 0),
        newPersonalBest: Number(player.lastScore || 0) === Number(player.bestScore || 0) &&
          +new Date(player.lastFinishedAt || 0) === +new Date(player.bestAchievedAt || 0),
        newAllTimeRecord: !!existingAchievement,
        achievementId: existingAchievement ? existingAchievement.achievementId : ''
      };
    } else {
      if (String(player.runStatus || '').toLowerCase() !== 'active') {
        throw new Error('This Snake run cannot be submitted.');
      }

      const expiresAt = +new Date(player.runExpiresAt || 0);
      if (!expiresAt || +now > expiresAt + 30000) {
        player.runStatus = 'Expired';
        player.updatedAt = now;
        StarsSnake_writePlayer_(player, player._rowIndex);
        throw new Error('This Snake run expired before its score was submitted.');
      }

      const steps = Number(payload && payload.steps);
      const turns = payload && payload.turns;
      const replay = SnakeGame_replay_(player.runSeed, steps, turns);
      if (replay.step !== steps) throw new Error('Snake run continued after the board was completed.');

      const reason = String(payload && payload.reason || '').trim().toLowerCase();
      const validReasons = ['collision', 'ended', 'timeout', 'won'];
      if (validReasons.indexOf(reason) < 0) throw new Error('Snake run has an invalid finish reason.');
      if (reason === 'collision' && !replay.collided) throw new Error('Snake collision could not be verified.');
      if (reason !== 'collision' && replay.collided) throw new Error('Snake run ended with an unreported collision.');
      if (reason === 'won' && !replay.won) throw new Error('Snake board completion could not be verified.');

      if (payload && payload.score != null && Number(payload.score) !== replay.score) {
        throw new Error('Snake score did not match the verified run.');
      }
      if (payload && payload.length != null && Number(payload.length) !== replay.snake.length) {
        throw new Error('Snake length did not match the verified run.');
      }

      const elapsedMs = Math.max(0, +now - (+new Date(player.runStartedAt || 0)));
      if (replay.minimumDurationMs > elapsedMs + 2500) {
        throw new Error('Snake run advanced faster than the game clock allows.');
      }

      const previousBest = Number(player.bestScore || 0);
      const previousGlobalScore = SnakeGame_globalRecordScore_(players);
      const isNewBest = replay.score > previousBest;
      const isNewAllTimeRecord = SnakeGame_isNewGlobalRecord_(replay.score, players);
      let recordAchievement = null;
      if (isNewAllTimeRecord) {
        SnakeGame_backfillRecordHistoryUnlocked_(players, now);
        recordAchievement = SnakeGame_writeRecordAchievementUnlocked_(
          SnakeGame_recordAchievementForRun_(
            player,
            replay.score,
            replay.snake.length,
            previousGlobalScore,
            now
          ),
          now
        );
      }
      player.runsPlayed = Number(player.runsPlayed || 0) + 1;
      player.lastScore = replay.score;
      player.lastLength = replay.snake.length;
      player.lastFinishedAt = now;
      player.runStatus = 'Completed';
      player.updatedAt = now;
      if (isNewBest) {
        player.bestScore = replay.score;
        player.bestLength = replay.snake.length;
        player.bestAchievedAt = now;
      }
      StarsSnake_writePlayer_(player, player._rowIndex);
      verified = {
        score: replay.score,
        length: replay.snake.length,
        personalBest: Number(player.bestScore || 0),
        newPersonalBest: isNewBest,
        newAllTimeRecord: !!recordAchievement,
        achievementId: recordAchievement ? recordAchievement.achievementId : ''
      };
    }
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }

  return {
    serverNow: Stars_toIso_(new Date()),
    verified: verified,
    snake: SnakeGame_dashboardForViewer_(viewer, new Date())
  };
}

function starsSnakeSetRecordHeart(payload) {
  const viewer = requireSignedIn_();
  const achievementId = String(payload && payload.achievementId || '').trim();
  if (!/^[a-z0-9-]{12,100}$/i.test(achievementId)) {
    throw new Error('A valid Snake achievement ID is required.');
  }
  if (!payload || typeof payload.hearted !== 'boolean') {
    throw new Error('Hearted state is required.');
  }
  const desired = payload.hearted === true;
  const memberHash = SnakeGame_memberHash_(viewer && viewer.email);
  if (!memberHash) throw new Error('Authentication required. Please sign in again.');

  const lock = LockService.getDocumentLock();
  lock.waitLock(30000);
  try {
    const achievements = StarsSnake_readAchievements_();
    const achievement = achievements.find(function (item) {
      return item.achievementId === achievementId;
    }) || null;
    if (!achievement) throw new Error('This Snake achievement is no longer available.');

    const reactions = StarsSnake_readAchievementReactions_();
    const index = SnakeGame_indexReactions_(reactions);
    const key = achievementId + '|' + memberHash;
    const current = index[key] || null;
    const currentHearted = !!(current && current.hearted);
    let revision = SnakeGame_maxRecordRevision_(
      achievements,
      reactions,
      SnakeGame_recordRevision_()
    );

    if (currentHearted !== desired) {
      revision = SnakeGame_nextRecordRevision_(new Date(), revision);
      const nextReaction = {
        achievementId: achievementId,
        memberHash: memberHash,
        hearted: desired,
        updatedAt: new Date(),
        revision: revision
      };
      nextReaction._rowIndex = StarsSnake_writeAchievementReaction_(
        nextReaction,
        current && current._rowIndex
      );
      SnakeGame_commitRecordRevision_(revision);
      reactions.push(nextReaction);
    }

    const stats = SnakeGame_reactionStats_(reactions, [achievementId], memberHash)[achievementId] || {
      heartCount: 0,
      viewerHearted: false
    };
    return {
      achievementId: achievementId,
      hearted: stats.viewerHearted,
      heartCount: stats.heartCount,
      revision: revision
    };
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
}

function SnakeGame_adminBundle_() {
  const config = SnakeGame_config_();
  const players = StarsSnake_readPlayers_();
  const dashboard = SnakeGame_dashboardForViewer_({ email: '', name: '' }, new Date(), players, config);
  return {
    snake: {
      key: STARS_SNAKE_GAME_KEY_,
      title: dashboard.title,
      enabled: dashboard.enabled,
      updatedAt: dashboard.updatedAt,
      updatedBy: dashboard.updatedBy
    },
    metrics: dashboard.metrics,
    hallOfFame: dashboard.hallOfFame
  };
}

function starsGamesAdminBundle() {
  requireAdmin_();
  return SnakeGame_adminBundle_();
}

function starsGamesAdminSetEnabled(payload) {
  requireAdmin_();
  const viewer = getViewer_();
  if (!payload || typeof payload.enabled !== 'boolean') throw new Error('Enabled status is required.');
  const lock = LockService.getDocumentLock();
  lock.waitLock(30000);
  try {
    StarsGameConfig_set_(STARS_SNAKE_GAME_KEY_, payload.enabled, viewer && viewer.email);
  } finally {
    try { lock.releaseLock(); } catch (_) {}
  }
  return SnakeGame_adminBundle_();
}
