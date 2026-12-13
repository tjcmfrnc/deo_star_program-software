const STARS_GAME_TITLE_ = 'Galaxy Signal Relay';
const STARS_GAME_DURATION_MS_ = 10 * 60 * 1000;
const STARS_GAME_FRAGMENT_COUNT_ = 4;
const STARS_GAME_WIN_REWARD_ = 6;
const STARS_GAME_REWARD_CODE_ = 'GAME_WEEKLY_WIN';
const STARS_GAME_WEEK_SCHEDULE_ = {
  effectiveWeek: '2026-12-14',
  opensAt: '08:00:00',
  closesAt: '20:00:00'
};
const STARS_RELAY_WEEK_SHEET_ = 'stars_relay_weeks';
const STARS_RELAY_MAX_WEEKS_PER_RUN_ = 8;
const STARS_GAME_CATEGORY_ROTATION_START_WEEK_ = '2026-08-10';
const STARS_GAME_CATEGORY_META_ = {
  NUMBER: { code: 'NUMBER', label: 'Number Patterns', icon: 'fa-arrow-trend-up' },
  WORD: { code: 'WORD', label: 'Word Connections', icon: 'fa-font' },
  LOGIC: { code: 'LOGIC', label: 'Logic & Ordering', icon: 'fa-list-ol' },
  CIPHER: { code: 'CIPHER', label: 'Ciphers', icon: 'fa-key' },
  MIXED: { code: 'MIXED', label: 'Mixed Finale', icon: 'fa-layer-group' }
};
const STARS_SNAKE_GAME_KEY_ = 'SNAKE';
const STARS_SNAKE_BOARD_SIZE_ = 20;
const STARS_SNAKE_INITIAL_LENGTH_ = 4;
const STARS_SNAKE_POINTS_PER_FOOD_ = 10;
const STARS_SNAKE_RUN_DURATION_MS_ = 5 * 60 * 1000;
const STARS_SNAKE_MAX_STEPS_ = 5000;
const STARS_SNAKE_MAX_TURNS_ = 2500;
const STARS_SNAKE_DIRECTIONS_ = {
  U: { x: 0, y: -1, opposite: 'D' },
  D: { x: 0, y: 1, opposite: 'U' },
  L: { x: -1, y: 0, opposite: 'R' },
  R: { x: 1, y: 0, opposite: 'L' }
};
