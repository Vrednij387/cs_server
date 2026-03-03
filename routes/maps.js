const { Router } = require('express');
const fs = require('fs');
const path = require('path');
const rcon = require('../rcon');
const db = require('../db');
const crypto = require('crypto');

const router = Router();

// Default CS 1.6 maps (included in PAK files, may not exist as individual .bsp)
// Maps actually installed on server (from /cstrike/maps/*.bsp)
const DEFAULT_MAPS = [
  'de_dust2', 'de_dust', 'de_inferno', 'de_nuke', 'de_train',
  'de_cbble', 'de_aztec', 'de_vertigo', 'de_chateau', 'de_piranesi',
  'de_prodigy', 'de_storm', 'de_survivor', 'de_torn', 'de_airstrip',
  'cs_italy', 'cs_office', 'cs_assault', 'cs_militia', 'cs_havana',
  'cs_backalley', 'cs_747', 'cs_estate', 'cs_siege',
  'as_oilrig',
];

// 2on2 / small maps (need to be downloaded separately via download_maps.py)
const MAPS_2ON2 = [
  'fy_pool_day', 'fy_iceworld', 'fy_snow',
  'aim_map', 'aim_headshot', 'aim_deagle', 'aim_ak-colt',
  'awp_map', 'awp_india',
  'de_dust2_2x2', '35hp_2',
];

// Active vote state (in-memory, only one at a time)
let activeVote = null;

router.get('/', (req, res) => {
  const mapsDir = path.join(process.env.CS_PATH || '/home/steam/cs16', 'cstrike', 'maps');

  try {
    let fileMaps = [];

    if (fs.existsSync(mapsDir)) {
      const files = fs.readdirSync(mapsDir);
      fileMaps = files
        .filter((f) => f.endsWith('.bsp'))
        .map((f) => f.replace('.bsp', ''));
    }

    // Merge: file maps + default maps (no duplicates)
    const allNames = new Set([...fileMaps, ...DEFAULT_MAPS]);
    const maps = [...allNames].sort();

    // Categorize
    const categorized = maps.map((name) => ({
      name,
      category: getCategory(name, fileMaps),
      installed: fileMaps.includes(name) || DEFAULT_MAPS.includes(name),
    }));

    // 2on2 maps: add from list, mark which are actually installed (have .bsp)
    for (const name of MAPS_2ON2) {
      if (!allNames.has(name)) {
        categorized.push({
          name,
          category: '2on2',
          installed: fileMaps.includes(name),
        });
      }
    }

    categorized.sort((a, b) => a.name.localeCompare(b.name));

    res.json({ maps: categorized });
  } catch (err) {
    res.status(500).json({ maps: [], error: err.message });
  }
});

function getCategory(name, fileMaps) {
  if (MAPS_2ON2.includes(name)) return '2on2';
  if (name.startsWith('de_')) return 'de';
  if (name.startsWith('cs_')) return 'cs';
  if (name.startsWith('as_')) return 'as';
  if (name.startsWith('fy_')) return 'fy';
  if (name.startsWith('aim_')) return '2on2';
  if (name.startsWith('awp_')) return '2on2';
  return 'other';
}

router.post('/change', async (req, res) => {
  const { map } = req.body;
  if (!map) {
    return res.status(400).json({ error: 'Map name is required' });
  }

  console.log(`[MAP] Changing map to: ${map}`);
  const result = await rcon.changeMap(map);
  if (result.error) {
    console.error(`[MAP] Error: ${result.error}`);
    return res.status(500).json(result);
  }
  console.log(`[MAP] Success: ${map}`);
  res.json(result);
});

router.post('/vote/start', async (req, res) => {
  const { maps } = req.body;
  if (!maps || !Array.isArray(maps) || maps.length < 2) {
    return res.status(400).json({ error: 'At least 2 maps are required for a vote' });
  }

  if (activeVote) {
    return res.status(409).json({ error: 'A vote is already in progress' });
  }

  const sessionId = crypto.randomUUID();
  activeVote = {
    sessionId,
    maps,
    startedAt: Date.now(),
    timeout: setTimeout(() => {
      endVote();
    }, 2 * 60 * 1000),
  };

  db.createVoteSession(maps, sessionId);

  await rcon.say('=== MAP VOTE STARTED ===');
  for (let i = 0; i < maps.length; i++) {
    await rcon.say(`${i + 1}. ${maps[i]}`);
  }
  await rcon.say('Vote in the web panel!');

  res.json({ success: true, sessionId, maps });
});

router.get('/vote/status', (req, res) => {
  if (!activeVote) {
    return res.json({ active: false });
  }

  const results = db.getVoteResults(activeVote.sessionId);
  res.json({
    active: true,
    sessionId: activeVote.sessionId,
    maps: activeVote.maps,
    startedAt: activeVote.startedAt,
    results,
  });
});

router.post('/vote/cast', (req, res) => {
  const { map } = req.body;
  if (!activeVote) {
    return res.status(404).json({ error: 'No active vote' });
  }
  if (!activeVote.maps.includes(map)) {
    return res.status(400).json({ error: 'Invalid map choice' });
  }
  db.castVote(activeVote.sessionId, map);
  res.json({ success: true });
});

router.post('/vote/end', async (req, res) => {
  if (!activeVote) {
    return res.status(404).json({ error: 'No active vote' });
  }
  const result = await endVote();
  res.json(result);
});

async function endVote() {
  if (!activeVote) return { error: 'No active vote' };

  clearTimeout(activeVote.timeout);

  const results = db.getVoteResults(activeVote.sessionId);
  const winner = results.length > 0 ? results[0] : null;

  db.deleteVoteSession(activeVote.sessionId);
  activeVote = null;

  if (winner && winner.votes > 0) {
    await rcon.say(`=== VOTE ENDED === Winner: ${winner.map} (${winner.votes} votes)`);
    await rcon.changeMap(winner.map);
    return { success: true, winner: winner.map, results };
  }

  await rcon.say('=== VOTE ENDED === No votes cast.');
  return { success: true, winner: null, results };
}

module.exports = router;
