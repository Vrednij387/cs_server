const { Router } = require('express');
const rcon = require('../rcon');
const db = require('../db');

const router = Router();

router.get('/', async (req, res) => {
  try {
    const players = await rcon.getPlayers();
    // Update last seen for each player
    for (const p of players) {
      if (p.steamid !== 'BOT') {
        db.updatePlayerSeen(p.steamid, p.name);
      }
    }
    res.json(players);
  } catch (err) {
    res.json([]);
  }
});

router.post('/kick', async (req, res) => {
  const { id, reason } = req.body;
  if (!id) {
    return res.status(400).json({ error: 'Player id is required' });
  }
  const result = await rcon.kickPlayer(id, reason || '');
  if (result.error) {
    return res.status(500).json(result);
  }
  res.json(result);
});

router.post('/ban', async (req, res) => {
  const { id, steamid, name, reason, duration } = req.body;
  if (!id && !steamid) {
    return res.status(400).json({ error: 'Player id or steamid is required' });
  }

  // Duration in minutes, 0 = permanent
  const durationMin = parseInt(duration, 10) || 0;

  // Ban via RCON
  if (id) {
    const result = await rcon.banPlayer(id, durationMin, reason);
    if (result.error) {
      return res.status(500).json(result);
    }
  }

  // Save to DB
  if (steamid) {
    db.addBan({
      steamid,
      name: name || '',
      reason: reason || '',
      duration: durationMin,
    });
  }

  res.json({ success: true });
});

router.delete('/ban/:steamid', async (req, res) => {
  const { steamid } = req.params;
  if (!steamid) {
    return res.status(400).json({ error: 'SteamID is required' });
  }

  // Unban in RCON
  await rcon.unbanPlayer(steamid);

  // Remove from DB
  db.removeBan(steamid);

  res.json({ success: true });
});

router.get('/bans', (req, res) => {
  const bans = db.getBans();
  res.json(bans);
});

router.post('/mute', async (req, res) => {
  const { steamid } = req.body;
  if (!steamid) {
    return res.status(400).json({ error: 'SteamID is required' });
  }
  const result = await rcon.mutePlayer(steamid);
  if (result.error) {
    return res.status(500).json(result);
  }
  res.json(result);
});

router.post('/unmute', async (req, res) => {
  const { steamid } = req.body;
  if (!steamid) {
    return res.status(400).json({ error: 'SteamID is required' });
  }
  const result = await rcon.unmutePlayer(steamid);
  if (result.error) {
    return res.status(500).json(result);
  }
  res.json(result);
});

module.exports = router;
