const express = require('express');
const {
  initiateAadhaarOtp,
  confirmAadhaarOtp,
} = require('../controllers/kycController');
const { protect, authorizeRoles } = require('../middlewares/auth.middleware');

const router = express.Router();

router.use(protect, authorizeRoles('companion', 'admin'));

router.post('/aadhaar/send-otp', initiateAadhaarOtp);
router.post('/aadhaar/verify-otp', confirmAadhaarOtp);

module.exports = router;
