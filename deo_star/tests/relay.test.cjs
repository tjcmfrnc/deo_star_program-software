// Run with: node --test tests/relay.test.cjs
// Google services are in-memory substitutes; this suite cannot contact live services.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
process.env.TZ = 'Asia/Manila';
const root = path.resolve(__dirname, '..');
const sources = fs.readdirSync(root).filter(name => name.endsWith('.js')).sort()
  .map(name => fs.readFileSync(path.join(root, name), 'utf8')).join('\n;\n');

class Sheet {
  constructor(rows = []) { this.rows = rows; this.appendCount = 0; }
  getLastRow() { return this.rows.length; }
  getLastColumn() { return Math.max(0, ...this.rows.map(row => row.length)); }
  getMaxColumns() { return Math.max(26, this.getLastColumn()); }
  getMaxRows() { return Math.max(1000, this.rows.length); }
  insertColumnsAfter() {}
  setFrozenRows() {}
  getDataRange() { return this.getRange(1, 1, Math.max(1, this.getLastRow()), Math.max(1, this.getLastColumn())); }
  clearContents() {
    if (this.failClearOnce) { this.failClearOnce = false; throw new Error('Simulated balance failure'); }
    this.rows = []; return this;
  }
  appendRow(row) {
    this.appendCount++;
    if (this.failAppendAt === this.appendCount) throw new Error('Simulated append failure');
    this.rows.push(row.slice());
    if (this.failAfterAppendAt === this.appendCount) throw new Error('Simulated lost append response');
  }
  getRange(row, col, height = 1, width = 1) {
    const sheet = this;
    return {
      getValues() { return Array.from({length: height}, (_, i) => Array.from({length: width}, (_, j) => (sheet.rows[row - 1 + i] || [])[col - 1 + j] ?? '')); },
      setValues(values) {
        if (sheet.failWriteOnce && row > 1) { sheet.failWriteOnce = false; throw new Error('Simulated result write failure'); }
        if (sheet.failCompleteOnce && row > 1 && values[0][3] === 'Complete') {
          sheet.failCompleteOnce = false; throw new Error('Simulated completion write failure');
        }
        values.forEach((valuesRow, i) => valuesRow.forEach((value, j) => {
          sheet.rows[row - 1 + i] ||= [];
          sheet.rows[row - 1 + i][col - 1 + j] = value;
        })); return this;
      },
      setNumberFormat() { return this; }, setFontWeight() { return this; },
      getValue() { return this.getValues()[0][0]; }, setValue(value) { return this.setValues([[value]]); }
    };
  }
}

function formatDate(value, zone, pattern) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
  }).formatToParts(new Date(value)).map(part => [part.type, part.value]));
  const key = `${p.year}-${p.month}-${p.day}`;
  if (pattern === 'yyyy-MM-dd') return key;
  if (pattern === "yyyy-MM-dd'T'HH:mm") return `${key}T${p.hour}:${p.minute}`;
  if (pattern === 'yyyy') return p.year;
  return `${key}T${p.hour}:${p.minute}:${p.second}+08:00`;
}

