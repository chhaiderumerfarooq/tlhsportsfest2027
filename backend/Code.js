// ============================================================
// TLH SPORTS FEST 2027 — Google Apps Script Backend
// Spreadsheet ID: 1sgOzBYvkJOzCz-sbqPLTp56QpsSuQw-qlVRVG4Hd-Q8
//
// Public endpoints (web app, anonymous):
//   GET  ?action=getConfig            -> games, deadlines, bank details
//   POST {action:'uploadFile', ...}   -> stores one ID photo / payment proof in Drive
//   POST {action:'register', ...}     -> validates and records a registration
//
// Admin endpoints (GET, require ?key=<ADMIN_KEY script property>):
//   ?action=setup       -> creates any missing tabs / Config keys (never deletes data)
//   ?action=syncGames   -> OVERWRITES the Games tab from getMasterGamesData()
//   ?action=fixFolders  -> re-resolves the Drive upload folders
// The same functions can be run from the Apps Script editor without a key:
//   adminSetup(), adminSyncGames(), adminFixFolders()
// ============================================================

const SPREADSHEET_ID = '1sgOzBYvkJOzCz-sbqPLTp56QpsSuQw-qlVRVG4Hd-Q8';
const SHEET_INDIVIDUAL_REG = 'Individual_Registrations';
const SHEET_TEAM_REG       = 'Team_Registrations';
const SHEET_GAMES          = 'Games';
const SHEET_CONFIG         = 'Config';
const UPLOAD_ROOT_NAME     = 'TLH Sports Fest 2027 — Uploads';
const TZ                   = 'Asia/Karachi';

const CONFIG_CACHE_KEY     = 'cfg_v2';
const CONFIG_CACHE_SECONDS = 60;          // Sheet edits show up within a minute
const SUBMISSION_CACHE_SECONDS = 21600;   // 6h idempotency window for retries
const MAX_UPLOAD_BYTES     = 8 * 1024 * 1024;
const ALLOWED_MIME = {
  'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
  'image/heic': 'heic', 'image/heif': 'heif', 'image/gif': 'gif', 'application/pdf': 'pdf'
};
const AGE_CATEGORIES = ['U15', 'U17', 'U19', 'Open Category'];
const PHOTO_REQUIRED_AGES = ['U17', 'U19', 'Open Category'];
const GAME_HEADERS = ['Sr', 'Game', 'Format', 'Category', 'AgeCategory', 'EarlyFee', 'RegularFee',
  'Players', 'Rules', 'Type', 'Gender', 'MinPlayers', 'MaxPlayers', 'Active'];

const IND_HEADERS = [
  'Timestamp', 'Reg ID', 'Event / Game', 'Category', 'Format', 'Gender', 'Age Category',
  'Participant Name', 'Date of Birth', 'Phone / WhatsApp', 'Email Address', 'School / Institution',
  'CNIC / B-Form Number', 'CNIC Photo URL', 'Payment Proof URL',
  'Early Fee', 'Regular Fee', 'Fee Paid', 'Pricing Tier',
  'Verification Status', 'Email Sent'
];
const TEAM_HEADERS = [
  'Timestamp', 'Reg ID', 'Event / Game', 'Format', 'Category', 'Gender', 'Age Category',
  'Team Name', 'School / Institution', 'Chaperone / Coach',
  'Captain Name', 'Captain DOB / Age', 'Captain Phone', 'Captain Email',
  'Captain CNIC', 'Captain CNIC Photo URL',
  'Total Squad Count', 'Complete Squad Roster Summary',
  'Payment Proof URL', 'Early Fee', 'Regular Fee', 'Fee Paid', 'Pricing Tier',
  'Verification Status', 'Email Sent'
];

// ── Spreadsheet helpers ──
let ssMemo_ = null;
function getSpreadsheet() {
  if (ssMemo_) return ssMemo_;
  try {
    const active = SpreadsheetApp.getActiveSpreadsheet();
    if (active) return (ssMemo_ = active);
  } catch (e) {}
  try {
    return (ssMemo_ = SpreadsheetApp.openById(SPREADSHEET_ID));
  } catch (err) {
    throw new Error('Could not access spreadsheet: ' + err.message);
  }
}

function getOrCreateSheet(name, headers, headerColor) {
  const ss = getSpreadsheet();
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    if (headers && headers.length) {
      sheet.getRange(1, 1, 1, headers.length)
        .setValues([headers])
        .setFontWeight('bold')
        .setBackground(headerColor || '#A30B0B')
        .setFontColor('#FFFFFF');
      sheet.setFrozenRows(1);
    }
  }
  return sheet;
}

function jsonResponse(data) {
  return ContentService
    .createTextOutput(JSON.stringify(data))
    .setMimeType(ContentService.MimeType.JSON);
}

// ── Entry points ──
function doGet(e) {
  try {
    const params = (e && e.parameter) || {};
    const action = params.action || 'getConfig';
    if (action === 'getConfig') {
      return jsonResponse(publicConfig_(buildConfig()));
    }
    if (action === 'setup' || action === 'syncGames' || action === 'fixFolders') {
      if (!isAdmin_(params.key)) {
        return jsonResponse({ success: false, error: 'Not authorised.' });
      }
      if (action === 'setup') return jsonResponse({ success: true, message: setupSheets() });
      if (action === 'syncGames') return jsonResponse(syncGamesSheet());
      return jsonResponse(adminFixFolders());
    }
    return jsonResponse({ success: false, error: 'Unknown action' });
  } catch (err) {
    Logger.log('doGet error: ' + err.stack);
    return jsonResponse({ success: false, error: err.message });
  }
}

function doPost(e) {
  try {
    let payload;
    if (e.postData && e.postData.contents) {
      payload = JSON.parse(e.postData.contents);
    } else {
      payload = e.parameter || {};
    }
    const action = payload.action || 'register';
    if (action === 'register') return jsonResponse(handleRegistration(payload));
    if (action === 'uploadFile') return jsonResponse(handleFileUpload(payload));
    if (String(action).indexOf('admin') === 0) return jsonResponse(handleAdmin_(action, payload));
    return jsonResponse({ success: false, error: 'Unknown action' });
  } catch (err) {
    Logger.log('doPost error: ' + err.stack);
    return jsonResponse({ success: false, error: err.message });
  }
}

