function StarsRelay_snapshot_(context) {
  const missions = {};
  context.days.forEach(function (day) {
    missions[day.date] = StarsGame_missionForDate_(context.key, day.date, day.finale);
  });
  return {
    key: context.key, title: context.title, gameVersion: context.gameVersion,
    startDate: context.startDate, endDate: context.endDate,
    opensAt: context.opensAt.toISOString(), closesAt: context.closesAt.toISOString(),
    exclusiveClose: context.key >= STARS_GAME_WEEK_SCHEDULE_.effectiveWeek,
    days: context.days, finalDate: context.finalDate,
    requiredParticipationDays: context.requiredParticipationDays, missions: missions
  };
}

function StarsRelay_restoreContext_(snapshot, now) {
  if (!snapshot || !Array.isArray(snapshot.days) || !snapshot.missions) throw new Error('Invalid relay week snapshot.');
  const opensAt = new Date(snapshot.opensAt);
  const closesAt = new Date(snapshot.closesAt);
  if (!Number.isFinite(+opensAt) || !Number.isFinite(+closesAt)) throw new Error('Invalid relay week boundaries.');
  const closed = snapshot.exclusiveClose ? now >= closesAt : now > closesAt;
  return Object.assign({}, snapshot, {
    opensAt: opensAt, closesAt: closesAt,
    status: now < opensAt ? 'Upcoming' : (closed ? 'Closed' : 'Active'),
    playableDays: snapshot.days.filter(function (day) { return day.playable; })
  });
}

function StarsRelay_context_(weekKey, now, create, record) {
  if (StarsGame_weekKeyForDate_(weekKey) !== weekKey) throw new Error('Relay week key must be a Monday.');
  const saved = record || StarsRelayWeeks_get_(weekKey);
  if (saved && saved.snapshot) {
    if (saved.snapshot.key !== weekKey) throw new Error('Relay snapshot belongs to another week.');
    return StarsRelay_restoreContext_(saved.snapshot, now);
  }
  const context = StarsGame_contextForWeekKey_(weekKey, now);
  if (create && context.status !== 'Upcoming') {
    const target = saved || { weekKey: weekKey, state: 'Open' };
    target.snapshot = StarsRelay_snapshot_(context);
    StarsRelayWeeks_save_(target);
    return StarsRelay_restoreContext_(target.snapshot, now);
  }
  return context;
}

function StarsRelay_mission_(context, day) {
  return context.missions && context.missions[day.date] ||
    StarsGame_missionForDate_(context.key, day.date, day.finale);
}

function StarsRelay_validSubmissions_(sessions, context) {
  const days = {};
  context.playableDays.forEach(function (day) { days[day.date] = true; });
  const seen = {};
  return (sessions || []).filter(function (session) {
    const submittedAt = +new Date(session.submittedAt || 0);
    return session.weekKey === context.key && String(session.status || '').toLowerCase() === 'submitted' &&
      !!session.userEmail && !!session.groupId && !!days[StarsGame_dateKey_(session.gameDate)] &&
      submittedAt >= +context.opensAt &&
      (context.key >= STARS_GAME_WEEK_SCHEDULE_.effectiveWeek ? submittedAt < +context.closesAt : submittedAt <= +context.closesAt);
  }).sort(function (a, b) { return +new Date(a.submittedAt) - +new Date(b.submittedAt); })
    .filter(function (session) {
      const key = String(session.userEmail).trim().toLowerCase() + '|' + StarsGame_dateKey_(session.gameDate);
      if (seen[key]) return false;
      seen[key] = true;
      return true;
    });
}

function StarsRelay_dailyRosterSize_(sessions, fallback) {
  return (sessions || []).reduce(function (size, session) {
    return Math.max(size, Number(session.rosterSize || 1));
  }, (sessions || []).length ? 1 : Math.max(1, Number(fallback || 1)));
}

