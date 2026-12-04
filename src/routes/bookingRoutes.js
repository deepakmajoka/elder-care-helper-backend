const express = require('express');
const {
  calculateBookingFare,
  createBooking,
  getMyBookings,
  getAvailableJobs,
  acceptBooking,
  updateBookingStatus,
  uploadBookingProof,
  getBookingLiveStatus,
  payOvertime,
  submitBookingReview,
  triggerBookingSos,
  cancelBooking,
  getCompanionReviews,
} = require('../controllers/bookingController');
const { protect, authorizeRoles } = require('../middlewares/auth.middleware');
const { upload } = require('../middlewares/upload.middleware');

const router = express.Router();

const proofUploadFields = upload.fields([
  { name: 'photo', maxCount: 1 },
  { name: 'proof', maxCount: 1 },
  { name: 'receipt', maxCount: 1 },
]);

// Transparent fare calculator
router.post('/calculate-fare', calculateBookingFare);

// Customer booking creation & listing
router.post('/', protect, authorizeRoles('customer', 'admin'), createBooking);
router.get('/my-bookings', protect, getMyBookings);

// Companion job discovery & atomic acceptance
router.get('/available-jobs', protect, authorizeRoles('companion'), getAvailableJobs);
router.post('/:id/accept', protect, authorizeRoles('companion'), acceptBooking);

// Real-time tracking, status progression, and proof uploads
router.patch('/:id/status', protect, authorizeRoles('companion'), updateBookingStatus);
router.post(
  '/:id/upload-proof',
  protect,
  authorizeRoles('companion'),
  proofUploadFields,
  uploadBookingProof
);
router.get('/:id/live-status', protect, getBookingLiveStatus);

// Overtime billing & payment settlement
router.post('/:id/pay-overtime', protect, authorizeRoles('customer', 'admin'), payOvertime);

// Post-trip review, cancellation & emergency SOS
router.get('/companion/:companionId/reviews', protect, getCompanionReviews);
router.patch('/:id/cancel', protect, authorizeRoles('customer', 'admin'), cancelBooking);
router.post('/:id/review', protect, authorizeRoles('customer', 'admin'), submitBookingReview);
router.post('/:id/sos', protect, triggerBookingSos);

module.exports = router;
