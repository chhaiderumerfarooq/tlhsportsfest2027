// ============================================================
// TLH SPORTS FEST 2027 — Management (admin) API
//
// Used by the management dashboard:
//   https://chhaiderumerfarooq.github.io/tlhsportsfest2027_Management/
//
// POST actions (JSON body, text/plain):
//   adminLogin  {username, password}            -> {token, user}
//   adminLogout {token}
//   adminData   {token}                         -> {registrations, user}
//   adminUpdate {token, regId, changes:{paymentCheck?, idCheck?, notes?}}
//   adminLogs   {token, limit?}                 -> {logs}   (Admin role only)
//
// Sheets:
//   Users  — Username | Password | Name | Role | Active | Last Login
//            Type a plain password; it is replaced with a salted hash
//            immediately (onEdit) or at the latest on the next login.
//            Role: Admin (review + logs) | Verifier (review) | Viewer (read only)
//   Logs   — every login and change made from the dashboard
// ============================================================

const SHEET_USERS = 'Users';
const SHEET_LOGS  = 'Logs';
const USER_HEADERS = ['Username', 'Password', 'Name', 'Role', 'Active', 'Last Login'];
const LOG_HEADERS  = ['Timestamp', 'User', 'Action', 'Reg ID', 'Field', 'Old Value', 'New Value', 'Details'];
const REVIEW_HEADERS = ['Payment Check', 'ID Check', 'Reviewed By', 'Reviewed At', 'Admin Notes'];
const SESSION_SECONDS = 21600;        // 6 hours (CacheService maximum)
const MAX_LOGIN_FAILURES = 5;
const LOCKOUT_SECONDS = 900;
const CHECK_VALUES = ['', 'Verified', 'Rejected'];
const ROLES = ['Super Admin', 'Admin', 'Verifier', 'Viewer'];

function handleAdmin_(action, payload) {
  if (action === 'adminLogin') return adminLogin_(payload);

  const session = getSession_(payload.token);
  if (!session) return { success: false, error: 'Session expired. Please sign in again.', authError: true };

  if (action === 'adminLogout') {
    CacheService.getScriptCache().remove('sess_' + payload.token);
    writeLog_(session.username, 'LOGOUT', '', '', '', '', '');
    return { success: true };
  }
  if (action === 'adminData') {
    return { success: true, user: session, registrations: readAllRegistrations_(), serverTime: new Date().toISOString() };
  }
  if (action === 'adminUpdate') {
    if (session.role === 'Viewer') return { success: false, error: 'Your account is view-only.' };
    return adminUpdate_(session, payload);
  }
  if (action === 'adminLogs') {
    if (session.role !== 'Admin' && session.role !== 'Super Admin') return { success: false, error: 'Only Admin accounts can view logs.' };
    return { success: true, logs: readLogs_(Number(payload.limit) || 300) };
  }
  if (SUPER_ACTIONS.indexOf(action) !== -1) {
    if (session.role !== 'Super Admin') return { success: false, error: 'Only the Super Admin can do this.' };
    return handleSuperAdmin_(action, session, payload);
  }
  return { success: false, error: 'Unknown action' };
}

// ── Users & authentication ──
function getUsersSheet_() {
  const sheet = getOrCreateSheet(SHEET_USERS, USER_HEADERS, '#140A06');
  try { sheet.getRange('B:B').setNumberFormat('@'); } catch (e) {}
  return sheet;
}

function isHashed_(v) {
  return /^sha256\$[0-9a-f]+\$[0-9a-f]{64}$/.test(String(v || ''));
}

function sha256Hex_(s) {
  const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8);
  return bytes.map(b => ('0' + (b & 0xff).toString(16)).slice(-2)).join('');
}

function hashPassword_(plain) {
  const salt = sha256Hex_(Utilities.getUuid() + Math.random()).substring(0, 16);
  return 'sha256$' + salt + '$' + sha256Hex_(salt + ':' + plain);
}

