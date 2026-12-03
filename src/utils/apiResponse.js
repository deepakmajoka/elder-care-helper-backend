/**
 * Standardized JSON response helpers.
 * Ensures every endpoint returns: { success: true/false, message: "...", data: ... }
 */

/**
 * Send a standardized success JSON response.
 * @param {import('express').Response} res
 * @param {number} [statusCode=200]
 * @param {string} [message='Success']
 * @param {*} [data=null]
 */
const sendSuccess = (res, statusCode = 200, message = 'Success', data = null) => {
  return res.status(statusCode).json({
    success: true,
    message,
    data,
  });
};

/**
 * Send a standardized error JSON response.
 * @param {import('express').Response} res
 * @param {number} [statusCode=500]
 * @param {string} [message='Internal server error']
 * @param {*} [data=null]
 */
const sendError = (res, statusCode = 500, message = 'Internal server error', data = null) => {
  return res.status(statusCode).json({
    success: false,
    message,
    data,
  });
};

module.exports = {
  sendSuccess,
  sendError,
};