function isAdmin_(key) {
  const expected = PropertiesService.getScriptProperties().getProperty('ADMIN_KEY');
  return !!expected && !!key && String(key) === String(expected);
}

// Editor-run admin helpers (no key needed when run from the Apps Script IDE)
function adminSetup() { return setupSheets(); }
function adminSyncGames() { return syncGamesSheet(); }
function adminFixFolders() {
  PropertiesService.getScriptProperties().deleteProperty('CNIC_FOLDER_ID');
  PropertiesService.getScriptProperties().deleteProperty('PAYMENT_FOLDER_ID');
  const folders = getUploadFolders();
  return {
    success: true,
    rootFolderId: folders.rootFolder.getId(),
    rootFolderName: folders.rootFolder.getName(),
    cnicFolderId: folders.cnicFolder.getId(),
    paymentFolderId: folders.paymentFolder.getId()
  };
}

// ── Official Master Dataset (fallback + seed for an empty Games tab) ──
function getMasterGamesData() {
  return [
    // Ground Games
    [1, 'Cricket', 'Team', 'Ground Games', 'U19, U17, U15', 6000, 7000, '7 players + 2 extra', 'Fair bowling action; runs counted by scoring; outs decided by umpire; follow overs limit.', 'Team', 'Both', 7, 9, true],
    [2, 'Futsal', 'Team', 'Ground Games', 'U19, U17, U15', 6000, 7000, '5 players + 2 extra', 'No handball (except GK); limited contact; fixed time; fouls penalised. Two 10-min halves.', 'Team', 'Both', 5, 7, true],
    [3, 'Basketball', 'Team', 'Ground Games', 'U19, U17, U15', 6000, 7000, '5 players + 2 extra', 'No travelling or double dribble; follow time limits; fouls penalised; highest score wins.', 'Team', 'Both', 5, 7, true],
    [4, 'Paddle Tennis', 'Individual', 'Ground Games', 'U19, U17, U15', 2000, 2500, '1 player', 'Play within marked area; serve fairly; point awarded when opponent misses; follow score limit.', 'Individual', 'Both', 1, 1, true],
    [5, 'Paddle Tennis (Doubles)', 'Doubles', 'Ground Games', 'U19, U17, U15', 3500, 4500, '2 players', 'Play within marked area; serve fairly; point awarded when opponent misses; follow score limit.', 'Doubles', 'Both', 2, 2, true],
    [6, 'Dodgeball', 'Team', 'Ground Games', 'U19, U17, U15', 5000, 6000, '6 players', 'Two sides of 6 try to eliminate opponents by hitting with thrown balls or catching throws.', 'Team', 'Both', 6, 8, true],
    [7, 'Frisbee (Flying Disc)', 'Team', 'Ground Games', 'U19, U17, U15', 2000, 2500, '7 players', 'Ultimate Frisbee is a fast-paced, non-contact team sport with a flying disc. 7 players per team.', 'Team', 'Both', 7, 9, true],
    [8, 'Squid Game', 'Individual', 'Ground Games', 'U19', 700, 700, '1 player', 'Fun athletic survival elimination challenges.', 'Individual', 'Both', 1, 1, true],

    // Indoor Games
    [9, 'Badminton', 'Individual', 'Indoor Games', 'U19, U17, U15', 1000, 1500, '1 player', 'Serve diagonally; shuttle must pass net; rally scoring applies; no double hits.', 'Individual', 'Both', 1, 1, true],
    [10, 'Badminton (Doubles)', 'Doubles', 'Indoor Games', 'U19, U17, U15', 2000, 2500, '2 players', 'Serve diagonally; shuttle must pass net; rally scoring applies; no double hits.', 'Doubles', 'Both', 2, 2, true],
    [11, 'Table Tennis', 'Individual', 'Indoor Games', 'U19, U17, U15', 800, 1000, '1 player', 'Proper serve required; ball must bounce once each side; points on missed return.', 'Individual', 'Both', 1, 1, true],
    [12, 'Table Tennis (Doubles)', 'Doubles', 'Indoor Games', 'U19, U17, U15', 1200, 1500, '2 players', 'Proper serve required; ball must bounce once each side; points on missed return.', 'Doubles', 'Both', 2, 2, true],
    [13, 'Carrom', 'Individual', 'Indoor Games', 'Open Category', 500, 500, '1 player', 'Strike within turn; pocket queen with cover; fouls result in penalty.', 'Individual', 'Both', 1, 1, true],
    [14, 'Ludo', 'Individual', 'Indoor Games', 'Open Category', 500, 500, '1 player', 'Roll the dice fairly; move pieces according to number; no cheating.', 'Individual', 'Both', 1, 1, true],
    [15, 'Chess', 'Individual', 'Indoor Games', 'Open Category', 700, 700, '1 player', 'Standard moves; touch-move rule applies; checkmate ends the game.', 'Individual', 'Both', 1, 1, true],
    [16, 'Foosball', 'Individual', 'Indoor Games', 'U19, U17, U15', 500, 700, '1 player', 'Table soccer played on 4 rods per side. Knockout format to 10 goals.', 'Individual', 'Boys', 1, 1, true],
    [17, 'Arm Wrestling', 'Individual', 'Indoor Games', 'U19, U17, U15', 800, 1000, '1 player', 'Elbows on the table; fair grip; no lifting elbow; winner pins opponent hand.', 'Individual', 'Both', 1, 1, true],
    [18, 'Snooker Junior', 'Individual', 'Indoor Games', 'U15', 800, 1000, '1 player', 'Junior cue sport played with standard snooker rules.', 'Individual', 'Boys', 1, 1, true],
    [19, 'Mafia', 'Team', 'Indoor Games', 'U19', 500, 500, '4-8 players', 'Social deduction role-playing game played in teams / squads.', 'Team', 'Both', 4, 8, false],

    // E-Games
    [20, 'PUBG Mobile', 'Individual', 'E-Games', 'Open Category', 800, 1000, '1 player', 'Assigned custom room modes; no emulator/hacking; moderator decision is final.', 'Individual', 'Both', 1, 1, true],
    [21, 'Tekken 8 (PS)', 'Individual', 'E-Games', 'Open Category', 800, 1000, '1 player', 'Standard 1v1 tournament rules; default settings; best of 3 rounds.', 'Individual', 'Both', 1, 1, true],
    [22, 'FIFA 2027 (PS)', 'Individual', 'E-Games', 'Open Category', 800, 1000, '1 player', 'Tactical defending; half length 5 mins; knockout format.', 'Individual', 'Both', 1, 1, true],
    [23, 'Call of Duty PVP (PS)', 'Individual', 'E-Games', 'Open Category', 800, 1000, '1 player', 'Standard competitive multiplayer rules; no unfair advantages.', 'Individual', 'Both', 1, 1, true],
    [24, 'Free Fire Custom (Mobile)', 'Individual', 'E-Games', 'Open Category', 500, 700, '1 player', 'Mobile custom lobby; fair play rules apply.', 'Individual', 'Both', 1, 1, true],
    [25, 'Fortnite (PS)', 'Individual', 'E-Games', 'Open Category', 800, 1000, '1 player', 'Custom lobby battle royale; standard tournament settings.', 'Individual', 'Both', 1, 1, true],
    [26, 'Minecraft PVP (PC)', 'Individual', 'E-Games', 'Open Category', 800, 1000, '1 player', 'Arena PVP duel format; vanilla mechanics; no hacked clients.', 'Individual', 'Both', 1, 1, true],

    // Workshops
    [27, 'Mud Pottery', 'Individual', 'Workshops', 'U19', 2000, 2500, '1 participant', 'Shaping clay into decorative or useful objects; materials provided.', 'Individual', 'Both', 1, 1, true],
    [28, 'Tote Bag Painting', 'Individual', 'Workshops', 'U19', 1000, 1000, '1 participant', 'Express ideas with colours and brushes on tote bags; materials provided.', 'Individual', 'Both', 1, 1, true],
    [29, 'Canvas Painting', 'Individual', 'Workshops', 'U19', 2000, 2500, '1 participant', 'Creative art on canvas; expresses creativity and fine motor skills.', 'Individual', 'Both', 1, 1, true],
    [30, 'Beaded Craft', 'Individual', 'Workshops', 'U19', 3000, 3500, '1 participant', 'Jewellery and beaded handicraft creations; all materials provided.', 'Individual', 'Both', 1, 1, true],
    [31, 'Bedazzling', 'Individual', 'Workshops', 'U19', 2000, 2500, '1 participant', 'Embellishing items with rhinestones and gems; materials provided.', 'Individual', 'Both', 1, 1, true],
    [32, 'Trinket Tray Painting', 'Individual', 'Workshops', 'U19', 2000, 2500, '1 participant', 'Decorative painting on ceramic/wooden trinket trays; all materials included.', 'Individual', 'Both', 1, 1, true],
    [33, '3D Floral Bloom', 'Individual', 'Workshops', 'U19', 2000, 2500, '1 participant', 'Sculptural 3D floral art on textured boards; guided instructions.', 'Individual', 'Both', 1, 1, true],
    [34, 'Mirror Painting', 'Individual', 'Workshops', 'U19', 2500, 3000, '1 participant', 'Glass and mirror painting techniques; take your customized mirror home.', 'Individual', 'Both', 1, 1, true],
    [35, 'Feel the Beat', 'Individual', 'Workshops', 'U19', 1500, 1500, '1 participant', 'Group music rhythm and drumming harmony activity. Relieves stress.', 'Individual', 'Both', 1, 1, true]
  ];
}

