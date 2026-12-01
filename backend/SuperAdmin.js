// ============================================================
// TLH SPORTS FEST 2027 — Super Admin API
// Only accounts with Role = "Super Admin" in the Users sheet can call these.
//
//   adminGetSettings     {token}  -> {config, games (incl. hidden), gamesVersion}
//   adminSaveConfig      {token, values:{Key: value}}
//   adminSaveGames       {token, games:[...], gamesVersion, renameExisting}
//   adminEditRegistration{token, regId, changes:{field: value}, original:{field: value}}
//
// Every change is written to the Logs sheet with old -> new values.
// ============================================================

const SUPER_ACTIONS = ['adminGetSettings', 'adminSaveConfig', 'adminSaveGames', 'adminEditRegistration'];

const CONFIG_KEYS = {
  EventName:            { type: 'text' },
  EventTagline:         { type: 'text' },
  RegistrationOpen:     { type: 'bool' },
  RegistrationDeadline: { type: 'date' },
  EarlyBirdOpen:        { type: 'bool' },
  EarlyBirdDeadline:    { type: 'date' },
  BankName:             { type: 'text' },
  BankTitle:            { type: 'text' },
  BankAccount:          { type: 'text' }
};

const GAME_FORMATS = ['Individual', 'Team', 'Doubles'];
const GAME_GENDERS = ['Both', 'Boys', 'Girls'];

// Registration field -> sheet header, per sheet. Review columns are handled by adminUpdate.
const IND_FIELD_MAP = {
  game: 'Event / Game', category: 'Category', format: 'Format', gender: 'Gender', ageCategory: 'Age Category',
  name: 'Participant Name', dob: 'Date of Birth', phone: 'Phone / WhatsApp', email: 'Email Address',
  school: 'School / Institution', cnic: 'CNIC / B-Form Number', cnicUrl: 'CNIC Photo URL',
  paymentUrl: 'Payment Proof URL', earlyFee: 'Early Fee', regularFee: 'Regular Fee', feePaid: 'Fee Paid',
  tier: 'Pricing Tier', emailSent: 'Email Sent'
};
const TEAM_FIELD_MAP = {
  game: 'Event / Game', format: 'Format', category: 'Category', gender: 'Gender', ageCategory: 'Age Category',
  teamName: 'Team Name', school: 'School / Institution', chaperone: 'Chaperone / Coach',
  name: 'Captain Name', dob: 'Captain DOB / Age', phone: 'Captain Phone', email: 'Captain Email',
  cnic: 'Captain CNIC', cnicUrl: 'Captain CNIC Photo URL',
  paymentUrl: 'Payment Proof URL', earlyFee: 'Early Fee', regularFee: 'Regular Fee', feePaid: 'Fee Paid',
  tier: 'Pricing Tier', emailSent: 'Email Sent'
};
const NUMBER_FIELDS = ['earlyFee', 'regularFee', 'feePaid'];
const TEXT_FIELDS = ['dob', 'phone', 'cnic']; // keep leading zeros / avoid date conversion

function handleSuperAdmin_(action, session, payload) {
  if (action === 'adminGetSettings') return getSettings_();
  if (action === 'adminSaveConfig') return saveConfig_(session, payload.values || {});
  if (action === 'adminSaveGames') return saveGames_(session, payload);
  if (action === 'adminEditRegistration') return editRegistration_(session, payload);
  return { success: false, error: 'Unknown action' };
}

function invalidateConfigCache_() {
  CacheService.getScriptCache().remove(CONFIG_CACHE_KEY);
}

// ── Settings: read ──
function readGamesSheet_() {
  const sheet = getOrCreateSheet(SHEET_GAMES, GAME_HEADERS);
  const values = sheet.getDataRange().getValues();
  const head = (values[0] || []).map(h => String(h).trim().toLowerCase());
  let activeIdx = head.indexOf('active');
  if (activeIdx === -1 && values.length > 1) activeIdx = addActiveColumn_(sheet, values);
  const games = [];
  for (let i = 1; i < values.length; i++) {
    if (!values[i][1]) continue;
    games.push(rowToGame_(values[i], activeIdx));
  }
  const version = sha256Hex_(JSON.stringify(values.map(r => r.map(v => v instanceof Date ? v.toISOString() : v)))).substring(0, 20);
  return { sheet: sheet, games: games, version: version };
}

