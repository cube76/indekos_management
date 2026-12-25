const express = require('express');
const { db } = require('../database');
const { authenticateToken, requireRole } = require('../middleware/auth');
const asyncHandler = require('../middleware/asyncHandler');
const { calculateNextDueDate, addMonths } = require('../utils/date');

const router = express.Router();

const ALLOWED_STATUSES = new Set(['empty', 'filled']);
const YMD_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function parsePositiveInt(value) {
  const num = Number(value);
  return Number.isInteger(num) && num > 0 ? num : null;
}

const MAX_PRICE_INT = 2147483647;

function parseNonNegativeInt(value) {
  if (typeof value !== 'number' && typeof value !== 'string') {
    return null;
  }
  if (typeof value === 'string' && value.trim() === '') {
    return null;
  }
  const num = Number(value);
  return Number.isInteger(num) && num >= 0 && num <= MAX_PRICE_INT ? num : null;
}

function parseValidDate(value) {
  if (!value || (typeof value !== 'string' && !(value instanceof Date))) {
    return null;
  }
  if (typeof value === 'string' && YMD_REGEX.test(value)) {
    const d = new Date(`${value}T00:00:00Z`);
    if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value) {
      return null;
    }
    return d;
  }
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function toLocalYmd(date) {
  const tz = process.env.TZ || 'Asia/Jakarta';
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(date);
  const year = parts.find((p) => p.type === 'year').value;
  const month = parts.find((p) => p.type === 'month').value;
  const day = parts.find((p) => p.type === 'day').value;
  return `${year}-${month}-${day}`;
}

// Get all rooms (sorted by building name, then room number)
router.get('/', authenticateToken, asyncHandler(async (req, res) => {
  const query = `
    SELECT r.*, b.name as building_name, b.logo_url as building_logo,
           MAX(CASE WHEN r.tenant_start_payment_id IS NULL OR p.id >= r.tenant_start_payment_id THEN p.period_end END) as latest_payment_end
    FROM rooms r
    LEFT JOIN buildings b ON r.building_id = b.id
    LEFT JOIN payments p ON r.id = p.room_id
    GROUP BY r.id
    ORDER BY b.name ASC, r.room_number ASC
  `;
  const [rooms] = await db.query(query);

  const now = new Date();
  const roomsWithStatus = rooms.map((room) => {
    let isOverdue = false;
    let nextDueDate = null;

    if (room.status === 'filled' && room.occupied_at) {
      if (!room.latest_payment_end) {
        nextDueDate = new Date(room.occupied_at);
      } else {
        nextDueDate = calculateNextDueDate(new Date(room.occupied_at), new Date(room.latest_payment_end));
      }
      isOverdue = now > nextDueDate;
    }

    return {
      ...room,
      nextDueDate,
      isOverdue
    };
  });

  return res.json(roomsWithStatus);
}));

// Get room detail info
router.get('/:id', authenticateToken, asyncHandler(async (req, res) => {
  const roomId = parsePositiveInt(req.params.id);
  if (!roomId) {
    return res.status(400).send('Invalid room ID');
  }

  const query = `
    SELECT r.*, b.name as building_name, b.address as building_address, b.logo_url as building_logo 
    FROM rooms r 
    LEFT JOIN buildings b ON r.building_id = b.id 
    WHERE r.id = ?
  `;
  const [rooms] = await db.query(query, [roomId]);
  if (rooms.length === 0) {
    return res.status(404).send('Room not found');
  }

  const room = rooms[0];
  const [lastPayment] = await db.query(
    `SELECT period_end FROM payments
     WHERE room_id = ? AND (? IS NULL OR id >= ?)
     ORDER BY period_end DESC LIMIT 1`,
    [roomId, room.tenant_start_payment_id ?? null, room.tenant_start_payment_id ?? null]
  );

  let isOverdue = false;
  let nextDueDate = null;
  const latestPaymentEnd = lastPayment.length > 0 ? lastPayment[0].period_end : null;

  if (room.status === 'filled' && room.occupied_at) {
    const lastPaid = latestPaymentEnd ? new Date(latestPaymentEnd) : null;

    if (!lastPaid) {
      nextDueDate = new Date(room.occupied_at);
    } else {
      nextDueDate = calculateNextDueDate(new Date(room.occupied_at), lastPaid);
    }

    isOverdue = new Date() > nextDueDate;
  }

  let minMoveInDate = null;
  if (room.moved_out_at) {
    minMoveInDate = room.moved_out_at;
  } else {
    const [latestOverall] = await db.query(
      'SELECT MAX(GREATEST(period_start, period_end)) AS latest_period_end FROM payments WHERE room_id = ?',
      [roomId]
    );
    minMoveInDate = latestOverall[0]?.latest_period_end || null;
  }

  return res.json({
    ...room,
    nextDueDate,
    isOverdue,
    latest_payment_end: latestPaymentEnd,
    min_move_in_date: minMoveInDate
  });
}));

