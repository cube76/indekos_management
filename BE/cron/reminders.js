const cron = require('node-cron');
const path = require('path');
const { db } = require('../database');
const whatsappService = require('../services/whatsapp'); // Kept for reference or dual-use
const { sendPaymentReminders } = require('../services/telegram');
const webpush = require('web-push');
const { calculateNextDueDate } = require('../utils/date');
require('dotenv').config({ path: path.join(__dirname, '../.env') });

let vapidConfigured = false;
if (process.env.VAPID_EMAIL && process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
  try {
    webpush.setVapidDetails(
      process.env.VAPID_EMAIL,
      process.env.VAPID_PUBLIC_KEY,
      process.env.VAPID_PRIVATE_KEY
    );
    vapidConfigured = true;
  } catch (err) {
    console.error('WARNING: Invalid VAPID configuration; web push reminders disabled:', err.message);
  }
} else {
  console.warn('WARNING: VAPID environment variables are not fully set; web push reminders disabled.');
}

const checkOverdueAndNotify = async (isManual = false) => {
  const manual = isManual === true;
  console.log(`Running payment reminder job (Manual: ${manual})...`);
  try {
    // 1. Get all filled rooms (with building name)
    const [rooms] = await db.query(
      `SELECT r.*, COALESCE(b.name, r.building_name, '') AS resolved_building_name
       FROM rooms r
       LEFT JOIN buildings b ON r.building_id = b.id
       WHERE r.status = 'filled'
       ORDER BY resolved_building_name ASC, r.room_number ASC`
    );

    const overdueRooms = [];
    const dueSoonRooms = [];

    for (const room of rooms) {
      // 2. Determine Next Due Date
      const [lastPayment] = await db.query(
        `SELECT period_end FROM payments
         WHERE room_id = ? AND (? IS NULL OR id >= ?)
         ORDER BY period_end DESC LIMIT 1`,
        [room.id, room.tenant_start_payment_id ?? null, room.tenant_start_payment_id ?? null]
      );

      let nextDueDate;
      const occupied = new Date(room.occupied_at);

      if (lastPayment.length > 0) {
        nextDueDate = calculateNextDueDate(occupied, new Date(lastPayment[0].period_end));
      } else {
        nextDueDate = occupied;
      }

      const today = new Date();
      const todayMidnight = new Date(today);
      todayMidnight.setHours(0, 0, 0, 0);

      const nextDueDateMidnight = new Date(nextDueDate);
      nextDueDateMidnight.setHours(0, 0, 0, 0);

      const diffTime = nextDueDateMidnight - todayMidnight;
      const diffDays = Math.round(diffTime / (1000 * 60 * 60 * 24));

      // 3. Check Status
      if (today > nextDueDate) {
        overdueRooms.push({
          building: room.resolved_building_name || '',
          room: room.room_number,
          tenant: room.tenant_name,
          dueDate: nextDueDate,
          diffDays
        });
      } else {
        // Logic:
        // - Manual trigger: Notify for anything due within 7 days (diffDays <= 7 AND >= 0)
        // - Cron trigger: Notify ONLY exactly 7 days before (diffDays === 7)
        const shouldNotifyDueSoon = manual
          ? (diffDays <= 7 && diffDays >= 0)
          : (diffDays === 7);

        if (shouldNotifyDueSoon) {
          dueSoonRooms.push({
            building: room.resolved_building_name || '',
            room: room.room_number,
            tenant: room.tenant_name,
            dueDate: nextDueDate,
            diffDays
          });
        }
      }
    }

    // 4. Send Notification (Web Push VAPID)
    if (overdueRooms.length > 0 || dueSoonRooms.length > 0) {
      if (!vapidConfigured) {
        console.warn('Skipping push notification dispatch: VAPID keys are not configured.');
      } else {
        let bodyText = '';
        if (dueSoonRooms.length > 0) bodyText += `${dueSoonRooms.length} kamar segera jatuh tempo. `;
        if (overdueRooms.length > 0) bodyText += `${overdueRooms.length} kamar terlambat bayar!`;

        const messagePayload = JSON.stringify({
          title: 'Indekos Manager',
          body: bodyText,
          icon: '/logo.png',
          badge: '/notification_badge.png'
        });

        // Notify all active users (both superadmin and user roles), excluding deleted users
        const [subscriptions] = await db.query(
          'SELECT ps.* FROM push_subscriptions ps INNER JOIN users u ON ps.user_id = u.id'
        );

        subscriptions.forEach((sub) => {
          const pushSubscription = {
            endpoint: sub.endpoint,
            keys: {
              p256dh: sub.keys_p256dh,
              auth: sub.keys_auth
            }
          };

          webpush.sendNotification(pushSubscription, messagePayload)
            .catch((err) => {
              if (err.statusCode === 410 || err.statusCode === 404) {
                db.query('DELETE FROM push_subscriptions WHERE id = ?', [sub.id])
                  .catch((dbErr) => console.error('Error deleting invalid subscription:', sub.id, dbErr));
                console.log('Deleted invalid subscription:', sub.id);
              } else {
                console.error('Error sending notification to', sub.id, err);
              }
            });
        });
        console.log(`Sent push notification: ${bodyText}`);
      }
    } else {
      console.log('No overdue or due soon rooms found.');
    }

    // 5. Send Notification (Telegram Bot — runs alongside Web Push when configured)
    await sendPaymentReminders({ overdueRooms, dueSoonRooms, isManual: manual });
  } catch (error) {
    console.error('Error in reminder job:', error);
  }
};

function startReminders() {
  // Run every day at 07:00 AM
  cron.schedule('0 7 * * *', () => checkOverdueAndNotify(false), {
    scheduled: true,
    timezone: process.env.TZ
  });
  console.log('Payment reminder cron job scheduled.');
}

module.exports = { startReminders, checkOverdueAndNotify };
