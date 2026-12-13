const STARS_GAME_SESSION_HEADERS_ = [
  'SessionId', 'WeekKey', 'GameDate', 'DayIndex', 'UserEmail', 'UserName',
  'GroupId', 'GroupName', 'RosterSize', 'StartedAt', 'ExpiresAt', 'SubmittedAt',
  'FragmentIndexes', 'Answers', 'Status'
];
const STARS_GAME_WINNER_HEADERS_ = [
  'WeekKey', 'Title', 'GroupId', 'GroupName', 'GroupCode', 'GroupColor', 'GroupIcon',
  'FinalAnswer', 'MissionPoints', 'ParticipationRate', 'ParticipantEmails',
  'ParticipantNames', 'RewardStars', 'RewardedCount', 'Status', 'FinalCompletedAt', 'PostedAt'
];
const STARS_GAME_CONFIG_HEADERS_ = ['GameKey', 'Enabled', 'UpdatedAt', 'UpdatedBy'];
const STARS_SNAKE_SCORE_HEADERS_ = [
  'UserEmail', 'UserName', 'BestScore', 'BestLength', 'BestAchievedAt', 'RunsPlayed',
  'LastScore', 'LastLength', 'LastFinishedAt', 'RunId', 'RunSeed', 'RunStartedAt',
  'RunExpiresAt', 'RunStatus', 'UpdatedAt'
];
const STARS_SNAKE_ACHIEVEMENT_HEADERS_ = [
  'AchievementId', 'UserEmail', 'UserName', 'Score', 'Length', 'PreviousScore',
  'UnlockedAt', 'Revision'
];
const STARS_SNAKE_ACHIEVEMENT_REACTION_HEADERS_ = [
  'AchievementId', 'MemberHash', 'Hearted', 'UpdatedAt', 'Revision'
];

function StarsGame_ensureSheet_(sheetName, headers) {
  const ss = SS_();
  let sh = ss.getSheetByName(sheetName);
  if (!sh) sh = ss.insertSheet(sheetName);

  if (sh.getMaxColumns() < headers.length) {
    sh.insertColumnsAfter(sh.getMaxColumns(), headers.length - sh.getMaxColumns());
  }

  const range = sh.getRange(1, 1, 1, headers.length);
  const current = sh.getLastRow() >= 1 ? range.getValues()[0] : [];
  const changed = headers.some(function (header, index) {
    return String(current[index] || '').trim() !== header;
  });
  if (changed || sh.getLastRow() < 1) range.setValues([headers.slice()]);
  try { sh.setFrozenRows(1); } catch (_) {}
  return sh;
}

function StarsGame_ensureSheets_() {
  return {
    sessions: StarsGame_ensureSheet_(
      CONFIG.STARS_GAME_SESSIONS_SHEET || 'stars_game_sessions',
      STARS_GAME_SESSION_HEADERS_
    ),
    winners: StarsGame_ensureSheet_(
      CONFIG.STARS_GAME_WINNERS_SHEET || 'stars_game_winners',
      STARS_GAME_WINNER_HEADERS_
    )
  };
}

function StarsGameConfig_ensureSheet_() {
  return StarsGame_ensureSheet_(
    CONFIG.STARS_GAME_CONFIG_SHEET || 'stars_game_config',
    STARS_GAME_CONFIG_HEADERS_
  );
}

function StarsSnake_ensureSheet_() {
  return StarsGame_ensureSheet_(
    CONFIG.STARS_SNAKE_SCORES_SHEET || 'stars_snake_scores',
    STARS_SNAKE_SCORE_HEADERS_
  );
}

function StarsSnakeAchievements_ensureSheet_() {
  return StarsGame_ensureSheet_(
    CONFIG.STARS_SNAKE_ACHIEVEMENTS_SHEET || 'stars_snake_achievements',
    STARS_SNAKE_ACHIEVEMENT_HEADERS_
  );
}

function StarsSnakeAchievementReactions_ensureSheet_() {
  return StarsGame_ensureSheet_(
    CONFIG.STARS_SNAKE_ACHIEVEMENT_REACTIONS_SHEET || 'stars_snake_achievement_reactions',
    STARS_SNAKE_ACHIEVEMENT_REACTION_HEADERS_
  );
}

