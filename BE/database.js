const mysql = require('mysql2/promise');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });

const dbConfig = {
  host: process.env.DB_HOST,
  port: process.env.DB_PORT ? parseInt(process.env.DB_PORT, 10) : 3306,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0
};

console.log(`Database Config: Host=${dbConfig.host}, Port=${dbConfig.port}`);

const pool = mysql.createPool(dbConfig);

const db = {
  query: pool.query.bind(pool),
  getConnection: pool.getConnection.bind(pool),
  end: pool.end.bind(pool)
};

async function initDB() {
  try {
    console.log('Initializing database tables...');
    
    // Ensure connection is ready
    await db.query('SELECT 1');

    // Create Buildings Table
    await db.query(`
      CREATE TABLE IF NOT EXISTS buildings (
        id INT AUTO_INCREMENT PRIMARY KEY,
        name VARCHAR(100) NOT NULL UNIQUE,
        logo_url VARCHAR(255),
        address TEXT
      )
    `);
    console.log('Buildings table checked/created.');

    // Create Users Table
    await db.query(`
      CREATE TABLE IF NOT EXISTS users (
        id INT AUTO_INCREMENT PRIMARY KEY,
        username VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL UNIQUE,
        password VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
        role VARCHAR(50) NOT NULL DEFAULT 'user',
        token_version INT NOT NULL DEFAULT 0
      )
    `);
    console.log('Users table checked/created.');

    // Migration: Add token_version column for JWT revocation
    try {
      await db.query('SELECT token_version FROM users LIMIT 1');
    } catch (err) {
      if (err.code === 'ER_BAD_FIELD_ERROR') {
        console.log('Migrating: Adding token_version column to users table...');
        await db.query('ALTER TABLE users ADD COLUMN token_version INT NOT NULL DEFAULT 0');
      }
    }

    // Create Rooms Table
    await db.query(`
      CREATE TABLE IF NOT EXISTS rooms (
        id INT AUTO_INCREMENT PRIMARY KEY,
        room_number VARCHAR(50) NOT NULL UNIQUE,
        building_name VARCHAR(100), -- Legacy, keeping for now but moving towards building_id
        building_id INT,
        price INT DEFAULT 0,
        status ENUM('empty', 'filled') DEFAULT 'empty',
        tenant_name VARCHAR(255),
        tenant_id_number VARCHAR(100),
        tenant_phone VARCHAR(50), 
        occupied_at DATETIME,
        moved_out_at DATETIME,
        tenant_start_payment_id INT,
        FOREIGN KEY (building_id) REFERENCES buildings(id) ON DELETE SET NULL
      )
    `);
    
    // [FIX] Ensure building_id column exists (for existing tables)
    try {
        await db.query(`
            SELECT building_id FROM rooms LIMIT 1
        `);
    } catch (err) {
        if (err.code === 'ER_BAD_FIELD_ERROR') {
             console.log('Adding missing building_id column to rooms table...');
             await db.query(`
                ALTER TABLE rooms 
                ADD COLUMN building_id INT,
                ADD CONSTRAINT fk_building FOREIGN KEY (building_id) REFERENCES buildings(id) ON DELETE SET NULL
             `);
        }
    }

    // Migration: Change price to INT (Remove decimals)
    try {
        await db.query('ALTER TABLE rooms MODIFY price INT DEFAULT 0');
    } catch (err) {
        console.error('Failed to migrate room price to INT:', err);
    }

    // Migration: Add moved_out_at column for tracking explicit tenant move-out date
    try {
        await db.query('SELECT moved_out_at FROM rooms LIMIT 1');
    } catch (err) {
        if (err.code === 'ER_BAD_FIELD_ERROR') {
            console.log('Migrating: Adding moved_out_at column to rooms table...');
            await db.query('ALTER TABLE rooms ADD COLUMN moved_out_at DATETIME NULL AFTER occupied_at');
        }
    }

    // Migration: Add tenant_start_payment_id to scope active tenant payments cleanly after early move-outs
    try {
        await db.query('SELECT tenant_start_payment_id FROM rooms LIMIT 1');
    } catch (err) {
        if (err.code === 'ER_BAD_FIELD_ERROR') {
            console.log('Migrating: Adding tenant_start_payment_id column to rooms table...');
            await db.query('ALTER TABLE rooms ADD COLUMN tenant_start_payment_id INT NULL AFTER moved_out_at');
        }
    }

    console.log('Rooms table checked/created.');

    // Migration: Extract Buildings from Rooms
    try {
        // 1. Check if we need to migrate buildings
        const [existingBuildings] = await db.query('SELECT COUNT(*) as count FROM buildings');
        if (existingBuildings[0].count === 0) {
            console.log('Migrating: Extracting buildings from existing rooms...');
            const [rooms] = await db.query('SELECT DISTINCT building_name FROM rooms WHERE building_name IS NOT NULL');
            
            for (const r of rooms) {
                if(r.building_name) {
                    await db.query('INSERT IGNORE INTO buildings (name) VALUES (?)', [r.building_name]);
                }
            }
            console.log(`Migrated ${rooms.length} buildings.`);
        }

        // 2. Link Rooms to Buildings
        console.log('Migrating: Linking rooms to building_ids...');
        await db.query(`
            UPDATE rooms r
            JOIN buildings b ON r.building_name = b.name
            SET r.building_id = b.id
            WHERE r.building_id IS NULL
        `);
        console.log('Rooms linked to buildings.');

    } catch (err) {
        console.error('Migration failed:', err);
    }

    // Migration: Fix Unique Room Number Constraint (Global -> Per Building)
    try {
        const [indexes] = await db.query("SHOW INDEX FROM rooms WHERE Key_name = 'room_number'");
        if (indexes.length > 0) {
            console.log('Migrating: Dropping global UNIQUE constraint on room_number...');
            await db.query('ALTER TABLE rooms DROP INDEX room_number');
            await db.query('ALTER TABLE rooms ADD UNIQUE KEY unique_room_per_building (building_id, room_number)');
            console.log('Added composite UNIQUE constraint (building_id, room_number).');
        } else {
             // Check if composite exists
             const [composite] = await db.query("SHOW INDEX FROM rooms WHERE Key_name = 'unique_room_per_building'");
             if (composite.length === 0) {
                 await db.query('ALTER TABLE rooms ADD UNIQUE KEY unique_room_per_building (building_id, room_number)');
             }
        }
    } catch (err) {
        console.error('Failed to update room constraints:', err);
    }

    // Create Payments Table
    await db.query(`
      CREATE TABLE IF NOT EXISTS payments (
        id INT AUTO_INCREMENT PRIMARY KEY,
        room_id INT NOT NULL,
        tenant_name VARCHAR(255),
        amount INT NOT NULL,
        payment_date DATETIME DEFAULT CURRENT_TIMESTAMP,
        period_start DATETIME NOT NULL,
        period_end DATETIME NOT NULL,
        FOREIGN KEY (room_id) REFERENCES rooms(id)
      )
    `);

    // Migration: Change amount to INT (Remove decimals)
    try {
        await db.query('ALTER TABLE payments MODIFY amount INT NOT NULL');
    } catch (err) {
        console.error('Failed to migrate payment amount to INT:', err);
    }
    
    console.log('Payments table checked/created.');

    // Create Push Subscriptions Table
    await db.query(`
      CREATE TABLE IF NOT EXISTS push_subscriptions (
        id INT AUTO_INCREMENT PRIMARY KEY,
        user_id INT,
        endpoint TEXT NOT NULL,
        endpoint_hash CHAR(64),
        keys_p256dh TEXT NOT NULL,
        keys_auth TEXT NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )
    `);
    console.log('Push Subscriptions table checked/created.');

    // Migration: Add endpoint_hash + UNIQUE constraint to push_subscriptions
    try {
      await db.query('SELECT endpoint_hash FROM push_subscriptions LIMIT 1');
    } catch (err) {
      if (err.code === 'ER_BAD_FIELD_ERROR') {
        console.log('Migrating: Adding endpoint_hash column to push_subscriptions table...');
        await db.query('ALTER TABLE push_subscriptions ADD COLUMN endpoint_hash CHAR(64) AFTER endpoint');
      }
    }

    try {
      const [missingHashes] = await db.query(
        'SELECT id, endpoint FROM push_subscriptions WHERE endpoint_hash IS NULL OR endpoint_hash = ""'
      );
      for (const row of missingHashes) {
        const hash = crypto.createHash('sha256').update(row.endpoint).digest('hex');
        await db.query('UPDATE push_subscriptions SET endpoint_hash = ? WHERE id = ?', [hash, row.id]);
      }

      // Deduplicate any existing duplicate endpoint_hash rows (keep newest id)
      await db.query(`
        DELETE ps1 FROM push_subscriptions ps1
        INNER JOIN push_subscriptions ps2
          ON ps1.endpoint_hash = ps2.endpoint_hash AND ps1.id < ps2.id
      `);

      const [subIndexes] = await db.query(
        "SHOW INDEX FROM push_subscriptions WHERE Key_name = 'unique_endpoint_hash'"
      );
      if (subIndexes.length === 0) {
        await db.query('ALTER TABLE push_subscriptions ADD UNIQUE KEY unique_endpoint_hash (endpoint_hash)');
        console.log('Added unique_endpoint_hash index on push_subscriptions.');
      }
    } catch (err) {
      console.error('Failed to migrate push_subscriptions endpoint_hash:', err);
    }

    // Migration: Check if tenant_name exists (for existing tables)
    try {
      await db.query('SELECT tenant_name FROM payments LIMIT 1');
    } catch (err) {
      if (err.code === 'ER_BAD_FIELD_ERROR') {
        console.log('Migrating: Adding tenant_name column to payments table...');
        await db.query('ALTER TABLE payments ADD COLUMN tenant_name VARCHAR(255) AFTER room_id');
      }
    }

    // Migration: Add payment_method and bank_name
    try {
        await db.query('SELECT payment_method FROM payments LIMIT 1');
    } catch (err) {
        if (err.code === 'ER_BAD_FIELD_ERROR') {
            console.log('Migrating: Adding payment_method and bank_name columns to payments table...');
            await db.query(`
                ALTER TABLE payments 
                ADD COLUMN payment_method ENUM('cash', 'transfer') DEFAULT 'cash',
                ADD COLUMN bank_name VARCHAR(50)
            `);
        }
    }

    // Migration: Add receipt_number
    try {
        await db.query('SELECT receipt_number FROM payments LIMIT 1');
    } catch (err) {
        if (err.code === 'ER_BAD_FIELD_ERROR') {
            console.log('Migrating: Adding receipt_number to payments table...');
            await db.query('ALTER TABLE payments ADD COLUMN receipt_number VARCHAR(100)');
        }
    }

    // Migration: Backfill receipt_number for old payments
    try {
        const [oldPayments] = await db.query(`
            SELECT p.id, p.payment_date, r.building_id, b.name as building_name 
            FROM payments p 
            JOIN rooms r ON p.room_id = r.id 
            LEFT JOIN buildings b ON r.building_id = b.id 
            WHERE p.receipt_number IS NULL 
               OR p.receipt_number = '' 
               OR p.receipt_number LIKE '%KWTHUM%' 
               OR p.receipt_number LIKE '%KWTUMA%'
               OR p.receipt_number NOT LIKE '%00%'
            ORDER BY p.payment_date ASC
        `);
        
        if (oldPayments.length > 0) {
            console.log('Migrating: Backfilling receipt_number for older payments...');
            const counters = {};
            for (const p of oldPayments) {
                const date = new Date(p.payment_date);
                const month = date.getMonth() + 1;
                const year = date.getFullYear();
                const bName = p.building_name || 'RES';
                
                let bCode = 'RES';
                const bNameLower = bName.toLowerCase();
                if (bNameLower.includes('humah')) bCode = 'F4';
                else if (bNameLower.includes('umae')) bCode = 'UB';
                else bCode = bName.substring(0, 3).toUpperCase();
                
                const key = `${year}-${month}-${bName}`;
                if (counters[key] === undefined) {
                    const [existingCount] = await db.query(`
                        SELECT COUNT(*) as c FROM payments p 
                        JOIN rooms r ON p.room_id = r.id 
                        LEFT JOIN buildings b ON r.building_id = b.id 
                        WHERE MONTH(p.payment_date)=? AND YEAR(p.payment_date)=? AND b.name=? 
                        AND p.receipt_number IS NOT NULL AND p.receipt_number != ''
                    `, [month, year, bName]);
                    counters[key] = existingCount[0].c;
                }
                
                counters[key]++;
                const seq = counters[key];
                const seqStr = String(seq).padStart(5, '0');
                const monthStr = String(month).padStart(2, '0');
                const receiptNum = `# ${year}/KWT${bCode}/${monthStr}/${seqStr}`;
                
                await db.query('UPDATE payments SET receipt_number = ? WHERE id = ?', [receiptNum, p.id]);
            }
            console.log(`Backfilled ${oldPayments.length} payments with correct receipt numbers.`);
        }
    } catch (err) {
        console.error('Failed to backfill receipt_number:', err);
    }

    // Create Invoices Table
    await db.query(`
      CREATE TABLE IF NOT EXISTS invoices (
        id INT AUTO_INCREMENT PRIMARY KEY,
        room_id INT NOT NULL,
        tenant_name VARCHAR(255),
        amount INT NOT NULL,
        invoice_number VARCHAR(100) NOT NULL,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        period_start DATETIME NOT NULL,
        period_end DATETIME NOT NULL,
        FOREIGN KEY (room_id) REFERENCES rooms(id)
      )
    `);
    console.log('Invoices table checked/created.');

    // Migration: Enforce Case Sensitivity on Users Table
    try {
        // [FIX] Removed UNIQUE to prevent creating duplicate indexes on every restart.
        // The UNIQUE constraint is preserved from creation or previous runs.
        await db.query('ALTER TABLE users MODIFY username VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL');
        await db.query('ALTER TABLE users MODIFY password VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL');
        console.log('Enforced binary collation (Case Sensitivity) on users table.');
    } catch (err) {
        console.error('Failed to migrate case sensitivity:', err);
    }

    // Seed Super Admin
    const [rows] = await db.query('SELECT * FROM users WHERE role = ?', ['superadmin']);
    if (rows.length === 0) {
      const username = process.env.SUPER_ADMIN_USERNAME;
      const password = process.env.SUPER_ADMIN_PASSWORD;
      if (!username || !password) {
        throw new Error('SUPER_ADMIN_USERNAME and SUPER_ADMIN_PASSWORD must be set to initialize the first superadmin.');
      }
      const hashedPassword = await bcrypt.hash(password, 10);
      
      await db.query('INSERT INTO users (username, password, role) VALUES (?, ?, ?)', 
        [username, hashedPassword, 'superadmin']);
      console.log(`Super Admin created: ${username}`);
    } else {
      console.log('Super Admin already exists.');
    }
  } catch (error) {
    console.error('Database initialization failed:', error);
    process.exit(1);
  }
}

module.exports = { db, initDB };
