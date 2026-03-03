const { Router } = require('express');
const db = require('../db');

const router = Router();

router.get('/players', (req, res) => {
  const limit = Math.min(parseInt(req.query.limit, 10) || 10, 100);
  const players = db.getTopPlayers(limit);
  res.json(players);
});

router.get('/players/all', (req, res) => {
  const limit = Math.min(parseInt(req.query.limit, 10) || 50, 200);
  const offset = parseInt(req.query.offset, 10) || 0;
  const players = db.getAllPlayers(limit, offset);
  const total = db.getPlayerCount();
  res.json({ players, total });
});

router.get('/online', (req, res) => {
  const hours = Math.min(parseInt(req.query.hours, 10) || 24, 168); // max 7 days
  const history = db.getOnlineHistory(hours);
  const peak = db.getPeakPlayers(hours);
  res.json({ history, peak });
});

module.exports = router;