// ── Value helpers ──
function parseBoolValue(val, defaultVal) {
  if (defaultVal === undefined) defaultVal = true;
  if (val === undefined || val === null || val === '') return defaultVal;
  if (typeof val === 'boolean') return val;
  const s = String(val).trim().toLowerCase();
  if (['false', 'no', '0', 'closed', 'close', 'off', 'hidden', 'hide'].indexOf(s) !== -1) return false;
  if (['true', 'yes', '1', 'open', 'on', 'show'].indexOf(s) !== -1) return true;
  return defaultVal;
}

function parseDateValue(val) {
  if (!val) return null;
  if (val instanceof Date) return isNaN(val.getTime()) ? null : val;
  const d = new Date(val);
  return isNaN(d.getTime()) ? null : d;
}

function str_(v, maxLen) {
  return String(v === undefined || v === null ? '' : v).trim().substring(0, maxLen || 200);
}

function digits_(v) {
  return String(v || '').replace(/[^0-9]/g, '');
}

// Prevent formula injection when user text is written into the sheet
function cell_(v) {
  if (typeof v !== 'string') return v;
  return /^[=+\-@\t\r]/.test(v) ? "'" + v : v;
}

// Keep phone numbers, CNICs and dates exactly as typed (Sheets would strip leading
// zeros from 0300... and turn 2010-01-01 into a date serial)
function text_(v) {
  const s = String(v === undefined || v === null ? '' : v);
  return /^[0-9][0-9\s\/.-]*$/.test(s) ? "'" + s : s;
}