// Move Out (Clear Tenant)
router.post('/:id/moveout', authenticateToken, asyncHandler(async (req, res) => {
  const roomId = parsePositiveInt(req.params.id);
  if (!roomId) {
    return res.status(400).send('Invalid room ID');
  }

  const { move_out_date } = req.body || {};

  const [rooms] = await db.query(
    'SELECT id, status, occupied_at FROM rooms WHERE id = ?',
    [roomId]
  );
  if (rooms.length === 0) {
    return res.status(404).send('Room not found');
  }

  const room = rooms[0];

  // Keep move-out idempotent when room is already empty
  if (room.status === 'empty') {
    return res.send('Tenant moved out successfully');
  }

  const today = new Date();
  const todayYmd = toLocalYmd(today);

  let moveOutDate = today;
  if (move_out_date !== undefined && move_out_date !== null && move_out_date !== '') {
    moveOutDate = parseValidDate(move_out_date);
    if (!moveOutDate) {
      return res.status(400).send('Invalid move_out_date');
    }
  }

  const moveOutYmd = toLocalYmd(moveOutDate);
  if (moveOutYmd > todayYmd) {
    return res.status(400).send('Move-out date cannot be in the future');
  }

  if (room.occupied_at) {
    const occupiedAtYmd = toLocalYmd(new Date(room.occupied_at));
    if (occupiedAtYmd <= todayYmd && moveOutYmd < occupiedAtYmd) {
      return res
        .status(400)
        .send(`Move-out date cannot be before tenant move-in date (${occupiedAtYmd})`);
    }
  }

  await db.query(
    `UPDATE rooms 
     SET status = 'empty', 
         tenant_name = NULL, 
         tenant_id_number = NULL, 
         tenant_phone = NULL, 
         occupied_at = NULL,
         moved_out_at = ?,
         tenant_start_payment_id = NULL
     WHERE id = ?`,
    [moveOutDate, roomId]
  );

  return res.send('Tenant moved out successfully');
}));