function verifyPassword_(plain, stored) {
  const parts = String(stored).split('$');
  if (parts.length !== 3) return false;
  return sha256Hex_(parts[1] + ':' + plain) === parts[2];
}

function normRole_(r) {
  const s = String(r || '').trim().toLowerCase().replace(/[\s_-]+/g, ' ').replace(/^superadmin$/, 'super admin');
  const found = ROLES.filter(x => x.toLowerCase() === s)[0];
  return found || 'Verifier';
}

// Reads users, hashing any plain-text passwords in place. Returns [{row, username, ...}]
function loadUsers_() {
  const sheet = getUsersSheet_();
  const data = sheet.getDataRange().getValues();
  const users = [];
  for (let i = 1; i < data.length; i++) {
    const username = String(data[i][0] || '').trim();
    if (!username) continue;
    let pw = String(data[i][1] || '');
    if (pw && !isHashed_(pw)) {
      pw = hashPassword_(pw);
      sheet.getRange(i + 1, 2).setValue(pw);
    }
    users.push({
      row: i + 1,
      username: username,
      passwordHash: pw,
      name: String(data[i][2] || '').trim() || username,
      role: normRole_(data[i][3]),
      active: parseBoolValue(data[i][4], true)
    });
  }
  return users;
}

function findUser_(username) {
  const u = String(username || '').trim().toLowerCase();
  return loadUsers_().filter(x => x.username.toLowerCase() === u)[0] || null;
}

function adminLogin_(payload) {
  const username = str_(payload.username, 100);
  const password = String(payload.password || '');
  if (!username || !password) return { success: false, error: 'Enter your username and password.' };

  const cache = CacheService.getScriptCache();
  const failKey = 'fail_' + username.toLowerCase();
  const fails = Number(cache.get(failKey)) || 0;
  if (fails >= MAX_LOGIN_FAILURES) {
    return { success: false, error: 'Too many failed attempts. Try again in 15 minutes.' };
  }

  const user = findUser_(username);
  if (!user || !user.active || !user.passwordHash || !verifyPassword_(password, user.passwordHash)) {
    cache.put(failKey, String(fails + 1), LOCKOUT_SECONDS);
    writeLog_(username, 'LOGIN_FAILED', '', '', '', '', user && !user.active ? 'Account inactive' : '');
    return { success: false, error: 'Incorrect username or password.' };
  }

  cache.remove(failKey);
  const token = Utilities.getUuid() + Utilities.getUuid().replace(/-/g, '');
  const session = { username: user.username, name: user.name, role: user.role };
  cache.put('sess_' + token, JSON.stringify(session), SESSION_SECONDS);
  try { getUsersSheet_().getRange(user.row, 6).setValue(new Date()); } catch (e) {}
  writeLog_(user.username, 'LOGIN', '', '', '', '', user.role);
  return { success: true, token: token, user: session, expiresInSeconds: SESSION_SECONDS };
}

// Validates the token and re-checks the account is still active (role changes apply at once)
function getSession_(token) {
  if (!token || !/^[0-9a-f-]{40,100}$/i.test(String(token))) return null;
  const cache = CacheService.getScriptCache();
  const raw = cache.get('sess_' + token);
  if (!raw) return null;
  const session = JSON.parse(raw);
  const user = findUser_(session.username);
  if (!user || !user.active) {
    cache.remove('sess_' + token);
    return null;
  }
  return { username: user.username, name: user.name, role: user.role };
}

// Simple trigger: hash a password the moment it is typed into the Users sheet
function onEdit(e) {
  try {
    const range = e && e.range;
    if (!range || range.getSheet().getName() !== SHEET_USERS) return;
    const sheet = range.getSheet();
    const firstCol = range.getColumn();
    const lastCol = firstCol + range.getNumColumns() - 1;
    if (firstCol > 2 || lastCol < 2) return;
    for (let r = range.getRow(); r < range.getRow() + range.getNumRows(); r++) {
      if (r === 1) continue;
      const cell = sheet.getRange(r, 2);
      const v = String(cell.getValue() || '');
      if (v && !isHashed_(v)) cell.setValue(hashPassword_(v));
    }
  } catch (err) {
    // Fallback: loadUsers_() hashes on the next login
  }
}

