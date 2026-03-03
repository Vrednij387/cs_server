const dgram = require('dgram');

const RCON_HOST = process.env.RCON_HOST || '127.0.0.1';
const RCON_PORT = parseInt(process.env.RCON_PORT, 10) || 27015;
const RCON_PASSWORD = process.env.RCON_PASSWORD || '';

let connected = false;
let retryDelay = 1000;
const MAX_RETRY_DELAY = 30000;

// Command queue to prevent concurrent RCON calls
const queue = [];
let processing = false;

/**
 * Send a single UDP RCON command to a GoldSrc (CS 1.6) server.
 * Protocol: send 0xFFFFFFFF + "rcon {challenge} {password} {command}"
 * For simplicity we use the older no-challenge method:
 *   send: 0xFFFFFFFF + "rcon {password} {command}\n"
 */
function sendRcon(command, timeout = 3000) {
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket('udp4');
    let response = '';
    let timer = null;
    let done = false;

    function finish(err, data) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { socket.close(); } catch (_) {}
      if (err) reject(err);
      else resolve(data);
    }

    // First get challenge number
    const challengeCmd = Buffer.concat([
      Buffer.from([0xFF, 0xFF, 0xFF, 0xFF]),
      Buffer.from('challenge rcon\n', 'ascii'),
    ]);

    socket.on('error', (err) => finish(err));

    socket.send(challengeCmd, 0, challengeCmd.length, RCON_PORT, RCON_HOST, (err) => {
      if (err) return finish(err);
    });

    let challengeReceived = false;

    socket.on('message', (msg) => {
      const text = msg.toString('ascii');

      if (!challengeReceived) {
        // Response: 0xFFFFFFFF "challenge rcon CHALLENGE_NUM"
        const challengeMatch = text.match(/challenge rcon (\d+)/);
        if (challengeMatch) {
          challengeReceived = true;
          const challenge = challengeMatch[1];

          // Now send the actual RCON command with the challenge
          const rconCmd = Buffer.concat([
            Buffer.from([0xFF, 0xFF, 0xFF, 0xFF]),
            Buffer.from(`rcon ${challenge} "${RCON_PASSWORD}" ${command}\n`, 'ascii'),
          ]);

          socket.send(rconCmd, 0, rconCmd.length, RCON_PORT, RCON_HOST, (err) => {
            if (err) return finish(err);
          });
        } else {
          // Maybe server responded with data directly (no challenge)
          const cleaned = text.replace(/^\xFF{4}/, '').replace(/^[nl]/, '').trim();
          if (cleaned) response += cleaned + '\n';
        }
        return;
      }

      // Collect response data
      const cleaned = text.replace(/^\xFF{4}/, '').replace(/^[nl]/, '').trim();
      if (cleaned) response += cleaned + '\n';

      // Reset timer on each packet (multi-packet responses)
      clearTimeout(timer);
      timer = setTimeout(() => finish(null, response.trim()), 300);
    });

    // Overall timeout
    timer = setTimeout(() => {
      if (challengeReceived && response) {
        finish(null, response.trim());
      } else {
        finish(new Error('RCON timeout'));
      }
    }, timeout);
  });
}

async function connect() {
  try {
    // Test connection by sending a simple command
    const result = await sendRcon('echo test', 3000);
    connected = true;
    retryDelay = 1000;
    console.log('[RCON] Connected successfully');
  } catch (err) {
    connected = false;
    console.error(`[RCON] Connection failed: ${err.message}`);
    scheduleReconnect();
  }
}

function scheduleReconnect() {
  console.log(`[RCON] Reconnecting in ${retryDelay / 1000}s...`);
  setTimeout(() => {
    connect().catch(() => {});
  }, retryDelay);
  retryDelay = Math.min(retryDelay * 2, MAX_RETRY_DELAY);
}

function disconnect() {
  connected = false;
}

async function processQueue() {
  if (processing || queue.length === 0) return;
  processing = true;

  while (queue.length > 0) {
    const { command, resolve, reject } = queue.shift();
    try {
      const result = await sendRcon(command, 5000);
      connected = true;
      retryDelay = 1000;
      console.log(`[RCON] Response (${command}): ${result ? result.substring(0, 100) : '(empty)'}${result && result.length > 100 ? '...' : ''}`);
      resolve(result);
    } catch (err) {
      connected = false;
      console.error(`[RCON] Error (${command}): ${err.message}`);
      reject(err);
      scheduleReconnect();
    }
  }

  processing = false;
}

function exec(command) {
  console.log(`[RCON] Exec: ${command}`);
  return new Promise((resolve, reject) => {
    queue.push({ command, resolve, reject });
    processQueue();
  });
}

