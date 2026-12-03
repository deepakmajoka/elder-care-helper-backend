const crypto = require('crypto');
const mongoose = require('mongoose');
const Booking = require('../models/Booking');
const AppError = require('../utils/appError');
const { sendSuccess } = require('../utils/apiResponse');
const { emitBookingUpdated } = require('./bookingController');

const hasLiveRazorpayConfig = () =>
  Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET);

/**
 * Create an order on Razorpay Orders API when live keys are configured.
 * @param {object} booking
 * @param {number} amountPaise
 * @returns {Promise<string>}
 */
const createLiveRazorpayOrder = async (booking, amountPaise) => {
  const credentials = Buffer.from(
    `${process.env.RAZORPAY_KEY_ID}:${process.env.RAZORPAY_KEY_SECRET}`
  ).toString('base64');

  const response = await fetch('https://api.razorpay.com/v1/orders', {
    method: 'POST',
    headers: {
      Authorization: `Basic ${credentials}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      amount: amountPaise,
      currency: 'INR',
      receipt: booking.bookingCode,
      notes: {
        bookingId: booking._id.toString(),
        bookingCode: booking.bookingCode,
      },
    }),
  });

  if (!response.ok) {
    const errText = await response.text();
    throw new AppError(`Failed to create Razorpay order: ${errText}`, 502);
  }

  const orderData = await response.json();
  return orderData.id;
};

/**
 * POST /api/payments/create-order
 * Create Razorpay order for a booking (falls back to mock mode when keys are absent).
 */
const createOrder = async (req, res, next) => {
  try {
    const { bookingId } = req.body;

    if (!bookingId || !mongoose.Types.ObjectId.isValid(bookingId)) {
      return next(new AppError('Valid bookingId is required.', 400));
    }

    const booking = await Booking.findById(bookingId);
    if (!booking) {
      return next(new AppError('Booking not found.', 404));
    }

    const isOwner = booking.bookedBy.toString() === req.user._id.toString();
    if (!isOwner && req.user.role !== 'admin') {
      return next(
        new AppError('You do not have permission to pay for this booking.', 403)
      );
    }

    if (booking.status === 'cancelled') {
      return next(new AppError('Cannot initiate payment for a cancelled booking.', 400));
    }

    if (booking.pricing?.paymentStatus === 'paid') {
      return next(new AppError('This booking has already been paid.', 400));
    }

    const amountPaise = Math.round(booking.pricing.totalAmount * 100);
    const liveMode = hasLiveRazorpayConfig();

    const orderId = liveMode
      ? await createLiveRazorpayOrder(booking, amountPaise)
      : `order_mock_${crypto.randomBytes(8).toString('hex')}`;

    booking.pricing.razorpayOrderId = orderId;
    await booking.save();

    return sendSuccess(res, 200, 'Payment order created successfully', {
      mode: liveMode ? 'live' : 'mock',
      keyId: liveMode ? process.env.RAZORPAY_KEY_ID : 'rzp_test_mock_key',
      orderId,
      amount: amountPaise,
      amountInInr: booking.pricing.totalAmount,
      currency: 'INR',
      bookingId: booking._id,
      bookingCode: booking.bookingCode,
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * POST /api/payments/verify
 * Verify Razorpay payment signature (live HMAC-SHA256 or mock mode) and mark booking paid.
 */
const verifyPayment = async (req, res, next) => {
  try {
    const { bookingId, razorpayOrderId, razorpayPaymentId, razorpaySignature } = req.body;

    if (!bookingId || !mongoose.Types.ObjectId.isValid(bookingId)) {
      return next(new AppError('Valid bookingId is required.', 400));
    }

    if (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
      return next(
        new AppError(
          'razorpayOrderId, razorpayPaymentId, and razorpaySignature are required.',
          400
        )
      );
    }

    const booking = await Booking.findById(bookingId);
    if (!booking) {
      return next(new AppError('Booking not found.', 404));
    }

    const isOwner = booking.bookedBy.toString() === req.user._id.toString();
    if (!isOwner && req.user.role !== 'admin') {
      return next(
        new AppError('You do not have permission to verify payment for this booking.', 403)
      );
    }

    if (booking.pricing.razorpayOrderId !== razorpayOrderId) {
      return next(new AppError('Order ID does not match this booking.', 400));
    }

    if (booking.pricing.paymentStatus === 'paid') {
      return sendSuccess(res, 200, 'Payment already verified', { booking });
    }

    const liveMode = hasLiveRazorpayConfig();
    if (liveMode) {
      const expected = crypto
        .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
        .update(`${razorpayOrderId}|${razorpayPaymentId}`)
        .digest('hex');

      const sigBuf = Buffer.from(String(razorpaySignature), 'utf8');
      const expBuf = Buffer.from(expected, 'utf8');

      if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
        return next(new AppError('Invalid Razorpay payment signature.', 400));
      }
    } else if (String(razorpaySignature).trim() === 'invalid_signature') {
      return next(new AppError('Invalid mock payment signature.', 400));
    }

    booking.pricing.paymentStatus = 'paid';
    booking.pricing.razorpayPaymentId = String(razorpayPaymentId).trim();

    const entry = {
      status: booking.status,
      message: `Payment of ₹${booking.pricing.totalAmount} verified successfully.`,
      photoUrl: '',
      timestamp: new Date(),
      updatedBy: req.user._id,
    };
    booking.timelineUpdates.push(entry);
    await booking.save();

    const latestUpdate =
      booking.timelineUpdates[booking.timelineUpdates.length - 1];
    emitBookingUpdated(req, booking, latestUpdate);

    return sendSuccess(res, 200, 'Payment verified and booking marked as paid', {
      booking,
    });
  } catch (error) {
    return next(error);
  }
};

module.exports = {
  createOrder,
  verifyPayment,
};
