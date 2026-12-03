const mongoose = require('mongoose');
const User = require('../models/User');
const { KYC_STATUSES } = require('../models/User');
const SosAlert = require('../models/SosAlert');
const { SOS_STATUSES } = require('../models/SosAlert');
const AppError = require('../utils/appError');
const { sendSuccess } = require('../utils/apiResponse');

const VERIFICATION_DECISIONS = ['verified', 'rejected'];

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

    if (decision === 'verified') {
      companion.companionProfile.kycRejectionReason = '';
      companion.companionProfile.isAvailable = true;
    } else {
      companion.companionProfile.isAvailable = false;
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

module.exports = {
  listCompanions,
  verifyCompanionKyc,
  listSosAlerts,
  updateSosAlertStatus,
};
