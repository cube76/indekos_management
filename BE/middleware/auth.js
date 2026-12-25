const jwt = require('jsonwebtoken');
const { db } = require('../database');

async function authenticateToken(req, res, next) {
  try {
    const token = req.cookies && req.cookies.token;
    if (!token || typeof token !== 'string') {
      return res.sendStatus(401);
    }

    let decoded;
    try {
      decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
    } catch (err) {
      return res.sendStatus(401);
    }

    if (!decoded || typeof decoded.id !== 'number') {
      return res.sendStatus(401);
    }

    const [users] = await db.query(
      'SELECT id, username, role, token_version FROM users WHERE id = ?',
      [decoded.id]
    );

    if (users.length === 0) {
      return res.sendStatus(401);
    }

    const user = users[0];
    if (user.token_version !== decoded.token_version) {
      return res.sendStatus(401);
    }

    req.user = {
      id: user.id,
      username: user.username,
      role: user.role,
      token_version: user.token_version
    };
    return next();
  } catch (error) {
    return next(error);
  }
}

function requireRole(role) {
  const allowedRoles = Array.isArray(role) ? role : [role];
  return (req, res, next) => {
    if (req.user && allowedRoles.includes(req.user.role)) {
      return next();
    }
    return res.sendStatus(403);
  };
}

module.exports = { authenticateToken, requireRole };