function fixture(time = '2026-12-18T20:00:00+08:00') {
  const clock = { now: Date.parse(time), advanceOnLock: null, flushes: 0 };
  class ClockDate extends Date {
    constructor(...args) { super(...(args.length ? args : [clock.now])); }
    static now() { return clock.now; }
  }
  const sheets = new Map();
  const book = {
    getSheetByName: name => sheets.get(name) || null,
    insertSheet: name => { const sheet = new Sheet(); sheets.set(name, sheet); return sheet; },
    getName: () => 'Test spreadsheet'
  };
  const header = ['ID','Timestamp','UserEmail','UserName','ActivityCode','ActivityLabel','Subtype','Stars','Reference','ProofURL','Status','ApproverEmail','ApprovalNote','ApprovedAt','CatalogCode','Qty'];
  const prior = [
    ['claim', new ClockDate('2026-12-01T08:00:00+08:00'), 'member0@example.com', 'Member 0', 'MD_OPEN', 'Existing claim', '', 100, 'REQ-1', '', 'Approved', '', '', '', '', 0],
    ['redeem', new ClockDate('2026-12-02T08:00:00+08:00'), 'member0@example.com', 'Member 0', 'REDEEM', 'Existing redemption', '', -20, '', '', 'Pending', '', '', '', 'ITEM', 1],
    ['other', new ClockDate('2026-12-02T08:00:00+08:00'), 'other@example.com', 'Other', 'MD_OPEN', 'Existing claim', '', 50, 'REQ-2', '', 'Approved', '', '', '', '', 0]
  ];
  sheets.set('stars_ledger', new Sheet([header, ...prior.map(row => row.slice())]));
  const properties = new Map();
  const store = {
    getProperty: key => properties.get(key) ?? null,
    setProperty: (key, value) => { properties.set(key, String(value)); },
    setProperties: values => Object.entries(values).forEach(([key, value]) => properties.set(key, String(value))),
    deleteProperty: key => properties.delete(key), getProperties: () => Object.fromEntries(properties)
  };
  const cache = new Map();
  const cacheService = {
    get: key => cache.get(key) ?? null, put: (key, value) => cache.set(key, value), remove: key => cache.delete(key),
    getAll: keys => Object.fromEntries(keys.filter(key => cache.has(key)).map(key => [key, cache.get(key)])),
    putAll: values => Object.entries(values).forEach(([key, value]) => cache.set(key, value)),
    removeAll: keys => keys.forEach(key => cache.delete(key)), __reset: () => cache.clear()
  };
  let locked = false, uuid = 0;
  const logs = [], triggers = [];
  const scriptLock = {
    waitLock() { assert.equal(locked, false, 'relay does not acquire a nested lock'); locked = true; if (clock.advanceOnLock) clock.now = Date.parse(clock.advanceOnLock); },
    releaseLock() { assert.equal(locked, true); locked = false; }
  };
  const sandbox = {
    Date: ClockDate, __book: book, __clock: clock, __calendar: {},
    console: {log(...args) { logs.push(args); }, error(...args) { logs.push(args); }, warn(...args) { logs.push(args); }},
    Session: {getScriptTimeZone: () => 'Asia/Manila'},
    SpreadsheetApp: {flush() { assert.equal(locked, true, 'spreadsheet writes commit while the relay lock is held'); clock.flushes++; }},
    LockService: {getScriptLock: () => scriptLock, getDocumentLock: () => null},
    PropertiesService: {getScriptProperties: () => store, getUserProperties: () => store},
    CacheService: {getScriptCache: () => cacheService, getUserCache: () => cacheService},
    Utilities: {
      formatDate, getUuid: () => 'test-' + (++uuid),
      parseDate: (value, zone, pattern) => {
        assert.equal(zone, 'Asia/Manila'); assert.equal(pattern, 'yyyy-MM-dd HH:mm:ss');
        return new ClockDate(value.replace(' ', 'T') + '+08:00');
      },
      DigestAlgorithm: {SHA_256: 'sha256'}, Charset: {UTF_8: 'utf8'},
      computeDigest: (_, value) => Array.from(crypto.createHash('sha256').update(String(value)).digest()),
      base64Encode: value => Buffer.from(String(value)).toString('base64'),
      base64Decode: value => Array.from(Buffer.from(value, 'base64'))
    },
    MailApp: {sendEmail() { throw new Error('Live email is disabled in tests'); }},
    UrlFetchApp: {fetch() { throw new Error('Network is disabled in tests'); }},
    ScriptApp: {
      getProjectTriggers: () => triggers.slice(),
      deleteTrigger: trigger => triggers.splice(triggers.indexOf(trigger), 1),
      newTrigger: handler => {
        const trigger = {handler, getHandlerFunction() { return this.handler; }, getUniqueId() { return this.handler; }};
        return {timeBased() { return this; }, everyMinutes(minutes) { trigger.minutes = minutes; return this; }, create() { triggers.push(trigger); return trigger; }};
      }
    }
  };
  const context = vm.createContext(sandbox);
  new vm.Script(sources).runInContext(context);
  function run(source) { return vm.runInContext(source, context, {timeout: 10000}); }
  run(`
    SS_ = () => __book;
    Stars_ensureSheets_ = () => {};
    StarsPresence_invalidateActiveAvatarSet_ = () => {};
    StarsGame_calendarDay_ = date => Stars_resolveCalendarDateWithMap_(date, __calendar);
    StarsGame_groupPublicById_ = id => ({id, name:'Group '+id, code:id.toUpperCase(), color:'#123456', icon:'fa-star'});
    StarsGroups_publicForEmail_ = () => StarsGame_groupPublicById_('a');
    StarsGame_groupRoster_ = () => Array.from({length:4}, (_,i) => ({email:'member'+i+'@example.com',name:'Member '+i}));
    requireSignedIn_ = () => ({email:'member0@example.com', name:'Member 0'});
    SnakeGame_dashboardForViewer_ = () => ({enabled:true});
    Stars_recalcBalances_();
  `);
  function sessions(dates = ['2026-12-14','2026-12-16','2026-12-18'], group = 'a', roster = 4) {
    run(`(() => {
      const week = StarsGame_weekKeyForDate_(${JSON.stringify(dates[0])});
      const record = StarsRelayWeeks_get_(week);
      const context = StarsRelay_context_(week, new Date(__clock.now), false, record);
      for (const date of ${JSON.stringify(dates)}) {
        const day = context.days.find(day => day.date === date);
        const mission = StarsRelay_mission_(context, day);
        mission.fragments.forEach((fragment,i) => StarsGame_writeSession_({
          sessionId:date+'-'+${JSON.stringify(group)}+'-'+i, weekKey:week,gameDate:date,dayIndex:day.index,
          userEmail:(${JSON.stringify(group)}==='a'?'member':'rival')+i+'@example.com',userName:'Member '+i,
          groupId:${JSON.stringify(group)},groupName:'Group '+${JSON.stringify(group)},
          rosterSize:${roster},startedAt:new Date(date+'T09:00:00+08:00'),expiresAt:new Date(date+'T09:10:00+08:00'),
          submittedAt:new Date(date+'T09:0'+i+':00+08:00'),fragmentIndexes:[i],answers:{[i]:fragment.correctOption},status:'Submitted'
        }));
      }
    })()`);
  }
  return {run, context, sheets, prior, clock, triggers, logs, sessions,
    setTime(value) { clock.now = Date.parse(value); clock.advanceOnLock = null; },
    settle() { const value = run('StarsGame_finalizePendingWeeks_(new Date())'); assert.equal(locked, false); return value; },
    credits() { return run("Stars_readLedger_().filter(entry=>entry.activityCode==='GAME_WEEKLY_WIN')"); },
    winners() { return run('StarsGame_readWinners_()'); },
    record(week = '2026-12-14') { return run(`StarsRelayWeeks_get_(${JSON.stringify(week)})`); }
  };
}