function getSettings_() {
  const cfgSheet = getOrCreateSheet(SHEET_CONFIG, ['Key', 'Value']);
  const rows = cfgSheet.getDataRange().getValues();
  const config = {};
  Object.keys(CONFIG_KEYS).forEach(k => { config[k] = ''; });
  for (let i = 1; i < rows.length; i++) {
    const k = String(rows[i][0] || '').trim();
    if (!(k in CONFIG_KEYS) || seenKey_(rows, k, i)) continue;
    const v = rows[i][1];
    const t = CONFIG_KEYS[k].type;
    if (t === 'bool') config[k] = parseBoolValue(v, true);
    else if (t === 'date') { const d = parseDateValue(v); config[k] = d ? d.toISOString() : ''; }
    else config[k] = String(v === undefined || v === null ? '' : v);
  }
  // A missing open/closed row means "on" — the same default the public form uses
  Object.keys(CONFIG_KEYS).forEach(k => {
    if (CONFIG_KEYS[k].type === 'bool' && config[k] === '') config[k] = true;
  });
  const g = readGamesSheet_();
  return { success: true, config: config, games: g.games, gamesVersion: g.version };
}

// true if key k already appeared above row i (first occurrence wins, like loadSheetData_)
function seenKey_(rows, k, i) {
  for (let j = 1; j < i; j++) if (String(rows[j][0] || '').trim() === k) return true;
  return false;
}

// ── Settings: event config ──
function saveConfig_(session, values) {
  const keys = Object.keys(values).filter(k => k in CONFIG_KEYS);
  if (!keys.length) return { success: false, error: 'Nothing to save.' };

  const parsed = {};
  for (let i = 0; i < keys.length; i++) {
    const k = keys[i];
    const t = CONFIG_KEYS[k].type;
    const v = values[k];
    if (t === 'bool') parsed[k] = parseBoolValue(v, true);
    else if (t === 'date') {
      if (v === '' || v === null) { parsed[k] = ''; continue; }
      const d = parseDateValue(v);
      if (!d) return { success: false, error: `${k}: invalid date.` };
      parsed[k] = d;
    } else {
      const s = str_(v, 300);
      if ((k === 'EventName' || k === 'BankName' || k === 'BankTitle' || k === 'BankAccount') && !s) {
        return { success: false, error: `${k} cannot be empty.` };
      }
      parsed[k] = s;
    }
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const sheet = getOrCreateSheet(SHEET_CONFIG, ['Key', 'Value']);
    const rows = sheet.getDataRange().getValues();
    keys.forEach(k => {
      let rowNum = -1;
      for (let i = 1; i < rows.length; i++) {
        if (String(rows[i][0] || '').trim() === k) { rowNum = i + 1; break; }
      }
      const oldRaw = rowNum === -1 ? '' : rows[rowNum - 1][1];
      const oldStr = oldRaw instanceof Date ? oldRaw.toISOString() : String(oldRaw === undefined ? '' : oldRaw);
      const newVal = parsed[k];
      const newStr = newVal instanceof Date ? newVal.toISOString() : String(newVal);
      const same = CONFIG_KEYS[k].type === 'bool'
        ? parseBoolValue(oldRaw, true) === newVal && oldStr !== ''
        : (CONFIG_KEYS[k].type === 'date'
          ? ((parseDateValue(oldRaw) ? parseDateValue(oldRaw).toISOString() : '') === newStr)
          : oldStr === newStr);
      if (same) return;
      const writeVal = typeof newVal === 'string' ? cell_(newVal) : newVal;
      if (rowNum === -1) sheet.appendRow([k, writeVal]);
      else sheet.getRange(rowNum, 2).setValue(writeVal);
      writeLog_(session.username, 'CONFIG', '', k, oldStr, newStr, '');
    });
  } finally {
    lock.releaseLock();
  }
  invalidateConfigCache_();
  return getSettings_();
}

// ── Settings: games ──
function normAgeCategory_(v) {
  const tokens = String(v || '').split(/[,;/|]+/).map(s => s.trim()).filter(Boolean);
  const out = [];
  tokens.forEach(t => {
    const u = t.toUpperCase();
    const val = u === 'OPEN' || u === 'OPEN CATEGORY' ? 'Open Category' : (['U15', 'U17', 'U19'].indexOf(u) !== -1 ? u : null);
    if (val && out.indexOf(val) === -1) out.push(val);
  });
  // Keep the familiar "U19, U17, U15" order
  const order = ['U19', 'U17', 'U15', 'Open Category'];
  return out.sort((a, b) => order.indexOf(a) - order.indexOf(b)).join(', ');
}

