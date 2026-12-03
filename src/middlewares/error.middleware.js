const multer = require('multer');
const AppError = require('../utils/appError');

/**
 * Handle unmatched routes (404).
 */
const notFoundHandler = (req, res, next) => {
  return next(new AppError(`Route not found: ${req.method} ${req.originalUrl}`, 404));
};

/**
 * Centralized Express error-handling middleware.
 * Returns standardized JSON: { success: false, message: "...", data: ... }
 */
const errorHandler = (err, req, res, next) => {
  let statusCode = err.statusCode || 500;
  let message = err.message || 'Internal server error';
  let data = err.data || null;

  // Mongoose bad ObjectId
  if (err.name === 'CastError') {
    statusCode = 400;
    message = `Invalid value for ${err.path}: ${err.value}`;
  }

  // Mongoose duplicate key
  if (err.code === 11000) {
    statusCode = 409;
    const duplicateFields = Object.keys(err.keyValue || {}).join(', ');
    message = duplicateFields
      ? `Duplicate value for field(s): ${duplicateFields}`
      : 'Duplicate resource value.';
  }

  // Mongoose validation error
  if (err.name === 'ValidationError') {
    statusCode = 400;
    const errors = Object.values(err.errors || {}).map((item) => item.message);
    message = errors.join('. ') || 'Validation error';
  }

  // Multer file upload errors
  if (err instanceof multer.MulterError) {
    statusCode = 400;
    if (err.code === 'LIMIT_FILE_SIZE') {
      const maxMb = process.env.MAX_FILE_SIZE_MB || 5;
      message = `File size exceeds the ${maxMb}MB limit.`;
    } else {
      message = err.message;
    }
  }

  if (process.env.NODE_ENV === 'development') {
    console.error(`[ERROR] ${statusCode} - ${message}`, err.stack);
    data = data || { stack: err.stack };
  } else if (statusCode >= 500) {
    console.error(`[ERROR] ${statusCode} - ${message}`);
    message = 'Internal server error';
    data = null;
  }

  return res.status(statusCode).json({
    success: false,
    message,
    data,
  });
};

module.exports = {
  notFoundHandler,
  errorHandler,
};
