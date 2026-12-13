/** Config + Utilities */
const CONFIG = {
  JIRA_BASE: 'https://xinyx.atlassian.net',
  SERVICE_DESK_ID: 21,

  AUTH: {
    FIREBASE_PROJECT_ID: '',
    FIREBASE_WEB_API_KEY: '',
    REQUIRE_EMAIL_VERIFIED: true,
    ALLOWED_EMAIL_DOMAINS: ['xinyxsemicon.com', 'xinyxdesign.com']
  },

  SHEET_PREFIX: 'jsm_xsdeo_queue_',
  PAGE_SIZE_DEFAULT: 20,
  PAGE_SIZE_MAX: 200,
  QUEUES: {
    ALL_OPEN:           { id: 199, label: 'All open' },
    ASSIGNED_TO_ME:     { id: 200, label: 'Assigned to me' },
    UNASSIGNED:         { id: 201, label: 'Unassigned issues' },
    RESOLVED_REOPENED:  { id: 235, label: 'Resolved & Reopened' }
  },


  CATALOG_IMAGES_FOLDER_ID: '1_8n-CY4XJScfT-wiZGXb695VbLdgSXZC',
  // CATALOG_IMAGE_PLACEHOLDER: 'https://via.placeholder.com/800x600?text=No+Image', 

  // Stars sheets
  SPREADSHEET_ID: '1v_GJkMAosGax0nsEzUPhByGnVa6cxHotv0QrM-9TfiM',
  STARS_SETTINGS_SHEET: 'stars_settings',
  STARS_LEDGER_SHEET:   'stars_ledger',
  STARS_BALANCE_SHEET:  'stars_balances',
  STARS_CATALOG_SHEET:  'stars_catalog', 
  STARS_ADMINS_SHEET: 'stars_admins',
  STARS_ANNOUNCEMENTS_SHEET: 'stars_announcements',
  STARS_HOLIDAYS_SHEET: 'stars_holidays',
  STARS_GAME_CONFIG_SHEET: 'stars_game_config',
  STARS_GAME_SESSIONS_SHEET: 'stars_game_sessions',
  STARS_GAME_WINNERS_SHEET: 'stars_game_winners',
  STARS_SNAKE_SCORES_SHEET: 'stars_snake_scores',
  STARS_SNAKE_ACHIEVEMENTS_SHEET: 'stars_snake_achievements',
  STARS_SNAKE_ACHIEVEMENT_REACTIONS_SHEET: 'stars_snake_achievement_reactions',
  STARS_MEMBER_ACTIVITY_SHEET: 'stars_member_activity',
  STARS_ENGAGEMENT_CONFIG_SHEET: 'stars_engagement_config',
  STARS_ENGAGEMENT_ACTIONS_SHEET: 'stars_engagement_actions',
  

  // Admins
  ADMIN_EMAILS: [
    'tbcimafranca@xinyxsemicon.com',
    'drive.deo@xinyxsemicon.com',
    'tbcimafranca@xinyxdesign.com'
  ],
  

  // Default Activities 
  DEFAULT_ACTIVITIES: [
    ['MD_OPEN',   'Member Development (Opening/Requesting)', 2,  true,  false, 'JIRA'],
    ['MD_DEPOSIT','Member Development (Depositing/Initiating)', 4, true,  true,  'JIRA'],
    ['DT_OPEN',   'Departmental Training (Opening/Requesting)', 1, true,  false, 'JIRA'],
    ['DT_DEPOSIT','Departmental Training (Depositing/Initiating)', 3, true,  true,  'JIRA'],
    ['EXT_OPEN',  'External Training (Enroll/Complete/Pass)', 1,  true,  false, 'EVENT'],
    ['QI_LEAD',   'Quality Initiative (Approved & Completed)', 10, true,  true,  'JIRA'],
    ['EV_PART',   'Event Participation', 1,                     false, false, 'EVENT'],
    ['EV_WIN',    'Event Winner',        3,                     false, false, 'EVENT'],
    ['PEER_NOM',  'Peer Appreciation (Nomination)', 4,         true,  false, 'HR'],
    ['PEER_NOMD', 'Peer Appreciation (Nominated)',  4,         true,  false, 'HR'],
    ['REDEEM',    'Redeem Stars (deduction)',       -1,        true,  false, 'MANUAL']
  ],

  // Default Catalog 
  DEFAULT_CATALOG: [
    // [code, label, costStars, active]
    ['CAT_BTHEAD', 'Bluetooth Headset',               150, true],
    ['CAT_PWRBANK','Wireless Powerbank',              100, true],
    ['CAT_HOODIE', 'Printed Hoodie',                   60, true],
    ['CAT_PLANNER','Planner',                          40, true],
    ['CAT_SHIRT',  'Printed T-shirt or Polo shirt',    20, true],
    ['CAT_NOTESET','Notebook & Ballpen',               10, true],
    ['CAT_PEN',    'Ballpen',                           5, true]
  ]
};

function include(filename) {
  return HtmlService.createHtmlOutputFromFile(filename).getContent();
}
function sheetNameForQueue_(queueId) {
  return CONFIG.SHEET_PREFIX + String(queueId);
}

function SS_() {
  if (CONFIG.SPREADSHEET_ID) {
    return SpreadsheetApp.openById(CONFIG.SPREADSHEET_ID);
  }
  return SpreadsheetApp.getActiveSpreadsheet() || SpreadsheetApp.getActive();
}
