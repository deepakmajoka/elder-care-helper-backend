const crypto = require('crypto');
const mongoose = require('mongoose');
const Booking = require('../models/Booking');
const Payment = require('../models/Payment');
const AppError = require('../utils/appError');
const { sendSuccess } = require('../utils/apiResponse');
const { calculateFare } = require('../utils/pricing');
const { emitBookingUpdated } = require('./bookingController');

const hasLiveRazorpayConfig = () =>
  String(process.env.PAYMENT_MODE || '').trim().toLowerCase() !== 'mock' &&
  Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET);

/**
 * Create an order on Razorpay Orders API when live keys are configured.
 * @param {object} meta
 * @param {number} amountPaise
 * @returns {Promise<string>}
 */
const createLiveRazorpayOrder = async (meta, amountPaise) => {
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
      receipt: meta.receipt,
      notes: meta.notes || {},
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
 * Create Razorpay order before booking confirmation (using serviceType & durationType),
 * or for an existing bookingId when provided.
 */
const createOrder = async (req, res, next) => {
  try {
    const { bookingId, serviceType, durationType } = req.body;
    const liveMode = hasLiveRazorpayConfig();

    if (bookingId !== undefined) {
      if (!mongoose.Types.ObjectId.isValid(bookingId)) {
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
        return next(
          new AppError('Cannot initiate payment for a cancelled booking.', 400)
        );
      }

      if (
        booking.status === 'awaiting_overtime_payment' &&
        booking.overtimePaymentStatus === 'pending' &&
        Number(booking.overtimeAmount) > 0
      ) {
        const overtimePaise = Math.round(Number(booking.overtimeAmount) * 100);
        const overtimeOrderId = liveMode
          ? await createLiveRazorpayOrder(
              {
                receipt: `${booking.bookingCode}_OT`,
                notes: {
                  bookingId: booking._id.toString(),
                  bookingCode: booking.bookingCode,
                  paymentType: 'overtime',
                },
              },
              overtimePaise
            )
          : `order_mock_ot_${crypto.randomBytes(8).toString('hex')}`;

        booking.overtimeRazorpayOrderId = overtimeOrderId;
        await booking.save();

        return sendSuccess(res, 200, 'Overtime payment order created successfully', {
          mode: liveMode ? 'live' : 'mock',
          paymentType: 'overtime',
          keyId: liveMode ? process.env.RAZORPAY_KEY_ID : 'rzp_test_mock_key',
          orderId: overtimeOrderId,
          amount: overtimePaise,
          amountInInr: booking.overtimeAmount,
          currency: 'INR',
          bookingId: booking._id,
          bookingCode: booking.bookingCode,
        });
      }

      if (booking.pricing?.paymentStatus === 'paid') {
        return next(new AppError('This booking has already been paid.', 400));
      }

      const amountPaise = Math.round(booking.pricing.totalAmount * 100);
      const orderId = liveMode
        ? await createLiveRazorpayOrder(
            {
              receipt: booking.bookingCode,
              notes: {
                bookingId: booking._id.toString(),
                bookingCode: booking.bookingCode,
              },
            },
            amountPaise
          )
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
    }

    if (!serviceType || !durationType) {
      return next(
        new AppError(
          'serviceType and durationType are required to create a checkout payment order.',
          400
        )
      );
    }

    const fare = calculateFare(serviceType, durationType);
    const amountPaise = Math.round(fare.totalAmount * 100);
    const receipt = `CHK_${Date.now().toString(36).toUpperCase()}`;

    const orderId = liveMode
      ? await createLiveRazorpayOrder(
          {
            receipt,
            notes: {
              userId: req.user._id.toString(),
              serviceType,
              durationType,
            },
          },
          amountPaise
        )
      : `order_mock_${crypto.randomBytes(8).toString('hex')}`;

    await Payment.create({
      user: req.user._id,
      serviceType,
      durationType,
      amount: fare.totalAmount,
      currency: 'INR',
      razorpayOrderId: orderId,
      status: 'created',
      mode: liveMode ? 'live' : 'mock',
    });

    return sendSuccess(res, 200, 'Payment order created successfully', {
      mode: liveMode ? 'live' : 'mock',
      keyId: liveMode ? process.env.RAZORPAY_KEY_ID : 'rzp_test_mock_key',
      orderId,
      amount: amountPaise,
      amountInInr: fare.totalAmount,
      currency: 'INR',
      serviceType,
      durationType,
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * POST /api/payments/verify
 * Verify Razorpay payment signature (live HMAC-SHA256 or mock mode) before booking creation.
 */
const verifyPayment = async (req, res, next) => {
  try {
    const { bookingId, razorpayOrderId, razorpayPaymentId, razorpaySignature } = req.body;

    if (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
      return next(
        new AppError(
          'razorpayOrderId, razorpayPaymentId, and razorpaySignature are required.',
          400
        )
      );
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

    if (bookingId !== undefined) {
      if (!mongoose.Types.ObjectId.isValid(bookingId)) {
        return next(new AppError('Valid bookingId is required.', 400));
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
        return sendSuccess(res, 200, 'Payment already verified', {
          verified: true,
          paymentStatus: 'paid',
          razorpayOrderId,
          razorpayPaymentId: booking.pricing.razorpayPaymentId,
          booking,
        });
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
        verified: true,
        paymentStatus: 'paid',
        razorpayOrderId,
        razorpayPaymentId: booking.pricing.razorpayPaymentId,
        booking,
      });
    }

    const paymentRecord = await Payment.findOne({
      razorpayOrderId: String(razorpayOrderId).trim(),
    });
    if (!paymentRecord) {
      return next(new AppError('Payment order not found.', 404));
    }

    const isOwner = paymentRecord.user.toString() === req.user._id.toString();
    if (!isOwner && req.user.role !== 'admin') {
      return next(
        new AppError('You do not have permission to verify this payment.', 403)
      );
    }

    paymentRecord.status = 'paid';
    paymentRecord.razorpayPaymentId = String(razorpayPaymentId).trim();
    paymentRecord.verifiedAt = new Date();
    await paymentRecord.save();

    return sendSuccess(res, 200, 'Online payment verified successfully', {
      verified: true,
      paymentStatus: 'paid',
      razorpayOrderId: paymentRecord.razorpayOrderId,
      razorpayPaymentId: paymentRecord.razorpayPaymentId,
      payment: paymentRecord,
    });
  } catch (error) {
    return next(error);
  }
};

module.exports = {
  createOrder,
  verifyPayment,
};