function StarsRelay_rewardAudit_(outcome, ledger) {
  const prefix = 'GAME-' + outcome.weekKey.replace(/-/g, '') + '-';
  const emails = Array.from(new Set((outcome.participantEmails || []).map(function (email) {
    return String(email || '').trim().toLowerCase();
  }).filter(Boolean)));
  const result = { expectedCount: emails.length, creditedCount: 0, missing: [], conflicts: [], details: [] };
  emails.forEach(function (email) {
    const entries = (ledger || []).filter(function (entry) {
      return String(entry.activityCode || '').trim().toUpperCase() === STARS_GAME_REWARD_CODE_ &&
        String(entry.userEmail || '').trim().toLowerCase() === email &&
        String(entry.reference || '').trim().toUpperCase().indexOf(prefix) === 0;
    });
    const valid = entries.filter(function (entry) {
      return String(entry.status || '').trim().toLowerCase() === 'approved' &&
        Number(entry.stars) === Number(outcome.rewardStars);
    });
    const index = (outcome.participantEmails || []).findIndex(function (value) {
      return String(value || '').trim().toLowerCase() === email;
    });
    const name = outcome.participantNames && outcome.participantNames[index] || prettifyFromEmail_(email);
    let state = 'Missing';
    if (!entries.length) result.missing.push({ email: email, name: name });
    else if (entries.length === 1 && valid.length === 1) { result.creditedCount++; state = 'Credited'; }
    else { result.conflicts.push(email); state = 'Needs review'; }
    result.details.push({ email: email, name: name, state: state, expectedStars: outcome.rewardStars, entryCount: entries.length });
  });
  return result;
}

function StarsRelay_postOutcome_(outcome, rewardedCount, rowIndex) {
  const winner = Object.assign({}, outcome, {
    rewardedCount: rewardedCount,
    postedAt: new Date(outcome.postedAt || Date.now()),
    finalCompletedAt: outcome.finalCompletedAt ? new Date(outcome.finalCompletedAt) : ''
  });
  delete winner._rowIndex;
  return StarsGame_writeWinner_(winner, rowIndex);
}

function StarsRelay_releaseLock_(lock) {
  try { SpreadsheetApp.flush(); }
  finally { lock.releaseLock(); }
}

function StarsRelay_weeklyMaintenance_() {
  const result = StarsGame_finalizePendingWeeks_(new Date());
  console.log('Relay weekly maintenance:', JSON.stringify(result));
  if (result.errors.length) throw new Error('Relay settlement needs retry: ' + result.errors.join('; '));
  return result;
}

// Run once from the Apps Script editor after deploying these files.
function StarsRelay_installWeeklyTrigger_() {
  const handler = 'StarsRelay_weeklyMaintenance_';
  const matching = ScriptApp.getProjectTriggers().filter(function (trigger) {
    return trigger.getHandlerFunction() === handler;
  });
  const trigger = matching.length ? matching[0] : ScriptApp.newTrigger(handler).timeBased().everyMinutes(5).create();
  matching.slice(1).forEach(function (duplicate) { ScriptApp.deleteTrigger(duplicate); });
  return { handler: handler, intervalMinutes: 5, triggerId: trigger.getUniqueId() };
}

// Read-only audit; existing published recipients and existing credits are the source of truth.
function StarsRelay_auditWeek_(weekKey) {
  const record = StarsRelayWeeks_get_(weekKey);
  const winner = StarsGame_readWinners_().find(function (item) { return item.weekKey === weekKey; });
  const outcome = record && record.outcome || winner;
  if (!outcome) return { weekKey: weekKey, state: 'Not processed', details: [] };
  return Object.assign({ weekKey: weekKey, state: record && record.state || 'Not verified' },
    StarsRelay_rewardAudit_(outcome, Stars_readLedger_()));
}

function StarsRelay_reconcileWeek_(weekKey) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(weekKey || '')) || StarsGame_weekKeyForDate_(weekKey) !== weekKey) {
    throw new Error('Provide a Monday week key.');
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const record = StarsRelayWeeks_get_(weekKey) || { weekKey: weekKey };
    record.state = 'Retry';
    record.error = '';
    StarsRelayWeeks_save_(record);
  } finally { StarsRelay_releaseLock_(lock); }
  return StarsGame_finalizePendingWeeks_(new Date(), weekKey);
}