function StarsGameConfig_get_(gameKeyValue, defaultEnabled) {
  const gameKey = String(gameKeyValue || '').trim().toUpperCase();
  const sh = StarsGameConfig_ensureSheet_();
  const lastRow = sh.getLastRow();
  if (lastRow >= 2) {
    const values = sh.getRange(2, 1, lastRow - 1, STARS_GAME_CONFIG_HEADERS_.length).getValues();
    for (let index = 0; index < values.length; index++) {
      const row = values[index];
      if (String(row[0] || '').trim().toUpperCase() !== gameKey) continue;
      const enabledText = String(row[1]).trim().toLowerCase();
      return {
        gameKey: gameKey,
        enabled: row[1] === true || enabledText === 'true' || enabledText === 'yes' || enabledText === '1',
        updatedAt: row[2] || '',
        updatedBy: String(row[3] || '').trim().toLowerCase(),
        _rowIndex: index + 2
      };
    }
  }
  return {
    gameKey: gameKey,
    enabled: defaultEnabled !== false,
    updatedAt: '',
    updatedBy: '',
    _rowIndex: 0
  };
}

function StarsGameConfig_set_(gameKeyValue, enabled, actorEmail) {
  const current = StarsGameConfig_get_(gameKeyValue, true);
  const sh = StarsGameConfig_ensureSheet_();
  const now = new Date();
  const row = [
    current.gameKey,
    !!enabled,
    now,
    String(actorEmail || '').trim().toLowerCase()
  ];
  let targetRow = Number(current._rowIndex || 0);
  if (targetRow >= 2) {
    sh.getRange(targetRow, 1, 1, row.length).setValues([row]);
  } else {
    sh.appendRow(row);
    targetRow = sh.getLastRow();
  }
  try { sh.getRange(targetRow, 3).setNumberFormat('yyyy-mm-dd hh:mm:ss'); } catch (_) {}
  return {
    gameKey: current.gameKey,
    enabled: !!enabled,
    updatedAt: now,
    updatedBy: String(actorEmail || '').trim().toLowerCase(),
    _rowIndex: targetRow
  };
}

function StarsSnake_readPlayers_() {
  const sh = StarsSnake_ensureSheet_();
  const lastRow = sh.getLastRow();
  if (lastRow < 2) return [];

  return sh.getRange(2, 1, lastRow - 1, STARS_SNAKE_SCORE_HEADERS_.length).getValues()
    .map(function (row, index) {
      return {
        userEmail: String(row[0] || '').trim().toLowerCase(),
        userName: String(row[1] || '').trim(),
        bestScore: Math.max(0, Number(row[2] || 0)),
        bestLength: Math.max(0, Number(row[3] || 0)),
        bestAchievedAt: row[4] || '',
        runsPlayed: Math.max(0, Number(row[5] || 0)),
        lastScore: Math.max(0, Number(row[6] || 0)),
        lastLength: Math.max(0, Number(row[7] || 0)),
        lastFinishedAt: row[8] || '',
        runId: String(row[9] || '').trim(),
        runSeed: String(row[10] || '').trim(),
        runStartedAt: row[11] || '',
        runExpiresAt: row[12] || '',
        runStatus: String(row[13] || '').trim(),
        updatedAt: row[14] || '',
        _rowIndex: index + 2
      };
    })
    .filter(function (player) { return !!player.userEmail; });
}

function StarsSnake_writePlayer_(player, rowIndex) {
  const sh = StarsSnake_ensureSheet_();
  const row = [
    String(player.userEmail || '').trim().toLowerCase(),
    String(player.userName || '').trim(),
    Math.max(0, Number(player.bestScore || 0)),
    Math.max(0, Number(player.bestLength || 0)),
    player.bestAchievedAt || '',
    Math.max(0, Number(player.runsPlayed || 0)),
    Math.max(0, Number(player.lastScore || 0)),
    Math.max(0, Number(player.lastLength || 0)),
    player.lastFinishedAt || '',
    String(player.runId || '').trim(),
    String(player.runSeed || '').trim(),
    player.runStartedAt || '',
    player.runExpiresAt || '',
    String(player.runStatus || '').trim(),
    player.updatedAt || new Date()
  ];

  let targetRow = Number(rowIndex || player._rowIndex || 0);
  if (targetRow >= 2) {
    sh.getRange(targetRow, 1, 1, row.length).setValues([row]);
  } else {
    sh.appendRow(row);
    targetRow = sh.getLastRow();
  }
  try {
    [5, 9, 12, 13, 15].forEach(function (column) {
      sh.getRange(targetRow, column).setNumberFormat('yyyy-mm-dd hh:mm:ss');
    });
  } catch (_) {}
  return targetRow;
}

function StarsSnake_readAchievements_() {
  const sh = StarsSnakeAchievements_ensureSheet_();
  const lastRow = sh.getLastRow();
  if (lastRow < 2) return [];

  return sh.getRange(2, 1, lastRow - 1, STARS_SNAKE_ACHIEVEMENT_HEADERS_.length).getValues()
    .map(function (row, index) {
      return {
        achievementId: String(row[0] || '').trim().slice(0, 100),
        userEmail: String(row[1] || '').trim().toLowerCase(),
        userName: String(row[2] || '').trim().slice(0, 100),
        score: Math.max(0, Number(row[3] || 0)),
        length: Math.max(0, Number(row[4] || 0)),
        previousScore: Math.max(0, Number(row[5] || 0)),
        unlockedAt: row[6] || '',
        revision: Math.max(0, Number(row[7] || 0)),
        _rowIndex: index + 2
      };
    })
    .filter(function (item) {
      return !!(item.achievementId && item.userEmail && item.score > 0);
    });
}

