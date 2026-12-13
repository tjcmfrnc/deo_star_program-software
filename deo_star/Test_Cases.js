function test_announcementsPureHelpers() {
  var passed = 0;
  var assert = function (condition, message) {
    if (!condition) throw new Error('Announcement test failed: ' + message);
    passed++;
  };

  assert(Announcements_bool_(true, false) === true, 'boolean true is preserved');
  assert(Announcements_bool_('yes', false) === true, 'yes parses as true');
  assert(Announcements_bool_('no', true) === false, 'no parses as false');
  assert(Announcements_text_('  First\r\nSecond  ', 30) === 'First\nSecond', 'text is normalized');

  var publishedAt = new Date('2026-08-05T02:00:00Z');
  var row = [
    'announcement-test',
    'Test Feature',
    'A concise summary.',
    '- First detail\n* Second detail',
    'Feature',
    'v3.1.0',
    publishedAt,
    'Published',
    'yes',
    'Open feature',
    'https://example.com/feature',
    publishedAt,
    publishedAt,
    'admin@example.com',
    'admin@example.com'
  ];
  var item = Announcements_rowToObject_(row, STARS_ANNOUNCEMENT_HEADERS_);

  assert(item.version === '3.1.0', 'leading v is removed from versions');
  assert(item.pinned === true, 'pinned value is normalized');
  assert(item.items.length === 2, 'detail lines become release-note items');
  assert(item.items[0] === 'First detail', 'detail bullet prefix is removed');
  assert(item.publishAtLocal === '2026-08-05T10:00', 'publish date uses the project timezone');

  var sorted = Announcements_sort_([
    { id: 'older', pinned: false, publishAt: '2026-01-01T00:00:00+08:00', updatedAt: '' },
    { id: 'newer', pinned: false, publishAt: '2026-02-01T00:00:00+08:00', updatedAt: '' },
    { id: 'pinned', pinned: true, publishAt: '2025-12-01T00:00:00+08:00', updatedAt: '' }
  ]);
  assert(sorted.map(function (entry) { return entry.id; }).join(',') === 'pinned,newer,older', 'pinned and dated ordering is stable');

  return { ok: true, passed: passed };
}

function test_authIdentityNameResolution() {
  var passed = 0;
  var assert = function (condition, message) {
    if (!condition) throw new Error('Auth identity test failed: ' + message);
    passed++;
  };

  assert(
    Auth_directoryUserFullName_({ name: { fullName: 'Directory Full Name' } }) === 'Directory Full Name',
    'Workspace fullName is read directly'
  );
  assert(
    Auth_directoryUserFullName_({ name: { givenName: 'Directory', familyName: 'User' } }) === 'Directory User',
    'Workspace given and family names form a fallback'
  );
  assert(
    Auth_chooseDisplayName_('Workspace User', 'Firebase User', 'sample.user@example.com') === 'Workspace User',
    'Workspace Directory takes precedence'
  );
  assert(
    Auth_chooseDisplayName_('', 'Firebase User', 'sample.user@example.com') === 'Firebase User',
    'Firebase displayName is the second choice'
  );
  assert(
    Auth_chooseDisplayName_('', '', 'sample.user@example.com') === 'Sample User',
    'email formatting remains the final fallback'
  );

  return { ok: true, passed: passed };
}

function test_authGameFunctionAllowlist() {
  var passed = 0;
  var assert = function (condition, message) {
    if (!condition) throw new Error('Auth game allowlist test failed: ' + message);
    passed++;
  };

  [
    'starsGameGetDashboard',
    'starsGamesAdminBundle',
    'starsGamesAdminSetEnabled',
    'starsSnakeStart',
    'starsSnakeFinish',
    'starsSnakeSetRecordHeart'
  ].forEach(function (methodName) {
    assert(
      typeof Auth_assertPublicFunction_(methodName) === 'function',
      methodName + ' is available through authenticated RPC'
    );
  });

  var unknownRejected = false;
  try { Auth_assertPublicFunction_('starsSnakeUnknownMethod'); }
  catch (_) { unknownRejected = true; }
  assert(unknownRejected, 'unknown server methods remain blocked');

  return { ok: true, passed: passed };
}