test('weekly maintenance publishes and pays eligible winners once, preserving ordinary claims and redemptions', () => {
  const f = fixture(); f.sessions();
  assert.equal(f.settle().rewarded, 4);
  assert.equal(f.credits().length, 4);
  assert.equal(f.winners().length, 1);
  assert.equal(f.winners()[0].missionPoints, 90);
  assert.equal(f.record().state, 'Complete');
  assert.ok(f.clock.flushes >= 4, 'the outcome, credits, balances and completion state commit before releasing the lock');
  assert.equal(f.settle().rewarded, 0);
  assert.equal(f.winners().length, 1);
  assert.deepEqual(f.sheets.get('stars_ledger').rows.slice(1, 4), f.prior);
  const balances = f.sheets.get('stars_balances').rows;
  assert.equal(balances.find(row => row[0] === 'member0@example.com')[4], 86);
  assert.equal(balances.find(row => row[0] === 'other@example.com')[4], 50);
  assert.equal(f.credits()[0].timestamp.toISOString(), '2026-12-18T12:00:00.000Z');
  assert.equal(f.credits()[0].approvedAt.toISOString(), '2026-12-18T12:00:00.000Z');
});

test('a quiet week is published as No Winner and is returned to the wall', () => {
  const f = fixture(); f.settle();
  assert.equal(f.winners()[0].status, 'No Winner');
  const wall = f.run('StarsGame_clientWinners_()');
  assert.equal(wall.length, 1); assert.match(wall[0].reason, /No valid submissions/);
  assert.equal(f.credits().length, 0);
});