function StarsSnake_writeAchievement_(achievement, rowIndex) {
  const sh = StarsSnakeAchievements_ensureSheet_();
  const row = [
    String(achievement.achievementId || '').trim().slice(0, 100),
    String(achievement.userEmail || '').trim().toLowerCase(),
    String(achievement.userName || '').trim().slice(0, 100),
    Math.max(0, Number(achievement.score || 0)),
    Math.max(0, Number(achievement.length || 0)),
    Math.max(0, Number(achievement.previousScore || 0)),
    achievement.unlockedAt || new Date(),
    Math.max(0, Number(achievement.revision || 0))
  ];
  let targetRow = Number(rowIndex || achievement._rowIndex || 0);
  if (targetRow >= 2) {
    sh.getRange(targetRow, 1, 1, row.length).setValues([row]);
  } else {
    sh.appendRow(row);
    targetRow = sh.getLastRow();
  }
  try { sh.getRange(targetRow, 7).setNumberFormat('yyyy-mm-dd hh:mm:ss'); } catch (_) {}
  return targetRow;
}

function StarsSnake_readAchievementReactions_() {
  const sh = StarsSnakeAchievementReactions_ensureSheet_();
  const lastRow = sh.getLastRow();
  if (lastRow < 2) return [];

  return sh.getRange(
    2,
    1,
    lastRow - 1,
    STARS_SNAKE_ACHIEVEMENT_REACTION_HEADERS_.length
  ).getValues().map(function (row, index) {
    const heartedText = String(row[2] || '').trim().toLowerCase();
    return {
      achievementId: String(row[0] || '').trim().slice(0, 100),
      memberHash: String(row[1] || '').trim().toLowerCase(),
      hearted: row[2] === true || heartedText === 'true' || heartedText === 'yes' || heartedText === '1',
      updatedAt: row[3] || '',
      revision: Math.max(0, Number(row[4] || 0)),
      _rowIndex: index + 2
    };
  }).filter(function (item) {
    return !!item.achievementId && /^[a-f0-9]{64}$/.test(item.memberHash);
  });
}

function StarsSnake_writeAchievementReaction_(reaction, rowIndex) {
  const sh = StarsSnakeAchievementReactions_ensureSheet_();
  const row = [
    String(reaction.achievementId || '').trim().slice(0, 100),
    String(reaction.memberHash || '').trim().toLowerCase(),
    reaction.hearted === true,
    reaction.updatedAt || new Date(),
    Math.max(0, Number(reaction.revision || 0))
  ];
  let targetRow = Number(rowIndex || reaction._rowIndex || 0);
  if (targetRow >= 2) {
    sh.getRange(targetRow, 1, 1, row.length).setValues([row]);
  } else {
    sh.appendRow(row);
    targetRow = sh.getLastRow();
  }
  try { sh.getRange(targetRow, 4).setNumberFormat('yyyy-mm-dd hh:mm:ss'); } catch (_) {}
  return targetRow;
}

function StarsGame_parseJson_(value, fallback) {
  if (value && typeof value === 'object') return value;
  try {
    const parsed = JSON.parse(String(value || ''));
    return parsed == null ? fallback : parsed;
  } catch (_) {
    return fallback;
  }
}

function StarsGame_repoDateKey_(value) {
  if (value instanceof Date && !isNaN(+value)) {
    return Utilities.formatDate(
      value,
      Session.getScriptTimeZone() || 'Asia/Manila',
      'yyyy-MM-dd'
    );
  }
  const text = String(value || '').trim();
  const match = text.match(/\d{4}-\d{2}-\d{2}/);
  return match ? match[0] : text.slice(0, 10);
}

function StarsGame_readSessions_() {
  const sh = StarsGame_ensureSheets_().sessions;
  const lastRow = sh.getLastRow();
  if (lastRow < 2) return [];

  return sh.getRange(2, 1, lastRow - 1, STARS_GAME_SESSION_HEADERS_.length).getValues()
    .map(function (row, index) {
      return {
        sessionId: String(row[0] || '').trim(),
        weekKey: StarsGame_repoDateKey_(row[1]),
        gameDate: StarsGame_repoDateKey_(row[2]),
        dayIndex: Number(row[3] || 0),
        userEmail: String(row[4] || '').trim().toLowerCase(),
        userName: String(row[5] || '').trim(),
        groupId: String(row[6] || '').trim(),
        groupName: String(row[7] || '').trim(),
        rosterSize: Math.max(1, Number(row[8] || 1)),
        startedAt: row[9] || '',
        expiresAt: row[10] || '',
        submittedAt: row[11] || '',
        fragmentIndexes: StarsGame_parseJson_(row[12], []),
        answers: StarsGame_parseJson_(row[13], {}),
        status: String(row[14] || '').trim() || 'Started',
        _rowIndex: index + 2
      };
    })
    .filter(function (session) { return !!(session.sessionId && session.userEmail && session.gameDate); });
}