function test_engagementRules() {
  var passed = 0;
  var assert = function (condition, message) {
    if (!condition) throw new Error('Engagement test failed: ' + message);
    passed++;
  };
  var now = new Date('2026-08-11T12:00:00Z');
  var staleLogin = new Date(+now - (20 * 86400000));

  var active = StarsEngagement_classifyMember_(staleLogin, '2026-08-05', now, 'Asia/Manila');
  assert(active.status === 'Active' && active.checkInDaysAgo === 6,
    'a check-in six calendar days ago is active and overrides a stale login');

  var exactCheckBoundary = StarsEngagement_classifyMember_(
    new Date(+now - (2 * 86400000)),
    '2026-08-04',
    now,
    'Asia/Manila'
  );
  assert(exactCheckBoundary.status === 'At risk' && exactCheckBoundary.checkInDaysAgo === 7,
    'a check-in exactly seven calendar days ago is not active');

  var exactLoginBoundary = StarsEngagement_classifyMember_(
    new Date(+now - (14 * 86400000)),
    '',
    now,
    'Asia/Manila'
  );
  assert(exactLoginBoundary.status === 'Inactive' && exactLoginBoundary.loginDaysAgo === 14,
    'a login exactly fourteen days ago is inactive');

  var justInsideLoginBoundary = StarsEngagement_classifyMember_(
    new Date(+now - (14 * 86400000) + 1),
    '',
    now,
    'Asia/Manila'
  );
  assert(justInsideLoginBoundary.status === 'At risk',
    'a login one millisecond inside the fourteen-day boundary remains at risk');
  var activeRolloutGrace = {
    known: true,
    active: true,
    startedAt: new Date(+now - 86400000).toISOString(),
    endsAt: new Date(+now + (13 * 86400000)).toISOString(),
    daysRemaining: 13
  };
  var expiredRolloutGrace = {
    known: true,
    active: false,
    startedAt: new Date(+now - (15 * 86400000)).toISOString(),
    endsAt: new Date(+now - 86400000).toISOString(),
    daysRemaining: 0
  };
  var unknownDuringGrace = StarsEngagement_classifyMember_(
    '', '', now, 'Asia/Manila', activeRolloutGrace
  );
  assert(
    unknownDuringGrace.status === 'At risk' &&
    unknownDuringGrace.activityHistoryUnknown &&
    unknownDuringGrace.rolloutProtected,
    'an undated member is protected as At risk during the rollout grace period'
  );
  assert(
    StarsEngagement_classifyMember_('', '', now, 'Asia/Manila', expiredRolloutGrace).status === 'Inactive',
    'an undated member becomes inactive after the fourteen-day rollout grace expires'
  );
  assert(
    StarsEngagement_classifyMember_('', '', now, 'Asia/Manila', StarsEngagement_unavailableRolloutState_()).status === 'At risk',
    'unavailable rollout state protects undated members instead of failing open'
  );
  assert(StarsEngagement_classifyMember_('', '2026-08-04', now, 'Asia/Manila').status === 'At risk',
    'a seven-day-old check-in proves recent activity when no login history exists');
  assert(StarsEngagement_classifyMember_('', '2026-07-29', now, 'Asia/Manila').status === 'At risk',
    'a thirteen-day-old check-in prevents premature inactive classification without login history');
  assert(StarsEngagement_classifyMember_('', '2026-07-28', now, 'Asia/Manila', activeRolloutGrace).status === 'Inactive',
    'a fourteen-day-old check-in no longer protects a member with no login history');
  assert(StarsEngagement_classifyMember_('', '2026-08-12', now, 'Asia/Manila').status === 'At risk',
    'a future check-in cannot qualify for a boost or an inactivity email');

  var rolloutPropertyValue = '';
  var rolloutPropertyWrites = 0;
  var rolloutLockAcquisitions = 0;
  var rolloutLockReleases = 0;
  var rolloutProperties = {
    getProperty: function () { return rolloutPropertyValue || null; },
    setProperty: function (_, value) {
      rolloutPropertyWrites++;
      rolloutPropertyValue = String(value);
    }
  };
  var rolloutLock = {
    waitLock: function () { rolloutLockAcquisitions++; },
    releaseLock: function () { rolloutLockReleases++; }
  };
  var initializedRollout = StarsEngagement_rolloutState_(now, {
    properties: rolloutProperties,
    lock: rolloutLock
  });
  assert(
    initializedRollout.known &&
    initializedRollout.active &&
    initializedRollout.startedAt === now.toISOString() &&
    rolloutPropertyWrites === 1 &&
    rolloutLockAcquisitions === 1 &&
    rolloutLockReleases === 1,
    'first engagement use durably initializes the rollout timestamp under a lock'
  );
  var justBeforeRolloutBoundary = StarsEngagement_rolloutState_(
    new Date(+now + (14 * 86400000) - 1),
    { properties: rolloutProperties, lock: rolloutLock }
  );
  var atRolloutBoundary = StarsEngagement_rolloutState_(
    new Date(+now + (14 * 86400000)),
    { properties: rolloutProperties, lock: rolloutLock }
  );
  assert(justBeforeRolloutBoundary.active && justBeforeRolloutBoundary.daysRemaining === 1,
    'rollout protection remains active until the final millisecond before day fourteen');
  assert(!atRolloutBoundary.active && atRolloutBoundary.daysRemaining === 0,
    'rollout protection expires exactly at the fourteen-day boundary');
  assert(rolloutPropertyWrites === 1 && rolloutLockAcquisitions === 1,
    'subsequent rollout reads do not rewrite the durable timestamp or reacquire the lock');
  var unavailableRollout = StarsEngagement_rolloutState_(now, {
    properties: { getProperty: function () { throw new Error('properties unavailable'); } },
    lock: rolloutLock
  });
  assert(!unavailableRollout.known && unavailableRollout.active,
    'property access failure returns a fail-closed active grace state');

  var firstObserved = EngagementRepo_nextLoginRecord_(null, {
    email: 'member@xinyxsemicon.com',
    name: 'Member',
    uid: 'firebase-1',
    lastLoginAt: '2026-08-01T00:00:00Z'
  }, '2026-08-01T00:00:01Z');
  assert(firstObserved.advanced && firstObserved.record.loginCount === 1,
    'the first authoritative login creates a count of one');
  var duplicateObserved = EngagementRepo_nextLoginRecord_(firstObserved.record, {
    email: 'member@xinyxsemicon.com',
    lastLoginAt: '2026-08-01T00:00:00Z'
  }, '2026-08-01T00:05:00Z');
  assert(!duplicateObserved.advanced,
    'an equal authoritative Firebase timestamp does not advance login history');
  var olderObserved = EngagementRepo_nextLoginRecord_(firstObserved.record, {
    email: 'member@xinyxsemicon.com',
    lastLoginAt: '2026-07-31T23:59:59Z'
  }, '2026-08-01T00:05:00Z');
  assert(!olderObserved.advanced,
    'an older authoritative Firebase timestamp cannot move login history backward');
  var secondObserved = EngagementRepo_nextLoginRecord_(firstObserved.record, {
    email: 'member@xinyxsemicon.com',
    name: 'Member Updated',
    uid: 'firebase-1',
    lastLoginAt: '2026-08-10T00:00:00Z'
  }, '2026-08-10T00:00:01Z');
  assert(
    secondObserved.advanced &&
    secondObserved.record.loginCount === 2 &&
    secondObserved.record.firstLoginAt === firstObserved.record.firstLoginAt,
    'a newer login increments once while preserving the first observed login'
  );

  var validated = StarsEngagement_validateTemplate_(
    'Hello {{name}}',
    'Open {{appUrl}} after {{daysInactive}} days.'
  );
  assert(validated.subject === 'Hello {{name}}', 'valid invitation placeholders are preserved');
  assert(
    StarsEngagement_renderTemplate_(validated.body, {
      name: 'Member',
      appUrl: 'https://example.com',
      daysInactive: 18
    }) === 'Open https://example.com after 18 days.',
    'invitation placeholders render from server context'
  );
  assert(StarsEngagement_mailHtml_('<script>alert(1)</script>').indexOf('<script>') < 0,
    'email HTML escapes template text');

  var newlineSubjectRejected = false;
  try { StarsEngagement_validateTemplate_('Bad\nBcc: victim@example.com', 'Body'); }
  catch (_) { newlineSubjectRejected = true; }
  assert(newlineSubjectRejected, 'subject header injection is rejected');
  var unknownTokenRejected = false;
  try { StarsEngagement_validateTemplate_('Hello', 'Unknown {{email}}'); }
  catch (_) { unknownTokenRejected = true; }
  assert(unknownTokenRejected, 'unknown template placeholders are rejected');

  var email = 'member@xinyxsemicon.com';
  var memberId = StarsEngagement_memberId_(email);
  assert(/^member-[a-f0-9]{40}$/.test(memberId) && memberId.indexOf(email) < 0,
    'member IDs are stable SHA-256-based opaque identifiers');
  assert(memberId === StarsEngagement_memberId_(' MEMBER@xinyxsemicon.com '),
    'member IDs normalize email casing and whitespace');
  assert(memberId !== StarsEngagement_memberId_('other@xinyxsemicon.com'),
    'different members receive different opaque identifiers');
  assert(!StarsEngagement_normalizeEmail_('first,second@xinyxsemicon.com'),
    'recipient-list punctuation cannot enter a single-recipient MailApp call');

  var actionId = StarsEngagement_actionId_('BOOST', 'admin@xinyxsemicon.com', 'request-0001', memberId);
  assert(actionId === StarsEngagement_actionId_('BOOST', 'admin@xinyxsemicon.com', 'request-0001', memberId),
    'action IDs are deterministic for an idempotent target request');
  assert(actionId !== StarsEngagement_actionId_('INVITE', 'admin@xinyxsemicon.com', 'request-0001', memberId),
    'action type namespaces idempotency IDs');
  assert(
    StarsEngagement_existingOutcome_({ status: 'GRANTED', stars: 5, reason: 'Great work' }, {
      stars: 5,
      reason: 'Great work'
    }) === 'already_granted',
    'an identical completed boost is an idempotent replay'
  );
  assert(
    StarsEngagement_existingOutcome_({ status: 'GRANTED', stars: 5, reason: 'Great work' }, {
      stars: 6,
      reason: 'Great work'
    }) === 'conflict',
    'reusing a request ID with a different boost amount is rejected'
  );

  var sent = {
    actionType: 'INVITE',
    targetEmail: email,
    status: 'SENT',
    requestedAt: new Date(+now - 86400000).toISOString()
  };
  var laterFailed = {
    actionType: 'INVITE',
    targetEmail: email,
    status: 'FAILED',
    requestedAt: new Date(+now - 1000).toISOString()
  };
  var blocking = StarsEngagement_latestBlockingInviteByEmail_([sent, laterFailed], now);
  assert(blocking[email] === sent && StarsEngagement_inviteCooldown_(blocking[email], now),
    'a later failed attempt cannot erase a prior successful invitation cooldown');

  var reservedWithinLease = {
    actionId: 'eng-reserved-within-lease',
    actionType: 'INVITE',
    targetEmail: email,
    status: 'RESERVED',
    requestedAt: new Date(+now - (14 * 60000)).toISOString()
  };
  var reservedAtBoundary = Object.assign({}, reservedWithinLease, {
    actionId: 'eng-reserved-at-boundary',
    requestedAt: new Date(+now - (15 * 60000)).toISOString()
  });
  assert(StarsEngagement_inviteCooldown_(reservedWithinLease, now),
    'a RESERVED invitation holds its lease for the first fourteen minutes');
  assert(!StarsEngagement_inviteCooldown_(reservedAtBoundary, now),
    'a RESERVED invitation lease expires exactly at fifteen minutes');

  var sentAtCooldownBoundary = Object.assign({}, sent, {
    requestedAt: new Date(+now - (7 * 86400000)).toISOString()
  });
  assert(!StarsEngagement_inviteCooldown_(sentAtCooldownBoundary, now),
    'a SENT invitation cooldown expires exactly at seven days');
  var latestBlocking = StarsEngagement_latestBlockingInviteByEmail_([
    sent,
    Object.assign({}, reservedAtBoundary, {
      requestedAt: new Date(+now - (16 * 60000)).toISOString()
    })
  ], now);
  assert(latestBlocking[email] === sent,
    'an expired newer reservation cannot hide an older SENT cooldown');
  assert(StarsEngagement_hasOtherInviteCooldown_([
    reservedWithinLease,
    sent
  ], email, now, reservedWithinLease.actionId),
    'resuming a reservation still detects a different current invitation cooldown');
  assert(!StarsEngagement_hasOtherInviteCooldown_([
    reservedWithinLease
  ], email, now, reservedWithinLease.actionId),
    'a reservation does not block its own idempotent resume');

  var readerFailure = new Error('actions read unavailable');
  var sourceReaders = {
    activity: function () { return [{ email: email }]; },
    streaks: function () { return []; },
    ledger: function () { return []; },
    memberships: function () { return []; },
    actions: function () { throw readerFailure; }
  };
  var displaySources = StarsEngagement_readRosterSources_(false, sourceReaders);
  assert(displaySources.activity.length === 1 && displaySources.actions.length === 0,
    'display roster reads remain best effort when one source is unavailable');
  var strictReadFailed = false;
  try { StarsEngagement_readRosterSources_(true, sourceReaders); }
  catch (error) { strictReadFailed = error === readerFailure; }
  assert(strictReadFailed,
    'mutation roster reads propagate source failures instead of failing open');

  var originalReadRosterSources = StarsEngagement_readRosterSources_;
  var originalGetSettings = Auth_getSettings_;
  var settingsReads = 0;
  StarsEngagement_readRosterSources_ = function () {
    return {
      activity: [
        { email: email, name: 'Member One', lastLoginAt: now.toISOString() },
        { email: 'other@xinyxsemicon.com', name: 'Member Two', lastLoginAt: now.toISOString() },
        {
          email: 'stale@xinyxsemicon.com',
          name: 'Stale Member',
          lastLoginAt: new Date(+now - (20 * 86400000)).toISOString()
        }
      ],
      streaks: [],
      ledger: [],
      memberships: [{ email: 'unknown@xinyxsemicon.com', name: 'Unknown Member' }],
      actions: []
    };
  };
  Auth_getSettings_ = function () {
    settingsReads++;
    return { allowedEmailDomains: ['xinyxsemicon.com'] };
  };
  try {
    var cachedDomainRoster = StarsEngagement_loadRoster_(now, 'admin@xinyxsemicon.com', false, {
      strict: true,
      rolloutState: activeRolloutGrace
    });
    var unknownRosterMember = cachedDomainRoster.members.find(function (member) {
      return member.email === 'unknown@xinyxsemicon.com';
    });
    var staleRosterMember = cachedDomainRoster.members.find(function (member) {
      return member.email === 'stale@xinyxsemicon.com';
    });
    assert(cachedDomainRoster.members.length === 4 && settingsReads === 1,
      'a roster build loads allowed-domain settings once instead of once per member row');
    assert(
      unknownRosterMember.status === 'At risk' &&
      unknownRosterMember.rolloutProtected &&
      !unknownRosterMember.inviteEligible,
      'rollout-protected undated roster members cannot be selected for invitations'
    );
    assert(staleRosterMember.status === 'Inactive' && staleRosterMember.inviteEligible,
      'known activity already older than fourteen days remains invitation-eligible during grace');

    var unavailableStateRoster = StarsEngagement_loadRoster_(now, 'admin@xinyxsemicon.com', false, {
      strict: true,
      rolloutState: StarsEngagement_unavailableRolloutState_()
    });
    var unavailableStaleMember = unavailableStateRoster.members.find(function (member) {
      return member.email === 'stale@xinyxsemicon.com';
    });
    assert(unavailableStaleMember.status === 'Inactive' && !unavailableStaleMember.inviteEligible,
      'unavailable rollout properties disable invitations even for otherwise inactive members');
  } finally {
    StarsEngagement_readRosterSources_ = originalReadRosterSources;
    Auth_getSettings_ = originalGetSettings;
  }

  var formulaText = '=HYPERLINK("https://example.invalid","name")';
  var formulaSafeText = EngagementRepo_formulaSafeText_(formulaText);
  assert(formulaSafeText.charAt(0) !== '=' && EngagementRepo_restorePlainText_(formulaSafeText) === formulaText,
    'formula-leading engagement text is neutralized for Sheets and restored on read');
  var markerLeadingText = '\u200B=literal member name';
  assert(
    EngagementRepo_restorePlainText_(EngagementRepo_formulaSafeText_(markerLeadingText)) === markerLeadingText,
    'formula neutralization preserves user text that already begins with the repository marker'
  );

  var originalActionsSheet = EngagementRepo_actionsSheet_;
  var headers = STARS_ENGAGEMENT_ACTION_HEADERS_.slice();
  var actionHeaderMap = {};
  headers.forEach(function (header, index) { actionHeaderMap[String(header).toLowerCase()] = index; });
  var sheetRows = [
    headers.slice(),
    EngagementRepo_actionRow_({
      actionId: 'eng-row-a',
      requestId: 'request-row-a',
      actionType: 'INVITE',
      memberId: memberId,
      targetEmail: email,
      targetName: '+Formula Name',
      reason: '-Formula reason',
      templateSubject: '@Formula subject',
      templateBody: '=Formula body',
      status: 'RESERVED',
      requestedAt: now,
      error: '=Formula error'
    }, actionHeaderMap, headers.length),
    EngagementRepo_actionRow_({
      actionId: 'eng-row-b',
      requestId: 'request-row-b',
      actionType: 'INVITE',
      memberId: memberId,
      targetEmail: email,
      status: 'RESERVED',
      requestedAt: now
    }, actionHeaderMap, headers.length)
  ];
  var idColumnScans = 0;
  var rowWrites = 0;
  var fakeActionsSheet = {
    getLastColumn: function () { return headers.length; },
    getLastRow: function () { return sheetRows.length; },
    getRange: function (startRow, startColumn, rowCount, columnCount) {
      if (startRow === 2 && startColumn === 1 && rowCount === sheetRows.length - 1 && columnCount === 1) {
        idColumnScans++;
      }
      return {
        getValues: function () {
          var values = [];
          for (var rowOffset = 0; rowOffset < rowCount; rowOffset++) {
            values.push(sheetRows[startRow - 1 + rowOffset]
              .slice(startColumn - 1, startColumn - 1 + columnCount));
          }
          return values;
        },
        setValues: function (values) {
          rowWrites++;
          for (var rowOffset = 0; rowOffset < rowCount; rowOffset++) {
            for (var columnOffset = 0; columnOffset < columnCount; columnOffset++) {
              sheetRows[startRow - 1 + rowOffset][startColumn - 1 + columnOffset] = values[rowOffset][columnOffset];
            }
          }
        }
      };
    }
  };
  EngagementRepo_actionsSheet_ = function () { return fakeActionsSheet; };
  try {
    var rawReason = sheetRows[1][actionHeaderMap.reason];
    var restoredFormulaAction = EngagementRepo_actionFromRow_(sheetRows[1], actionHeaderMap, 2);
    assert(
      rawReason.charAt(0) !== '-' &&
      restoredFormulaAction.targetName === '+Formula Name' &&
      restoredFormulaAction.reason === '-Formula reason' &&
      restoredFormulaAction.templateSubject === '@Formula subject' &&
      restoredFormulaAction.templateBody === '=Formula body' &&
      restoredFormulaAction.error === '=Formula error',
      'action names, templates, reasons, and errors round-trip without executable sheet formulas'
    );

    var directPatch = EngagementRepo_compareAndPatchAction_(
      'eng-row-a',
      2,
      'RESERVED',
      { Status: 'SENDING' }
    );
    assert(directPatch.status === 'SENDING' && directPatch.rowIndex === 2 && idColumnScans === 0,
      'a verified row index patches an action without scanning the action log');

    var fallbackPatch = EngagementRepo_compareAndPatchAction_(
      'eng-row-b',
      2,
      'RESERVED',
      { Status: 'SENDING' }
    );
    assert(fallbackPatch.status === 'SENDING' && fallbackPatch.rowIndex === 3 && idColumnScans === 1,
      'a stale row index performs one ID-column fallback lookup and patches the verified row');

    var statusMismatch = EngagementRepo_compareAndPatchAction_(
      'eng-row-b',
      3,
      'RESERVED',
      { Status: 'SENT' }
    );
    assert(statusMismatch.status === 'SENDING' && rowWrites === 2,
      'compare-and-patch leaves an action unchanged when its expected status no longer matches');
  } finally {
    EngagementRepo_actionsSheet_ = originalActionsSheet;
  }

  var boostItem = {
    actionId: 'eng-boost-batch-a',
    ledgerId: 'eng-boost-ledger-a',
    member: { email: email, name: '=Formula Ledger Name' }
  };
  var boostEntry = StarsEngagement_boostLedgerEntry_(
    boostItem,
    'admin@xinyxsemicon.com',
    5,
    '+Formula boost reason',
    now
  );
  var canonicalBoostRow = StarsEngagement_canonicalLedgerRow_(boostEntry);
  assert(
    canonicalBoostRow.length === 16 &&
    canonicalBoostRow[3].charAt(0) !== '=' &&
    canonicalBoostRow[6].charAt(0) !== '+' &&
    canonicalBoostRow[12].charAt(0) !== '+' &&
    EngagementRepo_restorePlainText_(canonicalBoostRow[3]) === '=Formula Ledger Name' &&
    EngagementRepo_restorePlainText_(canonicalBoostRow[6]) === '+Formula boost reason',
    'batch boost ledger rows use the canonical 16 columns and neutralize member/reason formulas'
  );

  var originalSs = SS_;
  var originalEnsureStarsSheets = Stars_ensureSheets_;
  var ensureStarsCalls = 0;
  var ledgerBatchWrites = 0;
  var ledgerBatchShape = null;
  var fakeLedgerSheet = {
    getLastRow: function () { return 7; },
    getRange: function (startRow, startColumn, rowCount, columnCount) {
      ledgerBatchShape = [startRow, startColumn, rowCount, columnCount];
      return {
        setValues: function (rows) {
          ledgerBatchWrites++;
          assert(rows.length === rowCount && rows[0].length === columnCount,
            'the boost ledger batch write matches its reserved sheet range');
        }
      };
    }
  };
  SS_ = function () {
    return { getSheetByName: function () { return fakeLedgerSheet; } };
  };
  Stars_ensureSheets_ = function () { ensureStarsCalls++; };
  try {
    var batchCount = StarsEngagement_appendBoostLedgerBatch_([
      boostEntry,
      Object.assign({}, boostEntry, { id: 'eng-boost-ledger-b' })
    ]);
    assert(
      batchCount === 2 &&
      ensureStarsCalls === 1 &&
      ledgerBatchWrites === 1 &&
      ledgerBatchShape.join(',') === '8,1,2,16',
      'a boost batch performs one sheet ensure and one canonical range write for all targets'
    );
  } finally {
    SS_ = originalSs;
    Stars_ensureSheets_ = originalEnsureStarsSheets;
  }

  var verificationReads = 0;
  var indeterminateWrite = new Error('setValues response lost');
  var verifiedWrite = StarsEngagement_writeAndVerifyBoostBatch_(
    [boostEntry],
    function () { throw indeterminateWrite; },
    function () {
      verificationReads++;
      return [{ id: boostEntry.id }];
    }
  );
  assert(
    verifiedWrite.appendError === indeterminateWrite &&
    verifiedWrite.persistedById[boostEntry.id] &&
    verificationReads === 1,
    'an indeterminate batch write re-reads deterministic ledger IDs before deciding its outcome'
  );
  var verificationFailurePropagated = false;
  try {
    StarsEngagement_writeAndVerifyBoostBatch_(
      [boostEntry],
      function () { throw indeterminateWrite; },
      function () { throw new Error('ledger re-read unavailable'); }
    );
  } catch (error) {
    verificationFailurePropagated = /ledger re-read unavailable/.test(String(error && error.message || error));
  }
  assert(verificationFailurePropagated,
    'an unverifiable ledger write fails closed instead of marking the boost failed and retryable');

  [
    'starsEngagementAdminBundle',
    'starsEngagementSaveInviteTemplate',
    'starsEngagementSendInvites',
    'starsEngagementGrantBoost'
  ].forEach(function (methodName) {
    assert(typeof Auth_assertPublicFunction_(methodName) === 'function', methodName + ' is authenticated and allowlisted');
  });

  var originalRequireAdmin = requireAdmin_;
  var adminChecks = 0;
  requireAdmin_ = function () { adminChecks++; throw new Error('Admin only.'); };
  try {
    [
      function () { starsEngagementAdminBundle(); },
      function () { starsEngagementSaveInviteTemplate({}); },
      function () { starsEngagementSendInvites({}); },
      function () { starsEngagementGrantBoost({}); }
    ].forEach(function (call) {
      var rejected = false;
      try { call(); } catch (error) { rejected = /Admin only/.test(String(error && error.message || error)); }
      assert(rejected, 'engagement RPC rejects a direct non-admin call before reading payload data');
    });
  } finally {
    requireAdmin_ = originalRequireAdmin;
  }
  assert(adminChecks === 4, 'every engagement RPC performs its own admin authorization check');

  var originalLookupUser = Auth_lookupFirebaseUser_;
  var originalAssertPublic = Auth_assertPublicFunction_;
  var originalRecordLogin = StarsEngagement_recordAuthLogin_;
  var observedLogin = null;
  Auth_lookupFirebaseUser_ = function () {
    return {
      email: email,
      name: 'Member',
      uid: 'uid-auto-hook',
      lastLoginAt: '2026-08-11T00:00:00.000Z'
    };
  };
  Auth_assertPublicFunction_ = function () {
    return function () { return Auth_getRequestUser_().email; };
  };
  StarsEngagement_recordAuthLogin_ = function (user) { observedLogin = user; return true; };
  try {
    assert(authCall('test-token', 'test-method') === email,
      'authenticated RPC execution retains the verified viewer');
    assert(observedLogin && observedLogin.lastLoginAt === '2026-08-11T00:00:00.000Z',
      'authCall automatically forwards authoritative Firebase lastLoginAt to the login observer');
    assert(Auth_getRequestUser_() == null, 'authCall still clears request identity after the login hook');
  } finally {
    Auth_lookupFirebaseUser_ = originalLookupUser;
    Auth_assertPublicFunction_ = originalAssertPublic;
    StarsEngagement_recordAuthLogin_ = originalRecordLogin;
    Auth_clearRequestUser_();
  }

  var cache = CacheService.getScriptCache();
  if (cache && typeof cache.__reset === 'function') cache.__reset();
  var originalUpsert = EngagementRepo_upsertAuthLogin_;
  var upserts = 0;
  EngagementRepo_upsertAuthLogin_ = function (identity) {
    upserts++;
    return { advanced: true, lastLoginAt: new Date(identity.lastLoginAt).toISOString() };
  };
  try {
    var firstLogin = new Date(Date.now() - 5000).toISOString();
    var nextLogin = new Date(Date.now() - 1000).toISOString();
    assert(StarsEngagement_recordAuthLogin_({ email: email, uid: 'uid-1', name: 'Member', lastLoginAt: firstLogin }) === true,
      'the first authoritative Firebase login advances the activity record');
    assert(StarsEngagement_recordAuthLogin_({ email: email, uid: 'uid-1', name: 'Member', lastLoginAt: firstLogin }) === false,
      'the cache suppresses a duplicate sheet write for the same Firebase login');
    assert(StarsEngagement_recordAuthLogin_({ email: email, uid: 'uid-1', name: 'Member', lastLoginAt: nextLogin }) === true,
      'a newer authoritative Firebase login advances the activity record');
    assert(upserts === 2, 'only distinct advancing Firebase login timestamps reach the repository');
  } finally {
    EngagementRepo_upsertAuthLogin_ = originalUpsert;
    if (cache && typeof cache.__reset === 'function') cache.__reset();
  }

  return { ok: true, passed: passed };
}

