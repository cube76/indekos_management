const express = require('express');
const { db } = require('../database');
const { authenticateToken } = require('../middleware/auth');
const asyncHandler = require('../middleware/asyncHandler');
const { calculateNextDueDate } = require('../utils/date');

const router = express.Router();

const MAX_PAGE_LIMIT = 1000;
const ALLOWED_PAYMENT_METHODS = new Set(['cash', 'transfer']);
const YMD_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function parsePositiveInt(value) {
  const num = Number(value);
  return Number.isInteger(num) && num > 0 ? num : null;
}

function parseValidDate(value) {
  if (!value || (typeof value !== 'string' && !(value instanceof Date))) {
    return null;
  }
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function isValidYmdDate(value) {
  if (typeof value !== 'string' || !YMD_REGEX.test(value)) {
    return false;
  }
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

// Get All Payments (Global History)
router.get('/', authenticateToken, asyncHandler(async (req, res) => {
  const rawPage = parseInt(req.query.page, 10);
  const rawLimit = parseInt(req.query.limit, 10);
  const page = Number.isInteger(rawPage) && rawPage >= 1 ? rawPage : 1;
  const limit = Number.isInteger(rawLimit) && rawLimit >= 1 ? Math.min(rawLimit, MAX_PAGE_LIMIT) : 10;
  const offset = (page - 1) * limit;

  const { startDate, endDate, building_id } = req.query;

  let whereClause = '';
  const queryParams = [];

  if (startDate) {
    if (!isValidYmdDate(startDate)) {
      return res.status(400).send('Invalid startDate format (expected YYYY-MM-DD)');
    }
    whereClause += ' AND p.period_start >= ?';
    queryParams.push(startDate);
  }

  if (endDate) {
    if (!isValidYmdDate(endDate)) {
      return res.status(400).send('Invalid endDate format (expected YYYY-MM-DD)');
    }
    whereClause += ' AND p.period_start <= ?';
    queryParams.push(`${endDate} 23:59:59`);
  }

  if (building_id) {
    const parsedBuildingId = parsePositiveInt(building_id);
    if (!parsedBuildingId) {
      return res.status(400).send('Invalid building_id');
    }
    whereClause += ' AND r.building_id = ?';
    queryParams.push(parsedBuildingId);
  }

  // 1. Count Total Records & Calculate Total Profit (for the filter)
  const countQuery = `
    SELECT COUNT(*) as total, SUM(p.amount) as totalProfit 
    FROM payments p 
    JOIN rooms r ON p.room_id = r.id
    WHERE 1=1 ${whereClause}
  `;
  const [summaryResult] = await db.query(countQuery, queryParams);
  const total = summaryResult[0].total;
  const totalProfit = summaryResult[0].totalProfit || 0;

  // 2. Fetch Paginated Records
  const dataQuery = `
    SELECT p.*, r.room_number, b.name as building_name, b.address as building_address, b.logo_url as building_logo,
    p.payment_method, p.bank_name
    FROM payments p 
    JOIN rooms r ON p.room_id = r.id 
    LEFT JOIN buildings b ON r.building_id = b.id
    WHERE 1=1 ${whereClause}
    ORDER BY p.period_end DESC, p.payment_date DESC
    LIMIT ? OFFSET ?
  `;

  const dataParams = [...queryParams, limit, offset];
  const [payments] = await db.query(dataQuery, dataParams);

  return res.json({
    data: payments,
    meta: {
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
      totalProfit
    }
  });
}));

// Get Payment History for a Room
router.get('/:roomId', authenticateToken, asyncHandler(async (req, res) => {
  const roomId = parsePositiveInt(req.params.roomId);
  if (!roomId) {
    return res.status(400).send('Invalid room ID');
  }

  const rawPage = parseInt(req.query.page, 10);
  const rawLimit = parseInt(req.query.limit, 10);
  const page = Number.isInteger(rawPage) && rawPage >= 1 ? rawPage : 1;
  const limit = Number.isInteger(rawLimit) && rawLimit >= 1 ? Math.min(rawLimit, MAX_PAGE_LIMIT) : 10;
  const offset = (page - 1) * limit;

  const [countResult] = await db.query('SELECT COUNT(*) as total FROM payments WHERE room_id = ?', [roomId]);
  const total = countResult[0].total;

  const [payments] = await db.query(
    `SELECT p.*, r.room_number, b.name as building_name, b.address as building_address, b.logo_url as building_logo,
     p.payment_method, p.bank_name
     FROM payments p 
     JOIN rooms r ON p.room_id = r.id
     LEFT JOIN buildings b ON r.building_id = b.id
     WHERE room_id = ? 
     ORDER BY period_end DESC, payment_date DESC 
     LIMIT ? OFFSET ?`,
    [roomId, limit, offset]
  );

  return res.json({
    data: payments,
    meta: {
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit)
    }
  });
}));

// Record a Payment
router.post('/:roomId', authenticateToken, asyncHandler(async (req, res) => {
  const roomId = parsePositiveInt(req.params.roomId);
  if (!roomId) {
    return res.status(400).send('Invalid room ID');
  }

  const { amount, period_start, period_end, payment_date, payment_method, bank_name } = req.body || {};
  if (amount === undefined || amount === null || !period_start || !period_end) {
    return res.status(400).send('Amount, period_start, and period_end are required');
  }

  const numericAmount = Number(amount);
  if (!Number.isInteger(numericAmount) || numericAmount <= 0) {
    return res.status(400).send('Amount must be a positive integer');
  }

  const parsedPeriodStart = parseValidDate(period_start);
  const parsedPeriodEnd = parseValidDate(period_end);
  if (!parsedPeriodStart || !parsedPeriodEnd) {
    return res.status(400).send('Invalid period_start or period_end date');
  }
  if (parsedPeriodEnd <= parsedPeriodStart) {
    return res.status(400).send('period_end must be after period_start');
  }

  let paidAt = new Date();
  if (payment_date) {
    paidAt = parseValidDate(payment_date);
    if (!paidAt) {
      return res.status(400).send('Invalid payment_date');
    }
  }

  const method = payment_method || 'cash';
  if (typeof method !== 'string' || !ALLOWED_PAYMENT_METHODS.has(method)) {
    return res.status(400).send('Invalid payment_method (allowed: cash, transfer)');
  }

  let validatedBankName = null;
  if (method === 'transfer') {
    if (typeof bank_name !== 'string' || !bank_name.trim() || bank_name.trim().length > 50) {
      return res.status(400).send('Valid bank_name is required for transfer payments');
    }
    validatedBankName = bank_name.trim();
  }

  // Fetch room to verify existence and get current tenant/building info
  const [rooms] = await db.query(
    `SELECT r.id, r.tenant_name, b.name as building_name 
     FROM rooms r 
     LEFT JOIN buildings b ON r.building_id = b.id 
     WHERE r.id = ?`,
    [roomId]
  );

  if (rooms.length === 0) {
    return res.status(404).send('Room not found');
  }

  const tenantName = rooms[0].tenant_name;
  const buildingName = rooms[0].building_name || 'RES';

  let buildingCode = 'RES';
  const bNameLower = buildingName.toLowerCase();
  if (bNameLower.includes('humah')) buildingCode = 'F4';
  else if (bNameLower.includes('umae')) buildingCode = 'UB';
  else buildingCode = buildingName.substring(0, 3).toUpperCase();

  // Calculate receipt number
  const currentMonth = paidAt.getMonth() + 1;
  const currentYear = paidAt.getFullYear();
  const [countResult] = await db.query(
    `SELECT COUNT(*) as total
     FROM payments p
     JOIN rooms r ON p.room_id = r.id
     LEFT JOIN buildings b ON r.building_id = b.id
     WHERE MONTH(p.payment_date) = ? AND YEAR(p.payment_date) = ? AND b.name = ?`,
    [currentMonth, currentYear, buildingName]
  );

  const seq = countResult[0].total + 1;
  const seqStr = String(seq).padStart(5, '0');
  const monthStr = String(currentMonth).padStart(2, '0');
  const receiptNumber = `# ${currentYear}/KWT${buildingCode}/${monthStr}/${seqStr}`;

  await db.query(
    'INSERT INTO payments (room_id, tenant_name, amount, period_start, period_end, payment_date, payment_method, bank_name, receipt_number) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [roomId, tenantName, numericAmount, parsedPeriodStart, parsedPeriodEnd, paidAt, method, validatedBankName, receiptNumber]
  );
  return res.status(201).send('Payment recorded');
}));

// Get Room Payment Status
router.get('/:roomId/status', authenticateToken, asyncHandler(async (req, res) => {
  const roomId = parsePositiveInt(req.params.roomId);
  if (!roomId) {
    return res.status(400).send('Invalid room ID');
  }

  const [rooms] = await db.query('SELECT * FROM rooms WHERE id = ?', [roomId]);
  if (rooms.length === 0) {
    return res.status(404).send('Room not found');
  }
  const room = rooms[0];

  if (room.status === 'empty' || !room.occupied_at) {
    return res.json({ status: 'No active tenant' });
  }

  const [lastPayment] = await db.query(
    `SELECT period_end FROM payments
     WHERE room_id = ? AND (? IS NULL OR id >= ?)
     ORDER BY period_end DESC LIMIT 1`,
    [roomId, room.tenant_start_payment_id ?? null, room.tenant_start_payment_id ?? null]
  );

  let nextDueDate;
  const occupied = new Date(room.occupied_at);

  if (lastPayment.length > 0) {
    nextDueDate = calculateNextDueDate(new Date(room.occupied_at), new Date(lastPayment[0].period_end));
  } else {
    nextDueDate = occupied;
  }

  return res.json({
    price: room.price,
    nextDueDate,
    isOverdue: new Date() > nextDueDate
  });
}));

module.exports = router;
