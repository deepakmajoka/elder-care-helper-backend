const User = require('../models/User');
const AppError = require('../utils/appError');
const { sendSuccess } = require('../utils/apiResponse');
const {
  getKycMode,
  sendAadhaarOtp,
  verifyAadhaarOtp,
} = require('../services/aadhaarOkyc.service');

/**
 * POST /api/kyc/aadhaar/send-otp
 * Initiate automated Aadhaar OKYC OTP (mock in development or Cashfree/Setu in production).
 */
const initiateAadhaarOtp = async (req, res, next) => {
  try {
    const { aadhaarNumber } = req.body;
    const result = await sendAadhaarOtp({ aadhaarNumber });

    await User.findByIdAndUpdate(req.user._id, {
      $set: {
        aadhaarOtpSession: {
          refId: result.refId,
          aadhaarLast4: result.aadhaarLast4,
          expiresAt: new Date(Date.now() + result.expiresInSeconds * 1000),
        },
      },
    });

    const responsePayload = {
      mode: result.mode,
      refId: result.refId,
      aadhaarLast4: result.aadhaarLast4,
      expiresInSeconds: result.expiresInSeconds,
    };

    if (result.mode === 'mock') {
      responsePayload.otpHint = process.env.MOCK_AADHAAR_OTP || '123456';
    }

    return sendSuccess(
      res,
      200,
      'Aadhaar verification OTP sent successfully',
      responsePayload
    );
  } catch (error) {
    return next(error);
  }
};

/**
 * POST /api/kyc/aadhaar/verify-otp
 * Verify Aadhaar OKYC OTP and automatically mark partner KYC as 'approved'.
 */
const confirmAadhaarOtp = async (req, res, next) => {
  try {
    const { refId, otp, aadhaarNumber, fullName } = req.body;
    const userWithSession = await User.findById(req.user._id).select(
      '+aadhaarOtpSession'
    );

    if (!userWithSession) {
      return next(new AppError('Authenticated user not found.', 404));
    }

    const session = userWithSession.aadhaarOtpSession || {};
    const mode = getKycMode();
    const resolvedRefId = (refId || session.refId || '').trim();

    if (!resolvedRefId && mode !== 'mock') {
      return next(new AppError('refId is required. Please request OTP first.', 400));
    }

    if (
      session.expiresAt &&
      new Date(session.expiresAt).getTime() < Date.now()
    ) {
      return next(
        new AppError('Aadhaar OTP session has expired. Please request a new OTP.', 400)
      );
    }

    const fallbackLast4 = aadhaarNumber
      ? String(aadhaarNumber).replace(/[\s-]/g, '').slice(-4)
      : session.aadhaarLast4 || userWithSession.aadhaarLast4 || '';

    const verification = await verifyAadhaarOtp({
      refId: resolvedRefId,
      otp,
      aadhaarLast4: fallbackLast4,
      fallbackName: fullName || userWithSession.fullName,
    });

    userWithSession.isAadhaarVerified = true;
    userWithSession.aadhaarVerifiedName = verification.fullName;
    if (verification.aadhaarLast4) {
      userWithSession.aadhaarLast4 = verification.aadhaarLast4;
    }
    if (!userWithSession.fullName) {
      userWithSession.fullName = verification.fullName;
    }
    userWithSession.aadhaarOtpSession = undefined;

    if (!userWithSession.companionProfile) {
      userWithSession.companionProfile = {};
    }
    userWithSession.companionProfile.kycStatus = 'approved';
    userWithSession.companionProfile.kycRejectionReason = '';
    userWithSession.companionProfile.isAvailable = true;

    await userWithSession.save();

    return sendSuccess(
      res,
      200,
      'Aadhaar verified and companion KYC approved automatically',
      {
        mode: verification.mode,
        isAadhaarVerified: userWithSession.isAadhaarVerified,
        aadhaarVerifiedName: userWithSession.aadhaarVerifiedName,
        aadhaarLast4: userWithSession.aadhaarLast4,
        kycStatus: userWithSession.companionProfile.kycStatus,
        user: userWithSession,
      }
    );
  } catch (error) {
    return next(error);
  }
};

module.exports = {
  initiateAadhaarOtp,
  confirmAadhaarOtp,
};