function esc_(v) {
  return String(v === undefined || v === null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function rowToGame_(row, activeIdx) {
  const type = String(row[9] || row[2] || 'Individual');
  const name = String(row[1] || '').trim();
  let active = activeIdx >= 0 ? parseBoolValue(row[activeIdx], true) : true;
  if (/^hidden$/i.test(name)) active = false;
  return {
    sr: row[0],
    game: name,
    format: String(row[2] || type),
    category: String(row[3] || ''),
    ageCategory: String(row[4] || ''),
    earlyFee: Number(row[5]) || 0,
    regularFee: Number(row[6]) || 0,
    players: String(row[7] || ''),
    rules: String(row[8] || ''),
    type: type,
    gender: String(row[10] || 'Both'),
    minPlayers: Number(row[11]) || 1,
    maxPlayers: Number(row[12]) || Number(row[11]) || 1,
    isTeamGame: /^(team|doubles)$/i.test(type),
    active: active
  };
}

// Reads Config + Games from the sheet; cached for CONFIG_CACHE_SECONDS.
function loadSheetData_() {
  const cache = CacheService.getScriptCache();
  const cached = cache.get(CONFIG_CACHE_KEY);
  if (cached) {
    try { return JSON.parse(cached); } catch (e) {}
  }

  const config = {};
  let games = [];
  try {
    const configSheet = getOrCreateSheet(SHEET_CONFIG, ['Key', 'Value']);
    let configData = configSheet.getDataRange().getValues();
    if (configData.length <= 1) {
      setupSheets();
      configData = configSheet.getDataRange().getValues();
    }
    for (let i = 1; i < configData.length; i++) {
      const k = String(configData[i][0] || '').trim();
      if (!k || k in config) continue;
      const v = configData[i][1];
      config[k] = v instanceof Date ? v.toISOString() : v;
    }

    const gamesSheet = getOrCreateSheet(SHEET_GAMES, GAME_HEADERS);
    const gamesData = gamesSheet.getDataRange().getValues();
    let activeIdx = -1;
    if (gamesData.length) {
      activeIdx = gamesData[0].map(h => String(h).trim().toLowerCase()).indexOf('active');
      if (activeIdx === -1 && gamesData.length > 1) {
        activeIdx = addActiveColumn_(gamesSheet, gamesData);
      }
    }
    for (let i = 1; i < gamesData.length; i++) {
      if (!gamesData[i][1]) continue;
      games.push(rowToGame_(gamesData[i], activeIdx));
    }
  } catch (err) {
    Logger.log('Sheet read failed, using fallback games: ' + err.message);
  }

  if (games.length === 0) {
    games = getMasterGamesData().map(r => rowToGame_(r, 13));
  }

  const data = { config: config, games: games };
  try { cache.put(CONFIG_CACHE_KEY, JSON.stringify(data), CONFIG_CACHE_SECONDS); } catch (e) {}
  return data;
}

// One-time, additive migration: adds an "Active" column so admins can hide games.
// Rows the admin had renamed to "Hidden" start as FALSE.
function addActiveColumn_(sheet, data) {
  try {
    const col = data[0].length + 1;
    sheet.getRange(1, col).setValue('Active').setFontWeight('bold').setBackground('#A30B0B').setFontColor('#FFFFFF');
    const vals = [];
    for (let i = 1; i < data.length; i++) {
      vals.push([data[i][1] ? !/^hidden$/i.test(String(data[i][1]).trim()) : '']);
    }
    if (vals.length) sheet.getRange(2, col, vals.length, 1).setValues(vals);
    data[0].push('Active');
    for (let i = 1; i < data.length; i++) data[i].push(vals[i - 1][0]);
    return col - 1;
  } catch (e) {
    Logger.log('Could not add Active column: ' + e.message);
    return -1;
  }
}

function buildConfig() {
  const data = loadSheetData_();
  const config = data.config;
  const now = new Date();

  let isRegOpen = parseBoolValue(config['RegistrationOpen'], true);
  const regDeadline = parseDateValue(config['RegistrationDeadline']);
  if (regDeadline && now > regDeadline) isRegOpen = false;

  let isEbOpen = parseBoolValue(config['EarlyBirdOpen'], true);
  const ebDeadline = parseDateValue(config['EarlyBirdDeadline']);
  if (ebDeadline && now > ebDeadline) isEbOpen = false;

  return {
    success: true,
    games: data.games.filter(g => g.active),
    isRegistrationOpen: isRegOpen,
    isEarlyBirdOpen: isEbOpen,
    bankTitle: config['BankTitle'] || 'Genesis Educational Service Pvt Ltd.',
    bankName: config['BankName'] || 'Bank ALFALAH',
    bankAccount: config['BankAccount'] || 'PK98ALFH0053001010451307',
    earlyBirdDeadline: ebDeadline ? ebDeadline.toISOString() : '',
    registrationDeadline: regDeadline ? regDeadline.toISOString() : '',
    eventName: config['EventName'] || 'TLH SPORTS FEST 2027',
    eventTagline: config['EventTagline'] || 'Ignite the Spirit of Sports 🔥',
    serverTime: now.toISOString()
  };
}

// Strip internal fields before sending to the browser
function publicConfig_(cfg) {
  return Object.assign({}, cfg, {
    games: cfg.games.map(g => {
      const out = Object.assign({}, g);
      delete out.active;
      return out;
    })
  });
}

// ── Eligibility & age ──
function getMaxAgeForCategory_(ageCategory) {
  const s = String(ageCategory || '').trim().toUpperCase();
  if (s === 'U15') return 15;
  if (s === 'U17') return 17;
  if (s === 'U19' || s === 'OPEN' || s === 'OPEN CATEGORY') return 19;
  return null;
}

function parseAgeYears_(val) {
  if (val === undefined || val === null || val === '') return null;
  const s = String(val).trim();
  if (/^\d{1,2}$/.test(s)) return Number(s);
  let d = null;
  let m;
  if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) {
    d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  } else if ((m = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/))) {
    d = new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
  } else {
    d = new Date(s);
  }
  if (!d || isNaN(d.getTime())) return null;
  const today = new Date();
  let age = today.getFullYear() - d.getFullYear();
  const md = today.getMonth() - d.getMonth();
  if (md < 0 || (md === 0 && today.getDate() < d.getDate())) age--;
  return age;
}

function isGameEligible_(game, gender, age, format) {
  if (game.gender !== 'Both' && game.gender !== gender) return false;
  const raw = String(game.ageCategory || '').toUpperCase();
  if (raw && raw.indexOf('ALL') === -1) {
    const tokens = raw.split(/[,;/|]+/).map(s => s.trim()).filter(Boolean);
    const target = String(age || '').toUpperCase();
    const ok = tokens.indexOf(target) !== -1 ||
      (target === 'OPEN CATEGORY' && (tokens.indexOf('OPEN') !== -1 || tokens.indexOf('OPEN CATEGORY') !== -1));
    if (!ok) return false;
  }
  const gf = String(game.format || game.type || '').toLowerCase();
  if (format === 'Individual') return gf !== 'team' && gf !== 'doubles';
  if (format === 'Team') return gf === 'team';
  if (format === 'Doubles') return gf === 'doubles';
  return true;
}

function isDriveUrl_(u) {
  return /^https:\/\/(drive|docs)\.google\.com\//.test(String(u || ''));
}

function fail_(msg) {
  return { success: false, error: msg };
}