// ── Logs ──
function writeLog_(user, action, regId, field, oldVal, newVal, details) {
  try {
    const sheet = getOrCreateSheet(SHEET_LOGS, LOG_HEADERS, '#140A06');
    sheet.appendRow([new Date(), user, action, regId, field, oldVal, newVal, details].map(cell_));
  } catch (e) {
    Logger.log('Log write failed: ' + e.message);
  }
}

function readLogs_(limit) {
  const sheet = getOrCreateSheet(SHEET_LOGS, LOG_HEADERS, '#140A06');
  const last = sheet.getLastRow();
  if (last <= 1) return [];
  const n = Math.min(limit, last - 1);
  const rows = sheet.getRange(last - n + 1, 1, n, LOG_HEADERS.length).getValues();
  return rows.reverse().map(r => ({
    timestamp: r[0] instanceof Date ? r[0].toISOString() : String(r[0]),
    user: String(r[1]), action: String(r[2]), regId: String(r[3]), field: String(r[4]),
    oldValue: String(r[5]), newValue: String(r[6]), details: String(r[7])
  }));
}

// ── Registrations ──
// Adds the review columns to a registration sheet if missing; returns header -> column index (0-based)
function ensureReviewColumns_(sheet) {
  const lastCol = Math.max(sheet.getLastColumn ? sheet.getLastColumn() : 0, 1);
  let headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(h => String(h || '').trim());
  while (headers.length && !headers[headers.length - 1]) headers.pop();
  const missing = REVIEW_HEADERS.filter(h => headers.indexOf(h) === -1);
  if (missing.length) {
    sheet.getRange(1, headers.length + 1, 1, missing.length).setValues([missing])
      .setFontWeight('bold').setBackground('#140A06').setFontColor('#FFFFFF');
    headers = headers.concat(missing);
  }
  const idx = {};
  headers.forEach((h, i) => { if (h && !(h in idx)) idx[h] = i; });
  return idx;
}

function fmtDate_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, TZ, 'yyyy-MM-dd');
  return String(v === undefined || v === null ? '' : v);
}

// Restores leading zeros Sheets strips from phone numbers like 03001234567
function fmtPhone_(v) {
  if (typeof v === 'number') {
    const s = String(Math.round(v));
    return s.length === 10 && s[0] === '3' ? '0' + s : s;
  }
  return String(v || '');
}

function fmtCnic_(v) {
  if (typeof v === 'number') v = String(Math.round(v));
  const s = String(v || '');
  const d = s.replace(/[^0-9]/g, '');
  return d.length === 13 && s === d ? d.slice(0, 5) + '-' + d.slice(5, 12) + '-' + d.slice(12) : s;
}

// "1. [Role] Name (DOB/Age: x, CNIC: y, CNIC Doc: url)" -> member objects
function parseRoster_(text) {
  return String(text || '').split('\n').map(line => {
    const m = line.match(/^\s*\d+\.\s*\[(.*?)\]\s*(.*?)\s*\(DOB\/Age:\s*(.*?),\s*CNIC:\s*(.*?)(?:,\s*CNIC Doc:\s*(\S+?))?\)\s*$/);
    if (!m) return null;
    return { role: m[1], name: m[2], dob: m[3] === 'N/A' ? '' : m[3], cnic: m[4] === 'N/A' ? '' : m[4], cnicUrl: m[5] || '' };
  }).filter(Boolean);
}

