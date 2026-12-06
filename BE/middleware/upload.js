const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

// Ensure upload directory exists
const uploadDir = path.join(__dirname, '../public/uploads');
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir, { recursive: true });
}

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp'
]);

const ALLOWED_EXTENSIONS = /^\.(jpe?g|png|gif|webp)$/;

// Inspect image file header magic bytes and return canonical extension or null
function detectImageExtension(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) {
    return null;
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return '.jpg';
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return '.png';
  }

  // GIF: GIF87a or GIF89a
  const gifHeader = buffer.subarray(0, 6).toString('ascii');
  if (gifHeader === 'GIF87a' || gifHeader === 'GIF89a') {
    return '.gif';
  }

  // WebP: RIFF....WEBP
  const riffHeader = buffer.subarray(0, 4).toString('ascii');
  const webpHeader = buffer.subarray(8, 12).toString('ascii');
  if (riffHeader === 'RIFF' && webpHeader === 'WEBP') {
    return '.webp';
  }

  return null;
}

const fileFilter = (req, file, cb) => {
  const ext = path.extname(file.originalname || '').toLowerCase();
  const validMime = ALLOWED_MIME_TYPES.has(file.mimetype);
  const validExt = ALLOWED_EXTENSIONS.test(ext);

  if (validMime && validExt) {
    return cb(null, true);
  }

  const err = new Error('Only image files (jpeg, jpg, png, gif, webp) are allowed!');
  err.status = 400;
  return cb(err);
};

// Store in memory first so invalid magic bytes never touch disk
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 5 * 1024 * 1024, // 5MB limit
    files: 1
  },
  fileFilter
});

function validateAndSaveImage(file) {
  if (!file || !file.buffer) {
    return null;
  }

  const canonicalExt = detectImageExtension(file.buffer);
  if (!canonicalExt) {
    const err = new Error('Invalid image file content!');
    err.status = 400;
    throw err;
  }

  const filename = `logo-${crypto.randomBytes(16).toString('hex')}${canonicalExt}`;
  const fullPath = path.join(uploadDir, filename);
  fs.writeFileSync(fullPath, file.buffer);

  return `/uploads/${filename}`;
}

function safeDeleteUpload(logoUrl) {
  if (!logoUrl || typeof logoUrl !== 'string') {
    return;
  }

  const resolvedUploadDir = path.resolve(uploadDir);
  const publicRoot = path.resolve(path.join(__dirname, '../public'));
  const normalizedUrl = logoUrl.replace(/^\/+/, '');
  const targetPath = path.resolve(publicRoot, normalizedUrl);

  if (targetPath.startsWith(resolvedUploadDir + path.sep) && fs.existsSync(targetPath)) {
    fs.unlinkSync(targetPath);
  }
}

module.exports = {
  upload,
  validateAndSaveImage,
  safeDeleteUpload,
  uploadDir,
  detectImageExtension
};