function test_jiraCredentialStorage() {
  var passed = 0;
  var assert = function (condition, message) {
    if (!condition) throw new Error('Jira credential test failed: ' + message);
    passed++;
  };
  var makeStore = function (values) {
    var data = Object.assign({}, values || {});
    return {
      getProperty: function (key) { return data[key] || null; },
      setProperties: function (next) {
        Object.keys(next || {}).forEach(function (key) { data[key] = next[key]; });
      },
      deleteProperty: function (key) { delete data[key]; },
      values: data
    };
  };

  var scriptStore = makeStore({ JIRA_EMAIL: 'sync@example.com', JIRA_API_TOKEN: 'script-token' });
  var scriptCredentials = JiraAuth_readCredentialsFrom_(scriptStore, 'script');
  assert(scriptCredentials.configured === true, 'complete Script Properties are configured');
  assert(scriptCredentials.source === 'script', 'Script Properties identify their source');

  var partialStore = makeStore({ JIRA_EMAIL: 'sync@example.com' });
  assert(
    JiraAuth_readCredentialsFrom_(partialStore, 'script').configured === false,
    'partial credentials are not accepted'
  );

  var values = JiraAuth_propertyValues_(' sync@example.com ', ' token-value ');
  assert(values.JIRA_EMAIL === 'sync@example.com', 'credential email is trimmed');
  assert(values.JIRA_API_TOKEN === 'token-value', 'credential token is trimmed');

  return { ok: true, passed: passed };
}

function test_memberGroupsRules() {
  var passed = 0;
  var assert = function (condition, message) {
    if (!condition) throw new Error('Member group test failed: ' + message);
    passed++;
  };

  assert(StarsGroups_codeFromName_('Customer Success') === 'CS', 'group code derives from initials');
  assert(StarsGroups_normalizeCode_(' qa-team ', '') === 'QA-TEAM', 'group code is normalized');
  assert(StarsGroups_normalizeColor_('#18a058') === '#18A058', 'group color is normalized');
  assert(StarsGroups_normalizeIcon_('fa-rocket') === 'fa-rocket', 'allowed group icon is preserved');
  assert(StarsGroups_normalizeIcon_('fa-user-secret') === 'fa-people-group', 'unknown group icon is rejected');

  var invalidCodeRejected = false;
  try { StarsGroups_normalizeCode_('bad code!', ''); } catch (err) { invalidCodeRejected = true; }
  assert(invalidCodeRejected, 'invalid group code is rejected');

  var publicMap = StarsGroups_buildPublicMap_([
    { id: 'enabled', name: 'Nova', code: 'NOVA', color: '#2563EB', icon: 'fa-star', enabled: true },
    { id: 'disabled', name: 'Hidden', code: 'HIDE', color: '#DC2626', icon: 'fa-bolt', enabled: false }
  ], [
    { email: ' Member@Example.com ', groupId: 'enabled' },
    { email: 'hidden@example.com', groupId: 'disabled' }
  ]);
  assert(publicMap['member@example.com'].name === 'Nova', 'enabled assignment is public by normalized email');
  assert(!publicMap['hidden@example.com'], 'disabled group is not exposed to members');
  assert(publicMap['member@example.com'].enabled == null, 'public badge omits admin-only status fields');

  var board = StarsGroups_attachToBoard_([
    { email: 'member@example.com' },
    { email: 'none@example.com' }
  ], publicMap);
  assert(board[0].group.code === 'NOVA' && board[1].group === null, 'leaderboard attachment is deterministic');

  return { ok: true, passed: passed };
}