// ── Registration ──
function handleRegistration(payload) {
  const config = buildConfig();
  if (!config.isRegistrationOpen) {
    return fail_('Online registrations for TLH Sports Fest 2027 are officially closed.');
  }

  // Idempotency: a retried submit returns the original result instead of a duplicate row
  const submissionId = str_(payload.submissionId, 80).replace(/[^a-zA-Z0-9_-]/g, '');
  const cache = CacheService.getScriptCache();
  if (submissionId) {
    const prev = cache.get('sub_' + submissionId);
    if (prev) return JSON.parse(prev);
  }

  // Look up the game on the server — never trust client-side fees or formats
  const gameName = str_(payload.game).toLowerCase();
  const game = config.games.filter(g => g.game.toLowerCase() === gameName)[0];
  if (!game) return fail_('Selected game is not available for registration. Please refresh the page.');

  const gender = str_(payload.gender);
  const ageCategory = str_(payload.ageCategory);
  const format = str_(payload.format) || game.format;
  if (gender !== 'Boys' && gender !== 'Girls') return fail_('Please select Boys or Girls.');
  if (AGE_CATEGORIES.indexOf(ageCategory) === -1) return fail_('Please select a valid age category.');
  if (!isGameEligible_(game, gender, ageCategory, format)) {
    return fail_(`${game.game} is not offered for ${gender} / ${ageCategory} / ${format}.`);
  }

  const isTeam = game.isTeamGame;
  const maxAge = getMaxAgeForCategory_(ageCategory);
  const needsPhoto = PHOTO_REQUIRED_AGES.indexOf(ageCategory) !== -1;

  const captain = {
    name: str_(payload.name, 120),
    email: str_(payload.email, 150),
    phone: str_(payload.phone, 30),
    dob: str_(payload.dob, 30),
    cnic: str_(payload.cnicNumber, 20),
    cnicUrl: str_(payload.cnicImageUrl, 300)
  };
  if (captain.name.length < 2) return fail_('Please enter the participant / captain full name.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(captain.email)) return fail_('Please enter a valid email address.');
  if (digits_(captain.phone).length < 10) return fail_('Please enter a valid phone number.');

  let members = Array.isArray(payload.teamMembers) ? payload.teamMembers.slice(0, 20).map(m => ({
    role: str_(m && m.role, 60) || 'Player',
    name: str_(m && m.name, 120),
    ageOrDob: str_(m && m.ageOrDob, 30),
    cnic: str_(m && m.cnic, 20),
    cnicUrl: str_(m && m.cnicUrl, 300)
  })) : [];
  if (!members.length) {
    members = [{ role: isTeam ? 'Team Captain / Head' : 'Participant', name: captain.name, ageOrDob: captain.dob, cnic: captain.cnic, cnicUrl: captain.cnicUrl }];
  }

  if (isTeam) {
    if (members.length < game.minPlayers || members.length > game.maxPlayers) {
      return fail_(`${game.game} needs ${game.minPlayers === game.maxPlayers ? game.minPlayers : game.minPlayers + '–' + game.maxPlayers} players (received ${members.length}).`);
    }
    if (!str_(payload.teamName)) return fail_('Please enter a team name.');
    if (!str_(payload.school)) return fail_('Please enter the school / institution.');
  } else {
    members = members.slice(0, 1);
    if (!str_(payload.school)) return fail_('Please enter the school / institution.');
  }

  for (let i = 0; i < members.length; i++) {
    const m = members[i];
    const label = m.name || 'Player #' + (i + 1);
    if (m.name.length < 2) return fail_(`Please enter the full name for player #${i + 1}.`);
    if (digits_(m.cnic).length !== 13) return fail_(`"${label}": CNIC / B-Form number must be 13 digits.`);
    const age = parseAgeYears_(m.ageOrDob);
    if (age === null || age < 4 || age > 99) return fail_(`"${label}": please enter a valid date of birth or age.`);
    if (maxAge !== null && age > maxAge) {
      return fail_(`Player "${label}" exceeds the maximum accepted age (${maxAge} years) for ${ageCategory}.`);
    }
    if (m.cnicUrl && !isDriveUrl_(m.cnicUrl)) return fail_(`"${label}": invalid ID photo link.`);
    if (needsPhoto && !m.cnicUrl) return fail_(`"${label}": CNIC / B-Form photo is required for ${ageCategory}.`);
  }
  // Captain fields mirror the first roster entry
  captain.cnic = captain.cnic || members[0].cnic;
  captain.cnicUrl = captain.cnicUrl || members[0].cnicUrl;
  if (digits_(captain.cnic).length !== 13) return fail_('CNIC / B-Form number must be 13 digits.');

  const paymentProofUrl = str_(payload.paymentProofUrl, 300);
  if (!isDriveUrl_(paymentProofUrl)) return fail_('Payment proof upload is missing. Please attach it and submit again.');

  const isEarlyBird = config.isEarlyBirdOpen && game.earlyFee > 0;
  const feePaid = isEarlyBird ? game.earlyFee : game.regularFee;
  const tier = isEarlyBird ? 'Early Bird Discount 🐦' : 'Regular Fee';
  const now = new Date();

  const data = {
    game: game.game, format: game.format, category: game.category, gender: gender, ageCategory: ageCategory,
    name: captain.name, email: captain.email, phone: captain.phone, dob: captain.dob,
    school: str_(payload.school, 150), teamName: str_(payload.teamName, 100), chaperone: str_(payload.chaperone, 150),
    teamMembers: members
  };

  // Serialise ID allocation + append so concurrent submissions never collide
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  let regId, sheet, rowNum, emailCol, result;
  try {
    if (submissionId) {
      const prev = cache.get('sub_' + submissionId);
      if (prev) return JSON.parse(prev);
    }
    if (isTeam) {
      sheet = getOrCreateSheet(SHEET_TEAM_REG, TEAM_HEADERS, '#E8550C');
      regId = 'TLH-TEAM-' + Utilities.formatDate(now, TZ, 'yyyyMMdd') + '-' + nextSeq_('SEQ_TEAM', sheet);
      const membersSummary = rosterText_(members);
      const row = [
        now, regId, data.game, data.format, data.category, gender, ageCategory,
        data.teamName, data.school, data.chaperone,
        data.name, text_(data.dob), text_(data.phone), data.email,
        text_(captain.cnic), captain.cnicUrl,
        members.length, membersSummary,
        paymentProofUrl, game.earlyFee, game.regularFee, feePaid, tier,
        'Pending Payment Verification', 'No'
      ].map(cell_);
      sheet.appendRow(row);
      emailCol = 25;
    } else {
      sheet = getOrCreateSheet(SHEET_INDIVIDUAL_REG, IND_HEADERS, '#A30B0B');
      regId = 'TLH-IND-' + Utilities.formatDate(now, TZ, 'yyyyMMdd') + '-' + nextSeq_('SEQ_IND', sheet);
      const row = [
        now, regId, data.game, data.category, data.format, gender, ageCategory,
        data.name, text_(data.dob), text_(data.phone), data.email, data.school,
        text_(captain.cnic), captain.cnicUrl, paymentProofUrl,
        game.earlyFee, game.regularFee, feePaid, tier,
        'Pending Payment Verification', 'No'
      ].map(cell_);
      sheet.appendRow(row);
      emailCol = 21;
    }
    rowNum = sheet.getLastRow();
    result = {
      success: true,
      regId: regId,
      type: isTeam ? 'Team' : 'Individual',
      feePaid: feePaid,
      isEarlyBird: isEarlyBird,
      emailSent: false,
      message: (isTeam ? 'Team' : 'Individual') + ' registration submitted successfully!'
    };
    if (submissionId) cache.put('sub_' + submissionId, JSON.stringify(result), SUBMISSION_CACHE_SECONDS);
  } finally {
    lock.releaseLock();
  }

  // Email outside the lock so a slow mail call never blocks other registrations
  try {
    if (isTeam) sendTeamConfirmationEmail(data, regId, feePaid, isEarlyBird);
    else sendIndividualConfirmationEmail(data, regId, feePaid, isEarlyBird);
    result.emailSent = true;
    sheet.getRange(rowNum, emailCol).setValue('Yes');
    if (submissionId) cache.put('sub_' + submissionId, JSON.stringify(result), SUBMISSION_CACHE_SECONDS);
  } catch (e) {
    Logger.log('Confirmation email error: ' + e.message);
  }
  return result;
}

// Roster text stored in the team sheet (parsed back by parseRoster_ in Admin.js)
function rosterText_(members) {
  return members.map((m, idx) => {
    let line = `${idx + 1}. [${m.role || 'Player'}] ${m.name} (DOB/Age: ${m.ageOrDob || 'N/A'}, CNIC: ${m.cnic || 'N/A'}`;
    if (m.cnicUrl) line += `, CNIC Doc: ${m.cnicUrl}`;
    return line + ')';
  }).join('\n');
}

// Sequential registration number per sheet (caller must hold the script lock).
// Never goes backwards even if admins delete rows.
function nextSeq_(propKey, sheet) {
  const props = PropertiesService.getScriptProperties();
  const stored = Number(props.getProperty(propKey)) || 0;
  const next = Math.max(stored + 1, sheet.getLastRow());
  props.setProperty(propKey, String(next));
  return String(next).padStart(4, '0');
}

// ── Emails ──
function emailShell_(subtitle, inner) {
  return `
  <div style="font-family:'Poppins',Arial,sans-serif;max-width:640px;margin:0 auto;background:#FFF6EE;border-radius:12px;overflow:hidden;border:1px solid #e8cbb5;">
    <div style="background:linear-gradient(135deg,#A30B0B,#E8550C,#FFB020);padding:28px 20px;text-align:center;">
      <h1 style="color:#FFFFFF;font-size:26px;margin:0;letter-spacing:2px;">TLH SPORTS FEST 2027</h1>
      <p style="color:#FFF6EE;font-size:13px;margin:6px 0 0;font-weight:500;">${subtitle}</p>
    </div>
    <div style="padding:24px;">${inner}</div>
    <div style="background:#140A06;padding:14px;text-align:center;">
      <p style="color:#FFF6EE;font-size:11px;margin:0;">TLH Sports Fest 2027 • Genesis Educational Services Pvt Ltd.</p>
    </div>
  </div>`;
}

function emailRows_(rows) {
  return rows.map((r, i) =>
    `<tr${i % 2 === 0 ? ' style="background:#A30B0B11;"' : ''}><td style="padding:8px 12px;font-weight:600;color:#A30B0B;width:40%;">${r[0]}</td><td style="padding:8px 12px;${r[2] || ''}">${r[1]}</td></tr>`
  ).join('');
}

function feeText_(feePaid, isEarlyBird) {
  return `Rs. ${Number(feePaid).toLocaleString()} ${isEarlyBird ? '(Early Bird Discount 🐦)' : '(Regular Fee)'}`;
}

function sendIndividualConfirmationEmail(data, regId, feePaid, isEarlyBird) {
  const rows = emailRows_([
    ['Registration ID', esc_(regId), 'font-weight:700;'],
    ['Event / Game', esc_(data.game), 'font-weight:700;'],
    ['Category', `${esc_(data.category)} (${esc_(data.format || 'Individual')})`],
    ['Age Bracket & Gender', `${esc_(data.ageCategory)} (${esc_(data.gender)})`],
    ['Participant Name', esc_(data.name)],
    ['School / Institution', esc_(data.school || '-')],
    ['Fee Status', feeText_(feePaid, isEarlyBird), 'font-weight:700;color:#2E7D32;'],
    ['Verification Status', 'Pending Payment Verification', 'color:#E8550C;font-weight:600;']
  ]);
  const inner = `
      <p style="color:#2A1710;font-size:15px;margin-top:0;">Dear <strong>${esc_(data.name)}</strong>,</p>
      <p style="color:#2A1710;font-size:13px;line-height:1.5;">Thank you for registering for <strong>TLH Sports Fest 2027</strong>! Your submission has been recorded under Registration ID <strong style="color:#A30B0B;">${esc_(regId)}</strong>.</p>
      <div style="background:#FFFFFF;border-radius:8px;border:1px solid #E8550C33;overflow:hidden;margin:16px 0;">
        <table style="width:100%;border-collapse:collapse;font-size:13px;color:#2A1710;">${rows}</table>
      </div>
      <div style="background:#fff4d9;border-left:4px solid #FFB020;padding:12px;border-radius:4px;margin-top:16px;">
        <p style="margin:0;font-size:12px;color:#704800;line-height:1.4;"><strong>Next Steps:</strong> The management team is reviewing your payment screenshot and age credentials. You will receive official match fixtures and schedules shortly.</p>
      </div>`;
  MailApp.sendEmail({
    to: data.email,
    subject: `🔥 TLH Sports Fest 2027 Registration Receipt [${regId}]`,
    htmlBody: emailShell_('Individual Participant Registration Receipt', inner),
    name: 'TLH Sports Fest 2027'
  });
}

function sendTeamConfirmationEmail(data, regId, feePaid, isEarlyBird) {
  const members = data.teamMembers || [];
  const memberRows = members.map((m, i) => `
        <tr style="border-bottom:1px solid #ebd9cd;">
          <td style="padding:6px 10px;font-size:12px;color:#666;">#${i + 1} [${esc_(m.role || 'Player')}]</td>
          <td style="padding:6px 10px;font-size:12px;font-weight:600;">${esc_(m.name)}</td>
          <td style="padding:6px 10px;font-size:12px;color:#555;">Age/DOB: ${esc_(m.ageOrDob || '-')}</td>
          <td style="padding:6px 10px;font-size:12px;color:#555;">CNIC: ${esc_(m.cnic || '-')}</td>
        </tr>`).join('');
  const tableRows = [
    ['Registration ID', esc_(regId), 'font-weight:700;'],
    ['Team Name', esc_(data.teamName), 'font-weight:700;color:#E8550C;'],
    ['Event / Sport', `${esc_(data.game)} (${esc_(data.format)})`, 'font-weight:700;'],
    ['Age Bracket & Gender', `${esc_(data.ageCategory)} (${esc_(data.gender)})`],
    ['School / Institution', esc_(data.school || '-')],
    ['Captain Contact', `${esc_(data.name)} • ${esc_(data.phone)}`]
  ];
  if (data.chaperone) tableRows.push(['Chaperone / Coach', esc_(data.chaperone)]);
  tableRows.push(['Fee Status', feeText_(feePaid, isEarlyBird), 'font-weight:700;color:#2E7D32;']);
  const inner = `
      <p style="color:#2A1710;font-size:15px;margin-top:0;">Dear Captain <strong>${esc_(data.name)}</strong>,</p>
      <p style="color:#2A1710;font-size:13px;line-height:1.5;">Your team <strong>"${esc_(data.teamName || data.game)}"</strong> has been successfully registered for <strong>${esc_(data.game)}</strong> at TLH Sports Fest 2027 under Registration ID <strong style="color:#A30B0B;">${esc_(regId)}</strong>.</p>
      <div style="background:#FFFFFF;border-radius:8px;border:1px solid #E8550C33;overflow:hidden;margin:16px 0;">
        <table style="width:100%;border-collapse:collapse;font-size:13px;color:#2A1710;">${emailRows_(tableRows)}</table>
      </div>
      <div style="margin:16px 0;">
        <h4 style="font-size:13px;color:#A30B0B;margin:0 0 6px;">Squad Roster Details (${members.length} Players):</h4>
        <div style="background:#FFFFFF;border-radius:6px;border:1px solid #ebd9cd;overflow:hidden;">
          <table style="width:100%;border-collapse:collapse;">${memberRows}</table>
        </div>
      </div>
      <div style="background:#fff4d9;border-left:4px solid #FFB020;padding:12px;border-radius:4px;margin-top:16px;">
        <p style="margin:0;font-size:12px;color:#704800;line-height:1.4;"><strong>Next Steps:</strong> Team documents and payment proof are under review. Fixtures, captain briefing links, and schedule brackets will be emailed prior to the event.</p>
      </div>`;
  MailApp.sendEmail({
    to: data.email,
    subject: `🔥 TLH Sports Fest 2027 Team Registration [${regId}] — ${data.teamName || data.game}`,
    htmlBody: emailShell_('Official Team / Squad Registration Receipt', inner),
    name: 'TLH Sports Fest 2027'
  });
}

// ── Google Drive folders ──
function findChildFolder_(parent, name) {
  const it = parent.getFoldersByName(name);
  while (it.hasNext()) {
    const f = it.next();
    if (!f.isTrashed()) return f;
  }
  return parent.createFolder(name);
}

// Folders are kept private (owner + people it is explicitly shared with).
// Individual files are link-viewable so the sheet links open for admins.
function makeFolderPrivate_(folder) {
  try {
    if (folder.getSharingAccess() !== DriveApp.Access.PRIVATE) {
      folder.setSharing(DriveApp.Access.PRIVATE, DriveApp.Permission.NONE);
    }
  } catch (e) {
    Logger.log('Could not restrict folder sharing: ' + e.message);
  }
}

// Fast path: cached subfolder IDs, no lock, no sheet access.
function getUploadTargetFolder_(isCnic) {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty(isCnic ? 'CNIC_FOLDER_ID' : 'PAYMENT_FOLDER_ID');
  if (id) {
    try {
      const f = DriveApp.getFolderById(id);
      if (!f.isTrashed()) return f;
    } catch (e) {}
  }
  const folders = getUploadFolders();
  return isCnic ? folders.cnicFolder : folders.paymentFolder;
}

function getUploadFolders() {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const props = PropertiesService.getScriptProperties();
    let rootFolderId = '';
    let configSheet = null;
    let firstUploadRow = -1;
    const duplicateRows = [];

    try {
      configSheet = getOrCreateSheet(SHEET_CONFIG, ['Key', 'Value']);
      const data = configSheet.getDataRange().getValues();
      for (let i = 1; i < data.length; i++) {
        if (String(data[i][0]).trim() === 'UploadFolderId') {
          if (firstUploadRow === -1) firstUploadRow = i + 1;
          else duplicateRows.push(i + 1);
          const candidateId = String(data[i][1] || '').trim();
          if (candidateId && !rootFolderId) rootFolderId = candidateId;
        }
      }
    } catch (e) {}

    if (!rootFolderId) rootFolderId = String(props.getProperty('UPLOAD_FOLDER_ID') || '').trim();

    let rootFolder = null;
    if (rootFolderId) {
      try {
        const candidate = DriveApp.getFolderById(rootFolderId);
        if (candidate && !candidate.isTrashed()) rootFolder = candidate;
      } catch (e) {}
    }
    if (!rootFolder) {
      const existing = DriveApp.getFoldersByName(UPLOAD_ROOT_NAME);
      while (existing.hasNext()) {
        const f = existing.next();
        if (!f.isTrashed()) { rootFolder = f; break; }
      }
    }
    if (!rootFolder) rootFolder = DriveApp.createFolder(UPLOAD_ROOT_NAME);

    const finalFolderId = rootFolder.getId();
    props.setProperty('UPLOAD_FOLDER_ID', finalFolderId);

    try {
      if (configSheet) {
        if (firstUploadRow !== -1) configSheet.getRange(firstUploadRow, 2).setValue(finalFolderId);
        else configSheet.appendRow(['UploadFolderId', finalFolderId]);
        for (let r = duplicateRows.length - 1; r >= 0; r--) configSheet.deleteRow(duplicateRows[r]);
      }
    } catch (e) {}

    const cnicFolder = findChildFolder_(rootFolder, 'CNIC & B-Form Photos');
    const paymentFolder = findChildFolder_(rootFolder, 'Payment Receipts');
    [rootFolder, cnicFolder, paymentFolder].forEach(makeFolderPrivate_);

    props.setProperty('CNIC_FOLDER_ID', cnicFolder.getId());
    props.setProperty('PAYMENT_FOLDER_ID', paymentFolder.getId());
    return { rootFolder: rootFolder, cnicFolder: cnicFolder, paymentFolder: paymentFolder };
  } finally {
    lock.releaseLock();
  }
}