function validateGame_(g, i) {
  const label = `Game #${i + 1}${g.name ? ' (' + g.name + ')' : ''}`;
  const name = str_(g.name, 80);
  if (!name) return { error: `${label}: name is required.` };
  const category = str_(g.category, 60);
  if (!category) return { error: `${label}: category is required.` };
  const format = GAME_FORMATS.filter(f => f.toLowerCase() === String(g.format || '').toLowerCase())[0];
  if (!format) return { error: `${label}: format must be Individual, Team or Doubles.` };
  const gender = GAME_GENDERS.filter(f => f.toLowerCase() === String(g.gender || 'Both').toLowerCase())[0];
  if (!gender) return { error: `${label}: gender must be Both, Boys or Girls.` };
  const age = normAgeCategory_(g.ageCategory);
  if (!age) return { error: `${label}: choose at least one age group.` };
  const early = Number(g.earlyFee), regular = Number(g.regularFee);
  if (!(early >= 0) || !(regular >= 0) || !isFinite(early) || !isFinite(regular)) return { error: `${label}: fees must be numbers ≥ 0.` };
  let min = Math.floor(Number(g.minPlayers)), max = Math.floor(Number(g.maxPlayers));
  if (format === 'Individual') { min = 1; max = 1; }
  if (format === 'Doubles') { min = 2; max = 2; }
  if (!(min >= 1) || !(max >= min) || max > 30) return { error: `${label}: players must be 1–30 and max ≥ min.` };
  return {
    game: {
      origName: str_(g.origName, 80),
      name: name, category: category, format: format, gender: gender, ageCategory: age,
      earlyFee: Math.round(early), regularFee: Math.round(regular),
      players: str_(g.players, 80) || (max === 1 ? '1 player' : (min === max ? `${min} players` : `${min}-${max} players`)),
      rules: str_(g.rules, 600), minPlayers: min, maxPlayers: max,
      // A game literally named "Hidden" is always hidden (that is how it was hidden before the Active column existed)
      active: /^hidden$/i.test(name) ? false : (g.active === undefined ? true : parseBoolValue(g.active, true))
    }
  };
}