function test_presenceRules() {
  var passed = 0;
  var assert = function (condition, message) {
    if (!condition) throw new Error('Presence test failed: ' + message);
    passed++;
  };
  var now = Date.parse('2026-08-10T08:00:00Z');
  var makeEntry = function (id, email, name, picture, lastSeenMs) {
    return {
      id: id,
      email: email,
      name: name,
      picture: picture || '',
      lastSeenMs: lastSeenMs
    };
  };

  var cache = CacheService.getScriptCache();
  var lock = LockService.getScriptLock();
  if (typeof cache.__reset === 'function') cache.__reset();
  if (typeof lock.__reset === 'function') lock.__reset();

  if (typeof cache.__setRaw === 'function') {
    cache.__setRaw(STARS_PRESENCE_CACHE_KEY_, '{corrupt-json');
  }
  var firstTouch = PresenceRepo_touch_({
    email: ' self@example.com ',
    name: 'Self Member',
    picture: 'https://lh3.googleusercontent.com/self.jpg'
  }, now);
  var firstSelf = firstTouch.entries['self@example.com'];
  assert(Object.keys(firstTouch.entries).length === 1, 'a touch recovers from corrupt cached JSON');
  assert(/^presence-[0-9a-f-]+$/i.test(firstSelf.id), 'a touch stores an opaque UUID-based presence ID');
  assert(firstSelf.id.indexOf('self@example.com') === -1, 'stored presence IDs do not encode the email');
  assert(firstSelf.lastSeenMs === now, 'a touch stores the supplied server time');
  if (typeof cache.__getRaw === 'function') {
    assert(JSON.parse(cache.__getRaw(STARS_PRESENCE_CACHE_KEY_)).entries['self@example.com'].id === firstSelf.id,
      'the generated presence ID is persisted in shared cache');
  }
  if (typeof lock.__reset === 'function') {
    assert(lock.acquisitions === 1 && lock.releases === 1 && lock.held === false,
      'touch acquires and releases the script lock');
  }

  var olderTouch = PresenceRepo_touch_({
    email: 'self@example.com',
    name: 'Self Member Updated',
    picture: ''
  }, now - 1000);
  assert(olderTouch.entries['self@example.com'].lastSeenMs === now,
    'a later execution cannot move lastSeen backwards');
  assert(olderTouch.entries['self@example.com'].id === firstSelf.id,
    'the ephemeral ID remains stable for the cached presence session');

  var otherTouch = PresenceRepo_touch_({
    email: 'other@example.com',
    name: 'Other Member',
    picture: ''
  }, now);
  assert(otherTouch.entries['other@example.com'].id !== firstSelf.id,
    'different active members receive different UUID-based IDs');

  var state = {
    entries: {
      'active@example.com': makeEntry(
        'presence-active',
        'active@example.com',
        'Active Member',
        'https://lh3.googleusercontent.com/active.jpg',
        now - 30000
      ),
      'self@example.com': makeEntry(
        'presence-self',
        'self@example.com',
        'Self Member',
        'javascript:alert(1)',
        now - 5000
      ),
      'boundary@example.com': makeEntry(
        'presence-boundary',
        'boundary@example.com',
        'Boundary Member',
        '',
        now - STARS_PRESENCE_ACTIVE_WINDOW_MS_
      ),
      'stale@example.com': makeEntry(
        'presence-stale',
        'stale@example.com',
        'Stale Member',
        '',
        now - STARS_PRESENCE_ACTIVE_WINDOW_MS_ - 1
      )
    }
  };

  var pruned = PresenceRepo_pruneState_(state, now, STARS_PRESENCE_ACTIVE_WINDOW_MS_);
  assert(Object.keys(pruned.entries).length === 3, 'stale entries expire from the active state');
  assert(!pruned.entries['stale@example.com'], 'the expired member is removed');
  assert(!!pruned.entries['boundary@example.com'], 'an entry exactly at the TTL boundary remains active');
  assert(PresenceRepo_normalizeEmail_(' Member@Example.com ') === 'member@example.com', 'emails are normalized');
  assert(PresenceRepo_normalizeEmail_('not-an-email') === '', 'invalid emails are rejected');
  assert(STARS_PRESENCE_ACTIVE_WINDOW_MS_ === 180000, 'presence expires after three minutes');
  assert(STARS_PRESENCE_HEARTBEAT_MS_ === 120000, 'the server recommends a two-minute heartbeat');
  assert(StarsPresence_safePicture_('https://lh3.googleusercontent.com/photo.jpg') !== '', 'trusted profile photos are allowed');
  assert(StarsPresence_safePicture_('https://example.com/tracker.gif') === '', 'untrusted remote photos are rejected');
  assert(StarsPresence_safePicture_('data:image/png;base64,abc') === '', 'embedded images are not shared in presence');

  var currentAvatarWeekKey = StarsPresence_currentAvatarWeekKey_();
  assert(/^\d{4}-\d{2}-\d{2}$/.test(currentAvatarWeekKey), 'avatar cache records are scoped to the active week');
  var preset = ProfileAvatar_presets_(1)[0];
  var presetEmail = 'avatar.preset@example.com';
  var presetCacheKey = StarsPresence_avatarCacheKey_(presetEmail);
  assert(presetCacheKey.indexOf(presetEmail) === -1, 'avatar cache keys hash rather than expose member emails');
  assert(StarsPresence_cacheProfileAvatarForEmail_(presetEmail, {
    type: 'preset',
    presetKey: preset.key,
    rank: 1,
    imageUrl: 'javascript:ignored'
  }, currentAvatarWeekKey) === true, 'an authoritative preset is cached');
  assert(StarsPresence_cacheActiveAvatarSet_([
    { email: presetEmail, rank: 1 }
  ], currentAvatarWeekKey, true) === true, 'the current top-three membership is cached separately');
  var activeAvatarSetRaw = cache.get(StarsPresence_activeAvatarSetCacheKey_(currentAvatarWeekKey));
  assert(activeAvatarSetRaw.indexOf(presetEmail) === -1,
    'the active avatar set stores hashes instead of member emails');
  var activeAvatarSet = JSON.parse(activeAvatarSetRaw);
  assert(activeAvatarSet.resolved === true &&
    activeAvatarSet.memberHashes[0] === StarsPresence_avatarEmailHash_(presetEmail),
    'a fully populated active avatar set is marked resolved');
  var cachedPreset = StarsPresence_cachedProfileAvatars_([presetEmail]);
  assert(cachedPreset[presetEmail] === preset.imageUrl,
    'cached presets are reconstructed from trusted server metadata');
  var avatarPutCount = Array.isArray(cache.puts) ? cache.puts.length : 0;
  assert(StarsPresence_refreshProfileAvatarCacheForEmail_(presetEmail) === true,
    'a valid authoritative avatar cache record is refreshed without profile reads');
  assert(cache.get(presetCacheKey) != null, 'a refreshed valid avatar remains cached');
  if (Array.isArray(cache.puts)) {
    var refreshedPut = cache.puts[cache.puts.length - 1];
    assert(cache.puts.length === avatarPutCount + 1 &&
      refreshedPut.key === presetCacheKey &&
      refreshedPut.expirationInSeconds === STARS_PRESENCE_AVATAR_CACHE_TTL_SECONDS_,
    'avatar refresh renews the separate cache record for ten minutes');
  }

  var uploadImage = 'data:image/png;base64,QUJDRA==';
  var uploadEmails = [];
  for (var uploadIndex = 0; uploadIndex < STARS_PRESENCE_MAX_CUSTOM_AVATARS_ + 1; uploadIndex++) {
    var uploadEmail = 'avatar.upload' + uploadIndex + '@example.com';
    uploadEmails.push(uploadEmail);
    assert(StarsPresence_cacheProfileAvatarForEmail_(uploadEmail, {
      type: 'upload',
      imageUrl: uploadImage,
      rank: uploadIndex + 1
    }, currentAvatarWeekKey) === true, 'an authoritative upload is cached separately');
  }
  StarsPresence_cacheActiveAvatarSet_(uploadEmails.map(function (email, index) {
    return { email: email, rank: index + 1 };
  }), currentAvatarWeekKey, true);
  var cachedUploads = StarsPresence_cachedProfileAvatars_(uploadEmails);
  assert(Object.keys(cachedUploads).length === STARS_PRESENCE_MAX_CUSTOM_AVATARS_,
    'no more than three large upload avatars are returned');

  var unsafeAvatarEmail = 'avatar.unsafe@example.com';
  StarsPresence_cacheActiveAvatarSet_([
    { email: unsafeAvatarEmail, rank: 1 }
  ], currentAvatarWeekKey, true);
  cache.put(StarsPresence_avatarCacheKey_(unsafeAvatarEmail), JSON.stringify({
    version: 1,
    type: 'upload',
    imageUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
    activeWeekKey: currentAvatarWeekKey
  }), STARS_PRESENCE_AVATAR_CACHE_TTL_SECONDS_);
  assert(StarsPresence_refreshProfileAvatarCacheForEmail_(unsafeAvatarEmail) === false,
    'an unsafe cached avatar is not refreshed');
  assert(cache.get(StarsPresence_avatarCacheKey_(unsafeAvatarEmail)) == null,
    'an invalid avatar record is removed from cache');

  cache.put(StarsPresence_avatarCacheKey_(unsafeAvatarEmail), JSON.stringify({
    version: 1,
    type: 'upload',
    imageUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
    activeWeekKey: currentAvatarWeekKey
  }), STARS_PRESENCE_AVATAR_CACHE_TTL_SECONDS_);

  var fallbackState = { entries: {} };
  fallbackState.entries[unsafeAvatarEmail] = makeEntry(
    'presence-avatar-fallback',
    unsafeAvatarEmail,
    'Fallback Member',
    'https://lh3.googleusercontent.com/fallback.jpg',
    now
  );
  assert(StarsPresence_toClient_(fallbackState, 'self@example.com', now)[0].picture ===
    'https://lh3.googleusercontent.com/fallback.jpg',
    'an invalid cached DEO avatar falls back to the trusted account photo');

  StarsPresence_cacheProfileAvatarForEmail_(presetEmail, {
    type: 'preset',
    presetKey: preset.key,
    rank: 1
  }, currentAvatarWeekKey);
  StarsPresence_cacheActiveAvatarSet_([
    { email: presetEmail, rank: 1 }
  ], currentAvatarWeekKey, true);
  assert(StarsPresence_clearProfileAvatarForEmail_(presetEmail) === true,
    'an authoritative reset clears the separate avatar cache entry');
  assert(!StarsPresence_cachedProfileAvatars_([presetEmail])[presetEmail],
    'cleared DEO avatars no longer override presence pictures');

  var users = StarsPresence_toClient_(state, 'self@example.com', now);
  assert(users.length === 3, 'only active users reach the client');
  assert(users[0].isSelf === true && users[0].name === 'Self Member', 'the viewer is listed first');
  assert(users[0].id === 'presence-self', 'the client receives the cached opaque ID');
  assert(users[0].picture === '', 'unsafe profile photos are removed');
  assert(!Object.prototype.hasOwnProperty.call(users[0], 'email'), 'presence payloads omit email addresses');
  assert(!Object.prototype.hasOwnProperty.call(users[0], 'lastSeenSeconds'), 'presence users omit activity timing');

  var payload = StarsPresence_payload_(state, 'self@example.com', now);
  assert(!Object.prototype.hasOwnProperty.call(payload, 'serverTime'), 'presence payloads omit exact server time');
  assert(payload.truncated === false, 'an uncapped payload is marked complete');
  assert(payload.heartbeatAfterMs === 120000 && payload.expiresAfterMs === 180000,
    'the payload publishes the hardened heartbeat and expiry intervals');
  assert(Auth_publicFunctionMap_().starsPresenceHeartbeat === true, 'heartbeat is available through authenticated RPC');
  assert(typeof Auth_assertPublicFunction_('starsPresenceHeartbeat') === 'function', 'heartbeat resolves to an authenticated RPC function');

  var crowded = { entries: {} };
  for (var i = 0; i < STARS_PRESENCE_MAX_USERS_ + 3; i++) {
    crowded.entries['member' + i + '@example.com'] = makeEntry(
      'presence-member-' + i,
      'member' + i + '@example.com',
      'Member ' + i,
      '',
      now - i
    );
  }
  var capped = PresenceRepo_pruneState_(crowded, now, STARS_PRESENCE_ACTIVE_WINDOW_MS_);
  assert(Object.keys(capped.entries).length === STARS_PRESENCE_MAX_USERS_, 'presence state is capped to a safe cache size');
  assert(!!capped.entries['member0@example.com'], 'the most recently active members survive capacity pruning');
  assert(capped.truncated === true, 'capacity pruning marks the state as truncated');
  assert(StarsPresence_payload_(capped, 'member0@example.com', now).truncated === true,
    'truncation is carried into the public payload');

  assert(PresenceRepo_utf8ByteLength_('\ud83d\ude00') === 4, 'cache sizing counts UTF-8 bytes instead of UTF-16 units');
  var oversized = { entries: {} };
  for (var j = 0; j < STARS_PRESENCE_MAX_USERS_; j++) {
    var localPart = 'member-' + j + '-' + new Array(218).join('x');
    var oversizedEmail = localPart + '@example.com';
    oversized.entries[oversizedEmail] = makeEntry(
      'presence-large-' + j,
      oversizedEmail,
      new Array(51).join('\ud83d\ude00'),
      'https://lh3.googleusercontent.com/' + new Array(470).join('a'),
      now - j
    );
  }
  var fitted = PresenceRepo_fitForCache_(oversized);
  assert(PresenceRepo_utf8ByteLength_(fitted.serialized) <= STARS_PRESENCE_CACHE_MAX_BYTES_,
    'cache fitting stays below the UTF-8 byte budget');
  assert(fitted.state.truncated === true, 'byte-driven entry thinning is reported as truncation');
  assert(Object.keys(fitted.state.entries).every(function (email) {
    return fitted.state.entries[email].picture === '';
  }), 'pictures are stripped before active entries are thinned');

  Auth_clearRequestUser_();
  __VIEWER_CACHE = null;
  var unauthenticatedRejected = false;
  try {
    starsPresenceHeartbeat();
  } catch (err) {
    unauthenticatedRejected = /Authentication required/i.test(String(err && err.message || err));
  }
  assert(unauthenticatedRejected, 'direct unauthenticated heartbeat invocation is rejected');

  return { ok: true, passed: passed };
}

function test_presenceAvatarActiveSetRules() {
  var passed = 0;
  var assert = function (condition, message) {
    if (!condition) throw new Error('Presence avatar active-set test failed: ' + message);
    passed++;
  };
  var cache = CacheService.getScriptCache();
  var lock = LockService.getScriptLock();
  if (typeof cache.__reset === 'function') cache.__reset();
  if (typeof lock.__reset === 'function') lock.__reset();

  var weekKey = StarsPresence_currentAvatarWeekKey_();
  var topUsers = [
    { email: 'active.avatar.one@example.com', rank: 1 },
    { email: 'active.avatar.none@example.com', rank: 2 },
    { email: 'active.avatar.three@example.com', rank: 3 }
  ];
  var outsiderEmail = 'former.avatar@example.com';
  var preset = ProfileAvatar_presets_(1)[0];
  var uploadImage = 'data:image/png;base64,QUJDRA==';
  var originalRefresh = ProfileAvatar_refreshPresenceAvatarCache_;
  var rebuildCalls = 0;

  try {
    ProfileAvatar_refreshPresenceAvatarCache_ = function () {
      rebuildCalls++;
      var imageMap = {};
      imageMap[topUsers[0].email] = {
        type: 'preset',
        presetKey: preset.key,
        rank: 1,
        imageUrl: preset.imageUrl
      };
      imageMap[topUsers[2].email] = {
        type: 'upload',
        rank: 3,
        imageUrl: uploadImage
      };
      StarsPresence_cacheActiveProfileImages_(topUsers, imageMap, weekKey);
      return true;
    };

    assert(StarsPresence_cacheActiveAvatarSet_(
      topUsers.concat([{ email: outsiderEmail, rank: 4 }]),
      weekKey,
      false
    ) === true, 'profile state can publish an unresolved current-week membership set');
    var activeKey = StarsPresence_activeAvatarSetCacheKey_(weekKey);
    var unresolvedRaw = cache.get(activeKey);
    var unresolved = JSON.parse(unresolvedRaw);
    assert(unresolved.resolved === false && unresolved.memberHashes.length === 3,
      'membership is capped at the authoritative top three until images are resolved');
    assert(unresolvedRaw.indexOf(topUsers[0].email) === -1 &&
      unresolvedRaw.indexOf(outsiderEmail) === -1,
      'the active-set cache does not disclose email addresses');

    var getAllBefore = Number(cache.getAllCalls || 0);
    var first = StarsPresence_cachedProfileAvatars_(topUsers.map(function (item) {
      return item.email;
    }).concat([outsiderEmail]));
    assert(rebuildCalls === 1,
      'the batch reader performs one authoritative rebuild for an unresolved cache generation');
    assert(first[topUsers[0].email] === preset.imageUrl &&
      first[topUsers[2].email] === uploadImage &&
      !first[topUsers[1].email] &&
      !first[outsiderEmail],
      'the batch reader returns only valid images for active top-three members');
    if (Object.prototype.hasOwnProperty.call(cache, 'getAllCalls')) {
      assert(cache.getAllCalls === getAllBefore + 1,
        'active avatar records are fetched with one batched cache read');
      var firstKeys = cache.getAllRequests[cache.getAllRequests.length - 1] || [];
      assert(firstKeys.length === 3 &&
        firstKeys.indexOf(StarsPresence_avatarCacheKey_(outsiderEmail)) === -1,
        'the batched cache read excludes nonmembers before lookup');
    }

    var second = StarsPresence_cachedProfileAvatars_([topUsers[1].email]);
    assert(!second[topUsers[1].email] && rebuildCalls === 1,
      'a resolved no-avatar member does not cause repeated profile-sheet scans');
    var resolved = JSON.parse(cache.get(activeKey));
    assert(resolved.resolved === true,
      'the full authoritative rebuild closes the active-set generation');
    if (Array.isArray(cache.puts)) {
      var putsBeforeMembershipRefresh = cache.puts.length;
      StarsPresence_cacheActiveAvatarSet_(topUsers, weekKey, false);
      assert(cache.puts.length === putsBeforeMembershipRefresh,
        'a membership-only refresh does not extend a resolved marker beyond its image records');
    }
    if (typeof lock.__reset === 'function') {
      assert(lock.acquisitions === 1 && lock.releases === 1 && lock.held === false,
        'the cold authoritative rebuild is serialized by the script lock');
    }

    StarsPresence_cacheProfileAvatarForEmail_(outsiderEmail, {
      type: 'preset',
      presetKey: preset.key,
      rank: 1
    }, weekKey);
    var outsiderKey = StarsPresence_avatarCacheKey_(outsiderEmail);
    var outsiderGetAllBefore = Number(cache.getAllCalls || 0);
    assert(!StarsPresence_cachedProfileAvatars_([outsiderEmail])[outsiderEmail],
      'a cached avatar cannot be read after its owner falls outside the active set');
    if (Object.prototype.hasOwnProperty.call(cache, 'getAllCalls')) {
      assert(cache.getAllCalls === outsiderGetAllBefore,
        'nonmembers are rejected before the batched cache lookup');
    }
    assert(StarsPresence_refreshProfileAvatarCacheForEmail_(outsiderEmail) === false &&
      cache.get(outsiderKey) == null,
      'heartbeat refresh removes a cached record for a nonmember');
    assert(StarsPresence_refreshProfileAvatarCacheForEmail_(topUsers[0].email) === true,
      'heartbeat refresh keeps a valid active-member record without sheet reads');

    StarsPresence_cacheActiveAvatarSet_([
      { email: outsiderEmail, rank: 1 }
    ], weekKey, false);
    var changedSet = StarsPresence_readActiveAvatarSet_();
    assert(changedSet && changedSet.resolved === false &&
      StarsPresence_isActiveAvatarMember_(outsiderEmail, changedSet),
      'a changed top-three membership invalidates the resolved generation');
    assert(cache.get(StarsPresence_avatarCacheKey_(topUsers[0].email)) == null,
      'records for members removed from the active set are cleared immediately');
    assert(StarsPresence_invalidateActiveAvatarSet_() === true && cache.get(activeKey) == null,
      'ledger mutations invalidate cached weekly avatar eligibility immediately');

    cache.put(activeKey, JSON.stringify({
      version: 1,
      activeWeekKey: '2000-01-01',
      memberHashes: [StarsPresence_avatarEmailHash_(outsiderEmail)],
      resolved: true
    }), STARS_PRESENCE_AVATAR_CACHE_TTL_SECONDS_);
    ProfileAvatar_refreshPresenceAvatarCache_ = function () {
      rebuildCalls++;
      return false;
    };
    assert(Object.keys(StarsPresence_cachedProfileAvatars_([outsiderEmail])).length === 0,
      'a missing or week-mismatched authoritative set fails closed when rebuild cannot resolve it');
  } finally {
    ProfileAvatar_refreshPresenceAvatarCache_ = originalRefresh;
  }

  return { ok: true, passed: passed };
}