// Converts one sheet row into the registration object the dashboard uses
function rowToReg_(row, idx, isTeam) {
  const g = (h) => (h in idx ? row[idx[h]] : '');
  const ts = g('Timestamp');
  const regId = String(g('Reg ID') || '').trim();
  const reg = {
    regId: regId,
    type: isTeam ? 'Team' : 'Individual',
    timestamp: ts instanceof Date ? ts.toISOString() : String(ts || ''),
    game: String(g('Event / Game')),
    category: String(g('Category')),
    format: String(g('Format')),
    gender: String(g('Gender')),
    ageCategory: String(g('Age Category')),
    school: String(g('School / Institution')),
    paymentUrl: String(g('Payment Proof URL')),
    earlyFee: Number(g('Early Fee')) || 0,
    regularFee: Number(g('Regular Fee')) || 0,
    feePaid: Number(g('Fee Paid')) || 0,
    tier: String(g('Pricing Tier')),
    verificationStatus: String(g('Verification Status')),
    emailSent: String(g('Email Sent')),
    paymentCheck: String(g('Payment Check') || ''),
    idCheck: String(g('ID Check') || ''),
    reviewedBy: String(g('Reviewed By') || ''),
    reviewedAt: (function (v) { return v instanceof Date ? v.toISOString() : String(v || ''); })(g('Reviewed At')),
    notes: String(g('Admin Notes') || '')
  };
  if (isTeam) {
    reg.teamName = String(g('Team Name'));
    reg.chaperone = String(g('Chaperone / Coach'));
    reg.name = String(g('Captain Name'));
    reg.dob = fmtDate_(g('Captain DOB / Age'));
    reg.phone = fmtPhone_(g('Captain Phone'));
    reg.email = String(g('Captain Email'));
    reg.cnic = fmtCnic_(g('Captain CNIC'));
    reg.cnicUrl = String(g('Captain CNIC Photo URL'));
    reg.squadCount = Number(g('Total Squad Count')) || 0;
    reg.members = parseRoster_(g('Complete Squad Roster Summary'));
    if (!reg.members.length) {
      reg.members = [{ role: 'Captain', name: reg.name, dob: reg.dob, cnic: reg.cnic, cnicUrl: reg.cnicUrl }];
    }
  } else {
    reg.teamName = '';
    reg.chaperone = '';
    reg.name = String(g('Participant Name'));
    reg.dob = fmtDate_(g('Date of Birth'));
    reg.phone = fmtPhone_(g('Phone / WhatsApp'));
    reg.email = String(g('Email Address'));
    reg.cnic = fmtCnic_(g('CNIC / B-Form Number'));
    reg.cnicUrl = String(g('CNIC Photo URL'));
    reg.squadCount = 1;
    reg.members = [{ role: 'Participant', name: reg.name, dob: reg.dob, cnic: reg.cnic, cnicUrl: reg.cnicUrl }];
  }
  return reg;
}

function regSheetFor_(isTeam) {
  return isTeam
    ? getOrCreateSheet(SHEET_TEAM_REG, TEAM_HEADERS, '#E8550C')
    : getOrCreateSheet(SHEET_INDIVIDUAL_REG, IND_HEADERS, '#A30B0B');
}

function readSheetRegistrations_(sheetName, headers, color, isTeam) {
  const sheet = getOrCreateSheet(sheetName, headers, color);
  const idx = ensureReviewColumns_(sheet);
  const data = sheet.getDataRange().getValues();
  const out = [];
  for (let i = 1; i < data.length; i++) {
    if (!String(data[i][idx['Reg ID']] || '').trim()) continue;
    out.push(rowToReg_(data[i], idx, isTeam));
  }
  return out;
}

function readAllRegistrations_() {
  const all = readSheetRegistrations_(SHEET_INDIVIDUAL_REG, IND_HEADERS, '#A30B0B', false)
    .concat(readSheetRegistrations_(SHEET_TEAM_REG, TEAM_HEADERS, '#E8550C', true));
  all.sort((a, b) => String(b.timestamp).localeCompare(String(a.timestamp)));
  return all;
}

function overallStatus_(paymentCheck, idCheck) {
  if (paymentCheck === 'Rejected' || idCheck === 'Rejected') return 'Rejected';
  if (paymentCheck === 'Verified' && idCheck === 'Verified') return 'Verified';
  if (paymentCheck === 'Verified') return 'Payment Verified — ID Pending';
  if (idCheck === 'Verified') return 'ID Verified — Payment Pending';
  return 'Pending Payment Verification';
}

