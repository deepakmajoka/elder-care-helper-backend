const express = require('express');
const {
  listCompanions,
  verifyCompanionKyc,
  listSosAlerts,
  updateSosAlertStatus,
} = require('../controllers/adminController');
const { protect, authorizeRoles } = require('../middlewares/auth.middleware');

const router = express.Router();

router.use(protect, authorizeRoles('admin'));

router.get('/companions', listCompanions);
router.patch('/companion/:id/verify', verifyCompanionKyc);
router.get('/sos-alerts', listSosAlerts);
router.patch('/sos-alerts/:id', updateSosAlertStatus);

module.exports = router;