function test_claimRequirementsAndEarningInsights() {
  var passed = 0;
  var assert = function (condition, message) {
    if (!condition) throw new Error('Claim insight test failed: ' + message);
    passed++;
  };

  assert(
    Stars_normalizeRequiredClaimReference_('abc-123') === 'ABC-123',
    'claim reference is normalized'
  );
  assert(
    Stars_normalizeClaimReference_('DAILY', '2026-08-05') === '2026-08-05',
    'daily system claims preserve their date reference'
  );
  assert(
    Stars_normalizeClaimProofUrl_('TRAINING', 'https://example.com/proof') === 'https://example.com/proof',
    'claim proof URL is normalized'
  );

  var missingReferenceRejected = false;
  try {
    Stars_normalizeRequiredClaimReference_('not-a-request-key');
  } catch (err) {
    missingReferenceRejected = /required/i.test(String(err && err.message || err));
  }
  assert(missingReferenceRejected, 'invalid claim reference is rejected');

  var missingProofRejected = false;
  try {
    Stars_normalizeClaimProofUrl_('TRAINING', 'not-a-url');
  } catch (err) {
    missingProofRejected = /proof link is required/i.test(String(err && err.message || err));
  }
  assert(missingProofRejected, 'invalid claim proof is rejected');

  var missingReferenceResponse = api_submitClaim_secure({
    activityCode: 'TRAINING',
    proofURL: 'https://example.com/proof'
  });
  assert(
    missingReferenceResponse &&
      missingReferenceResponse.ok === false &&
      /reference is required/i.test(String(missingReferenceResponse.error && missingReferenceResponse.error.message || '')),
    'secure claim API rejects a missing reference before writing'
  );

  var insights = Stars_profileEarningInsights_([
    {
      activityCode: 'TRAINING',
      activityLabel: 'Training',
      subtype: 'Quick claim - Training',
      reference: 'REQ-101',
      stars: 10,
      status: 'Approved',
      approvedAt: '2026-07-20T09:00:00Z'
    },
    {
      activityCode: 'TRAINING',
      activityLabel: 'Training',
      subtype: 'Quick claim - Training',
      reference: 'REQ-102',
      stars: 5,
      status: 'Rejected',
      timestamp: '2026-07-18T09:00:00Z'
    },
    {
      activityCode: 'EVENT',
      activityLabel: 'Event',
      subtype: 'Quick claim - Event',
      reference: 'REQ-103',
      stars: 8,
      status: 'Pending',
      timestamp: '2026-08-01T09:00:00Z'
    },
    {
      activityCode: 'EVENT',
      activityLabel: 'Event',
      subtype: 'Quick claim - Event',
      reference: 'REQ-104',
      stars: 4,
      status: 'Submitted',
      timestamp: '2026-08-02T09:00:00Z'
    },
    {
      activityCode: 'EVENT',
      activityLabel: 'Event',
      subtype: 'Quick claim - Event',
      reference: 'REQ-105',
      stars: 20,
      status: 'Approved',
      approvedAt: '2026-06-20T09:00:00Z'
    },
    {
      activityCode: 'DAILY_CHECKIN',
      activityLabel: 'Daily Check-In',
      stars: 1,
      status: 'Approved',
      timestamp: '2026-08-03T09:00:00Z'
    },
    {
      activityCode: 'REDEEM',
      activityLabel: 'Token Claim',
      stars: -10,
      status: 'Approved',
      timestamp: '2026-08-03T09:00:00Z'
    }
  ], new Date('2026-08-05T12:00:00Z'));

  assert(insights.totalClaims === 5, 'daily and redemption entries are excluded');
  assert(insights.approvedClaims === 2, 'approved claims are counted');
  assert(insights.rejectedClaims === 1, 'rejected claims are counted');
  assert(insights.pendingClaims === 2, 'pending and submitted claims are combined');
  assert(insights.decidedClaims === 3, 'only final decisions form the approval denominator');
  assert(insights.approvalRate === 66.7, 'approval rate is rounded to one decimal');
  assert(insights.pendingStars === 12, 'pending stars are summed');
  assert(insights.averageApprovedStars === 15, 'average approved stars is calculated');
  assert(insights.approvedStarsLast30Days === 10, 'recent approved stars use the latest 30 days');
  assert(insights.approvedStarsPrevious30Days === 20, 'previous approved stars use days 31 through 60');

  return { ok: true, passed: passed };
}

function test_leaderboardTieBreakByReachedTime() {
  var passed = 0;
  var assert = function (condition, message) {
    if (!condition) throw new Error('Leaderboard tie-break test failed: ' + message);
    passed++;
  };

  var entries = _leaderboardApprovedEntries_([
    {
      status: 'Approved',
      userEmail: 'alpha@example.com',
      userName: 'Alpha Member',
      activityCode: 'CLAIM',
      stars: 30,
      timestamp: '2026-07-01T08:00:00Z',
      approvedAt: '2026-08-02T08:00:00Z'
    },
    {
      status: 'Approved',
      userEmail: 'zulu@example.com',
      userName: 'Zulu Member',
      activityCode: 'CLAIM',
      stars: 10,
      timestamp: '2026-07-20T08:00:00Z',
      approvedAt: '2026-08-01T09:00:00Z'
    },
    {
      status: 'Approved',
      userEmail: 'zulu@example.com',
      userName: 'Zulu Member',
      activityCode: 'CLAIM',
      stars: 20,
      timestamp: '2026-07-21T08:00:00Z',
      approvedAt: '2026-08-01T10:00:00Z'
    },
    {
      status: 'Approved',
      userEmail: 'leader@example.com',
      userName: 'Leader Member',
      activityCode: 'CLAIM',
      stars: 40,
      timestamp: '2026-08-03T08:00:00Z'
    },
    {
      status: 'Approved',
      userEmail: 'unknown@example.com',
      userName: 'Unknown Date',
      activityCode: 'CLAIM',
      stars: 30
    }
  ]);

  var board = _leaderboardBoardFromEntries_(entries);
  assert(board[0].email === 'leader@example.com', 'higher star totals remain the primary ranking rule');
  assert(board[1].email === 'zulu@example.com', 'the first member to reach a tied total ranks higher');
  assert(board[2].email === 'alpha@example.com', 'approval time takes precedence over submission time');
  assert(board[3].email === 'unknown@example.com', 'missing timestamps sort after known reach times');
  assert(
    new Date(board[1].scoreReachedAt).toISOString() === '2026-08-01T10:00:00.000Z',
    'the final earning timestamp records when the tied score was reached'
  );
  assert(board.map(function (member) { return member.rank; }).join(',') === '1,2,3,4', 'ranks remain sequential');

  return { ok: true, passed: passed };
}

function test_gameRelayRules() {
  var passed = 0;
  var assert = function (condition, message) {
    if (!condition) throw new Error('Game relay test failed: ' + message);
    passed++;
  };

  var missionA = StarsGame_missionForDate_('2026-08-03', '2026-08-07', true);
  var missionB = StarsGame_missionForDate_('2026-08-03', '2026-08-07', true);
  assert(JSON.stringify(missionA) === JSON.stringify(missionB), 'weekly missions are deterministic');
  assert(missionA.fragments.length === 4 && missionA.correctCode.length === 4, 'a mission contains four signal fragments');
  assert(missionA.finale === true && missionA.title === 'Final Transmission', 'Friday uses the finale presentation');
  assert(missionA.version === 1 && missionA.category.code === 'NUMBER', 'the active migration week keeps its original number puzzles');

  missionA.fragments.forEach(function (fragment) {
    var optionKeys = fragment.options.map(function (option) { return option.key; });
    var optionValues = fragment.options.map(function (option) { return option.value; });
    assert(new Set(optionValues).size === 4, fragment.label + ' has four unique choices');
    assert(optionKeys.indexOf(fragment.correctOption) >= 0, fragment.label + ' includes its validated answer');
  });

  var categoryWeek = '2026-08-10';
  var mondayMission = StarsGame_missionForDate_(categoryWeek, '2026-08-10', false);
  var tuesdayMission = StarsGame_missionForDate_(categoryWeek, '2026-08-11', false);
  var wednesdayMission = StarsGame_missionForDate_(categoryWeek, '2026-08-12', false);
  var thursdayMission = StarsGame_missionForDate_(categoryWeek, '2026-08-13', false);
  var fridayMission = StarsGame_missionForDate_(categoryWeek, '2026-08-14', true);
  assert(mondayMission.category.code === 'NUMBER' && mondayMission.version === 2, 'Monday rotates to Number Patterns');
  assert(tuesdayMission.category.code === 'WORD', 'Tuesday rotates to Word Connections');
  assert(wednesdayMission.category.code === 'LOGIC', 'Wednesday rotates to Logic and Ordering');
  assert(thursdayMission.category.code === 'CIPHER', 'Thursday rotates to Ciphers');
  assert(fridayMission.category.code === 'MIXED' && fridayMission.finale === true, 'Friday is the mixed finale');
  assert(
    fridayMission.fragments.map(function (fragment) { return fragment.category.code; }).sort().join(',') === 'CIPHER,LOGIC,NUMBER,WORD',
    'the mixed finale contains one fragment from every weekday category'
  );
  var shortenedWeekFinale = StarsGame_missionForDate_(categoryWeek, '2026-08-13', true);
  assert(
    shortenedWeekFinale.category.code === 'MIXED' &&
      shortenedWeekFinale.fragments.map(function (fragment) { return fragment.category.code; }).sort().join(',') === 'CIPHER,LOGIC,NUMBER,WORD',
    'a shortened week moves the mixed finale to its last playable day'
  );
  assert(
    JSON.stringify(fridayMission) === JSON.stringify(StarsGame_missionForDate_(categoryWeek, '2026-08-14', true)),
    'category missions remain deterministic'
  );

  [mondayMission, tuesdayMission, wednesdayMission, thursdayMission, fridayMission].forEach(function (mission) {
    mission.fragments.forEach(function (fragment) {
      var optionKeys = fragment.options.map(function (option) { return option.key; });
      var optionValues = fragment.options.map(function (option) { return option.value; });
      assert(new Set(optionValues).size === 4, mission.category.label + ' choices remain unique');
      assert(optionKeys.indexOf(fragment.correctOption) >= 0, mission.category.label + ' keeps a server-validated answer');
    });
  });

  var publicFragment = StarsGame_publicFragment_(fridayMission.fragments[0]);
  assert(!Object.prototype.hasOwnProperty.call(publicFragment, 'correctOption'), 'public puzzle data does not expose the answer key');
  assert(!!publicFragment.category.code && !!publicFragment.display.kind, 'public puzzle data includes category-aware presentation metadata');

  var twoMemberCoverage = [];
  for (var memberIndex = 0; memberIndex < 2; memberIndex++) {
    twoMemberCoverage = twoMemberCoverage.concat(
      StarsGame_fragmentIndexesForMember_(memberIndex, 2, 4)
    );
  }
  assert(Array.from(new Set(twoMemberCoverage)).sort().join(',') === '0,1,2,3', 'small groups cover every fragment');

  var largeGroupCoverage = [];
  for (var largeIndex = 0; largeIndex < 7; largeIndex++) {
    largeGroupCoverage = largeGroupCoverage.concat(
      StarsGame_fragmentIndexesForMember_(largeIndex, 7, 4)
    );
  }
  assert(Array.from(new Set(largeGroupCoverage)).sort().join(',') === '0,1,2,3', 'large groups cover every fragment with redundancy');

  var correctSessions = missionA.fragments.map(function (fragment, index) {
    var answers = {};
    answers[index] = fragment.correctOption;
    return {
      userEmail: 'member' + index + '@example.com',
      userName: 'Member ' + index,
      status: 'Submitted',
      submittedAt: '2026-08-07T' + String(8 + index).padStart(2, '0') + ':00:00Z',
      answers: answers
    };
  });
  var outcome = StarsGame_dailyOutcome_(correctSessions, missionA, 4);
  assert(outcome.correct === true && outcome.teamCode === missionA.correctCode, 'combined correct fragments complete the group code');
  assert(outcome.missionPoints === 30 && outcome.participationRate === 100, 'a fully correct and fully participating group earns 30 mission points');
  assert(new Date(outcome.completedAt).toISOString() === '2026-08-07T11:00:00.000Z', 'completion time records when all four fragments arrived');
  assert(new Date(outcome.correctCompletedAt).toISOString() === '2026-08-07T11:00:00.000Z', 'winner timing records when the correct consensus was first reached');

  var mixedSessions = fridayMission.fragments.map(function (fragment, index) {
    var answers = {};
    answers[index] = fragment.correctOption;
    return {
      userEmail: 'mixed' + index + '@example.com',
      userName: 'Mixed ' + index,
      status: 'Submitted',
      submittedAt: '2026-08-14T' + String(8 + index).padStart(2, '0') + ':00:00Z',
      answers: answers
    };
  });
  var mixedOutcome = StarsGame_dailyOutcome_(mixedSessions, fridayMission, 4);
  assert(mixedOutcome.correct === true && mixedOutcome.missionPoints === 30, 'mixed-category answers retain automatic 30 MP scoring');

  var eligibilitySessions = [
    { userEmail: 'eligible@example.com', userName: 'Eligible Member', gameDate: '2026-08-03', status: 'Submitted', submittedAt: '2026-08-03T08:00:00Z' },
    { userEmail: 'eligible@example.com', userName: 'Eligible Member', gameDate: '2026-08-05', status: 'Submitted', submittedAt: '2026-08-05T08:00:00Z' },
    { userEmail: 'eligible@example.com', userName: 'Eligible Member', gameDate: '2026-08-07', status: 'Submitted', submittedAt: '2026-08-07T08:00:00Z' },
    { userEmail: 'short@example.com', userName: 'Short Member', gameDate: '2026-08-03', status: 'Submitted', submittedAt: '2026-08-03T08:00:00Z' },
    { userEmail: 'short@example.com', userName: 'Short Member', gameDate: '2026-08-07', status: 'Submitted', submittedAt: '2026-08-07T08:00:00Z' },
    { userEmail: 'no-final@example.com', userName: 'No Final', gameDate: '2026-08-03', status: 'Submitted', submittedAt: '2026-08-03T08:00:00Z' },
    { userEmail: 'no-final@example.com', userName: 'No Final', gameDate: '2026-08-04', status: 'Submitted', submittedAt: '2026-08-04T08:00:00Z' },
    { userEmail: 'no-final@example.com', userName: 'No Final', gameDate: '2026-08-05', status: 'Submitted', submittedAt: '2026-08-05T08:00:00Z' }
  ];
  var eligible = StarsGame_eligibleParticipants_(eligibilitySessions, '2026-08-07', 3);
  assert(eligible.length === 1 && eligible[0].email === 'eligible@example.com', 'reward eligibility requires three days including the finale');

  var rankedCandidates = StarsGame_rankWinnerCandidates_([
    { groupId: 'late-high', missionPoints: 95, finalOutcome: { correct: true, completedAt: '2026-08-07T12:00:00Z' } },
    { groupId: 'early-tie', missionPoints: 90, finalOutcome: { correct: true, completedAt: '2026-08-07T10:00:00Z' } },
    { groupId: 'late-tie', missionPoints: 90, finalOutcome: { correct: true, completedAt: '2026-08-07T11:00:00Z' } },
    { groupId: 'incorrect', missionPoints: 120, finalOutcome: { correct: false, completedAt: '2026-08-07T09:00:00Z' } }
  ]);
  assert(rankedCandidates.map(function (candidate) { return candidate.groupId; }).join(',') === 'late-high,early-tie,late-tie', 'Mission Points rank correct groups before completion time');
  assert(rankedCandidates.length === 3, 'incorrect finale codes are excluded from winner selection');

  return { ok: true, passed: passed };
}

