const { Router } = require('express');
const rcon = require('../rcon');
const db = require('../db');

const router = Router();

router.post('/exec', async (req, res) => {
  const { command } = req.body;
  if (!command || !command.trim()) {
    return res.status(400).json({ error: 'Command is required' });
  }

  // Block dangerous commands
  const blocked = ['quit', 'exit', '_restart', 'killserver'];
  const cmd = command.trim().toLowerCase();
  if (blocked.some((b) => cmd.startsWith(b))) {
    return res.status(403).json({ error: 'This command is blocked for safety. Use the server controls instead.' });
  }

  try {
    const response = await rcon.exec(command.trim());
    db.logCommand(command.trim(), response || '');
    res.json({ success: true, response: response || '(no output)' });
  } catch (err) {
    res.json({ success: false, error: err.message || 'Command failed' });
  }
});

router.post('/say', async (req, res) => {
  const { message } = req.body;
  if (!message || !message.trim()) {
    return res.status(400).json({ error: 'Message is required' });
  }

  const result = await rcon.say(message.trim());
  if (result.error) {
    return res.status(500).json(result);
  }
  res.json(result);
});

router.get('/history', (req, res) => {
  const limit = Math.min(parseInt(req.query.limit, 10) || 50, 200);
  const log = db.getCommandLog(limit);
  res.json(log);
});

router.get('/log', (req, res) => {
  const limit = Math.min(parseInt(req.query.limit, 10) || 200, 1000);
  const log = db.getConsoleLog(limit);
  res.json(log);
});

module.exports = router;
