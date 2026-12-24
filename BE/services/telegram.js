const axios = require('axios');

const TELEGRAM_API_BASE = 'https://api.telegram.org';
const MAX_MESSAGE_LENGTH = 4000;

function getTelegramConfig() {
  const token = (process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const rawChatIds = (process.env.TELEGRAM_CHAT_IDS || '').trim();
  const chatIds = rawChatIds
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);

  return { token, chatIds };
}

function isTelegramConfigured() {
  const { token, chatIds } = getTelegramConfig();
  return Boolean(token && chatIds.length > 0);
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function formatDateDmy(dateValue) {
  if (!dateValue) return '-';
  const date = new Date(dateValue);
  if (Number.isNaN(date.getTime())) return '-';

  const tz = process.env.TZ || 'Asia/Jakarta';
  const parts = new Intl.DateTimeFormat('id-ID', {
    timeZone: tz,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric'
  }).formatToParts(date);

  const day = parts.find((p) => p.type === 'day').value;
  const month = parts.find((p) => p.type === 'month').value;
  const year = parts.find((p) => p.type === 'year').value;
  return `${day}-${month}-${year}`;
}

function formatRoomLabel(item) {
  const roomStr = `Kamar ${escapeHtml(item.room)}`;
  if (item.building) {
    return `${escapeHtml(item.building)} - ${roomStr}`;
  }
  return roomStr;
}

function splitMessage(text, maxLen = MAX_MESSAGE_LENGTH) {
  if (text.length <= maxLen) return [text];

  const chunks = [];
  const lines = text.split('\n');
  let current = '';

  for (const line of lines) {
    const candidate = current ? `${current}\n${line}` : line;
    if (candidate.length > maxLen) {
      if (current) {
        chunks.push(current);
        current = line;
      } else {
        chunks.push(line.slice(0, maxLen));
        current = line.slice(maxLen);
      }
    } else {
      current = candidate;
    }
  }

  if (current) chunks.push(current);
  return chunks;
}

function formatReminderMessage({ overdueRooms = [], dueSoonRooms = [], isManual = false }) {
  const header = isManual
    ? '🔔 <b>Pengingat Pembayaran Indekos (Tes)</b>'
    : '🔔 <b>Pengingat Pembayaran Indekos</b>';

  if (overdueRooms.length === 0 && dueSoonRooms.length === 0) {
    return `${header}\n\n✅ Tidak ada kamar yang jatuh tempo atau terlambat bayar saat ini.`;
  }

  const sections = [header];

  if (overdueRooms.length > 0) {
    const lines = overdueRooms.map((item) => {
      const tenant = escapeHtml(item.tenant || '-');
      const dueStr = formatDateDmy(item.dueDate);
      const lateDays = typeof item.diffDays === 'number' && item.diffDays < 0
        ? ` (terlambat ${Math.abs(item.diffDays)} hari)`
        : '';
      return `• <b>${formatRoomLabel(item)}</b> — ${tenant}\n  Jatuh tempo: ${dueStr}${lateDays}`;
    });
    sections.push(`\n🚨 <b>Terlambat Bayar (${overdueRooms.length})</b>\n${lines.join('\n')}`);
  }

  if (dueSoonRooms.length > 0) {
    const lines = dueSoonRooms.map((item) => {
      const tenant = escapeHtml(item.tenant || '-');
      const dueStr = formatDateDmy(item.dueDate);
      let daysNote = '';
      if (typeof item.diffDays === 'number') {
        daysNote = item.diffDays === 0 ? ' (hari ini)' : ` (${item.diffDays} hari lagi)`;
      }
      return `• <b>${formatRoomLabel(item)}</b> — ${tenant}\n  Jatuh tempo: ${dueStr}${daysNote}`;
    });
    sections.push(`\n⏰ <b>Segera Jatuh Tempo (${dueSoonRooms.length})</b>\n${lines.join('\n')}`);
  }

  return sections.join('\n');
}

async function sendTelegramMessage(text) {
  const { token, chatIds } = getTelegramConfig();
  if (!token || chatIds.length === 0) {
    console.warn('Skipping Telegram notification: TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_IDS is not configured.');
    return { configured: false, sent: 0, failed: 0 };
  }

  const chunks = splitMessage(text);
  const endpoint = `${TELEGRAM_API_BASE}/bot${token}/sendMessage`;

  let sent = 0;
  let failed = 0;

  await Promise.all(
    chatIds.map(async (chatId) => {
      try {
        for (const chunk of chunks) {
          await axios.post(
            endpoint,
            {
              chat_id: chatId,
              text: chunk,
              parse_mode: 'HTML',
              disable_web_page_preview: true
            },
            { timeout: 10000 }
          );
        }
        sent += 1;
      } catch (err) {
        failed += 1;
        // Never log err directly because axios errors contain the request URL with the bot token
        const detail = err.response?.data?.description || err.code || 'Request failed';
        const status = err.response?.status ? ` (HTTP ${err.response.status})` : '';
        console.error(`Failed to send Telegram message to chat ${chatId}${status}: ${detail}`);
      }
    })
  );

  if (sent > 0) {
    console.log(`Sent Telegram notification to ${sent}/${chatIds.length} chat(s).`);
  }

  return { configured: true, sent, failed };
}

async function sendPaymentReminders({ overdueRooms = [], dueSoonRooms = [], isManual = false }) {
  if (!isManual && overdueRooms.length === 0 && dueSoonRooms.length === 0) {
    return { configured: isTelegramConfigured(), sent: 0, failed: 0 };
  }

  const message = formatReminderMessage({ overdueRooms, dueSoonRooms, isManual });
  return sendTelegramMessage(message);
}

module.exports = {
  isTelegramConfigured,
  escapeHtml,
  formatReminderMessage,
  sendTelegramMessage,
  sendPaymentReminders
};