function test_gameRelayWeeklySchedule() {
  var passed = 0;
  var assert = function (condition, message) {
    if (!condition) throw new Error('Relay schedule test failed: ' + message);
    passed++;
  };
  var originalCalendar = StarsGame_calendarDay_;
  var overrides = {};
  StarsGame_calendarDay_ = function (date) { return Stars_resolveCalendarDateWithMap_(date, overrides); };
  try {
    var week = '2026-12-14';
    var context = StarsGame_contextForWeekKey_(week, new Date('2026-12-14T07:59:59.999+08:00'));
    assert(context.status === 'Upcoming', 'the quest stays closed before Monday 8 AM');
    assert(context.opensAt.toISOString() === '2026-12-14T00:00:00.000Z', 'opening is Monday 8 AM in Manila');
    assert(context.closesAt.toISOString() === '2026-12-18T12:00:00.000Z', 'closing is Friday 8 PM in Manila');
    assert(StarsGame_contextForWeekKey_(week, new Date('2026-12-14T08:00:00+08:00')).status === 'Active',
      'the exact opening instant accepts play');
    assert(StarsGame_contextForWeekKey_(week, new Date('2026-12-15T02:00:00+08:00')).status === 'Active',
      'the schedule is a weekly window, not a daily 8 AM restriction');
    assert(StarsGame_contextForWeekKey_(week, new Date('2026-12-18T19:59:59.999+08:00')).status === 'Active',
      'play remains open immediately before the cutoff');
    assert(StarsGame_contextForWeekKey_(week, new Date('2026-12-18T20:00:00+08:00')).status === 'Closed',
      'the exact Friday 8 PM cutoff is closed');
    assert(StarsGame_contextForWeekKey_(week, new Date('2026-12-19T08:00:00+08:00')).status === 'Closed',
      'the weekend stays closed');
    assert(StarsGame_weekContext_(new Date('2026-12-21T07:59:59+08:00')).status === 'Upcoming',
      'the next week waits for its own Monday opening');
    assert(StarsGame_weekContext_(new Date('2026-12-21T08:00:00+08:00')).status === 'Active',
      'the following quest opens on schedule');

    context = StarsGame_contextForWeekKey_('2026-12-07', new Date('2026-12-11T20:01:00+08:00'));
    assert(context.status === 'Active', 'previous weeks retain their original closing rules');
    assert(context.closesAt.toISOString() === '2026-12-11T15:59:59.999Z', 'historical Friday midnight cutoff is preserved');

    overrides['2026-12-18'] = { type: 'Holiday', dailyLoginRule: 'Paused', name: 'Test holiday' };
    context = StarsGame_contextForWeekKey_(week, new Date('2026-12-17T08:00:00+08:00'));
    assert(context.finalDate === '2026-12-17', 'company holidays still move the finale to the last playable day');
    assert(context.closesAt.toISOString() === '2026-12-18T12:00:00.000Z', 'a calendar pause does not move the fixed weekly cutoff');
  } finally {
    StarsGame_calendarDay_ = originalCalendar;
  }
  return { ok: true, passed: passed };
}

function test_snakeGameRules() {
  var passed = 0;
  var assert = function (condition, message) {
    if (!condition) throw new Error('Snake game test failed: ' + message);
    passed++;
  };

  var initialA = SnakeGame_initialState_('snake-seed');
  var initialB = SnakeGame_initialState_('snake-seed');
  assert(JSON.stringify(initialA) === JSON.stringify(initialB), 'initial boards are deterministic');
  assert(initialA.snake.length === 4 && initialA.direction === 'R', 'runs start with the expected snake');
  assert(
    !initialA.snake.some(function (point) { return point.x === initialA.food.x && point.y === initialA.food.y; }),
    'seeded food never appears on the snake'
  );

  var collision = SnakeGame_replay_('straight-run', 10, []);
  assert(collision.collided === true && collision.step === 10, 'straight movement verifies the right wall collision');

  var turned = SnakeGame_replay_('turned-run', 15, [
    { step: 5, direction: 'U' },
    { step: 10, direction: 'L' }
  ]);
  assert(turned.collided === false && turned.step === 15 && turned.direction === 'L', 'valid turn traces replay without collision');
  assert(turned.minimumDurationMs > 0, 'replay calculates the minimum legal run duration');
  assert(SnakeGame_speedMs_(50) < SnakeGame_speedMs_(0), 'the movement curve accelerates as food is collected');
  assert(SnakeGame_speedMs_(500) === 70, 'the movement curve retains its minimum safe tick');

  var reverseRejected = false;
  try { SnakeGame_replay_('reverse-run', 2, [{ step: 1, direction: 'L' }]); }
  catch (_) { reverseRejected = true; }
  assert(reverseRejected, 'reverse direction traces are rejected');

  var duplicateRejected = false;
  try {
    SnakeGame_replay_('duplicate-run', 3, [
      { step: 2, direction: 'U' },
      { step: 2, direction: 'D' }
    ]);
  } catch (_) { duplicateRejected = true; }
  assert(duplicateRejected, 'duplicate direction changes are rejected');

  var foodSeed = '';
  var foodSteps = 0;
  for (var seedIndex = 0; seedIndex < 10000 && !foodSeed; seedIndex++) {
    var candidateSeed = 'food-seed-' + seedIndex;
    var candidate = SnakeGame_initialState_(candidateSeed);
    if (candidate.food.y === candidate.snake[0].y && candidate.food.x > candidate.snake[0].x) {
      foodSeed = candidateSeed;
      foodSteps = candidate.food.x - candidate.snake[0].x;
    }
  }
  var foodReplay = SnakeGame_replay_(foodSeed, foodSteps, []);
  assert(!!foodSeed && foodReplay.score === 10 && foodReplay.snake.length === 5, 'food collection derives score and length automatically');

  var ranked = SnakeGame_rankPlayers_([
    { userEmail: 'zero@example.com', userName: 'Zero', bestScore: 0, bestAchievedAt: '2026-08-01T08:00:00Z' },
    { userEmail: 'late@example.com', userName: 'Late', bestScore: 120, bestAchievedAt: '2026-08-02T08:00:00Z' },
    { userEmail: 'early@example.com', userName: 'Early', bestScore: 120, bestAchievedAt: '2026-08-01T08:00:00Z' },
    { userEmail: 'high@example.com', userName: 'High', bestScore: 180, bestAchievedAt: '2026-08-03T08:00:00Z' }
  ]);
  assert(ranked.map(function (player) { return player.userEmail; }).join(',') === 'high@example.com,early@example.com,late@example.com', 'highest score ranks first and earlier tied scores win the tie');
  assert(ranked.map(function (player) { return player.rank; }).join(',') === '1,2,3', 'Snake ranks are sequential');
  assert(ranked.every(function (player) { return player.bestScore > 0; }), 'zero-score runs do not enter the Hall of Fame');

  var hallAvatarUrl = 'data:image/png;base64,QUJDRA==';
  var publicLeader = SnakeGame_publicRankedPlayer_(ranked[0], {
    'high@example.com': hallAvatarUrl
  }, {
    'high@example.com': { id: 'alpha', code: 'ALPHA', name: 'Alpha', color: '#2563EB' }
  });
  assert(publicLeader.profileImage && publicLeader.profileImage.imageUrl === hallAvatarUrl,
    'Hall of Fame entries use the shared leaderboard profileImage contract');
  var publicLeaderWithoutAvatar = SnakeGame_publicRankedPlayer_(ranked[0], {}, {
    'high@example.com': null
  });
  assert(publicLeaderWithoutAvatar.profileImage === null,
    'Hall of Fame entries preserve initials fallback when no active avatar exists');

  var twelvePlayers = [];
  for (var index = 0; index < 12; index++) {
    twelvePlayers.push({
      userEmail: 'player' + index + '@example.com',
      userName: 'Player ' + index,
      bestScore: (index + 1) * 10,
      bestAchievedAt: '2026-08-' + String(index + 1).padStart(2, '0') + 'T08:00:00Z'
    });
  }
  assert(SnakeGame_rankPlayers_(twelvePlayers).slice(0, 10).length === 10, 'the public Hall of Fame is limited to ten players');

  return { ok: true, passed: passed };
}

