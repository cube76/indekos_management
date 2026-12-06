const express = require('express');
const { db } = require('../database');
const { authenticateToken } = require('../middleware/auth');
const asyncHandler = require('../middleware/asyncHandler');

const router = express.Router();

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

function getPaymentBankDetails() {
  const raw = process.env.PAYMENT_BANK_DETAILS || '';
  return raw.replace(/\\n/g, '\n').trim();
}

router.post('/:roomId', authenticateToken, asyncHandler(async (req, res) => {
  const roomId = parsePositiveInt(req.params.roomId);
  if (!roomId) {
    return res.status(400).send('Invalid room ID');
  }

  const { amount, period_start, period_end } = req.body || {};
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

  const now = new Date();
  const currentMonth = now.getMonth() + 1; // 1-12
  const currentYear = now.getFullYear();
  const paymentBankDetails = getPaymentBankDetails();

  // Check if an invoice already exists for this room (and current tenant) this month
  const [existingInvoices] = await db.query(
    `SELECT id, invoice_number, amount, tenant_name, period_start, period_end, created_at
     FROM invoices
     WHERE room_id = ?
       AND MONTH(created_at) = ?
       AND YEAR(created_at) = ?
       AND (tenant_name = ? OR (tenant_name IS NULL AND ? IS NULL))
     ORDER BY id DESC
     LIMIT 1`,
    [roomId, currentMonth, currentYear, tenantName, tenantName]
  );

  if (existingInvoices.length > 0) {
    const existing = existingInvoices[0];
    return res.status(200).json({
      id: existing.id,
      invoice_number: existing.invoice_number,
      amount: existing.amount,
      tenant_name: existing.tenant_name,
      period_start: existing.period_start,
      period_end: existing.period_end,
      created_at: existing.created_at,
      payment_bank_details: paymentBankDetails
    });
  }

  // Count how many invoices were generated this month for this building
  const [countResult] = await db.query(
    `SELECT COUNT(*) as total
     FROM invoices i
     JOIN rooms r ON i.room_id = r.id
     LEFT JOIN buildings b ON r.building_id = b.id
     WHERE MONTH(i.created_at) = ? AND YEAR(i.created_at) = ? AND b.name = ?`,
    [currentMonth, currentYear, buildingName]
  );

  const seq = countResult[0].total + 1;
  const seqStr = String(seq).padStart(5, '0');
  const monthStr = String(currentMonth).padStart(2, '0');
  const invoiceNumber = `# ${currentYear}/INV${buildingCode}/${monthStr}/${seqStr}`;

  const [insertResult] = await db.query(
    'INSERT INTO invoices (room_id, tenant_name, amount, invoice_number, period_start, period_end) VALUES (?, ?, ?, ?, ?, ?)',
    [roomId, tenantName, numericAmount, invoiceNumber, parsedPeriodStart, parsedPeriodEnd]
  );

  return res.status(201).json({
    id: insertResult.insertId,
    invoice_number: invoiceNumber,
    amount: numericAmount,
    tenant_name: tenantName,
    period_start: parsedPeriodStart,
    period_end: parsedPeriodEnd,
    created_at: now,
    payment_bank_details: paymentBankDetails
  });
}));

module.exports = router;
