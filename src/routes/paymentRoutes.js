const express = require('express');
const { createOrder, verifyPayment } = require('../controllers/paymentController');
const { protect, authorizeRoles } = require('../middlewares/auth.middleware');

const router = express.Router();

router.use(protect, authorizeRoles('customer', 'admin'));

router.post('/create-order', createOrder);
router.post('/verify', verifyPayment);

module.exports = router;
