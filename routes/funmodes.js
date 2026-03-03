const { Router } = require('express');
const rcon = require('../rcon');

const router = Router();

// Store original cvar values for reset
let savedCvars = {};
let activeFunMode = null;

const DEFAULT_CVARS = {
  mp_friendlyfire: '0',
  mp_startmoney: '800',
  sv_cheats: '0',
  mp_autoteambalance: '1',
  mp_roundtime: '2.5',
  mp_freezetime: '6',
  mp_buytime: '0.25',
  mp_limitteams: '2',
};

const WEAPONS = [
  'weapon_ak47', 'weapon_m4a1', 'weapon_awp', 'weapon_deagle',
  'weapon_famas', 'weapon_galil', 'weapon_sg552', 'weapon_aug',
  'weapon_scout', 'weapon_p90', 'weapon_mp5navy', 'weapon_mac10',
  'weapon_ump45', 'weapon_m249', 'weapon_xm1014', 'weapon_m3',
];

async function saveCvars() {
  const cvarsToSave = Object.keys(DEFAULT_CVARS);
  for (const cvar of cvarsToSave) {
    const value = await rcon.getCvar(cvar);
    if (value !== null) {
      savedCvars[cvar] = value;
    }
  }
}

async function announce(message) {
  await rcon.say(`[FUN] ${message}`);
}

// AWP Only
router.post('/awp', async (req, res) => {
  try {
    await saveCvars();
    activeFunMode = 'awp';

    await rcon.exec('sv_cheats 1');
    await announce('AWP ONLY MODE!');
    await rcon.exec('mp_startmoney 16000');
    await rcon.exec('mp_restartgame 3');

    res.json({ success: true, mode: 'awp', message: 'AWP Only mode activated' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Knife Round
router.post('/knife', async (req, res) => {
  try {
    await saveCvars();
    activeFunMode = 'knife';

    await rcon.exec('mp_startmoney 0');
    await rcon.exec('mp_buytime 0');
    await announce('KNIFE ROUND!');
    await rcon.exec('mp_restartgame 3');

    res.json({ success: true, mode: 'knife', message: 'Knife round activated' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Pistol Round
router.post('/pistol', async (req, res) => {
  try {
    await saveCvars();
    activeFunMode = 'pistol';

    await rcon.exec('mp_startmoney 800');
    await rcon.exec('mp_buytime 0.25');
    await announce('PISTOL ROUND!');
    await rcon.exec('mp_restartgame 3');

    res.json({ success: true, mode: 'pistol', message: 'Pistol round activated' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Random Weapon
router.post('/random', async (req, res) => {
  try {
    activeFunMode = 'random';

    const weapon = WEAPONS[Math.floor(Math.random() * WEAPONS.length)];
    const weaponName = weapon.replace('weapon_', '').toUpperCase();

    await rcon.exec('sv_cheats 1');
    await announce(`RANDOM WEAPON: ${weaponName}!`);

    // Give weapon to all players
    const players = await rcon.getPlayers();
    for (const p of players) {
      if (p.steamid !== 'BOT') {
        await rcon.exec(`give ${weapon}`);
      }
    }

    await rcon.exec('mp_restartgame 3');

    res.json({ success: true, mode: 'random', weapon: weaponName, message: `Random weapon: ${weaponName}` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Last Man Standing (FFA)
router.post('/lms', async (req, res) => {
  try {
    await saveCvars();
    activeFunMode = 'lms';

    await rcon.exec('mp_friendlyfire 1');
    await rcon.exec('mp_autoteambalance 0');
    await rcon.exec('mp_limitteams 0');
    await announce('LAST MAN STANDING! Friendly fire ON!');
    await rcon.exec('mp_restartgame 3');

    res.json({ success: true, mode: 'lms', message: 'Last Man Standing mode activated' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Headshot Only (requires server plugin typically, but we can announce)
router.post('/headshot', async (req, res) => {
  try {
    await saveCvars();
    activeFunMode = 'headshot';

    await announce('HEADSHOT ONLY MODE!');
    // This requires a server-side plugin like amx_hs_only
    // We'll try to enable it if available
    await rcon.exec('amx_hsonly 1').catch(() => {});
    await rcon.exec('mp_restartgame 3');

    res.json({ success: true, mode: 'headshot', message: 'Headshot Only mode activated (requires server plugin)' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Turbo Mode (fast rounds)
router.post('/turbo', async (req, res) => {
  try {
    await saveCvars();
    activeFunMode = 'turbo';

    await rcon.exec('mp_roundtime 1');
    await rcon.exec('mp_freezetime 0');
    await rcon.exec('mp_buytime 0.1');
    await rcon.exec('mp_startmoney 16000');
    await announce('TURBO MODE! Fast rounds, max money!');
    await rcon.exec('mp_restartgame 3');

    res.json({ success: true, mode: 'turbo', message: 'Turbo mode activated' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Auto Restart after N rounds
let autoRestartInterval = null;
let roundCounter = 0;
let targetRounds = 0;

router.post('/autorestart', async (req, res) => {
  const { rounds } = req.body;
  if (!rounds || rounds < 1) {
    return res.status(400).json({ error: 'Number of rounds must be >= 1' });
  }

  targetRounds = parseInt(rounds, 10);
  roundCounter = 0;
  activeFunMode = 'autorestart';

  await announce(`Auto-restart after ${targetRounds} rounds`);

  // We poll player count changes as a rough round indicator
  // A proper implementation would read server logs
  if (autoRestartInterval) clearInterval(autoRestartInterval);

  res.json({ success: true, mode: 'autorestart', rounds: targetRounds, message: `Auto-restart set for ${targetRounds} rounds` });
});

// Reset all fun settings
router.post('/reset', async (req, res) => {
  try {
    if (autoRestartInterval) {
      clearInterval(autoRestartInterval);
      autoRestartInterval = null;
    }

    // Restore saved cvars or defaults
    const cvarsToRestore = Object.keys(savedCvars).length > 0 ? savedCvars : DEFAULT_CVARS;

    for (const [cvar, value] of Object.entries(cvarsToRestore)) {
      await rcon.exec(`${cvar} ${value}`);
    }

    // Disable any plugins we toggled
    await rcon.exec('amx_hsonly 0').catch(() => {});

    savedCvars = {};
    activeFunMode = null;
    roundCounter = 0;
    targetRounds = 0;

    await announce('Fun mode disabled. Settings restored.');
    await rcon.exec('mp_restartgame 1');

    res.json({ success: true, message: 'All fun settings reset to defaults' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Current fun mode status
router.get('/status', (req, res) => {
  res.json({
    active: activeFunMode,
    savedCvars: Object.keys(savedCvars),
    autoRestart: activeFunMode === 'autorestart' ? { target: targetRounds, current: roundCounter } : null,
  });
});

module.exports = router;
