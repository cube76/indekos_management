const express = require('express');
const { db } = require('../database');
const { authenticateToken, requireRole } = require('../middleware/auth');
const { upload, validateAndSaveImage, safeDeleteUpload } = require('../middleware/upload');
const asyncHandler = require('../middleware/asyncHandler');

const router = express.Router();

function parsePositiveInt(value) {
  const num = Number(value);
  return Number.isInteger(num) && num > 0 ? num : null;
}

// Get All Buildings
router.get('/', authenticateToken, asyncHandler(async (req, res) => {
  const [buildings] = await db.query('SELECT * FROM buildings ORDER BY name ASC');
  return res.json(buildings);
}));

// Create Building (Super Admin)
router.post('/', authenticateToken, requireRole('superadmin'), upload.single('logo'), asyncHandler(async (req, res) => {
  const { name, address } = req.body || {};
  if (typeof name !== 'string' || !name.trim()) {
    return res.status(400).send('Building name is required');
  }
  const trimmedName = name.trim();
  if (trimmedName.length > 100) {
    return res.status(400).send('Building name must not exceed 100 characters');
  }
  if (address !== undefined && address !== null && typeof address !== 'string') {
    return res.status(400).send('Building address must be a string');
  }

  let logoUrl = null;
  try {
    if (req.file) {
      logoUrl = validateAndSaveImage(req.file);
    }

    await db.query(
      'INSERT INTO buildings (name, address, logo_url) VALUES (?, ?, ?)',
      [trimmedName, address || null, logoUrl]
    );
    return res.status(201).send('Building created successfully');
  } catch (error) {
    if (logoUrl) {
      safeDeleteUpload(logoUrl);
    }
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).send('Building name already exists');
    }
    throw error;
  }
}));

// Update Building (Super Admin)
router.put('/:id', authenticateToken, requireRole('superadmin'), upload.single('logo'), asyncHandler(async (req, res) => {
  const buildingId = parsePositiveInt(req.params.id);
  if (!buildingId) {
    return res.status(400).send('Invalid building ID');
  }

  const { name, address } = req.body || {};

  // Get existing building before writing any new file
  const [existing] = await db.query('SELECT * FROM buildings WHERE id = ?', [buildingId]);
  if (existing.length === 0) {
    return res.status(404).send('Building not found');
  }

  let newName = existing[0].name;
  if (name !== undefined && name !== '') {
    if (typeof name !== 'string' || !name.trim()) {
      return res.status(400).send('Building name must be a non-empty string');
    }
    if (name.trim().length > 100) {
      return res.status(400).send('Building name must not exceed 100 characters');
    }
    newName = name.trim();
  }

  if (address !== undefined && address !== null && typeof address !== 'string') {
    return res.status(400).send('Building address must be a string');
  }
  const newAddress = address !== undefined ? address : existing[0].address;

  let newLogoUrl = null;
  const oldLogoUrl = existing[0].logo_url;
  try {
    if (req.file) {
      newLogoUrl = validateAndSaveImage(req.file);
    }

    const finalLogoUrl = newLogoUrl || oldLogoUrl;
    await db.query(
      'UPDATE buildings SET name = ?, address = ?, logo_url = ? WHERE id = ?',
      [newName, newAddress, finalLogoUrl, buildingId]
    );

    if (newLogoUrl && oldLogoUrl) {
      safeDeleteUpload(oldLogoUrl);
    }

    return res.send('Building updated successfully');
  } catch (error) {
    if (newLogoUrl) {
      safeDeleteUpload(newLogoUrl);
    }
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).send('Building name already exists');
    }
    throw error;
  }
}));

// Delete Building (Super Admin)
router.delete('/:id', authenticateToken, requireRole('superadmin'), asyncHandler(async (req, res) => {
  const buildingId = parsePositiveInt(req.params.id);
  if (!buildingId) {
    return res.status(400).send('Invalid building ID');
  }

  const [rooms] = await db.query('SELECT COUNT(*) as count FROM rooms WHERE building_id = ?', [buildingId]);
  if (rooms[0].count > 0) {
    return res.status(400).send('Cannot delete building with existing rooms. Move rooms first.');
  }

  const [building] = await db.query('SELECT * FROM buildings WHERE id = ?', [buildingId]);
  if (building.length === 0) {
    return res.status(404).send('Building not found');
  }

  await db.query('DELETE FROM buildings WHERE id = ?', [buildingId]);

  if (building[0].logo_url) {
    safeDeleteUpload(building[0].logo_url);
  }

  return res.send('Building deleted successfully');
}));

module.exports = router;
