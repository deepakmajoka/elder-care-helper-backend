const express = require('express');
const {
  sendOtp,
  verifyOtp,
  getMyProfile,
  updateProfile,
  submitCompanionKyc,
  updateFcmToken,
  updateLocation,
} = require('../controllers/authController');
const { protect, authorizeRoles } = require('../middlewares/auth.middleware');
const { upload } = require('../middlewares/upload.middleware');
const { otpRateLimiter } = require('../middlewares/rateLimit.middleware');

const router = express.Router();

const kycUploadFields = upload.fields([
  { name: 'aadhaar', maxCount: 1 },
  { name: 'idCard', maxCount: 1 },
  { name: 'selfie', maxCount: 1 },
  { name: 'aadhaarUrl', maxCount: 1 },
  { name: 'idCardUrl', maxCount: 1 },
  { name: 'selfieUrl', maxCount: 1 },
]);

// Public OTP auth endpoints (rate-limited on send-otp)
router.post('/send-otp', otpRateLimiter, sendOtp);
router.post('/verify-otp', verifyOtp);

// Protected profile & push notification token endpoints
router.get('/me', protect, getMyProfile);
router.put('/profile', protect, upload.single('profilePhoto'), updateProfile);
router.patch('/fcm-token', protect, updateFcmToken);
router.patch('/location', protect, updateLocation);

// Companion KYC submission
router.post(
  '/companion/kyc',
  protect,
  authorizeRoles('companion'),
  kycUploadFields,
  submitCompanionKyc
);

module.exports = router;