test('a correct finale without three participation days awards no stars', () => {
  const f = fixture(); f.sessions(['2026-12-18']); f.settle();
  assert.equal(f.winners()[0].status, 'Winner');
  assert.equal(f.winners()[0].rewardedCount, 0);
  assert.equal(f.run('StarsGame_clientWinners_()[0].eligibleCount'), 0);
  assert.equal(f.credits().length, 0);
});

test('partial ledger failure resumes missing credits and does not change the selected winner', () => {
  const f = fixture(); f.sessions();
  f.sheets.get('stars_ledger').failAppendAt = 2;
  assert.equal(f.settle().errors.length, 1);
  assert.equal(f.credits().length, 1); assert.equal(f.record().state, 'Retry');
  f.sessions(['2026-12-14','2026-12-15','2026-12-16','2026-12-17','2026-12-18'], 'b');
  assert.equal(f.settle().rewarded, 3);
  assert.equal(f.credits().length, 4); assert.equal(f.winners()[0].groupId, 'a');
  assert.equal(f.record().state, 'Complete');
});

test('an append that commits before throwing does not cause a duplicate reward on retry', () => {
  const f = fixture(); f.sessions();
  f.sheets.get('stars_ledger').failAfterAppendAt = 2;
  f.settle(); assert.equal(f.credits().length, 2);
  f.settle(); assert.equal(f.credits().length, 4);
  assert.equal(new Set(f.credits().map(entry => entry.userEmail)).size, 4);
});

test('balance failures and completion-marker failures are retried without issuing stars twice', () => {
  for (const failure of ['balance', 'completion']) {
    const f = fixture(); f.sessions();
    if (failure === 'balance') f.sheets.get('stars_balances').failClearOnce = true;
    else {
      f.run("StarsRelay_context_('2026-12-14',new Date(),true)");
      f.sheets.get('stars_relay_weeks').failCompleteOnce = true;
    }
    assert.equal(f.settle().errors.length, 1);
    assert.equal(f.record().state, 'BalancePending');
    assert.equal(f.credits().length, 4);
    assert.equal(f.settle().rewarded, 0);
    assert.equal(f.record().state, 'Complete'); assert.equal(f.winners().length, 1);
  }
});

test('a failed result write retains the decision before any credit is issued', () => {
  const f = fixture(); f.sessions();
  f.run('StarsGame_ensureSheets_()');
  // The first publication is an append, while retries use the same week key.
  f.sheets.get('stars_game_winners').failAppendAt = 1;
  f.settle(); assert.equal(f.credits().length, 0); assert.equal(f.record().outcome.groupId, 'a');
  f.settle(); assert.equal(f.credits().length, 4); assert.equal(f.winners().length, 1);
});

test('saved calendar and puzzles survive calendar edits after the quest opens', () => {
  const f = fixture('2026-12-14T08:00:00+08:00'); f.settle();
  const originalCode = f.record().snapshot.missions['2026-12-18'].correctCode;
  f.run("__calendar['2026-12-18']={type:'Holiday',dailyLoginRule:'Paused',name:'Late edit'}");
  f.setTime('2026-12-18T20:00:00+08:00'); f.sessions(); f.settle();
  assert.equal(f.record().snapshot.finalDate, '2026-12-18');
  assert.equal(f.winners()[0].finalAnswer, originalCode); assert.equal(f.credits().length, 4);
  assert.ok(JSON.stringify(f.record().snapshot).length < 50000, 'snapshot fits one Sheets cell');
});

