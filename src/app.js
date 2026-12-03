const path = require('path');
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const compression = require('compression');

const apiRoutes = require('./routes');
const { UPLOAD_ROOT } = require('./middlewares/upload.middleware');
const { apiRateLimiter } = require('./middlewares/rateLimit.middleware');
const { notFoundHandler, errorHandler } = require('./middlewares/error.middleware');

const app = express();

// Trust first reverse proxy hop for accurate rate-limit client IP detection
app.set('trust proxy', 1);

// Security headers
app.use(helmet());

// Response gzip/deflate compression
app.use(compression());

// Explicit CORS configuration for Flutter mobile & admin web clients
const rawCorsOrigin = process.env.CORS_ORIGIN || '*';
const allowedOrigins =
  rawCorsOrigin === '*'
    ? '*'
    : rawCorsOrigin.split(',').map((item) => item.trim()).filter(Boolean);

const corsOptions = {
  origin: (origin, callback) => {
    if (!origin || allowedOrigins === '*' || allowedOrigins.includes(origin)) {
      return callback(null, true);
    }
    return callback(new Error(`Origin ${origin} is not allowed by CORS policy.`));
  },
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  credentials: allowedOrigins !== '*',
  optionsSuccessStatus: 204,
};
app.use(cors(corsOptions));

// Request logging
app.use(morgan(process.env.NODE_ENV === 'production' ? 'combined' : 'dev'));

// Body parsers
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Static serving for uploaded assets
app.use('/uploads', express.static(path.resolve(UPLOAD_ROOT)));

// General API rate limiting + API routes
app.use('/api', apiRateLimiter, apiRoutes);

// 404 & centralized error handling
app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