function saveGames_(session, payload) {
  if (!Array.isArray(payload.games) || !payload.games.length) return { success: false, error: 'Game list is empty.' };
  if (payload.games.length > 200) return { success: false, error: 'Too many games.' };

  const clean = [];
  const seen = {};
  for (let i = 0; i < payload.games.length; i++) {
    const r = validateGame_(payload.games[i] || {}, i);
    if (r.error) return { success: false, error: r.error };
    const key = r.game.name.toLowerCase();
    if (seen[key]) return { success: false, error: `Duplicate game name: ${r.game.name}` };
    seen[key] = true;
    clean.push(r.game);
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  let renamed = 0;
  try {
    const current = readGamesSheet_();
    if (payload.gamesVersion && payload.gamesVersion !== current.version) {
      return { success: false, conflict: true, error: 'The Games sheet was changed by someone else. Reload settings and try again.' };
    }
    const oldByName = {};
    current.games.forEach(g => { oldByName[g.game.toLowerCase()] = g; });

    // Log the differences
    const fieldsToCompare = [
      ['category', 'category', 'Category'], ['format', 'format', 'Format'], ['gender', 'gender', 'Gender'],
      ['ageCategory', 'ageCategory', 'AgeCategory'], ['earlyFee', 'earlyFee', 'EarlyFee'], ['regularFee', 'regularFee', 'RegularFee'],
      ['players', 'players', 'Players'], ['rules', 'rules', 'Rules'], ['minPlayers', 'minPlayers', 'MinPlayers'],
      ['maxPlayers', 'maxPlayers', 'MaxPlayers'], ['active', 'active', 'Active']
    ];
    const kept = {};
    const renames = [];
    clean.forEach(g => {
      const old = oldByName[(g.origName || g.name).toLowerCase()];
      if (!old) { writeLog_(session.username, 'GAME_ADD', '', g.name, '', `${g.format} · ${g.category} · ${g.ageCategory} · Rs ${g.earlyFee}/${g.regularFee}`, ''); return; }
      kept[old.game.toLowerCase()] = true;
      if (old.game !== g.name) {
        writeLog_(session.username, 'GAME_EDIT', '', 'Game name', old.game, g.name, '');
        renames.push({ from: old.game, to: g.name, category: g.category });
      } else if (old.category !== g.category) {
        renames.push({ from: old.game, to: g.name, category: g.category });
      }
      fieldsToCompare.forEach(f => {
        const a = String(old[f[0]]), b = String(g[f[1]]);
        if (a !== b) writeLog_(session.username, 'GAME_EDIT', '', g.name + ' · ' + f[2], a, b, '');
      });
    });
    current.games.forEach(g => {
      if (!kept[g.game.toLowerCase()]) writeLog_(session.username, 'GAME_DELETE', '', g.game, g.category, '', '');
    });

    // Rewrite the Games tab (header + rows)
    const sheet = current.sheet;
    const rows = clean.map((g, i) => [i + 1, g.name, g.format, g.category, g.ageCategory, g.earlyFee, g.regularFee,
      g.players, g.rules, g.format, g.gender, g.minPlayers, g.maxPlayers, g.active].map(cell_));
    const oldLast = sheet.getLastRow();
    sheet.getRange(1, 1, 1, GAME_HEADERS.length).setValues([GAME_HEADERS]);
    sheet.getRange(2, 1, rows.length, GAME_HEADERS.length).setValues(rows);
    if (oldLast > rows.length + 1) {
      sheet.getRange(rows.length + 2, 1, oldLast - rows.length - 1, Math.max(GAME_HEADERS.length, sheet.getLastColumn())).clearContent();
    }

    // Optionally carry renamed games / changed categories into existing registrations
    if (payload.renameExisting && renames.length) {
      renamed = propagateGameRenames_(renames);
      if (renamed) writeLog_(session.username, 'GAME_RENAME_REGS', '', '', '', String(renamed), renames.map(r => r.from + ' → ' + r.to).join('; '));
    }
  } finally {
    lock.releaseLock();
  }
  invalidateConfigCache_();
  const out = getSettings_();
  out.renamedRegistrations = renamed;
  return out;
}

function propagateGameRenames_(renames) {
  let count = 0;
  [false, true].forEach(isTeam => {
    const sheet = regSheetFor_(isTeam);
    const idx = ensureReviewColumns_(sheet);
    const last = sheet.getLastRow();
    if (last < 2) return;
    const gameCol = idx['Event / Game'] + 1, catCol = idx['Category'] + 1;
    const games = sheet.getRange(2, gameCol, last - 1, 1).getValues();
    const cats = sheet.getRange(2, catCol, last - 1, 1).getValues();
    let changed = false;
    for (let i = 0; i < games.length; i++) {
      const r = renames.filter(x => String(games[i][0]) === x.from)[0];
      if (!r) continue;
      if (games[i][0] !== r.to || cats[i][0] !== r.category) {
        games[i][0] = cell_(r.to); cats[i][0] = cell_(r.category); changed = true; count++;
      }
    }
    if (changed) {
      sheet.getRange(2, gameCol, games.length, 1).setValues(games);
      sheet.getRange(2, catCol, cats.length, 1).setValues(cats);
    }
  });
  return count;
}

// ── Edit any registration ──
function normForCompare_(field, v) {
  if (field === 'members') return JSON.stringify((v || []).map(m => [m.role || '', m.name || '', m.dob || '', m.cnic || '', m.cnicUrl || '']));
  if (NUMBER_FIELDS.indexOf(field) !== -1) return String(Number(v) || 0);
  return String(v === undefined || v === null ? '' : v).trim();
}

function editRegistration_(session, payload) {
  const regId = str_(payload.regId, 60);
  if (!/^TLH-(IND|TEAM)-/.test(regId)) return { success: false, error: 'Invalid registration ID.' };
  const isTeam = regId.indexOf('TLH-TEAM-') === 0;
  const map = isTeam ? TEAM_FIELD_MAP : IND_FIELD_MAP;
  const changes = payload.changes || {};
  const original = payload.original || {};
  const fields = Object.keys(changes).filter(f => f in map || (isTeam && f === 'members'));
  if (!fields.length) return { success: false, error: 'Nothing to update.' };

  // Validate / normalise new values
  const vals = {};
  for (let i = 0; i < fields.length; i++) {
    const f = fields[i];
    const v = changes[f];
    if (f === 'members') {
      if (!Array.isArray(v) || !v.length || v.length > 30) return { success: false, error: 'A team needs 1–30 players.' };
      vals.members = v.map((m, j) => ({
        role: str_(m.role, 60) || (j === 0 ? 'Team Captain / Head' : 'Player #' + (j + 1)),
        name: str_(m.name, 120), dob: str_(m.dob, 30), cnic: str_(m.cnic, 20), cnicUrl: str_(m.cnicUrl, 300)
      }));
      if (vals.members.some(m => !m.name)) return { success: false, error: 'Every player needs a name.' };
      if (vals.members.some(m => m.cnicUrl && !isDriveUrl_(m.cnicUrl))) return { success: false, error: 'ID links must be Google Drive links.' };
    } else if (NUMBER_FIELDS.indexOf(f) !== -1) {
      const n = Number(v);
      if (!isFinite(n) || n < 0) return { success: false, error: `${map[f]} must be a number ≥ 0.` };
      vals[f] = Math.round(n);
    } else {
      vals[f] = str_(v, f === 'chaperone' || f === 'school' ? 200 : 300);
      if ((f === 'paymentUrl' || f === 'cnicUrl') && vals[f] && !isDriveUrl_(vals[f])) {
        return { success: false, error: `${map[f]} must be a Google Drive link.` };
      }
      if (f === 'email' && vals[f] && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(vals[f])) return { success: false, error: 'Invalid email address.' };
      if (f === 'format' && GAME_FORMATS.indexOf(vals[f]) === -1) return { success: false, error: 'Invalid format.' };
      if (f === 'format' && (isTeam ? vals[f] === 'Individual' : vals[f] !== 'Individual')) {
        return { success: false, error: 'An individual entry cannot become a team (or the reverse). Ask the participant to register again.' };
      }
      if (f === 'ageCategory' && AGE_CATEGORIES.indexOf(vals[f]) === -1) return { success: false, error: 'Invalid age category.' };
      if (f === 'gender' && ['Boys', 'Girls'].indexOf(vals[f]) === -1) return { success: false, error: 'Gender must be Boys or Girls.' };
      if (['game', 'name'].indexOf(f) !== -1 && !vals[f]) return { success: false, error: `${map[f]} cannot be empty.` };
    }
  }
  // For teams the captain columns follow the first roster entry
  if (vals.members) {
    const c = vals.members[0];
    vals.name = c.name; vals.dob = c.dob; vals.cnic = c.cnic; vals.cnicUrl = c.cnicUrl;
  }

  const sheet = regSheetFor_(isTeam);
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
    const current = rowToReg_(data[rowNum - 1], idx, isTeam);

    // Optimistic concurrency: refuse if someone changed a field since the editor opened it
    const conflicts = Object.keys(original).filter(f => (f in vals) &&
      normForCompare_(f, current[f]) !== normForCompare_(f, original[f]));
    if (conflicts.length) {
      return { success: false, conflict: true, error: 'This registration was changed by someone else (' + conflicts.join(', ') + '). Close and reopen the editor.', registration: current };
    }

    let changed = 0;
    Object.keys(vals).forEach(f => {
      if (f === 'members') {
        if (normForCompare_('members', current.members) === normForCompare_('members', vals.members)) return;
        const text = rosterText_(vals.members.map(m => ({ role: m.role, name: m.name, ageOrDob: m.dob, cnic: m.cnic, cnicUrl: m.cnicUrl })));
        const col = idx['Complete Squad Roster Summary'];
        writeLog_(session.username, 'EDIT', regId, 'Squad roster', current.members.map(m => m.name).join(', '), vals.members.map(m => m.name).join(', '), `${current.members.length} → ${vals.members.length} players`);
        sheet.getRange(rowNum, col + 1).setValue(cell_(text));
        if ('Total Squad Count' in idx) sheet.getRange(rowNum, idx['Total Squad Count'] + 1).setValue(vals.members.length);
        changed++;
        return;
      }
      const header = map[f];
      if (!(header in idx)) return;
      if (normForCompare_(f, current[f]) === normForCompare_(f, vals[f])) return;
      let writeVal = vals[f];
      if (TEXT_FIELDS.indexOf(f) !== -1) writeVal = cell_(text_(writeVal));
      else if (typeof writeVal === 'string') writeVal = cell_(writeVal);
      sheet.getRange(rowNum, idx[header] + 1).setValue(writeVal);
      writeLog_(session.username, 'EDIT', regId, header, String(current[f]), String(vals[f]), '');
      changed++;
    });

    if (!changed) return { success: true, registration: current, unchanged: true };
    const after = sheet.getRange(rowNum, 1, 1, sheet.getLastColumn()).getValues()[0];
    return { success: true, registration: rowToReg_(after, idx, isTeam) };
  } finally {
    lock.releaseLock();
  }
}
