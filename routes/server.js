const { Router } = require('express');
const fs = require('fs');
const path = require('path');
const systemd = require('../systemd');
const rcon = require('../rcon');

const router = Router();

const SERVER_CFG = path.join(process.env.CS_PATH || '/home/steam/cs16', 'cstrike', 'server.cfg');

/**
 * Update a cvar in server.cfg. If the line exists, replace it. Otherwise append.
 */
function updateServerCfg(cvar, value) {
  let content = '';
  try {
    content = fs.readFileSync(SERVER_CFG, 'utf-8');
  } catch {
    // File doesn't exist yet
  }

  const regex = new RegExp(`^\\s*${cvar}\\s+.*$`, 'm');
  const newLine = `${cvar} "${value}"`;

  if (regex.test(content)) {
    content = content.replace(regex, newLine);
  } else {
    content = content.trimEnd() + '\n' + newLine + '\n';
  }

  fs.writeFileSync(SERVER_CFG, content, 'utf-8');
}

router.get('/status', async (req, res) => {
  try {
    const [serviceStatus, uptimeInfo, rconStatus] = await Promise.all([
      systemd.getStatus(),
      systemd.getUptime(),
      rcon.getStatus(),
    ]);

    const response = {
      online: serviceStatus,
      uptime: uptimeInfo.uptime || null,
      since: uptimeInfo.since || null,
      map: rconStatus.map || null,
      hostname: rconStatus.hostname || null,
      players_count: rconStatus.players_count || 0,
      max_players: rconStatus.max_players || 0,
      rcon_connected: rcon.isConnected(),
      server_ip: `${process.env.PUBLIC_IP || process.env.RCON_HOST || '127.0.0.1'}:${process.env.RCON_PORT || '27015'}`,
    };

    // If RCON returned an error but service is active, still report online
    if (rconStatus.error && serviceStatus) {
      response.rcon_error = rconStatus.error;
    }

    res.json(response);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/start', async (req, res) => {
  console.log('[SERVER] Starting...');
  const result = await systemd.startServer();
  if (result.error) {
    console.error(`[SERVER] Start error: ${result.error}`);
    return res.status(500).json(result);
  }
  console.log('[SERVER] Start command sent');
  setTimeout(() => rcon.connect().catch(() => {}), 3000);
  res.json(result);
});

router.post('/stop', async (req, res) => {
  console.log('[SERVER] Stopping...');
  const result = await systemd.stopServer();
  if (result.error) {
    console.error(`[SERVER] Stop error: ${result.error}`);
    return res.status(500).json(result);
  }
  console.log('[SERVER] Stopped');
  rcon.disconnect();
  res.json(result);
});

router.post('/restart', async (req, res) => {
  console.log('[SERVER] Restarting...');
  rcon.disconnect();
  const result = await systemd.restartServer();
  if (result.error) {
    console.error(`[SERVER] Restart error: ${result.error}`);
    return res.status(500).json(result);
  }
  console.log('[SERVER] Restart command sent');
  setTimeout(() => rcon.connect().catch(() => {}), 5000);
  res.json(result);
});

function readServerCfg() {
  const settings = { hostname: '', sv_password: '', maxplayers: '' };
  try {
    const content = fs.readFileSync(SERVER_CFG, 'utf-8');
    const hostnameMatch = content.match(/^\s*hostname\s+"?([^"\n]+)"?/m);
    const passwordMatch = content.match(/^\s*sv_password\s+"?([^"\n]*)"?/m);
    const maxplayersMatch = content.match(/^\s*maxplayers\s+"?(\d+)"?/m);
    if (hostnameMatch) settings.hostname = hostnameMatch[1].trim();
    if (passwordMatch) settings.sv_password = passwordMatch[1].trim();
    if (maxplayersMatch) settings.maxplayers = maxplayersMatch[1].trim();
  } catch {}
  return settings;
}

router.get('/settings', (req, res) => {
  const cfg = readServerCfg();
  res.json({
    hostname: cfg.hostname,
    password: cfg.sv_password,
    maxplayers: cfg.maxplayers,
  });
});

router.post('/settings', async (req, res) => {
  const { hostname, password, maxplayers } = req.body;
  let applied = 0;

  try {
    if (hostname) {
      await rcon.setCvar('hostname', hostname);
      updateServerCfg('hostname', hostname);
      applied++;
    }
    if (password !== undefined && password !== '') {
      await rcon.setCvar('sv_password', password);
      updateServerCfg('sv_password', password);
      applied++;
    }
    if (maxplayers) {
      await rcon.exec(`maxplayers ${maxplayers}`);
      updateServerCfg('maxplayers', maxplayers);
      applied++;
    }

    if (applied > 0) {
      console.log(`[SERVER] Settings updated: ${applied} changes saved to server.cfg`);
      res.json({ success: true, applied });
    } else {
      res.status(400).json({ error: 'Немає змін для застосування' });
    }
  } catch (err) {
    console.error(`[SERVER] Settings error: ${err.message}`);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