test('daily recorded roster sizes produce identical dashboard and published points', () => {
  const f = fixture(); f.sessions(['2026-12-14'], 'a', 8); f.sessions(['2026-12-16','2026-12-18']);
  const dashboard = f.run("StarsGame_dashboardForViewer_({email:'member0@example.com',name:'Member 0'},new Date())");
  f.settle(); assert.equal(dashboard.team.missionPoints, 85);
  assert.equal(f.winners()[0].missionPoints, dashboard.team.missionPoints);
});

test('published legacy winners keep their score and recipients; renamed references do not repay a member', () => {
  const f = fixture(); f.sessions();
  f.run(`StarsGame_writeWinner_({weekKey:'2026-12-14',status:'Winner',groupId:'legacy',groupCode:'RENAMED',
    groupName:'Existing champion',missionPoints:123,rewardStars:6,participantEmails:['member0@example.com'],participantNames:['Member 0'],postedAt:new Date()});
    Stars_appendLedger_({id:'prior-reward',userEmail:'member0@example.com',userName:'Member 0',activityCode:'GAME_WEEKLY_WIN',
    activityLabel:'Relay winner',reference:'GAME-20261214-OLD_CODE',stars:6,status:'Approved',timestamp:new Date()});`);
  f.settle(); assert.equal(f.credits().length, 1);
  assert.equal(f.winners()[0].groupId, 'legacy'); assert.equal(f.winners()[0].missionPoints, 123);
  assert.equal(f.winners()[0].participantEmails.length, 1);
});

test('conflicting existing credits require review instead of a second payment', () => {
  const f = fixture(); f.sessions();
  f.run(`Stars_appendLedger_({id:'pending-reward',userEmail:'member0@example.com',userName:'Member 0',activityCode:'GAME_WEEKLY_WIN',
    activityLabel:'Relay winner',reference:'GAME-20261214-A',stars:6,status:'Pending',timestamp:new Date()});`);
  f.settle(); assert.equal(f.record().state, 'ReviewRequired'); assert.equal(f.credits().length, 1);
  assert.equal(f.credits()[0].status, 'Pending');
  f.setTime('2026-12-25T20:00:00+08:00'); f.settle();
  assert.equal(f.record().state, 'ReviewRequired');
  assert.ok(f.winners().some(winner => winner.weekKey === '2026-12-21'));
});

test('read-only reward audits find missing credits; targeted reconciliation fills only the missing credit', () => {
  const f = fixture(); f.sessions(); f.settle();
  const ledger = f.sheets.get('stars_ledger');
  ledger.rows.splice(ledger.rows.findIndex(row => row[0] === f.credits()[0].id), 1);
  const audit = f.run("StarsRelay_auditWeek_('2026-12-14')");
  assert.equal(audit.missing.length, 1); assert.equal(f.credits().length, 3);
  f.run("StarsRelay_reconcileWeek_('2026-12-14')");
  assert.equal(f.credits().length, 4); assert.equal(f.winners().length, 1);
});

test('trigger installation is idempotent and preserves unrelated triggers', () => {
  const f = fixture();
  f.run("ScriptApp.newTrigger('unrelated_job').timeBased().everyMinutes(15).create()");
  f.run('StarsRelay_installWeeklyTrigger_()'); f.run('StarsRelay_installWeeklyTrigger_()');
  assert.equal(f.triggers.length, 2);
  assert.equal(f.triggers.find(trigger => trigger.handler === 'StarsRelay_weeklyMaintenance_').minutes, 5);
  assert.ok(f.triggers.some(trigger => trigger.handler === 'unrelated_job'));
});

test('weekly maintenance runs without a signed-in visitor and respects the exact closing boundary', () => {
  const f = fixture('2026-12-14T08:00:00+08:00');
  f.run("requireSignedIn_ = () => { throw new Error('No interactive user'); }");
  f.run('StarsRelay_weeklyMaintenance_()');
  assert.ok(f.record().snapshot); assert.equal(f.winners().length, 0);
  f.sessions(); f.setTime('2026-12-18T19:59:59.999+08:00');
  f.run('StarsRelay_weeklyMaintenance_()'); assert.equal(f.credits().length, 0);
  f.setTime('2026-12-18T20:00:00+08:00');
  f.run('StarsRelay_weeklyMaintenance_()'); assert.equal(f.credits().length, 4);
});