// Assign Tenant (Add Tenant to Empty Room)
router.post('/:id/tenant', authenticateToken, asyncHandler(async (req, res) => {
  const roomId = parsePositiveInt(req.params.id);
  if (!roomId) {
    return res.status(400).send('Invalid room ID');
  }

  const { tenant_name, tenant_id_number, tenant_phone, occupied_at } = req.body || {};

  if (
    typeof tenant_name !== 'string' || !tenant_name.trim() ||
    typeof tenant_id_number !== 'string' || !tenant_id_number.trim() ||
    typeof tenant_phone !== 'string' || !tenant_phone.trim() ||
    !occupied_at
  ) {
    return res.status(400).send('All tenant details are required and cannot be empty');
  }

  const trimmedName = tenant_name.trim();
  const trimmedIdNumber = tenant_id_number.trim();
  const trimmedPhone = tenant_phone.trim();

  if (trimmedName.length > 255 || trimmedIdNumber.length > 100 || trimmedPhone.length > 50) {
    return res.status(400).send('Tenant field exceeds maximum allowed length');
  }

  const formattedDate = parseValidDate(occupied_at);
  if (!formattedDate) {
    return res.status(400).send('Invalid occupied_at date');
  }

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    const [rooms] = await conn.query('SELECT * FROM rooms WHERE id = ? FOR UPDATE', [roomId]);
    if (rooms.length === 0) {
      await conn.rollback();
      return res.status(404).send('Room not found');
    }
    if (rooms[0].status === 'filled') {
      await conn.rollback();
      return res.status(400).send('Room is already filled');
    }

    // Prevent move-in date from overlapping with previous occupancy/payment data for this room
    let minMoveInYmd = null;
    if (rooms[0].moved_out_at) {
      minMoveInYmd = toLocalYmd(new Date(rooms[0].moved_out_at));
    } else {
      const [latestPayments] = await conn.query(
        'SELECT MAX(GREATEST(period_start, period_end)) AS latest_period_end FROM payments WHERE room_id = ?',
        [roomId]
      );
      const latestPeriodEnd = latestPayments[0]?.latest_period_end || null;
      if (latestPeriodEnd) {
        minMoveInYmd = toLocalYmd(new Date(latestPeriodEnd));
      }
    }

    if (minMoveInYmd) {
      const moveInYmd = toLocalYmd(formattedDate);
      if (moveInYmd < minMoveInYmd) {
        await conn.rollback();
        return res
          .status(409)
          .send(`Move-in date overlaps with previous data (must be on or after ${minMoveInYmd})`);
      }
    }

    // Automatically record first month's payment
    const periodStart = new Date(formattedDate);
    const periodEnd = addMonths(periodStart, 1);

    const [paymentResult] = await conn.query(
      `INSERT INTO payments (room_id, amount, period_start, period_end, payment_date, tenant_name)
       VALUES (?, ?, ?, ?, NOW(), ?)`,
      [roomId, rooms[0].price, periodStart, periodEnd, trimmedName]
    );

    await conn.query(
      `UPDATE rooms 
       SET status = 'filled', 
           tenant_name = ?, 
           tenant_id_number = ?, 
           tenant_phone = ?, 
           occupied_at = ?,
           moved_out_at = NULL,
           tenant_start_payment_id = ?
       WHERE id = ?`,
      [trimmedName, trimmedIdNumber, trimmedPhone, formattedDate, paymentResult.insertId, roomId]
    );

    await conn.commit();
    return res.send('Tenant assigned successfully');
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}));

// Create a Room (Super Admin only)
router.post('/', authenticateToken, requireRole('superadmin'), asyncHandler(async (req, res) => {
  const { room_number, building_id, price, status, tenant_name, tenant_id_number, tenant_phone, occupied_at } = req.body || {};
  if (typeof room_number !== 'string' || !room_number.trim() || !building_id) {
    return res.status(400).send('Room number and building required');
  }

  const trimmedRoomNumber = room_number.trim();
  if (trimmedRoomNumber.length > 50) {
    return res.status(400).send('Room number must not exceed 50 characters');
  }

  const parsedBuildingId = parsePositiveInt(building_id);
  if (!parsedBuildingId) {
    return res.status(400).send('Invalid building_id');
  }

  const statusVal = status || 'empty';
  if (typeof statusVal !== 'string' || !ALLOWED_STATUSES.has(statusVal)) {
    return res.status(400).send('Invalid room status');
  }

  const priceVal = price === undefined || price === '' || price === null ? 0 : parseNonNegativeInt(price);
  if (priceVal === null) {
    return res.status(400).send('Price must be a non-negative integer');
  }

  let tName = null;
  let tId = null;
  let tPhone = null;
  let occAt = null;

  if (statusVal === 'filled') {
    tName = typeof tenant_name === 'string' ? tenant_name.trim() : null;
    tId = typeof tenant_id_number === 'string' ? tenant_id_number.trim() : null;
    tPhone = typeof tenant_phone === 'string' ? tenant_phone.trim() : null;
    if (occupied_at) {
      occAt = parseValidDate(occupied_at);
      if (!occAt) {
        return res.status(400).send('Invalid occupied_at date');
      }
    }
  }

  const [b] = await db.query('SELECT name FROM buildings WHERE id = ?', [parsedBuildingId]);
  if (b.length === 0) {
    return res.status(404).send('Building not found');
  }
  const bName = b[0].name;

  try {
    await db.query(
      'INSERT INTO rooms (room_number, building_id, building_name, price, status, tenant_name, tenant_id_number, tenant_phone, occupied_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [trimmedRoomNumber, parsedBuildingId, bName, priceVal, statusVal, tName, tId, tPhone, occAt]
    );
    return res.status(201).send('Room created');
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).send('Room number already exists');
    }
    throw error;
  }
}));

