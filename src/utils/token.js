const jwt = require('jsonwebtoken');
const AppError = require('./appError');

/**
 * Generate a signed JWT access token for a user.
 * @param {object} user
 * @returns {string}
 */
const generateAccessToken = (user) => {
  const jwtSecret = process.env.JWT_SECRET;
  if (!jwtSecret) {
    throw new AppError('Server JWT configuration error.', 500);
  }

  return jwt.sign(
    {
      id: user._id.toString(),
      role: user.role,
      phone: user.phone,
    },
    jwtSecret,
    {
      expiresIn: process.env.JWT_EXPIRES_IN || '7d',
    }
  );
};

module.exports = {
  generateAccessToken,
};
