// Relay-only calendar snapshots and retryable weekly settlement state.
const STARS_RELAY_WEEK_HEADERS_ = [
  'WeekKey', 'Snapshot', 'Outcome', 'State', 'LastAttemptAt', 'CompletedAt', 'Error', 'UpdatedAt'
];

function StarsRelayWeeks_readAll_() {
  const sh = StarsGame_ensureSheet_(STARS_RELAY_WEEK_SHEET_, STARS_RELAY_WEEK_HEADERS_);
  if (sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, STARS_RELAY_WEEK_HEADERS_.length).getValues()
    .map(function (row, index) {
      const weekKey = StarsGame_repoDateKey_(row[0]);
      if (!weekKey) return null;
      // Malformed saved state must stop processing rather than silently change a quest.
      return {
        weekKey: weekKey,
        snapshot: row[1] ? JSON.parse(String(row[1])) : null,
        outcome: row[2] ? JSON.parse(String(row[2])) : null,
        state: String(row[3] || 'Open'),
        lastAttemptAt: row[4] || '',
        completedAt: row[5] || '',
        error: String(row[6] || ''),
        updatedAt: row[7] || '',
        _rowIndex: index + 2
      };
    }).filter(Boolean);
}

function StarsRelayWeeks_get_(weekKey) {
  return StarsRelayWeeks_readAll_().find(function (record) { return record.weekKey === weekKey; }) || null;
}

// All callers that create or update a record hold the relay's script lock.
function StarsRelayWeeks_save_(record) {
  const sh = StarsGame_ensureSheet_(STARS_RELAY_WEEK_SHEET_, STARS_RELAY_WEEK_HEADERS_);
  let rowIndex = Number(record._rowIndex || 0);
  if (rowIndex < 2 && sh.getLastRow() >= 2) {
    const keys = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues();
    const index = keys.findIndex(function (row) { return StarsGame_repoDateKey_(row[0]) === record.weekKey; });
    if (index >= 0) rowIndex = index + 2;
  }
  const row = [
    record.weekKey, record.snapshot ? JSON.stringify(record.snapshot) : '',
    record.outcome ? JSON.stringify(record.outcome) : '', record.state || 'Open',
    record.lastAttemptAt || '', record.completedAt || '', String(record.error || '').slice(0, 1500), new Date()
  ];
  if (rowIndex >= 2) sh.getRange(rowIndex, 1, 1, row.length).setValues([row]);
  else { sh.appendRow(row); rowIndex = sh.getLastRow(); }
  record._rowIndex = rowIndex;
  return record;
}
