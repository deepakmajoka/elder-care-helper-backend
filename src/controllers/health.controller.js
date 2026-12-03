const { getDBStatus } = require('../config/db');
const { sendSuccess } = require('../utils/apiResponse');

/**
 * Health check controller.
 * GET /api/health
 */
const getHealthStatus = async (req, res, next) => {
  try {
    const dbStatus = getDBStatus();

    return sendSuccess(res, 200, 'Care & Shopping Companion API is healthy', {
      status: 'ok',
      environment: process.env.NODE_ENV || 'development',
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
      database: dbStatus,
    });
  } catch (error) {
    return next(error);
  }
};

module.exports = {
  getHealthStatus,
};