function test_snakeRecordAchievementRules() {
  var passed = 0;
  var assert = function (condition, message) {
    if (!condition) throw new Error('Snake record achievement test failed: ' + message);
    passed++;
  };
  var players = [
    {
      userEmail: 'champion@example.com',
      userName: 'Champion',
      bestScore: 200,
      bestLength: 24,
      bestAchievedAt: '2026-08-08T08:00:00Z'
    },
    {
      userEmail: 'challenger@example.com',
      userName: 'Challenger',
      bestScore: 150,
      bestLength: 19,
      bestAchievedAt: '2026-08-07T08:00:00Z'
    }
  ];
  assert(SnakeGame_globalRecordScore_(players) === 200,
    'the prior global maximum is derived from authoritative player rows');
  assert(SnakeGame_isNewGlobalRecord_(200, players) === false,
    'a tie does not create a record achievement');
  assert(SnakeGame_isNewGlobalRecord_(180, players) === false,
    'a personal-only improvement below the global maximum does not create an achievement');
  assert(SnakeGame_isNewGlobalRecord_(210, players) === true,
    'a score strictly above the global maximum creates a record achievement');

  var backfillA = SnakeGame_backfillAchievement_(players, new Date('2026-08-11T08:00:00Z'), 10);
  var backfillB = SnakeGame_backfillAchievement_(players, new Date('2026-08-11T09:00:00Z'), 11);
  assert(backfillA.achievementId === backfillB.achievementId &&
    backfillA.previousScore === 0 && backfillA.score === 200,
    'legacy champion backfill uses a deterministic ID and an explicit unknown prior baseline');

  var backfillReadAchievements = StarsSnake_readAchievements_;
  var backfillWriteAchievement = StarsSnake_writeAchievement_;
  var backfillReadPlayers = StarsSnake_readPlayers_;
  var backfillRows = [];
  var backfillWrites = 0;
  var backfillProps = PropertiesService.getScriptProperties();
  var savedBackfillRevision = backfillProps.getProperty(STARS_SNAKE_RECORD_REVISION_PROPERTY_);
  var savedEmptyMarker = backfillProps.getProperty(STARS_SNAKE_RECORD_EMPTY_BACKFILL_PROPERTY_);
  var backfillLock = LockService.getDocumentLock();
  if (typeof backfillLock.__reset === 'function') backfillLock.__reset();
  try {
    StarsSnake_readAchievements_ = function () { return backfillRows.slice(); };
    StarsSnake_readPlayers_ = function () { return players.slice(); };
    StarsSnake_writeAchievement_ = function (achievement) {
      backfillWrites++;
      var stored = Object.assign({}, achievement, { _rowIndex: 2 });
      backfillRows.push(stored);
      return 2;
    };
    var ensuredBackfill = SnakeGame_ensureRecordHistory_(players, [], new Date('2026-08-11T08:00:00Z'));
    var repeatedBackfill = SnakeGame_ensureRecordHistory_(players, ensuredBackfill, new Date('2026-08-11T09:00:00Z'));
    assert(backfillWrites === 1 && repeatedBackfill[0].achievementId === backfillA.achievementId,
      'cold champion backfill is locked, deterministic, and idempotent');
    if (typeof backfillLock.__reset === 'function') {
      assert(backfillLock.acquisitions === 1 && backfillLock.releases === 1 && backfillLock.held === false,
        'the durable backfill releases its document lock');
    }
  } finally {
    StarsSnake_readAchievements_ = backfillReadAchievements;
    StarsSnake_writeAchievement_ = backfillWriteAchievement;
    StarsSnake_readPlayers_ = backfillReadPlayers;
    if (savedBackfillRevision == null) backfillProps.deleteProperty(STARS_SNAKE_RECORD_REVISION_PROPERTY_);
    else backfillProps.setProperty(STARS_SNAKE_RECORD_REVISION_PROPERTY_, savedBackfillRevision);
    if (savedEmptyMarker == null) backfillProps.deleteProperty(STARS_SNAKE_RECORD_EMPTY_BACKFILL_PROPERTY_);
    else backfillProps.setProperty(STARS_SNAKE_RECORD_EMPTY_BACKFILL_PROPERTY_, savedEmptyMarker);
  }

  var runAchievement = SnakeGame_recordAchievementForRun_({
    runId: '00000000-0000-4000-8000-000000000999',
    userEmail: 'challenger@example.com',
    userName: 'Challenger'
  }, 240, 28, 200, new Date('2026-08-11T10:00:00Z'));
  assert(runAchievement.achievementId === 'snake-record-00000000-0000-4000-8000-000000000999' &&
    runAchievement.previousScore === 200,
    'live record achievements retain their source-run identity and exact prior maximum');

  var viewerEmail = 'heart.viewer@example.com';
  var viewerHash = SnakeGame_memberHash_(viewerEmail);
  assert(/^[a-f0-9]{64}$/.test(viewerHash) && viewerHash.indexOf(viewerEmail) === -1,
    'reaction identity is a one-way hash rather than a stored email address');
  var reactionRows = [
    { achievementId: 'record-a', memberHash: viewerHash, hearted: true, revision: 20, _rowIndex: 2 },
    { achievementId: 'record-a', memberHash: viewerHash, hearted: false, revision: 22, _rowIndex: 2 },
    { achievementId: 'record-a', memberHash: SnakeGame_memberHash_('other@example.com'), hearted: true, revision: 21, _rowIndex: 3 }
  ];
  var reactionStats = SnakeGame_reactionStats_(reactionRows, ['record-a'], viewerHash)['record-a'];
  assert(reactionStats.heartCount === 1 && reactionStats.viewerHearted === false,
    'reaction aggregation deduplicates each member and honors the latest desired state');

  var achievementRows = [
    { achievementId: 'record-a', userEmail: 'a@example.com', userName: 'A', score: 100, length: 14, previousScore: 0, unlockedAt: '2026-08-01T08:00:00Z', revision: 30 },
    { achievementId: 'record-b', userEmail: 'b@example.com', userName: 'B', score: 200, length: 24, previousScore: 100, unlockedAt: '2026-08-02T08:00:00Z', revision: 31 },
    { achievementId: 'record-c', userEmail: 'c@example.com', userName: 'C', score: 300, length: 34, previousScore: 200, unlockedAt: '2026-08-03T08:00:00Z', revision: 32 },
    { achievementId: 'record-d', userEmail: 'd@example.com', userName: 'D', score: 400, length: 44, previousScore: 300, unlockedAt: '2026-08-04T08:00:00Z', revision: 33 }
  ];
  var feed = SnakeGame_recordFeedData_([
    { userEmail: 'd@example.com', bestScore: 400 }
  ], viewerEmail, achievementRows, [], 40);
  assert(feed.items.map(function (item) { return item.achievementId; }).join(',') ===
    'record-d,record-c,record-b',
    'the public feed selects only the latest three while durable history remains intact');
  assert(feed.items[0].isCurrentRecord === true && feed.items[1].isCurrentRecord === false &&
    feed.revision === 40 && feed.count === 4,
    'feed items identify the current record and carry a monotonic snapshot revision');
  var publicAchievement = SnakeGame_publicRecordAchievement_(feed.items[0], {
    'd@example.com': 'data:image/png;base64,QUJDRA=='
  }, {
    'd@example.com': { id: 'delta', code: 'DELTA', name: 'Delta', color: '#2563EB' }
  }, viewerEmail);
  assert(publicAchievement.id === 'record-d' &&
    publicAchievement.profileImage.imageUrl === 'data:image/png;base64,QUJDRA==' &&
    publicAchievement.group.code === 'DELTA',
    'record feed entries reuse the authoritative Snake avatar and group contracts');
  assert(!Object.prototype.hasOwnProperty.call(publicAchievement, 'memberHash') &&
    !Object.prototype.hasOwnProperty.call(publicAchievement, 'revision'),
    'public achievement entries never expose reaction identities or internal row revisions');

  var originalReadAchievements = StarsSnake_readAchievements_;
  var originalReadReactions = StarsSnake_readAchievementReactions_;
  var originalWriteReaction = StarsSnake_writeAchievementReaction_;
  var fakeReactions = [];
  var reactionWrites = 0;
  var props = PropertiesService.getScriptProperties();
  var previousRevision = props.getProperty(STARS_SNAKE_RECORD_REVISION_PROPERTY_);
  var lock = LockService.getDocumentLock();
  var endpointAchievementId = 'snake-record-test-event';
  if (typeof lock.__reset === 'function') lock.__reset();
  try {
    StarsSnake_readAchievements_ = function () {
      return [Object.assign({}, achievementRows[3], { achievementId: endpointAchievementId })];
    };
    StarsSnake_readAchievementReactions_ = function () {
      return fakeReactions.slice();
    };
    StarsSnake_writeAchievementReaction_ = function (reaction, rowIndex) {
      reactionWrites++;
      var stored = Object.assign({}, reaction, { _rowIndex: Number(rowIndex || 2) });
      fakeReactions.push(stored);
      return stored._rowIndex;
    };
    Auth_setRequestUser_({ email: viewerEmail, name: 'Heart Viewer' });

    var heartOn = starsSnakeSetRecordHeart({
      achievementId: endpointAchievementId,
      hearted: true,
      email: 'spoofed@example.com'
    });
    assert(heartOn.hearted === true && heartOn.heartCount === 1 && reactionWrites === 1,
      'the authenticated member can heart one achievement exactly once');
    assert(fakeReactions[0].memberHash === viewerHash &&
      JSON.stringify(fakeReactions[0]).indexOf(viewerEmail) === -1 &&
      JSON.stringify(fakeReactions[0]).indexOf('spoofed@example.com') === -1,
      'the heart mutation derives hashed identity from authentication and ignores payload identity');

    var repeatedHeart = starsSnakeSetRecordHeart({ achievementId: endpointAchievementId, hearted: true });
    assert(repeatedHeart.revision === heartOn.revision && reactionWrites === 1,
      'repeating the same desired state is idempotent and does not advance revision');
    var heartOff = starsSnakeSetRecordHeart({ achievementId: endpointAchievementId, hearted: false });
    assert(heartOff.hearted === false && heartOff.heartCount === 0 &&
      heartOff.revision > heartOn.revision && reactionWrites === 2,
      'unhearting updates the same member state and advances the record revision');

    var unknownRejected = false;
    try {
      starsSnakeSetRecordHeart({ achievementId: 'snake-record-missing-event', hearted: true });
    } catch (err) {
      unknownRejected = /no longer available/i.test(String(err && err.message || err));
    }
    assert(unknownRejected, 'heart mutations reject unknown achievement IDs');

    Auth_clearRequestUser_();
    var unauthenticatedRejected = false;
    try {
      starsSnakeSetRecordHeart({ achievementId: endpointAchievementId, hearted: true });
    } catch (err) {
      unauthenticatedRejected = /Authentication required/i.test(String(err && err.message || err));
    }
    assert(unauthenticatedRejected, 'direct unauthenticated heart mutation is rejected');
    if (typeof lock.__reset === 'function') {
      assert(lock.acquisitions === lock.releases && lock.held === false,
        'every authenticated heart mutation releases the document lock');
    }
  } finally {
    StarsSnake_readAchievements_ = originalReadAchievements;
    StarsSnake_readAchievementReactions_ = originalReadReactions;
    StarsSnake_writeAchievementReaction_ = originalWriteReaction;
    Auth_clearRequestUser_();
    if (previousRevision == null) props.deleteProperty(STARS_SNAKE_RECORD_REVISION_PROPERTY_);
    else props.setProperty(STARS_SNAKE_RECORD_REVISION_PROPERTY_, previousRevision);
  }

  return { ok: true, passed: passed };
}

function test_requestAllMyQueuesFlow() {
  var passed = 0;
  var assert = function (condition, message) {
    if (!condition) throw new Error('My Queues test failed: ' + message);
    passed++;
  };

  var headers = [
    'Key', 'Claim Status', 'Summary', 'Status', 'Updated', 'Project',
    'Issue Type', 'Assignee', 'Reporter', 'ReporterEmail', 'URL', 'Created', 'Priority'
  ];
  var idx = {};
  headers.forEach(function (header, index) {
    idx[String(header).toLowerCase()] = index;
  });

  var snapshot = {
    idx: idx,
    rows: [
      ['REQ-101', false, 'Resolved request', 'Resolved', '2026-08-04T08:00:00Z', 'DEO', 'Task', 'Test User <test.user@example.com>', 'Reporter <reporter@example.com>', 'reporter@example.com', 'https://example.atlassian.net/browse/REQ-101', '2026-08-01', 'Medium'],
      ['REQ-102', false, 'Submitted request', 'Open', '2026-08-05T08:00:00Z', 'DEO', 'Request', 'Other User <other@example.com>', 'Test User <test.user@example.com>', 'test.user@example.com', 'https://example.atlassian.net/browse/REQ-102', '2026-08-02', 'High'],
      ['REQ-103', false, 'Another user request', 'Resolved', '2026-08-06T08:00:00Z', 'DEO', 'Task', 'Test Userette <test.userette@example.com>', 'Other User <other@example.com>', 'other@example.com', 'https://example.atlassian.net/browse/REQ-103', '2026-08-03', 'Low'],
      ['REQ-104', true, 'Already claimed', 'Closed', '2026-08-03T08:00:00Z', 'DEO', 'Task', 'Test User <test.user@example.com>', 'Other User <other@example.com>', 'other@example.com', 'https://example.atlassian.net/browse/REQ-104', '2026-08-01', 'Medium']
    ]
  };
  var viewer = { email: 'test.user@example.com', name: 'Test User' };
  var firstPage = RequestAll_queryForViewerSnapshot_(snapshot, viewer, { page: 1, pageSize: 2 });

  assert(firstPage.source === 'request_all', 'request_all is identified as the source');
  assert(firstPage.total === 3, 'assigned and reported requests are included without name collisions');
  assert(firstPage.items.length === 2, 'server pagination limits the visible page');
  assert(firstPage.items[0].key === 'REQ-102', 'requests are sorted by latest update');
  assert(firstPage.items[0].reportedByMe === true, 'reported requests retain their relationship');
  assert(firstPage.statuses.join(',') === 'Closed,Open,Resolved', 'statuses come from the full user result');
  assert(firstPage.eligibleClaimRefs.length === 1, 'only unclaimed resolved requests are eligible');
  assert(firstPage.eligibleClaimRefs[0].key === 'REQ-101', 'eligible reference uses the authoritative key');

  var resolved = RequestAll_queryForViewerSnapshot_(snapshot, viewer, {
    page: 1,
    pageSize: 10,
    status: 'Resolved'
  });
  assert(resolved.total === 1 && resolved.items[0].key === 'REQ-101', 'status filtering is server-backed');

  var searched = RequestAll_queryForViewerSnapshot_(snapshot, viewer, {
    page: 1,
    pageSize: 10,
    search: 'submitted request'
  });
  assert(searched.total === 1 && searched.items[0].key === 'REQ-102', 'search covers the authoritative result');
  assert(searched.eligibleClaimRefs.length === 1, 'eligible references are independent of table filters');

  var legacyHeaders = [
    'Key', 'Summary', 'Status', 'Assignee', 'Reporter', 'Reporter Email',
    'Created (ISO)', 'Updated (ISO)', 'Priority', 'Project', 'Issue Type', 'View URL', 'Claim Status'
  ];
  var legacyIdx = {};
  legacyHeaders.forEach(function (header, index) {
    legacyIdx[String(header).toLowerCase()] = index;
  });
  var legacy = RequestAll_queryForViewerSnapshot_({
    idx: legacyIdx,
    rows: [[
      'REQ-201', 'Legacy columns', 'Done', 'Test User <test.user@example.com>', '', '',
      '2026-08-01', '2026-08-02T08:00:00Z', 'Medium', 'DEO', 'Task',
      'https://example.atlassian.net/browse/REQ-201', false
    ]]
  }, viewer, { page: 1, pageSize: 10 });
  assert(legacy.items[0].url.indexOf('/REQ-201') > 0, 'legacy View URL headers remain readable');
  assert(legacy.items[0].updated === '2026-08-02T08:00:00Z', 'legacy Updated (ISO) headers remain readable');

  var nameOnly = RequestAll_queryForViewerSnapshot_({
    idx: idx,
    rows: [
      ['REQ-301', false, 'Directory-name match', 'Open', '2026-08-05T08:00:00Z', 'DEO', 'Task', 'Directory Full Name', '', '', 'https://example.atlassian.net/browse/REQ-301', '2026-08-01', 'Medium'],
      ['REQ-302', false, 'Similar name', 'Open', '2026-08-05T08:00:00Z', 'DEO', 'Task', 'Directory Full Nameson', '', '', 'https://example.atlassian.net/browse/REQ-302', '2026-08-01', 'Medium']
    ]
  }, { email: 'directory.user@example.com', name: 'Directory Full Name' }, { page: 1, pageSize: 10 });
  assert(nameOnly.total === 1, 'Workspace full name matches a name-only assignee exactly');
  assert(nameOnly.items[0].key === 'REQ-301', 'similar full names are not associated');

  return { ok: true, passed: passed };
}

