const Database = require('better-sqlite3');
const path = require('path');

const DB_PATH = path.join(__dirname, 'panel.db');

let db;

function init() {
  db = new Database(DB_PATH);

  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  db.exec(`
    CREATE TABLE IF NOT EXISTS players (
      steamid TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      frags INTEGER DEFAULT 0,
      deaths INTEGER DEFAULT 0,
      sessions INTEGER DEFAULT 0,
      playtime_minutes INTEGER DEFAULT 0,
      last_seen INTEGER DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS online_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      timestamp INTEGER NOT NULL,
      count INTEGER NOT NULL DEFAULT 0,
      map TEXT
    );

    CREATE TABLE IF NOT EXISTS bans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      steamid TEXT NOT NULL,
      name TEXT DEFAULT '',
      reason TEXT DEFAULT '',
      duration INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      banned_by TEXT DEFAULT 'panel'
    );

    CREATE TABLE IF NOT EXISTS votes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      map TEXT NOT NULL,
      votes INTEGER DEFAULT 0,
      session_id TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS command_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      command TEXT NOT NULL,
      response TEXT,
      executed_by TEXT DEFAULT 'admin',
      timestamp INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS console_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      text TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'log',
      timestamp INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_online_log_ts ON online_log(timestamp);
    CREATE INDEX IF NOT EXISTS idx_bans_steamid ON bans(steamid);
    CREATE INDEX IF NOT EXISTS idx_bans_expires ON bans(expires_at);
    CREATE INDEX IF NOT EXISTS idx_command_log_ts ON command_log(timestamp);
    CREATE INDEX IF NOT EXISTS idx_console_log_ts ON console_log(timestamp);
  `);

  purgeExpiredBans();
}

// --- Players ---

const _upsertPlayer = () => db.prepare(`
  INSERT INTO players (steamid, name, frags, deaths, sessions, last_seen)
  VALUES (@steamid, @name, @frags, @deaths, 1, @last_seen)
  ON CONFLICT(steamid) DO UPDATE SET
    name = @name,
    frags = frags + @frags,
    deaths = deaths + @deaths,
    sessions = sessions + 1,
    last_seen = @last_seen
`);

function savePlayerStats({ steamid, name, frags = 0, deaths = 0 }) {
  _upsertPlayer().run({
    steamid,
    name,
    frags,
    deaths,
    last_seen: Date.now(),
  });
}

function updatePlayerSeen(steamid, name) {
  db.prepare(`
    INSERT INTO players (steamid, name, last_seen)
    VALUES (?, ?, ?)
    ON CONFLICT(steamid) DO UPDATE SET
      name = ?,
      last_seen = ?
  `).run(steamid, name, Date.now(), name, Date.now());
}

function getTopPlayers(limit = 10) {
  return db.prepare(`
    SELECT steamid, name, frags, deaths, sessions, playtime_minutes, last_seen,
           CASE WHEN deaths > 0 THEN ROUND(CAST(frags AS REAL) / deaths, 2) ELSE frags END AS kd
    FROM players
    ORDER BY frags DESC
    LIMIT ?
  `).all(limit);
}

function getAllPlayers(limit = 100, offset = 0) {
  return db.prepare(`
    SELECT steamid, name, frags, deaths, sessions, playtime_minutes, last_seen,
           CASE WHEN deaths > 0 THEN ROUND(CAST(frags AS REAL) / deaths, 2) ELSE frags END AS kd
    FROM players
    ORDER BY last_seen DESC
    LIMIT ? OFFSET ?
  `).all(limit, offset);
}

function getPlayerCount() {
  return db.prepare('SELECT COUNT(*) AS count FROM players').get().count;
}

// --- Online Log ---

function logOnlineCount(count, map = null) {
  db.prepare(`
    INSERT INTO online_log (timestamp, count, map) VALUES (?, ?, ?)
  `).run(Date.now(), count, map);
}

function getOnlineHistory(hours = 24) {
  const since = Date.now() - hours * 60 * 60 * 1000;
  return db.prepare(`
    SELECT timestamp, count, map FROM online_log
    WHERE timestamp > ?
    ORDER BY timestamp ASC
  `).all(since);
}

function getPeakPlayers(hours = 24) {
  const since = Date.now() - hours * 60 * 60 * 1000;
  const row = db.prepare(`
    SELECT MAX(count) AS peak FROM online_log WHERE timestamp > ?
  `).get(since);
  return row ? row.peak : 0;
}

