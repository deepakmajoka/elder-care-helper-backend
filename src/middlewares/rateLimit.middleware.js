const rateLimit = require('express-rate-limit');

/**
 * Standardized 429 rate limit JSON response handler.
 */
const createRateLimitHandler = (message) => (req, res) => {
  return res.status(429).json({
    success: false,
    message,
    data: null,
  });
};

/**
 * Strict rate limiter for OTP dispatch: max 5 requests per 15 minutes per IP.
 */
const otpRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  handler: createRateLimitHandler(
    'Too many OTP requests from this IP. Please try again after 15 minutes.'
  ),
});

/**
 * General API rate limiter across /api routes.
 */
const apiRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.RATE_LIMIT_MAX) || 200,
  standardHeaders: true,
  legacyHeaders: false,
  handler: createRateLimitHandler(
    'Too many requests from this IP. Please slow down and try again shortly.'
  ),
});

module.exports = {
  otpRateLimiter,
  apiRateLimiter,
};
