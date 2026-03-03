require('dotenv').config();

const express = require('express');
const session = require('express-session');
const http = require('http');
const { WebSocketServer } = require('ws');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');

const db = require('./db');
const rcon = require('./rcon');
const { router: authRouter, isAuth } = require('./routes/auth');
const serverRouter = require('./routes/server');
const playersRouter = require('./routes/players');
const mapsRouter = require('./routes/maps');
const statsRouter = require('./routes/stats');
const consoleRouter = require('./routes/console');
const funmodesRouter = require('./routes/funmodes');

const PORT = parseInt(process.env.PORT, 10) || 3000;
const CS_PATH = process.env.CS_PATH || '/home/steam/cs16';

// --- Initialize ---

db.init();
rcon.connect().catch((err) => {
  console.error('[RCON] Initial connection failed, will retry:', err.message);
});

const app = express();
const server = http.createServer(app);

// --- Session ---

const sessionMiddleware = session({
  secret: process.env.SESSION_SECRET || 'change-me-please',
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    maxAge: 24 * 60 * 60 * 1000, // 24 hours
    sameSite: 'lax',
  },
});

app.use(sessionMiddleware);
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// --- Routes ---

// Auth routes (no auth middleware)
app.use('/api/auth', authRouter);

// Protected routes
app.use('/api/server', isAuth, serverRouter);
app.use('/api/players', isAuth, playersRouter);
app.use('/api/maps', isAuth, mapsRouter);
app.use('/api/stats', isAuth, statsRouter);
app.use('/api/console', isAuth, consoleRouter);
app.use('/api/fun', isAuth, funmodesRouter);

// SPA fallback
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// --- WebSocket for live console ---

const wss = new WebSocketServer({ server, path: '/ws' });

wss.on('connection', (ws, req) => {
  // Verify session via cookie
  sessionMiddleware(req, {}, () => {
    if (!req.session || !req.session.authenticated) {
      ws.close(4001, 'Unauthorized');
      return;
    }

    let tailProcess = null;

    // Find the latest log file
    const logsDir = path.join(CS_PATH, 'cstrike', 'logs');

    function startTail() {
      try {
        if (!fs.existsSync(logsDir)) {
          ws.send(JSON.stringify({ type: 'info', data: 'Logs directory not found. Console will show RCON responses only.' }));
          return;
        }

        const logFiles = fs.readdirSync(logsDir)
          .filter((f) => f.endsWith('.log'))
          .map((f) => ({
            name: f,
            path: path.join(logsDir, f),
            mtime: fs.statSync(path.join(logsDir, f)).mtimeMs,
          }))
          .sort((a, b) => b.mtime - a.mtime);

        if (logFiles.length === 0) {
          ws.send(JSON.stringify({ type: 'info', data: 'No log files found.' }));
          return;
        }

        const latestLog = logFiles[0].path;
        ws.send(JSON.stringify({ type: 'info', data: `Tailing: ${logFiles[0].name}` }));

        tailProcess = spawn('tail', ['-f', '-n', '50', latestLog]);

        tailProcess.stdout.on('data', (data) => {
          const lines = data.toString().split('\n').filter(Boolean);
          const dbLines = [];
          for (const line of lines) {
            if (ws.readyState === ws.OPEN) {
              ws.send(JSON.stringify({ type: 'log', data: line }));
            }
            dbLines.push({ text: line, type: 'log' });
          }
          if (dbLines.length > 0) {
            try { db.addConsoleLines(dbLines); } catch (_) {}
          }
        });

        tailProcess.stderr.on('data', (data) => {
          const text = data.toString().trim();
          if (ws.readyState === ws.OPEN) {
            ws.send(JSON.stringify({ type: 'error', data: text }));
          }
          try { db.addConsoleLine(text, 'error'); } catch (_) {}
        });

        tailProcess.on('close', () => {
          tailProcess = null;
        });
      } catch (err) {
        ws.send(JSON.stringify({ type: 'error', data: `Tail error: ${err.message}` }));
      }
    }

    startTail();

    // Handle incoming commands from WebSocket
    ws.on('message', async (msg) => {
      try {
        const parsed = JSON.parse(msg.toString());
        if (parsed.type === 'command' && parsed.data) {
          const response = await rcon.exec(parsed.data);
          db.logCommand(parsed.data, response || '');
          db.addConsoleLine(`$ ${parsed.data}`, 'command');
          if (response) db.addConsoleLine(response, 'response');
          ws.send(JSON.stringify({ type: 'response', command: parsed.data, data: response || '(no output)' }));
        }
      } catch (err) {
        ws.send(JSON.stringify({ type: 'error', data: err.message }));
        try { db.addConsoleLine(err.message, 'error'); } catch (_) {}
      }
    });

    ws.on('close', () => {
      if (tailProcess) {
        tailProcess.kill('SIGTERM');
        tailProcess = null;
      }
    });

    ws.on('error', () => {
      if (tailProcess) {
        tailProcess.kill('SIGTERM');
        tailProcess = null;
      }
    });
  });
});

// --- Online tracking interval ---

const ONLINE_LOG_INTERVAL = 5 * 60 * 1000; // 5 minutes

setInterval(async () => {
  try {
    const status = await rcon.getStatus();
    if (!status.error) {
      const count = status.players ? status.players.length : (status.players_count || 0);
      db.logOnlineCount(count, status.map || null);

      // Update stats for connected players
      if (status.players && status.players.length > 0) {
        for (const p of status.players) {
          if (p.steamid && p.steamid !== 'BOT') {
            db.updatePlayerSeen(p.steamid, p.name);
          }
        }
      }
    }
  } catch (err) {
    // Silently fail — server might be offline
  }
}, ONLINE_LOG_INTERVAL);

// --- Start server ---

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[CS Panel] Running on http://0.0.0.0:${PORT}`);
  console.log(`[CS Panel] CS path: ${CS_PATH}`);
  console.log(`[CS Panel] RCON: ${process.env.RCON_HOST}:${process.env.RCON_PORT}`);
});

// --- Graceful shutdown ---

function shutdown(signal) {
  console.log(`\n[CS Panel] ${signal} received. Shutting down...`);
  rcon.disconnect();
  db.close();
  server.close(() => {
    console.log('[CS Panel] Goodbye.');
    process.exit(0);
  });

  // Force exit after 5 seconds
  setTimeout(() => {
    console.error('[CS Panel] Forced shutdown');
    process.exit(1);
  }, 5000);
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