// --- Bans ---

function addBan({ steamid, name, reason, duration, banned_by = 'panel' }) {
  const now = Date.now();
  const expires_at = duration === 0 ? 0 : now + duration * 60 * 1000;
  db.prepare(`
    INSERT INTO bans (steamid, name, reason, duration, created_at, expires_at, banned_by)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(steamid, name || '', reason || '', duration, now, expires_at, banned_by);
}

function getBans() {
  purgeExpiredBans();
  return db.prepare(`
    SELECT * FROM bans
    WHERE expires_at = 0 OR expires_at > ?
    ORDER BY created_at DESC
  `).all(Date.now());
}

function removeBan(steamid) {
  db.prepare('DELETE FROM bans WHERE steamid = ?').run(steamid);
}

function isBanned(steamid) {
  const ban = db.prepare(`
    SELECT * FROM bans
    WHERE steamid = ? AND (expires_at = 0 OR expires_at > ?)
    LIMIT 1
  `).get(steamid, Date.now());
  return ban || null;
}

function purgeExpiredBans() {
  db.prepare(`
    DELETE FROM bans WHERE expires_at > 0 AND expires_at <= ?
  `).run(Date.now());
}

// --- Votes ---

function createVoteSession(maps, sessionId) {
  const now = Date.now();
  const insert = db.prepare(`
    INSERT INTO votes (map, votes, session_id, created_at) VALUES (?, 0, ?, ?)
  `);
  const tx = db.transaction(() => {
    for (const map of maps) {
      insert.run(map, sessionId, now);
    }
  });
  tx();
}

function castVote(sessionId, map) {
  db.prepare(`
    UPDATE votes SET votes = votes + 1
    WHERE session_id = ? AND map = ?
  `).run(sessionId, map);
}

function getVoteResults(sessionId) {
  return db.prepare(`
    SELECT map, votes FROM votes
    WHERE session_id = ?
    ORDER BY votes DESC
  `).all(sessionId);
}

function deleteVoteSession(sessionId) {
  db.prepare('DELETE FROM votes WHERE session_id = ?').run(sessionId);
}

// --- Command Log ---

function logCommand(command, response = '') {
  db.prepare(`
    INSERT INTO command_log (command, response, timestamp) VALUES (?, ?, ?)
  `).run(command, response, Date.now());
}

function getCommandLog(limit = 50) {
  return db.prepare(`
    SELECT * FROM command_log ORDER BY timestamp DESC LIMIT ?
  `).all(limit);
}

// --- Console Log ---

function addConsoleLine(text, type = 'log') {
  db.prepare(`
    INSERT INTO console_log (text, type, timestamp) VALUES (?, ?, ?)
  `).run(text, type, Date.now());

  // Keep only last 1000 lines
  db.prepare(`
    DELETE FROM console_log WHERE id NOT IN (
      SELECT id FROM console_log ORDER BY id DESC LIMIT 1000
    )
  `).run();
}

function addConsoleLines(lines) {
  const insert = db.prepare(`
    INSERT INTO console_log (text, type, timestamp) VALUES (?, ?, ?)
  `);
  const tx = db.transaction(() => {
    for (const line of lines) {
      insert.run(line.text, line.type || 'log', line.timestamp || Date.now());
    }
  });
  tx();

  db.prepare(`
    DELETE FROM console_log WHERE id NOT IN (
      SELECT id FROM console_log ORDER BY id DESC LIMIT 1000
    )
  `).run();
}

function getConsoleLog(limit = 200) {
  return db.prepare(`
    SELECT text, type, timestamp FROM console_log
    ORDER BY id DESC LIMIT ?
  `).all(limit).reverse();
}

// --- Cleanup ---

function close() {
  if (db) db.close();
}

module.exports = {
  init,
  close,
  savePlayerStats,
  updatePlayerSeen,
  getTopPlayers,
  getAllPlayers,
  getPlayerCount,
  logOnlineCount,
  getOnlineHistory,
  getPeakPlayers,
  addBan,
  getBans,
  removeBan,
  isBanned,
  purgeExpiredBans,
  createVoteSession,
  castVote,
  getVoteResults,
  deleteVoteSession,
  logCommand,
  getCommandLog,
  addConsoleLine,
  addConsoleLines,
  getConsoleLog,
};