test('background balances handle legacy blank names while existing callers retain their name resolver', () => {
  const f = fixture(); f.sheets.get('stars_ledger').rows[1][3] = '';
  f.run("resolveUserName_ = () => { throw new Error('Interactive name lookup'); }");
  f.sessions(); assert.equal(f.settle().errors.length, 0);
  assert.equal(f.record().state, 'Complete');
  assert.equal(f.sheets.get('stars_balances').rows.find(row => row[0] === 'member0@example.com')[4], 86);
  assert.throws(() => f.run('Stars_recalcBalances_()'), /Interactive name lookup/);
});

test('starts, submissions and lock waits obey the weekly cutoff', () => {
  const f = fixture('2026-12-14T07:59:59.999+08:00');
  assert.throws(() => f.run('starsGameStart()'), /closed/);
  assert.equal(f.run("StarsRelayWeeks_get_('2026-12-14')"), null);
  f.setTime('2026-12-14T08:00:00+08:00'); f.run('starsGameStart()');
  assert.equal(f.run('StarsGame_readSessions_()[0].expiresAt.toISOString()'), '2026-12-14T00:10:00.000Z');
  f.setTime('2026-12-18T19:55:00+08:00'); f.run('starsGameStart()');
  assert.equal(f.run("StarsGame_readSessions_().find(s=>s.gameDate==='2026-12-18').expiresAt.toISOString()"), '2026-12-18T12:00:00.000Z');
  f.setTime('2026-12-18T19:59:59.999+08:00'); f.run('starsGameSubmit({answers:{0:"A"}})');
  f.setTime('2026-12-18T20:00:00+08:00');
  assert.throws(() => f.run('starsGameStart()'), /closed/);
  assert.throws(() => f.run('starsGameSubmit({answers:{0:"A"}})'), /closed/);
  f.setTime('2026-12-18T19:59:59.999+08:00'); f.clock.advanceOnLock = '2026-12-18T20:00:00+08:00';
  assert.throws(() => f.run('starsGameStart()'), /closed/);
  assert.throws(() => f.run('starsGameSubmit({answers:{0:"A"}})'), /closed/);
});

test('duplicate submissions and answers outside the weekly window do not change scores or eligibility', () => {
  const f = fixture(); f.sessions();
  f.run(`const duplicate = StarsGame_readSessions_()[0];
    StarsGame_writeSession_(Object.assign({}, duplicate, {sessionId:'duplicate',_rowIndex:0,answers:{0:'A'}}));
    StarsGame_writeSession_(Object.assign({}, duplicate, {sessionId:'late',_rowIndex:0,userEmail:'late@example.com',
      gameDate:'2026-12-18',submittedAt:new Date('2026-12-18T20:00:00+08:00')}));`);
  f.settle(); assert.equal(f.winners()[0].missionPoints, 90); assert.equal(f.credits().length, 4);
});

test('a known shortened week uses its saved finale and reduced participation requirement', () => {
  const f = fixture('2026-12-14T08:00:00+08:00');
  f.run(`['2026-12-16','2026-12-17','2026-12-18'].forEach(date=>{
    __calendar[date]={type:'Holiday',dailyLoginRule:'Paused',name:'Known holiday'};
  })`);
  f.settle(); f.sessions(['2026-12-14','2026-12-15']);
  f.setTime('2026-12-18T20:00:00+08:00'); f.settle();
  assert.equal(f.record().snapshot.finalDate, '2026-12-15');
  assert.equal(f.record().snapshot.requiredParticipationDays, 2); assert.equal(f.credits().length, 4);
});

