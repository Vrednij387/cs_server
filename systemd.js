const { exec: execCb } = require('child_process');
const { promisify } = require('util');

const execAsync = promisify(execCb);
const SERVICE = process.env.CS_SERVICE_NAME || 'cs16';
const EXEC_TIMEOUT = 10000;

async function run(cmd) {
  try {
    const { stdout, stderr } = await execAsync(cmd, { timeout: EXEC_TIMEOUT });
    return { stdout: stdout.trim(), stderr: stderr.trim() };
  } catch (err) {
    // If the command exits with a non-zero code, exec throws
    if (err.killed) {
      throw new Error('Command timed out');
    }
    // systemctl is-active returns exit code 3 when inactive — still useful
    if (err.stdout) {
      return { stdout: err.stdout.trim(), stderr: (err.stderr || '').trim() };
    }
    throw new Error(err.message || 'Command failed');
  }
}

async function startServer() {
  try {
    await run(`sudo /bin/systemctl start ${SERVICE}`);
    return { success: true, message: 'Server starting...' };
  } catch (err) {
    return { error: formatError(err) };
  }
}

async function stopServer() {
  try {
    await run(`sudo /bin/systemctl stop ${SERVICE}`);
    return { success: true, message: 'Server stopped' };
  } catch (err) {
    return { error: formatError(err) };
  }
}

async function restartServer() {
  try {
    await run(`sudo /bin/systemctl restart ${SERVICE}`);
    return { success: true, message: 'Server restarting...' };
  } catch (err) {
    return { error: formatError(err) };
  }
}

async function getStatus() {
  try {
    const { stdout } = await run(`sudo /bin/systemctl is-active ${SERVICE}`);
    return stdout === 'active';
  } catch (err) {
    return false;
  }
}

async function getUptime() {
  try {
    const { stdout } = await run(`sudo /bin/systemctl status ${SERVICE}`);
    // Parse "Active: active (running) since Mon 2024-01-15 10:30:00 UTC; 2h 15min ago"
    const match = stdout.match(/Active:\s*active\s*\(running\)\s*since\s*(.+?);(.+?)$/m);
    if (match) {
      return {
        since: match[1].trim(),
        uptime: match[2].trim(),
      };
    }

    // Fallback — check if active at all
    const activeMatch = stdout.match(/Active:\s*(\S+)/);
    if (activeMatch && activeMatch[1] !== 'active') {
      return { since: null, uptime: 'Server is not running' };
    }

    return { since: null, uptime: 'Unknown' };
  } catch (err) {
    return { since: null, uptime: 'Unable to retrieve uptime' };
  }
}

async function getDetailedStatus() {
  try {
    const [isActive, uptimeInfo] = await Promise.all([getStatus(), getUptime()]);
    return {
      active: isActive,
      ...uptimeInfo,
    };
  } catch (err) {
    return { active: false, since: null, uptime: 'Error' };
  }
}

function formatError(err) {
  const msg = err.message || String(err);
  if (msg.includes('permission denied') || msg.includes('not permitted')) {
    return 'Permission denied. Check sudoers configuration for systemctl commands.';
  }
  if (msg.includes('not found') || msg.includes('not loaded')) {
    return `Service "${SERVICE}" not found. Check CS_SERVICE_NAME in .env`;
  }
  if (msg.includes('timed out') || msg.includes('Command timed out')) {
    return 'Command timed out after 10 seconds';
  }
  return msg;
}

module.exports = {
  startServer,
  stopServer,
  restartServer,
  getStatus,
  getUptime,
  getDetailedStatus,
};
