const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const rateLimit = require('express-rate-limit');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });

if (process.env.TZ) {
  process.env.TZ = process.env.TZ;
} else {
  process.env.TZ = 'Asia/Jakarta'; // Default fallback
}

// Fail fast on missing or default JWT_SECRET
const jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret || jwtSecret === 'supersecretkey') {
  console.error('FATAL: JWT_SECRET must be set to a strong, non-default secret.');
  process.exit(1);
}
if (jwtSecret.length < 32) {
  console.warn('WARNING: JWT_SECRET is shorter than 32 characters. Consider generating a stronger secret.');
}

const { initDB } = require('./database');
const swaggerUi = require('swagger-ui-express');
const swaggerDocument = require('./swagger.json');

const app = express();
const PORT = process.env.PORT || 3000;
const isProd = process.env.NODE_ENV === 'production';

// Trust reverse proxy (Cloudflare Tunnel / Nginx) for accurate client IP & req.secure
app.set('trust proxy', 1);
app.disable('x-powered-by');

// Security headers (allow cross-origin embedding for building logos rendered onto canvas)
app.use(helmet({
  crossOriginResourcePolicy: { policy: 'cross-origin' }
}));

// Keep private API out of search engines and AI crawlers
app.use((req, res, next) => {
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noai, noimageai');
  next();
});

// Strict CORS allowlist
const rawOrigins = process.env.CORS_ORIGIN || (isProd ? '' : 'http://localhost:5173,http://127.0.0.1:5173');
const allowedOrigins = rawOrigins
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

if (isProd && allowedOrigins.length === 0) {
  console.warn('WARNING: CORS_ORIGIN is not configured in production. Browser requests will be blocked by CORS.');
}

app.use(cors({
  origin: (origin, callback) => {
    if (!origin || allowedOrigins.includes(origin)) {
      return callback(null, true);
    }
    return callback(null, false);
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'X-Requested-With']
}));

app.use(cookieParser());
app.use(express.json({ limit: '100kb' }));

// General API rate limit
const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 300,
  standardHeaders: true,
  legacyHeaders: false,
  message: 'Too many requests, please try again later.'
});
app.use(apiLimiter);

// CSRF defense-in-depth for cookie-authenticated state-changing requests
const csrfProtection = (req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
    return next();
  }

  if (req.headers['x-requested-with'] !== 'XMLHttpRequest') {
    return res.status(403).send('Forbidden: Missing required CSRF header');
  }

  const origin = req.headers.origin;
  if (origin && !allowedOrigins.includes(origin)) {
    return res.status(403).send('Forbidden: Disallowed origin');
  }

  return next();
};

// Routes
const authRoutes = require('./routes/auth');
const roomRoutes = require('./routes/rooms');
const buildingRoutes = require('./routes/buildings');
const paymentRoutes = require('./routes/payments');
const invoiceRoutes = require('./routes/invoices');
const notificationRoutes = require('./routes/notifications');
const { startReminders } = require('./cron/reminders');

app.use('/auth', csrfProtection, authRoutes);
app.use('/rooms', csrfProtection, roomRoutes);
app.use('/buildings', csrfProtection, buildingRoutes);
app.use('/payments', csrfProtection, paymentRoutes);
app.use('/invoices', csrfProtection, invoiceRoutes);
app.use('/notifications', csrfProtection, notificationRoutes);
app.use('/uploads', express.static(path.join(__dirname, 'public/uploads')));

app.get('/robots.txt', (req, res) => {
  res.type('text/plain').send('User-agent: *\nDisallow: /\n');
});

app.get('/', (req, res) => {
  res.send('Residence API is running');
});

// Swagger UI (disabled in production)
if (!isProd) {
  app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerDocument));
}

// Centralized error handler (Express 4)
app.use((err, req, res, next) => {
  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    return res.status(400).send('Invalid JSON payload');
  }

  if (err && err.name === 'MulterError') {
    if (err.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).send('File size exceeds the 5MB limit');
    }
    return res.status(400).send(`Upload error: ${err.message}`);
  }

  if (err && typeof err.status === 'number' && err.status >= 400 && err.status < 500) {
    return res.status(err.status).send(err.message || 'Bad Request');
  }

  console.error(err);
  return res.status(500).send('Internal Server Error');
});

if (require.main === module) {
  initDB();
  startReminders();
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server is running on port ${PORT}`);
    console.log(`Server Time: ${new Date().toString()}`);
  });
}

module.exports = app;