// ── File upload ──
function handleFileUpload(payload) {
  const config = buildConfig();
  if (!config.isRegistrationOpen) return fail_('Online registrations are currently closed.');

  const isCnic = (payload.fileType === 'cnic' || payload.fileType === 'member_cnic');
  const mime = str_(payload.mimeType, 60).toLowerCase() || 'image/jpeg';
  const ext = ALLOWED_MIME[mime];
  if (!ext) return fail_('Only image or PDF files can be uploaded.');

  const cleanBase64 = String(payload.fileData || '').replace(/^data:[^;]+;base64,/, '');
  if (!cleanBase64) return fail_('Empty file.');
  if (cleanBase64.length * 0.75 > MAX_UPLOAD_BYTES) return fail_('File is too large (max 8 MB).');
  const decoded = Utilities.base64Decode(cleanBase64);

  const clean = (s) => String(s || '').replace(/[^a-zA-Z0-9_-]/g, '_').replace(/_+/g, '_').substring(0, 90);
  const prefix = clean(payload.prefix) || (isCnic ? 'CNIC' : 'PAYMENT');
  const timestamp = Utilities.formatDate(new Date(), TZ, 'yyyyMMdd_HHmmss');
  const rand = Utilities.getUuid().substring(0, 4);
  const finalFileName = `${prefix}_${timestamp}_${rand}.${ext}`;

  const file = getUploadTargetFolder_(isCnic).createFile(Utilities.newBlob(decoded, mime, finalFileName));
  file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);

  return { success: true, fileUrl: file.getUrl(), fileId: file.getId(), fileName: finalFileName };
}