// --- High-level commands ---

/**
 * Parse CS 1.6 `status` output.
 * Format: # userid "name" uniqueid frag time ping loss adr
 */
function parseStatusPlayers(raw) {
  const players = [];
  const lines = raw.split('\n');

  for (const line of lines) {
    const match = line.match(
      /^#\s*(\d+)\s+"(.+?)"\s+(STEAM_\S+|VALVE_\S+|BOT)\s+(-?\d+)\s+(\S+)\s+(\d+)\s+(\d+)\s*([\d.:]*)/
    );
    if (match) {
      players.push({
        id: parseInt(match[1], 10),
        name: match[2],
        steamid: match[3],
        frags: parseInt(match[4], 10),
        time: match[5],
        ping: parseInt(match[6], 10),
        loss: parseInt(match[7], 10),
        address: match[8] || '',
      });
    }
  }

  return players;
}

function parseServerInfo(raw) {
  const info = {};
  const hostnameMatch = raw.match(/hostname\s*:\s*(.+)/);
  const mapMatch = raw.match(/map\s*:\s*(\S+)/);
  const playersMatch = raw.match(/players\s*:\s*(\d+)\s+.*?(?:max\s+)?(\d+)/i);

  if (hostnameMatch) info.hostname = hostnameMatch[1].trim();
  if (mapMatch) info.map = mapMatch[1].trim();
  if (playersMatch) {
    info.players_count = parseInt(playersMatch[1], 10);
    info.max_players = parseInt(playersMatch[2], 10);
  }

  return info;
}

async function getStatus() {
  try {
    const raw = await exec('status');
    const info = parseServerInfo(raw);
    const players = parseStatusPlayers(raw);
    return { ...info, players, raw };
  } catch (err) {
    return { error: err.message || 'Server offline' };
  }
}

async function getPlayers() {
  try {
    const raw = await exec('status');
    return parseStatusPlayers(raw);
  } catch (err) {
    return [];
  }
}

async function changeMap(map) {
  try {
    const result = await exec(`changelevel ${map}`);
    if (result && result.includes('not found')) {
      return { error: `Карта "${map}" не знайдена на сервері` };
    }
    return { success: true, result };
  } catch (err) {
    return { error: err.message || 'Failed to change map' };
  }
}

async function kickPlayer(userId, reason = '') {
  try {
    const cmd = reason ? `kick #${userId} "${reason}"` : `kick #${userId}`;
    const result = await exec(cmd);
    return { success: true, result };
  } catch (err) {
    return { error: err.message || 'Failed to kick player' };
  }
}

async function banPlayer(userId, duration = 0, reason = '') {
  try {
    await exec(`banid ${duration} #${userId}`);
    if (reason) {
      await exec(`kick #${userId} "${reason}"`);
    } else {
      await exec(`kick #${userId}`);
    }
    await exec('writeid');
    return { success: true };
  } catch (err) {
    return { error: err.message || 'Failed to ban player' };
  }
}

async function unbanPlayer(steamid) {
  try {
    await exec(`removeid ${steamid}`);
    await exec('writeid');
    return { success: true };
  } catch (err) {
    return { error: err.message || 'Failed to unban player' };
  }
}

async function mutePlayer(steamid) {
  try {
    const result = await exec(`amx_gag "${steamid}"`);
    return { success: true, result };
  } catch (err) {
    return { error: err.message || 'Failed to mute player' };
  }
}

async function unmutePlayer(steamid) {
  try {
    const result = await exec(`amx_ungag "${steamid}"`);
    return { success: true, result };
  } catch (err) {
    return { error: err.message || 'Failed to unmute player' };
  }
}

async function say(message) {
  try {
    const result = await exec(`say "${message}"`);
    return { success: true, result };
  } catch (err) {
    return { error: err.message || 'Failed to send message' };
  }
}

async function getCvar(name) {
  try {
    const raw = await exec(name);
    const match = raw.match(/"(.+?)"\s+is\s+"(.+?)"/);
    if (match) return match[2];
    return raw.trim();
  } catch (err) {
    return null;
  }
}

async function setCvar(name, value) {
  try {
    await exec(`${name} ${value}`);
    return { success: true };
  } catch (err) {
    return { error: err.message };
  }
}

module.exports = {
  connect,
  disconnect,
  exec,
  getStatus,
  getPlayers,
  changeMap,
  kickPlayer,
  banPlayer,
  unbanPlayer,
  mutePlayer,
  unmutePlayer,
  say,
  getCvar,
  setCvar,
  parseStatusPlayers,
  parseServerInfo,
  isConnected: () => connected,
};
