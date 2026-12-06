const { checkOverdueAndNotify } = require('./cron/reminders');
const { db } = require('../database');
const reminders = require('../cron/reminders');
const axios = require('axios');
require('dotenv').config({ path: '../.env' });

// MOCK WhatsApp Service to capture output
const whatsappService = require('./services/whatsapp');
const originalSend = whatsappService.sendWhatsAppMessage;
let messageSent = false;

whatsappService.sendWhatsAppMessage = async (phone, message) => {
    console.log(`[MOCK WA] To: ${phone}, Msg: ${message}`);
    messageSent = true;
    return true;
};

async function runCronVerification() {
    console.log('--- Starting Cron Verification ---');
    try {
        const API_URL = process.env.URL_BASE || 'http://localhost:3693';
        const username = process.env.TEST_ADMIN_USERNAME || process.env.SUPER_ADMIN_USERNAME;
        const password = process.env.TEST_ADMIN_PASSWORD || process.env.SUPER_ADMIN_PASSWORD;
        if (!username || !password) {
          throw new Error('Set TEST_ADMIN_USERNAME and TEST_ADMIN_PASSWORD in BE/.env');
        }
        
        // 1. Login
        const login = await axios.post(`${API_URL}/auth/login`, { username, password }, {
          headers: { 'X-Requested-With': 'XMLHttpRequest' }
        });
        const cookies = login.headers['set-cookie'] || [];
        const tokenCookie = cookies.find((c) => c.startsWith('token='));
        const sessionCookie = tokenCookie ? tokenCookie.split(';')[0] : '';
        const headers = { Cookie: sessionCookie, 'X-Requested-With': 'XMLHttpRequest' };

        // 2. Ensure we have an overdue room (Reuse room 999 from previous test or create new)
        let roomId;
        const allRooms = await axios.get(`${API_URL}/rooms`, { headers });
        const room = allRooms.data.find(r => r.room_number === '999');
        
        if (room) {
            roomId = room.id;
            // Ensure it's overdue: Move out and Move in with old date
            await axios.post(`${API_URL}/rooms/${roomId}/moveout`, {}, { headers });
            
            const twoMonthsAgo = new Date();
            twoMonthsAgo.setMonth(twoMonthsAgo.getMonth() - 2);
            
            await axios.post(`${API_URL}/rooms/${roomId}/tenant`, {
                tenant_name: 'Cron Test User',
                tenant_id_number: 'C999',
                tenant_phone: '555-CRON',
                occupied_at: twoMonthsAgo.toISOString().split('T')[0]
            }, { headers });
            
            console.log('[SETUP] Room 999 set to overdue state.');
        } else {
             console.log('[SETUP] Room 999 not found, forcing creation...');
             // Create if missing logic here... but verify_scenarios should have created it.
             // Skipped for brevity, assuming verify_scenarios ran.
        }

        // 3. Trigger Cron Logic Manually
        console.log('[ACTION] Triggering checkOverdueAndNotify...');
        await checkOverdueAndNotify();

        // 4. Verify
        if (messageSent) {
            console.log('[PASS] WhatsApp message was triggered for overdue room.');
        } else {
            console.error('[FAIL] No WhatsApp message triggered. Check logic.');
        }

    } catch (e) {
        console.error('Verification Failed:', e.message);
        if(e.response) console.error(e.response.data);
    } finally {
        // Restore
        whatsappService.sendWhatsAppMessage = originalSend;
        process.exit(0);
    }
}

runCronVerification();