test('public responses and wall rendering expose result status without leaking private quest state', () => {
  const f = fixture(); f.settle();
  const results = f.run('StarsGame_clientWinners_()');
  assert.equal(JSON.stringify(results).includes('participantEmails'), false);
  assert.equal(JSON.stringify(results).includes('correctOption'), false);
  const wall = {innerHTML: ''};
  const ui = vm.createContext({
    window: {}, document: {readyState:'loading',addEventListener(){},getElementById:()=>wall},
    escapeHtml_: value => String(value).replace(/[<>&"]/g, ''),
    escapeAttr: value => String(value), memberGroupBadgeHtml_: () => '<span>Group</span>'
  });
  const source = fs.readFileSync(path.join(root, 'script_games_relay.html'), 'utf8').replace(/^<script>\s*/, '').replace(/<\/script>\s*$/, '');
  new vm.Script(source).runInContext(ui);
  ui.results = results;
  vm.runInContext('renderGameWinners_({winners:results})', ui);
  assert.match(wall.innerHTML, /No winner this week/); assert.match(wall.innerHTML, /No stars awarded/);
  const g = fixture(); g.sessions(['2026-12-18']); g.settle(); ui.results = g.run('StarsGame_clientWinners_()');
  vm.runInContext('renderGameWinners_({winners:results})', ui);
  assert.match(wall.innerHTML, /No eligible members/); assert.doesNotMatch(wall.innerHTML, /stars each/);
});

test('historical catch-up is bounded and processes the most recent closed week first', () => {
  const f = fixture('2027-03-05T20:00:00+08:00');
  const first = f.settle(); assert.equal(f.winners().length, 8); assert.equal(first.errors.length, 0);
  f.settle(); assert.ok(f.winners().length > 8);
  assert.equal(f.winners().some(winner => winner.weekKey === '2027-03-01'), true);
});

test('a member sees only their own eligibility flag, and newly credited rewards refresh their profile once', async () => {
  const f = fixture(); f.sessions(); f.settle();
  const own = f.run("StarsGame_clientWinners_('member0@example.com')");
  const other = f.run("StarsGame_clientWinners_('other@example.com')");
  assert.equal(own[0].viewerEligible, true); assert.equal(other[0].viewerEligible, false);
  let refreshes = 0;
  const ui = vm.createContext({
    window:{}, document:{readyState:'loading',addEventListener(){}},
    setTimeout: callback => callback(), invalidateGasCache_(){}, safeToast(){},
    initDashboardProfile: () => { refreshes++; return Promise.resolve(); }
  });
  new vm.Script(fs.readFileSync(path.join(root, 'script_games_relay.html'), 'utf8')
    .replace(/^<script>\s*/, '').replace(/<\/script>\s*$/, '')).runInContext(ui);
  vm.runInContext('renderGames_=()=>{}; loadGameDraft_=()=>({})', ui);
  ui.response = {winners:own,rewardsIssued:0};
  vm.runInContext('applyStarsGameResponse_(response,1)', ui);
  await new Promise(resolve => setImmediate(resolve));
  vm.runInContext('applyStarsGameResponse_(response,2)', ui);
  assert.equal(refreshes, 1);
});

test('new relay setup uses additive storage and the trigger permission', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'appsscript.json'), 'utf8'));
  assert.ok(manifest.oauthScopes.includes('https://www.googleapis.com/auth/script.scriptapp'));
  assert.equal(manifest.timeZone, 'Asia/Manila');
});

test('existing relay, calendar, Snake, claim, leaderboard, auth, group, Jira and receipt regression helpers pass', () => {
  const f = fixture();
  // Existing Snake tests exercise their own document-lock contract; relay tests above keep it unavailable.
  f.run('LockService.getDocumentLock = () => LockService.getScriptLock()');
  f.run('requireSignedIn_ = () => Auth_requireRequestUser_()');
  for (const name of ['test_gameRelayRules','test_gameRelayWeeklySchedule','test_companyCalendarRules',
    'test_snakeGameRules','test_snakeRecordAchievementRules','test_claimRequirementsAndEarningInsights',
    'test_leaderboardTieBreakByReachedTime','test_authIdentityNameResolution','test_authGameFunctionAllowlist',
    'test_memberGroupsRules','test_jiraCredentialStorage','test_redemptionReceiptEmailAttachments']) {
    const result = f.run(name + '()');
    assert.equal(result.ok, true, name);
    assert.ok(result.passed > 0, name);
  }
});
