const express = require('express');
const {
  listCompanions,
  verifyCompanionKyc,
  listSosAlerts,
  updateSosAlertStatus,
  listCompanionPayouts,
  markPayoutPaid,
} = require('../controllers/adminController');
const { protect, authorizeRoles } = require('../middlewares/auth.middleware');

const router = express.Router();

router.use(protect, authorizeRoles('admin'));

router.get('/companions', listCompanions);
router.patch('/companion/:id/verify', verifyCompanionKyc);
router.get('/sos-alerts', listSosAlerts);
router.patch('/sos-alerts/:id', updateSosAlertStatus);
router.get('/payouts', listCompanionPayouts);
router.patch('/payouts/:bookingId/mark-paid', markPayoutPaid);

module.exports = router;
