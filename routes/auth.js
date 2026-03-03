const { Router } = require('express');

const router = Router();

router.post('/login', (req, res) => {
  const { password } = req.body;

  if (!password) {
    return res.status(400).json({ error: 'Password is required' });
  }

  if (password !== process.env.PANEL_PASSWORD) {
    return res.status(401).json({ error: 'Invalid password' });
  }

  req.session.authenticated = true;
  req.session.loginTime = Date.now();
  res.json({ success: true });
});

router.get('/logout', (req, res) => {
  req.session.destroy((err) => {
    if (err) {
      return res.status(500).json({ error: 'Failed to logout' });
    }
    res.json({ success: true });
  });
});

router.get('/check', (req, res) => {
  res.json({ authenticated: !!req.session.authenticated });
});

// Middleware factory
function isAuth(req, res, next) {
  if (req.session && req.session.authenticated) {
    // Auto-logout after 24h of inactivity
    const SESSION_MAX_AGE = 24 * 60 * 60 * 1000;
    if (req.session.lastActivity && Date.now() - req.session.lastActivity > SESSION_MAX_AGE) {
      req.session.destroy();
      return res.status(401).json({ error: 'Session expired' });
    }
    req.session.lastActivity = Date.now();
    return next();
  }
  res.status(401).json({ error: 'Unauthorized' });
}

module.exports = { router, isAuth };