function adminUpdate_(session, payload) {
  const regId = str_(payload.regId, 60);
  const changes = payload.changes || {};
  if (!/^TLH-(IND|TEAM)-/.test(regId)) return { success: false, error: 'Invalid registration ID.' };

  const fields = {};
  if ('paymentCheck' in changes) {
    if (CHECK_VALUES.indexOf(changes.paymentCheck) === -1) return { success: false, error: 'Invalid payment status.' };
    fields['Payment Check'] = changes.paymentCheck;
  }
  if ('idCheck' in changes) {
    if (CHECK_VALUES.indexOf(changes.idCheck) === -1) return { success: false, error: 'Invalid ID status.' };
    fields['ID Check'] = changes.idCheck;
  }
  if ('notes' in changes) fields['Admin Notes'] = str_(changes.notes, 2000);
  if (!Object.keys(fields).length) return { success: false, error: 'Nothing to update.' };

  const isTeam = regId.indexOf('TLH-TEAM-') === 0;
  const sheet = isTeam
    ? getOrCreateSheet(SHEET_TEAM_REG, TEAM_HEADERS, '#E8550C')
    : getOrCreateSheet(SHEET_INDIVIDUAL_REG, IND_HEADERS, '#A30B0B');

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const idx = ensureReviewColumns_(sheet);
    const data = sheet.getDataRange().getValues();
    let rowNum = -1;
    for (let i = 1; i < data.length; i++) {
      if (String(data[i][idx['Reg ID']]).trim() === regId) { rowNum = i + 1; break; }
    }
    if (rowNum === -1) return { success: false, error: 'Registration not found: ' + regId };
    const row = data[rowNum - 1];

    const now = new Date();
    let changed = 0;
    Object.keys(fields).forEach(h => {
      const oldVal = String(row[idx[h]] === undefined ? '' : row[idx[h]]);
      const newVal = fields[h];
      if (oldVal === newVal) return;
      sheet.getRange(rowNum, idx[h] + 1).setValue(cell_(newVal));
      row[idx[h]] = newVal;
      changed++;
      writeLog_(session.username, 'UPDATE', regId, h, oldVal, newVal, '');
    });

    if (changed) {
      const pay = String(row[idx['Payment Check']] || '');
      const id = String(row[idx['ID Check']] || '');
      const status = overallStatus_(pay, id);
      const statusCol = idx['Verification Status'];
      if (statusCol !== undefined && String(row[statusCol]) !== status) {
        writeLog_(session.username, 'STATUS', regId, 'Verification Status', String(row[statusCol]), status, '');
        sheet.getRange(rowNum, statusCol + 1).setValue(status);
      }
      sheet.getRange(rowNum, idx['Reviewed By'] + 1).setValue(session.name || session.username);
      sheet.getRange(rowNum, idx['Reviewed At'] + 1).setValue(now);
    }
  } finally {
    lock.releaseLock();
  }

  const updated = readSheetRegistrations_(
    isTeam ? SHEET_TEAM_REG : SHEET_INDIVIDUAL_REG,
    isTeam ? TEAM_HEADERS : IND_HEADERS,
    isTeam ? '#E8550C' : '#A30B0B',
    isTeam
  ).filter(r => r.regId === regId)[0];
  return { success: true, registration: updated };
}

// Editor helper: creates the Users and Logs tabs and the review columns
function adminSetupManagement() {
  getUsersSheet_();
  getOrCreateSheet(SHEET_LOGS, LOG_HEADERS, '#140A06');
  ensureReviewColumns_(getOrCreateSheet(SHEET_INDIVIDUAL_REG, IND_HEADERS, '#A30B0B'));
  ensureReviewColumns_(getOrCreateSheet(SHEET_TEAM_REG, TEAM_HEADERS, '#E8550C'));
  return 'Management sheets ready.';
}