function test_companyCalendarRules() {
  var passed = 0;
  var assert = function (condition, message) {
    if (!condition) throw new Error('Company calendar test failed: ' + message);
    passed++;
  };

  var overrides = Object.create(null);
  overrides['2026-08-21'] = {
    date: '2026-08-21',
    name: 'Company Holiday',
    type: 'Holiday',
    dailyLoginRule: 'Paused',
    notes: 'Streak-safe holiday'
  };
  overrides['2026-08-22'] = {
    date: '2026-08-22',
    name: 'Special Operations',
    type: 'Operating Day',
    dailyLoginRule: 'Open'
  };
  overrides['2026-08-24'] = {
    date: '2026-08-24',
    name: 'Site Maintenance',
    type: 'Company Closure',
    dailyLoginRule: 'Paused'
  };

  var weekday = Stars_resolveCalendarDateWithMap_('2026-08-20', overrides);
  assert(weekday.operationDay === true, 'a normal weekday is an operating day');
  assert(weekday.dailyLoginOpen === true, 'daily login is open on a normal weekday');
  assert(weekday.streakProtected === false, 'a normal weekday requires the streak check-in');

  var holiday = Stars_resolveCalendarDateWithMap_('2026-08-21', overrides);
  assert(holiday.holiday === true, 'configured holiday type is preserved');
  assert(holiday.dailyLoginOpen === false, 'holiday pauses daily login');
  assert(holiday.streakProtected === true, 'holiday protects the streak');

  var specialSaturday = Stars_resolveCalendarDateWithMap_('2026-08-22', overrides);
  assert(specialSaturday.weekend === true, 'special operating date retains its weekend context');
  assert(specialSaturday.operationDay === true, 'a weekend can be configured as operating');
  assert(specialSaturday.dailyLoginOpen === true, 'special operating date opens daily login');

  var defaultSunday = Stars_resolveCalendarDateWithMap_('2026-08-23', overrides);
  assert(defaultSunday.operationDay === false, 'a default weekend is not an operating day');
  assert(defaultSunday.streakProtected === true, 'a default weekend protects the streak');

  var closure = Stars_resolveCalendarDateWithMap_('2026-08-24', overrides);
  assert(closure.companyClosure === true, 'company closure is distinct from a holiday');
  assert(closure.nonWorkingDay === true, 'company closure pauses the daily login flow');

  var legacy = Stars_calendarRowToObject_(
    ['2026-08-25', 'Legacy Holiday', 'yes'],
    ['Date', 'Name', 'Enabled']
  );
  assert(legacy.enabled === true, 'legacy Enabled values remain active');
  assert(legacy.type === 'Holiday', 'legacy rows default to the holiday type');
  assert(legacy.dailyLoginRule === 'Paused', 'legacy rows default to a protected login pause');

  return { ok: true, passed: passed };
}

function debug_starsAdminsList() {
  const res = starsAdminsList();
  Logger.log('[starsAdminsList] %s', JSON.stringify(res, null, 2));
  return res;
}


function debug_api_getProfileCoverImage() {
  var res = api_getProfileCoverImage();
  console.log(JSON.stringify(res, null, 2));
  return res;
}

function debug_starsListMyQueues() {
  var args = {
    page: 1,
    pageSize: 20,
    queueKey: '',
    status: '',
    search: ''
  };

  var res = starsListMyQueues(args);

  Logger.log('[debug_starsListMyQueues] args = %s', JSON.stringify(args));
  Logger.log('[debug_starsListMyQueues] res = %s', JSON.stringify(res));

  return res; // optional, so you can also call it from the client if you want
}

/**
 * Debug: list "My Requests" for the current viewer.
 * Uses whatever Session / OVERRIDE_EMAIL you currently have.
 */
function debug_listRequestsForMe_currentUser() {
  const res = listRequestsForMe_sheet({
    page: 1,
    pageSize: 10,   
    search: '',
    status: ''   
  });

  Logger.log('My Queue (current user) total=%s page=%s/%s',
    res.total, res.page, Math.ceil(res.total / res.pageSize));
  Logger.log(JSON.stringify(res.items, null, 2));
  return res;
}


function debug_StarsCatalog_sample() {
  const data = Stars_loadCatalog_();
  return data.slice(0, 5);
}

/** Exercises receipt delivery with in-memory ledger, PDF and email substitutes. */
function test_redemptionReceiptEmailAttachments() {
  var passed = 0;
  var assert = function (condition, message) {
    if (!condition) throw new Error('Receipt email test failed: ' + message);
    passed++;
  };
  var rows;
  var sent;
  var unavailableId = '';
  var catalogMap = { TEST: { label: 'Test Item', cost: 10 } };
  var makeEntry = function (id, email, status, activityCode) {
    return {
      id: id,
      userEmail: email,
      userName: 'Test Member',
      status: status || 'Pending',
      activityCode: activityCode || 'REDEEM',
      catalogCode: 'TEST',
      qty: 2,
      stars: -20,
      timestamp: new Date('2026-12-13T02:00:00Z'),
      approvedAt: new Date('2026-12-13T03:00:00Z'),
      reference: ''
    };
  };
  var reset = function (reviewedStatus) {
    rows = [
      makeEntry('a1', 'first@example.com'),
      makeEntry('a2', 'first@example.com'),
      makeEntry('b1', 'second@example.com'),
      makeEntry('earning', 'first@example.com', 'Pending', 'MD_OPEN'),
      makeEntry('unchanged', 'first@example.com', reviewedStatus)
    ];
    sent = [];
    unavailableId = '';
  };
  var lookup = function (id) {
    var entry = rows.find(function (row) { return row.id === id; });
    if (!entry) throw new Error('Unknown test entry');
    return entry;
  };
  var stubs = {
    isAdmin_: function () { return true; },
    Stars_adminSetStatus_: function (id, status) {
      var entry = lookup(id);
      var changed = entry.status !== status;
      entry.status = status;
      return { didChange: changed };
    },
    Stars_recalcBalances_: function () {},
    _invalidateLedgerCache_: function () {},
    _loadEntryById_: lookup,
    _loadEntriesByIds_: function (ids) { return ids.map(lookup); },
    _getBalanceForUser_: function () { return 80; },
    _getCatalogMap_: function () { return catalogMap; },
    StarsReceipts_getOrCreateRedeem_: function (entry) {
      if (entry.id === unavailableId) throw new Error('Simulated PDF failure');
      return {
        url: 'https://drive.google.com/file/d/' + entry.id,
        downloadUrl: 'https://drive.google.com/uc?id=' + entry.id,
        blob: { transactionId: entry.id, owner: entry.userEmail }
      };
    },
    _sendMail_: function (to, subject, htmlBody, plainBody, attachments) {
      sent.push({ to: to, subject: subject, htmlBody: htmlBody, body: plainBody, attachments: attachments });
    }
  };
  var originals = {};
  Object.keys(stubs).forEach(function (name) {
    originals[name] = globalThis[name];
    globalThis[name] = stubs[name];
  });
  var assertDelivery = function (mail, count) {
    assert(mail.attachments.length === count, 'each reviewed redemption has an attached PDF');
    assert(mail.attachments.every(function (blob) { return blob.owner === mail.to; }),
      'each recipient receives only their own receipt files');
    assert(!/drive\.google\.com/.test(mail.htmlBody + mail.body), 'email bodies contain no Drive receipt links');
    assert(/attached/.test(mail.htmlBody) && /attached/.test(mail.body), 'HTML and plain email describe the attachments');
    assert(mail.subject.indexOf('undefined') < 0, 'review email subject contains valid quantity and star values');
  };

  try {
    ['Approved', 'Rejected'].forEach(function (status) {
      var single = status === 'Approved' ? starsAdminApprove : starsAdminReject;
      var bulk = status === 'Approved' ? starsAdminBulkApprove : starsAdminBulkReject;
      reset(status);
      single({ id: 'a1', note: '' });
      assert(sent.length === 1 && sent[0].to === 'first@example.com', 'single review emails the requester');
      assertDelivery(sent[0], 1);
      assert(sent[0].subject.indexOf('20★') >= 0, 'review email uses the transaction star total');
      single({ id: 'a1', note: '' });
      assert(sent.length === 1, 'repeating the same review does not resend the receipt');

      reset(status);
      var result = bulk({ ids: rows.map(function (entry) { return entry.id; }), note: '' });
      assert(result.changed === 4, 'bulk review retains its status-change count');
      assert(sent.length === 2, 'bulk review groups receipt delivery by requester');
      sent.forEach(function (mail) { assertDelivery(mail, mail.to === 'first@example.com' ? 2 : 1); });
      var deliveredIds = sent.reduce(function (ids, mail) {
        return ids.concat(mail.attachments.map(function (blob) { return blob.transactionId; }));
      }, []).sort().join(',');
      assert(deliveredIds === 'a1,a2,b1', 'bulk emails exclude unchanged entries and ordinary star claims');
    });

    reset('Approved');
    var first = makeEntry('a1', 'first@example.com', 'Approved');
    var second = makeEntry('b1', 'second@example.com', 'Approved');
    var mixedRejected = false;
    try { StarsReceipts_sendRedeemEmail_([first, second], 80, catalogMap); }
    catch (_) { mixedRejected = true; }
    assert(mixedRejected && sent.length === 0, 'mixed-requester receipt batches are blocked before sending');

    var invalidRejected = false;
    try {
      StarsReceipts_sendRedeemEmail_([
        makeEntry('bad', 'first@example.com,second@example.com', 'Approved')
      ], 80, catalogMap);
    } catch (_) { invalidRejected = true; }
    assert(invalidRejected && sent.length === 0, 'recipient-list values cannot send one receipt to multiple people');

    unavailableId = 'a1';
    StarsReceipts_sendRedeemEmail_([first], 80, catalogMap);
    assert(sent.length === 1 && sent[0].attachments.length === 0, 'PDF failure preserves the transaction email');
    assert(/unavailable/.test(sent[0].body) && !/attached/.test(sent[0].body),
      'PDF failure is reported without claiming an attachment or sending a Drive link');
    assert(!/drive\.google\.com/.test(sent[0].htmlBody + sent[0].body), 'PDF failure never falls back to Drive links');

    sent = [];
    StarsReceipts_sendRedeemEmail_([first, makeEntry('a2', 'first@example.com', 'Approved')], 80, catalogMap);
    assert(sent.length === 1 && sent[0].attachments.length === 1 && sent[0].attachments[0].transactionId === 'a2',
      'one failed PDF does not discard other receipts for the same requester');
    assert(/a1/.test(sent[0].body) && /unavailable/.test(sent[0].body), 'partial PDF failure identifies the affected transaction');
  } finally {
    Object.keys(originals).forEach(function (name) { globalThis[name] = originals[name]; });
  }

  return { ok: true, passed: passed };
}

function StarsReceipts_selfTest() {
  const me = getViewer_();
  const entry = {
    id: Utilities.getUuid(),
    timestamp: new Date(),
    userEmail: me.email,
    userName: me.name,
    status: 'Approved',
    activityCode: 'REDEEM',
    approverEmail: me.email,
    approvalNote: 'Self-test',
    approvedAt: new Date(),
    catalogCode: 'TEST',
    qty: 1,
    stars: -10,
    reference: 'TEST-REF'
  };

  const catalogMap = {
    TEST: { label: 'Test Item', cost: 10 }
  };

  const receipt = StarsReceipts_makeRedeemPdf_(entry, 999, catalogMap);
  return {
    ok: true,
    fileId: receipt.fileId,
    url: receipt.url,
    downloadUrl: receipt.downloadUrl,
    blobName: receipt.blob.getName(),
    blobSize: receipt.blob.getBytes().length
  };
}

function Stars_debugTimestampWrite() {
  Stars_ensureSheets_();
  const sh = SS_().getSheetByName(CONFIG.STARS_LEDGER_SHEET || 'stars_ledger');

  const ts = new Date();
  const id = 'TS_DEBUG_' + Utilities.getUuid();

  sh.appendRow([id, ts, 'debug@x', 'Debug', 'DBG', 'Debug', '', 0, '', '', 'Pending', '', '', '', '', 0]);

  const r = sh.getLastRow();
  const readBack = sh.getRange(r, 2).getValue(); // Timestamp cell

  Logger.log('WROTE:    %s', ts.toISOString());
  Logger.log('READBACK: %s', (readBack instanceof Date) ? readBack.toISOString() : String(readBack));

  // optional cleanup (delete the debug row)
  // sh.deleteRow(r);
}


/**
 * Check if Admin SDK API is enabled for a GCP project.
 * @param {string} projectIdOrNumber e.g. "my-project-id" OR "123456789012" (project number)
 * @returns {{enabled:boolean, state:string, details:any}}
 */
function isAdminSdkApiEnabled(projectIdOrNumber) {
  const serviceName = "admin.googleapis.com";
  const url = `https://serviceusage.googleapis.com/v1/projects/${encodeURIComponent(projectIdOrNumber)}/services/${serviceName}`;

  const resp = UrlFetchApp.fetch(url, {
    method: "get",
    muteHttpExceptions: true,
    headers: { Authorization: `Bearer ${ScriptApp.getOAuthToken()}` },
  });

  const code = resp.getResponseCode();
  const text = resp.getContentText();

  if (code !== 200) {
    return { enabled: false, state: `HTTP_${code}`, details: text };
  }

  const data = JSON.parse(text);
  const state = data.state || "UNKNOWN"; // "ENABLED" or "DISABLED"
  return { enabled: state === "ENABLED", state, details: data };
}


function test() {
  const projectNumber = "123456781152530214439012"; 
  Logger.log(isAdminSdkApiEnabled(projectNumber));
}

/**
 * Get a user by their email address and logs all of their data as a JSON string.
 * @see https://developers.google.com/admin-sdk/directory/reference/rest/v1/users/get
 */
function getUser() {
  // TODO (developer) - Replace userEmail value with yours
  const userEmail = "tbcimafranca@xinyxsemicon.com";
  try {
    const user = AdminDirectory.Users.get(userEmail);
    console.log("User data:\n %s", JSON.stringify(user, null, 2));
  } catch (err) {
    // TODO (developer)- Handle exception from the API
    console.log("Failed with error %s", err.message);
  }
}
