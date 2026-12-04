const mongoose = require('mongoose');
const User = require('../models/User');
const { KYC_STATUSES } = require('../models/User');
const Booking = require('../models/Booking');
const { PAYOUT_STATUSES } = require('../models/Booking');
const SosAlert = require('../models/SosAlert');
const { SOS_STATUSES } = require('../models/SosAlert');
const AppError = require('../utils/appError');
const { sendSuccess } = require('../utils/apiResponse');
const { getPlatformCommissionPercent } = require('../config/commission');
const { sendNotificationToUser } = require('../utils/sendNotification');

const VERIFICATION_DECISIONS = ['verified', 'approved', 'rejected'];

/**
 * GET /api/admin/companions
 * List companions (optionally filtered by ?kycStatus=pending|verified|rejected).
 */
const listCompanions = async (req, res, next) => {
  try {
    const { kycStatus } = req.query;
    const query = { role: 'companion' };

    if (kycStatus !== undefined) {
      if (!KYC_STATUSES.includes(kycStatus)) {
        return next(
          new AppError(
            `Invalid kycStatus filter. Allowed: ${KYC_STATUSES.join(', ')}.`,
            400
          )
        );
      }
      query['companionProfile.kycStatus'] = kycStatus;
    }

    const companions = await User.find(query).sort({ createdAt: -1 });

    return sendSuccess(res, 200, 'Companions fetched successfully', {
      count: companions.length,
      companions,
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * GET /api/admin/sos-alerts
 * List SOS alerts (optionally filtered by ?status=active|acknowledged|resolved).
 */
const listSosAlerts = async (req, res, next) => {
  try {
    const { status } = req.query;
    const query = {};

    if (status !== undefined) {
      if (!SOS_STATUSES.includes(status)) {
        return next(
          new AppError(
            `Invalid SOS status filter. Allowed: ${SOS_STATUSES.join(', ')}.`,
            400
          )
        );
      }
      query.status = status;
    }

    const alerts = await SosAlert.find(query)
      .sort({ createdAt: -1 })
      .populate('triggeredBy', 'fullName phone role')
      .populate('booking', 'bookingCode serviceType status pickupLocation destinationLocation');

    return sendSuccess(res, 200, 'SOS alerts fetched successfully', {
      count: alerts.length,
      alerts,
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * PATCH /api/admin/sos-alerts/:id
 * Update SOS alert status ('acknowledged' or 'resolved').
 */
const updateSosAlertStatus = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { status } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return next(new AppError('Invalid SOS alert ID.', 400));
    }

    if (!['acknowledged', 'resolved'].includes(status)) {
      return next(
        new AppError("Status must be 'acknowledged' or 'resolved'.", 400)
      );
    }

    const alert = await SosAlert.findByIdAndUpdate(
      id,
      { $set: { status } },
      { new: true }
    );

    if (!alert) {
      return next(new AppError('SOS alert not found.', 404));
    }

    return sendSuccess(res, 200, `SOS alert marked as ${status}`, { alert });
  } catch (error) {
    return next(error);
  }
};

/**
 * PATCH /api/admin/companion/:id/verify
 * Approve or reject a companion's KYC submission.
 */
const verifyCompanionKyc = async (req, res, next) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return next(new AppError('Invalid companion user ID.', 400));
    }

    const decision = (req.body.kycStatus || req.body.status || '').trim();
    if (!VERIFICATION_DECISIONS.includes(decision)) {
      return next(
        new AppError(
          `Invalid verification status. Must be one of: ${VERIFICATION_DECISIONS.join(', ')}.`,
          400
        )
      );
    }

    const companion = await User.findById(id);
    if (!companion) {
      return next(new AppError('Companion user not found.', 404));
    }

    if (companion.role !== 'companion') {
      return next(new AppError('Target user is not registered as a companion.', 400));
    }

    if (!companion.companionProfile) {
      companion.companionProfile = {};
    }

    companion.companionProfile.kycStatus = decision;

    if (decision === 'verified' || decision === 'approved') {
      companion.companionProfile.kycRejectionReason = '';
      companion.companionProfile.isAvailable = true;
      companion.isOnline = true;
    } else {
      companion.companionProfile.isAvailable = false;
      companion.isOnline = false;
      companion.companionProfile.kycRejectionReason = req.body.rejectionReason
        ? String(req.body.rejectionReason).trim()
        : '';
    }

    await companion.save();

    return sendSuccess(res, 200, `Companion KYC ${decision} successfully`, {
      user: companion,
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * GET /api/admin/payouts
 * Track completed booking commission & companion payouts (filterable by ?payoutStatus=pending|paid).
 */
const listCompanionPayouts = async (req, res, next) => {
  try {
    const { payoutStatus, companionId } = req.query;
    const query = {
      status: 'completed',
      assignedCompanion: { $ne: null },
    };

    if (payoutStatus !== undefined) {
      if (!PAYOUT_STATUSES.includes(payoutStatus)) {
        return next(
          new AppError(
            `Invalid payoutStatus filter. Allowed: ${PAYOUT_STATUSES.join(', ')}.`,
            400
          )
        );
      }
      query.payoutStatus = payoutStatus;
    }

    if (companionId !== undefined) {
      if (!mongoose.Types.ObjectId.isValid(companionId)) {
        return next(new AppError('Invalid companionId filter.', 400));
      }
      query.assignedCompanion = companionId;
    }

    const bookings = await Booking.find(query)
      .sort({ updatedAt: -1 })
      .populate(
        'assignedCompanion',
        'fullName phone profilePhoto companionProfile.upiId companionProfile.bankAccountNumber companionProfile.ifscCode companionProfile.accountHolderName'
      )
      .populate('bookedBy', 'fullName phone')
      .populate('payoutSettledBy', 'fullName phone');

    const summary = bookings.reduce(
      (acc, booking) => {
        const gross = Number(booking.pricing?.totalAmount) || 0;
        const commission = Number(booking.platformCommissionAmount) || 0;
        const earning = Number(booking.companionEarningAmount) || 0;

        acc.totalCompletedTrips += 1;
        acc.totalGrossAmount += gross;
        acc.totalPlatformCommission += commission;
        acc.totalCompanionEarnings += earning;

        if (booking.payoutStatus === 'paid') {
          acc.paidPayoutCount += 1;
          acc.paidPayoutAmount += earning;
        } else {
          acc.pendingPayoutCount += 1;
          acc.pendingPayoutAmount += earning;
        }
        return acc;
      },
      {
        platformCommissionPercent: getPlatformCommissionPercent(),
        totalCompletedTrips: 0,
        totalGrossAmount: 0,
        totalPlatformCommission: 0,
        totalCompanionEarnings: 0,
        pendingPayoutCount: 0,
        pendingPayoutAmount: 0,
        paidPayoutCount: 0,
        paidPayoutAmount: 0,
      }
    );

    return sendSuccess(res, 200, 'Companion payouts fetched successfully', {
      summary,
      count: bookings.length,
      payouts: bookings,
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * PATCH /api/admin/payouts/:bookingId/mark-paid
 * Mark a completed booking's companion payout as settled/paid.
 */
const markPayoutPaid = async (req, res, next) => {
  try {
    const { bookingId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(bookingId)) {
      return next(new AppError('Invalid booking ID.', 400));
    }

    const booking = await Booking.findById(bookingId).populate(
      'assignedCompanion',
      'fullName phone companionProfile.upiId companionProfile.bankAccountNumber companionProfile.ifscCode companionProfile.accountHolderName'
    );

    if (!booking) {
      return next(new AppError('Booking not found.', 404));
    }

    if (booking.status !== 'completed') {
      return next(
        new AppError(
          'Only completed bookings can be marked as paid out to a companion.',
          400
        )
      );
    }

    if (!booking.assignedCompanion) {
      return next(
        new AppError('Booking does not have an assigned companion.', 400)
      );
    }

    if (booking.payoutStatus === 'paid') {
      return next(
        new AppError('Payout for this booking has already been marked as paid.', 400)
      );
    }

    const reference = req.body.payoutReference || req.body.transactionId || '';

    booking.payoutStatus = 'paid';
    booking.payoutSettledAt = new Date();
    booking.payoutSettledBy = req.user._id;
    booking.payoutReference = String(reference).trim();
    await booking.save();

    await sendNotificationToUser(booking.assignedCompanion._id, {
      title: `Payout Settled (${booking.bookingCode})`,
      body: `₹${booking.companionEarningAmount} has been marked as paid to your payout account.`,
      data: {
        type: 'payout_paid',
        bookingId: booking._id.toString(),
        bookingCode: booking.bookingCode,
        amount: String(booking.companionEarningAmount),
      },
    });

    return sendSuccess(res, 200, 'Companion payout marked as paid successfully', {
      booking,
    });
  } catch (error) {
    return next(error);
  }
};

module.exports = {
  listCompanions,
  verifyCompanionKyc,
  listSosAlerts,
  updateSosAlertStatus,
  listCompanionPayouts,
  markPayoutPaid,
};
