const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const { db } = require('../database');
const { authenticateToken, requireRole } = require('../middleware/auth');
const asyncHandler = require('../middleware/asyncHandler');
const { checkOverdueAndNotify } = require('../cron/reminders');

// Trigger Reminders (Manual Test - Super Admin Only)
router.post('/trigger', authenticateToken, requireRole('superadmin'), asyncHandler(async (req, res) => {
  console.log('Manual trigger of payment reminders...');
  await checkOverdueAndNotify(true);
  return res.send('Reminders triggered. Check server logs.');
}));

// Subscribe Route
router.post('/subscribe', authenticateToken, asyncHandler(async (req, res) => {
  const subscription = req.body || {};
  const userId = req.user.id;

  if (
    !subscription ||
    typeof subscription.endpoint !== 'string' ||
    subscription.endpoint.length > 2048 ||
    !subscription.keys ||
    typeof subscription.keys.p256dh !== 'string' ||
    !subscription.keys.p256dh.trim() ||
    typeof subscription.keys.auth !== 'string' ||
    !subscription.keys.auth.trim()
  ) {
    return res.status(400).send('Invalid subscription object');
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(subscription.endpoint);
  } catch (err) {
    return res.status(400).send('Invalid subscription endpoint URL');
  }

  if (parsedUrl.protocol !== 'https:') {
    return res.status(400).send('Subscription endpoint must use HTTPS');
  }

  const endpointHash = crypto.createHash('sha256').update(subscription.endpoint).digest('hex');

  const [result] = await db.query(
    `INSERT INTO push_subscriptions (user_id, endpoint, endpoint_hash, keys_p256dh, keys_auth)
     VALUES (?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       user_id = VALUES(user_id),
       keys_p256dh = VALUES(keys_p256dh),
       keys_auth = VALUES(keys_auth)`,
    [userId, subscription.endpoint, endpointHash, subscription.keys.p256dh, subscription.keys.auth]
  );

  // affectedRows === 1 means newly inserted, 2 means updated existing
  const statusCode = result.affectedRows === 1 ? 201 : 200;
  return res.status(statusCode).json({});
}));

// Helper to get VAPID Public Key
router.get('/vapid-key', authenticateToken, (req, res) => {
  res.json({ publicKey: process.env.VAPID_PUBLIC_KEY || '' });
});

module.exports = router;
