const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');
const { db } = require('../database');
const { authenticateToken, requireRole } = require('../middleware/auth');
const asyncHandler = require('../middleware/asyncHandler');

const router = express.Router();

const ALLOWED_ROLES = new Set(['user', 'superadmin']);
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 72; // bcrypt truncates passwords beyond 72 bytes

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  skipSuccessfulRequests: true,
  standardHeaders: true,
  legacyHeaders: false,
  message: 'Too many failed login attempts. Please try again later.'
});

const getCookieOptions = () => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax',
  maxAge: 24 * 60 * 60 * 1000,
  path: '/'
});

const getClearCookieOptions = () => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax',
  path: '/'
});

function validatePassword(password) {
  if (typeof password !== 'string') {
    return 'Password must be a string';
  }
  if (password.length < MIN_PASSWORD_LENGTH) {
    return `Password must be at least ${MIN_PASSWORD_LENGTH} characters long`;
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    return `Password must not exceed ${MAX_PASSWORD_LENGTH} characters`;
  }
  return null;
}

// Login
router.post('/login', loginLimiter, asyncHandler(async (req, res) => {
  const { username, password } = req.body || {};
  if (typeof username !== 'string' || typeof password !== 'string' || !username.trim() || !password) {
    return res.status(400).send('Username and password required');
  }

  const [users] = await db.query(
    'SELECT id, username, password, role, token_version FROM users WHERE username = ?',
    [username]
  );
  const user = users[0];

  if (user && await bcrypt.compare(password, user.password)) {
    const token = jwt.sign(
      {
        id: user.id,
        username: user.username,
        role: user.role,
        token_version: user.token_version
      },
      process.env.JWT_SECRET,
      { algorithm: 'HS256', expiresIn: '24h' }
    );

    res.cookie('token', token, getCookieOptions());
    return res.json({
      user: { id: user.id, username: user.username, role: user.role }
    });
  }

  return res.status(401).send('Invalid credentials');
}));

// Logout
router.post('/logout', asyncHandler(async (req, res) => {
  const token = req.cookies && req.cookies.token;
  if (token && typeof token === 'string') {
    try {
      const decoded = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
      if (decoded && typeof decoded.id === 'number') {
        await db.query('UPDATE users SET token_version = token_version + 1 WHERE id = ?', [decoded.id]);
      }
    } catch (err) {
      // Ignore expired/invalid tokens on logout; still clear the cookie
    }
  }

  res.clearCookie('token', getClearCookieOptions());
  return res.json({ message: 'Logged out successfully' });
}));

// Verify Token Endpoint
router.get('/verify', authenticateToken, (req, res) => {
  res.json({
    valid: true,
    user: {
      id: req.user.id,
      username: req.user.username,
      role: req.user.role
    }
  });
});

// Create User (Super Admin only)
router.post('/register', authenticateToken, requireRole('superadmin'), asyncHandler(async (req, res) => {
  const { username, password, role } = req.body || {};
  if (typeof username !== 'string' || !username.trim() || !password) {
    return res.status(400).send('Username and password required');
  }

  const trimmedUsername = username.trim();
  if (trimmedUsername.length > 100) {
    return res.status(400).send('Username must not exceed 100 characters');
  }

  const passwordError = validatePassword(password);
  if (passwordError) {
    return res.status(400).send(passwordError);
  }

  const userRole = role === undefined || role === '' ? 'user' : role;
  if (typeof userRole !== 'string' || !ALLOWED_ROLES.has(userRole)) {
    return res.status(400).send('Invalid role. Allowed roles: user, superadmin');
  }

  try {
    const hashedPassword = await bcrypt.hash(password, 10);

    await db.query(
      'INSERT INTO users (username, password, role) VALUES (?, ?, ?)',
      [trimmedUsername, hashedPassword, userRole]
    );

    return res.status(201).send('User created successfully');
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).send('Username already exists');
    }
    throw error;
  }
}));

// Get All Users (Super Admin Only)
router.get('/users', authenticateToken, requireRole('superadmin'), asyncHandler(async (req, res) => {
  const [users] = await db.query('SELECT id, username, role FROM users');
  return res.json(users);
}));

// Admin Reset Password (Super Admin Only)
router.put('/users/:id/password', authenticateToken, requireRole('superadmin'), asyncHandler(async (req, res) => {
  const targetId = parseInt(req.params.id, 10);
  if (!Number.isInteger(targetId) || targetId <= 0) {
    return res.status(400).send('Invalid user ID');
  }

  const { newPassword } = req.body || {};
  if (!newPassword) {
    return res.status(400).send('New password required');
  }

  const passwordError = validatePassword(newPassword);
  if (passwordError) {
    return res.status(400).send(passwordError);
  }

  const hashedPassword = await bcrypt.hash(newPassword, 10);
  const [result] = await db.query(
    'UPDATE users SET password = ?, token_version = token_version + 1 WHERE id = ?',
    [hashedPassword, targetId]
  );

  if (result.affectedRows === 0) {
    return res.status(404).send('User not found');
  }

  return res.send('Password reset successfully');
}));

// Delete User (Super Admin Only)
router.delete('/users/:id', authenticateToken, requireRole('superadmin'), asyncHandler(async (req, res) => {
  const targetId = parseInt(req.params.id, 10);
  if (!Number.isInteger(targetId) || targetId <= 0) {
    return res.status(400).send('Invalid user ID');
  }

  if (targetId === req.user.id) {
    return res.status(403).send('Cannot delete your own account');
  }

  const [users] = await db.query('SELECT id, username, role FROM users WHERE id = ?', [targetId]);
  if (users.length === 0) {
    return res.status(404).send('User not found');
  }

  const protectedUsername = process.env.SUPER_ADMIN_USERNAME || 'admin';
  if (users[0].username === 'admin' || users[0].username === protectedUsername) {
    return res.status(403).send('Cannot delete the main super admin');
  }

  if (users[0].role === 'superadmin') {
    const [superAdminCount] = await db.query(
      'SELECT COUNT(*) as count FROM users WHERE role = ?',
      ['superadmin']
    );
    if (superAdminCount[0].count <= 1) {
      return res.status(403).send('Cannot delete the last super admin');
    }
  }

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query('DELETE FROM push_subscriptions WHERE user_id = ?', [targetId]);
    await conn.query('DELETE FROM users WHERE id = ?', [targetId]);
    await conn.commit();
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }

  return res.send('User deleted successfully');
}));

module.exports = router;