// Update Room (Super Admin)
router.put('/:id', authenticateToken, requireRole('superadmin'), asyncHandler(async (req, res) => {
  const roomId = parsePositiveInt(req.params.id);
  if (!roomId) {
    return res.status(400).send('Invalid room ID');
  }

  const { room_number, building_id, price } = req.body || {};

  const [existing] = await db.query('SELECT * FROM rooms WHERE id = ?', [roomId]);
  if (existing.length === 0) {
    return res.status(404).send('Room not found');
  }

  let nextRoomNumber = existing[0].room_number;
  if (room_number !== undefined && room_number !== '') {
    if (typeof room_number !== 'string' || !room_number.trim() || room_number.trim().length > 50) {
      return res.status(400).send('Invalid room_number');
    }
    nextRoomNumber = room_number.trim();
  }

  let nextBuildingId = existing[0].building_id;
  let bName = existing[0].building_name;
  if (building_id !== undefined && building_id !== '') {
    const parsedBuildingId = parsePositiveInt(building_id);
    if (!parsedBuildingId) {
      return res.status(400).send('Invalid building_id');
    }
    const [b] = await db.query('SELECT name FROM buildings WHERE id = ?', [parsedBuildingId]);
    if (b.length === 0) {
      return res.status(404).send('Building not found');
    }
    nextBuildingId = parsedBuildingId;
    bName = b[0].name;
  }

  let nextPrice = existing[0].price;
  if (price !== undefined && price !== '' && price !== null) {
    const parsedPrice = parseNonNegativeInt(price);
    if (parsedPrice === null) {
      return res.status(400).send('Price must be a non-negative integer');
    }
    nextPrice = parsedPrice;
  }

  try {
    await db.query(
      `UPDATE rooms 
       SET room_number = ?, 
           building_id = ?, 
           building_name = ?,
           price = ?
       WHERE id = ?`,
      [nextRoomNumber, nextBuildingId, bName, nextPrice, roomId]
    );

    return res.send('Room updated successfully');
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).send('Room number already exists');
    }
    throw error;
  }
}));

// Update Room Price Only (User Admin & Super Admin)
router.patch('/:id/price', authenticateToken, requireRole(['user', 'superadmin']), asyncHandler(async (req, res) => {
  const roomId = parsePositiveInt(req.params.id);
  if (!roomId) {
    return res.status(400).send('Invalid room ID');
  }

  const body = req.body || {};
  const allowedFields = new Set(['price']);
  const disallowedFields = Object.keys(body).filter((key) => !allowedFields.has(key));
  if (disallowedFields.length > 0) {
    return res.status(403).send('Only room price can be updated');
  }

  const { price } = body;
  const parsedPrice = parseNonNegativeInt(price);
  if (parsedPrice === null) {
    return res.status(400).send('Price must be a non-negative integer');
  }

  const [existing] = await db.query('SELECT id FROM rooms WHERE id = ?', [roomId]);
  if (existing.length === 0) {
    return res.status(404).send('Room not found');
  }

  await db.query('UPDATE rooms SET price = ? WHERE id = ?', [parsedPrice, roomId]);
  return res.send('Room price updated successfully');
}));

// Delete Room (Super Admin)
router.delete('/:id', authenticateToken, requireRole('superadmin'), asyncHandler(async (req, res) => {
  const roomId = parsePositiveInt(req.params.id);
  if (!roomId) {
    return res.status(400).send('Invalid room ID');
  }

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query('DELETE FROM invoices WHERE room_id = ?', [roomId]);
    await conn.query('DELETE FROM payments WHERE room_id = ?', [roomId]);
    const [result] = await conn.query('DELETE FROM rooms WHERE id = ?', [roomId]);
    if (result.affectedRows === 0) {
      await conn.rollback();
      return res.status(404).send('Room not found');
    }
    await conn.commit();
    return res.send('Room deleted successfully');
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}));

module.exports = router;