// ── Admin: overwrite Games tab from code (destructive for that tab only) ──
function syncGamesSheet() {
  const gamesSheet = getOrCreateSheet(SHEET_GAMES, GAME_HEADERS);
  gamesSheet.clear();
  gamesSheet.getRange(1, 1, 1, GAME_HEADERS.length).setValues([GAME_HEADERS]).setFontWeight('bold').setBackground('#A30B0B').setFontColor('#FFFFFF');
  const gamesData = getMasterGamesData();
  gamesSheet.getRange(2, 1, gamesData.length, GAME_HEADERS.length).setValues(gamesData);
  CacheService.getScriptCache().remove(CONFIG_CACHE_KEY);
  const folders = getUploadFolders();
  return {
    success: true,
    gamesCount: gamesData.length,
    uploadFolderId: folders.rootFolder.getId(),
    message: 'Games sheet synced from code.'
  };
}

// ── Admin: create missing tabs / config keys. Never deletes or overwrites data. ──
function setupSheets() {
  const props = PropertiesService.getScriptProperties();
  const configSheet = getOrCreateSheet(SHEET_CONFIG, ['Key', 'Value']);
  if (configSheet.getLastRow() === 0) {
    configSheet.getRange(1, 1, 1, 2).setValues([['Key', 'Value']]).setFontWeight('bold').setBackground('#A30B0B').setFontColor('#FFFFFF');
  }
  const existingKeys = {};
  const existing = configSheet.getDataRange().getValues();
  for (let i = 1; i < existing.length; i++) existingKeys[String(existing[i][0]).trim()] = true;

  const defaults = [
    ['EventName', 'TLH SPORTS FEST 2027'],
    ['EventTagline', 'Ignite the Spirit of Sports 🔥'],
    ['BankName', 'Bank ALFALAH'],
    ['BankTitle', 'Genesis Educational Service Pvt Ltd.'],
    ['BankAccount', 'PK98ALFH0053001010451307'],
    ['EarlyBirdDeadline', '2027-01-15T23:59:59'],
    ['RegistrationDeadline', '2027-01-31T23:59:59'],
    ['RegistrationOpen', 'TRUE'],
    ['EarlyBirdOpen', 'TRUE'],
    ['UploadFolderId', String(props.getProperty('UPLOAD_FOLDER_ID') || '')]
  ].filter(r => !existingKeys[r[0]]);
  if (defaults.length) {
    configSheet.getRange(configSheet.getLastRow() + 1, 1, defaults.length, 2).setValues(defaults);
  }

  const gamesSheet = getOrCreateSheet(SHEET_GAMES, GAME_HEADERS);
  if (gamesSheet.getLastRow() <= 1) {
    const gamesData = getMasterGamesData();
    gamesSheet.getRange(2, 1, gamesData.length, GAME_HEADERS.length).setValues(gamesData);
  }

  getOrCreateSheet(SHEET_INDIVIDUAL_REG, IND_HEADERS, '#A30B0B');
  getOrCreateSheet(SHEET_TEAM_REG, TEAM_HEADERS, '#E8550C');

  CacheService.getScriptCache().remove(CONFIG_CACHE_KEY);
  return 'Setup completed successfully!';
}