function StarsGame_writeSession_(session, rowIndex) {
  const sh = StarsGame_ensureSheets_().sessions;
  const row = [
    session.sessionId,
    session.weekKey,
    session.gameDate,
    Number(session.dayIndex || 0),
    String(session.userEmail || '').trim().toLowerCase(),
    session.userName || '',
    session.groupId || '',
    session.groupName || '',
    Math.max(1, Number(session.rosterSize || 1)),
    session.startedAt || '',
    session.expiresAt || '',
    session.submittedAt || '',
    JSON.stringify(Array.isArray(session.fragmentIndexes) ? session.fragmentIndexes : []),
    JSON.stringify(session.answers && typeof session.answers === 'object' ? session.answers : {}),
    session.status || 'Started'
  ];

  let targetRow = Number(rowIndex || session._rowIndex || 0);
  if (targetRow >= 2) {
    sh.getRange(targetRow, 1, 1, row.length).setValues([row]);
  } else {
    sh.appendRow(row);
    targetRow = sh.getLastRow();
  }
  try { sh.getRange(targetRow, 10, 1, 3).setNumberFormat('yyyy-mm-dd hh:mm:ss'); } catch (_) {}
  return targetRow;
}

function StarsGame_readWinners_() {
  const sh = StarsGame_ensureSheets_().winners;
  const lastRow = sh.getLastRow();
  if (lastRow < 2) return [];

  return sh.getRange(2, 1, lastRow - 1, STARS_GAME_WINNER_HEADERS_.length).getValues()
    .map(function (row, index) {
      return {
        weekKey: StarsGame_repoDateKey_(row[0]),
        title: String(row[1] || '').trim(),
        groupId: String(row[2] || '').trim(),
        groupName: String(row[3] || '').trim(),
        groupCode: String(row[4] || '').trim(),
        groupColor: String(row[5] || '').trim(),
        groupIcon: String(row[6] || '').trim(),
        finalAnswer: String(row[7] || '').trim(),
        missionPoints: Number(row[8] || 0),
        participationRate: Number(row[9] || 0),
        participantEmails: StarsGame_parseJson_(row[10], []),
        participantNames: StarsGame_parseJson_(row[11], []),
        rewardStars: Number(row[12] || 0),
        rewardedCount: Number(row[13] || 0),
        status: String(row[14] || '').trim(),
        finalCompletedAt: row[15] || '',
        postedAt: row[16] || '',
        _rowIndex: index + 2
      };
    })
    .filter(function (winner) { return !!winner.weekKey; });
}

function StarsGame_writeWinner_(winner, rowIndex) {
  const sh = StarsGame_ensureSheets_().winners;
  const row = [
    winner.weekKey,
    winner.title || 'Galaxy Signal Relay',
    winner.groupId || '',
    winner.groupName || '',
    winner.groupCode || '',
    winner.groupColor || '',
    winner.groupIcon || '',
    winner.finalAnswer || '',
    Number(winner.missionPoints || 0),
    Number(winner.participationRate || 0),
    JSON.stringify(Array.isArray(winner.participantEmails) ? winner.participantEmails : []),
    JSON.stringify(Array.isArray(winner.participantNames) ? winner.participantNames : []),
    Number(winner.rewardStars || 0),
    Number(winner.rewardedCount || 0),
    winner.status || 'Winner',
    winner.finalCompletedAt || '',
    winner.postedAt || new Date()
  ];

  let targetRow = Number(rowIndex || winner._rowIndex || 0);
  if (targetRow < 2 && sh.getLastRow() >= 2) {
    const keys = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues();
    const index = keys.findIndex(function (item) { return StarsGame_repoDateKey_(item[0]) === winner.weekKey; });
    if (index >= 0) targetRow = index + 2;
  }
  if (targetRow >= 2) {
    sh.getRange(targetRow, 1, 1, row.length).setValues([row]);
  } else {
    sh.appendRow(row);
    targetRow = sh.getLastRow();
  }
  try { sh.getRange(targetRow, 16, 1, 2).setNumberFormat('yyyy-mm-dd hh:mm:ss'); } catch (_) {}
  return targetRow;
}
