const User = require('../models/User');
const { COMPANION_SERVICES, PREFERRED_CUSTOMER_GENDERS } = require('../models/User');
const AppError = require('../utils/appError');
const { sendSuccess } = require('../utils/apiResponse');
const { generateAccessToken } = require('../utils/token');
const { resolveUploadedFileUrl } = require('../utils/cloudinary');

const SIGNUP_ROLES = ['customer', 'companion'];
const DEFAULT_DEV_OTP = '123456';

/**
 * Normalize and validate phone number string.
 * @param {string} rawPhone
 * @returns {string}
 */
const normalizePhone = (rawPhone) => {
  if (typeof rawPhone !== 'string') {
    throw new AppError('Phone number is required.', 400);
  }
  const cleaned = rawPhone.replace(/[\s()-]/g, '').trim();
  if (!/^\+?[0-9]{10,15}$/.test(cleaned)) {
    throw new AppError('Please provide a valid 10 to 15 digit phone number.', 400);
  }
  return cleaned;
};

/**
 * Parse servicesOffered from array, JSON string, or comma-separated string.
 * @param {string|string[]} rawServices
 * @returns {string[]}
 */
const parseServicesOffered = (rawServices) => {
  let list = [];
  if (Array.isArray(rawServices)) {
    list = rawServices;
  } else if (typeof rawServices === 'string') {
    const trimmed = rawServices.trim();
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) list = parsed;
      } catch (err) {
        throw new AppError('Invalid JSON format for servicesOffered.', 400);
      }
    } else if (trimmed.length > 0) {
      list = trimmed.split(',').map((item) => item.trim()).filter(Boolean);
    }
  }

  const uniqueServices = [...new Set(list)];
  const invalid = uniqueServices.filter((svc) => !COMPANION_SERVICES.includes(svc));
  if (invalid.length > 0) {
    throw new AppError(
      `Invalid service(s): ${invalid.join(', ')}. Allowed: ${COMPANION_SERVICES.join(', ')}.`,
      400
    );
  }

  return uniqueServices;
};

/**
 * Parse address object when submitted as JSON object or stringified JSON in multipart form-data.
 * @param {string|object} rawAddress
 * @returns {object|null}
 */
const parseAddress = (rawAddress) => {
  if (!rawAddress) return null;
  let parsed = rawAddress;

  if (typeof rawAddress === 'string') {
    try {
      parsed = JSON.parse(rawAddress);
    } catch (err) {
      throw new AppError('Invalid JSON format for address.', 400);
    }
  }

  if (typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new AppError('Address must be an object.', 400);
  }

  if (parsed.coordinates !== undefined) {
    if (
      !Array.isArray(parsed.coordinates) ||
      parsed.coordinates.length !== 2 ||
      !parsed.coordinates.every((n) => typeof Number(n) === 'number' && Number.isFinite(Number(n)))
    ) {
      throw new AppError('Address coordinates must be a [lat, lng] array of two numbers.', 400);
    }
    parsed.coordinates = parsed.coordinates.map(Number);
  }

  return parsed;
};

/**
 * POST /api/auth/send-otp
 * Mock OTP dispatch for development.
 */
const sendOtp = async (req, res, next) => {
  try {
    const phone = normalizePhone(req.body.phone);
    const requestedRole = req.body.role;

    if (requestedRole !== undefined && !SIGNUP_ROLES.includes(requestedRole)) {
      return next(
        new AppError(
          `Invalid role. Allowed signup roles: ${SIGNUP_ROLES.join(', ')}.`,
          400
        )
      );
    }

    const existingUser = await User.findOne({ phone });

    const payload = {
      phone,
      isExistingUser: Boolean(existingUser),
      expiresInSeconds: 300,
    };

    if (process.env.NODE_ENV !== 'production') {
      payload.otpHint = DEFAULT_DEV_OTP;
    }

    return sendSuccess(res, 200, 'OTP sent successfully', payload);
  } catch (error) {
    return next(error);
  }
};

/**
 * POST /api/auth/verify-otp
 * Verifies mock OTP ("123456" in development), creates user if new, and returns JWT + profile.
 */
const verifyOtp = async (req, res, next) => {
  try {
    const phone = normalizePhone(req.body.phone);
    const otp = req.body.otp !== undefined ? String(req.body.otp).trim() : '';
    const requestedRole = req.body.role || 'customer';

    if (!otp) {
      return next(new AppError('OTP is required.', 400));
    }

    const expectedOtp = process.env.MOCK_OTP || DEFAULT_DEV_OTP;
    if (process.env.NODE_ENV === 'production' && !process.env.MOCK_OTP) {
      return next(new AppError('OTP verification service is not configured for production.', 500));
    }

    if (otp !== expectedOtp) {
      return next(new AppError('Invalid or expired OTP.', 401));
    }

    let user = await User.findOne({ phone });
    let isNewUser = false;

    if (!user) {
      if (!SIGNUP_ROLES.includes(requestedRole)) {
        return next(
          new AppError(
            `Invalid role for registration. Allowed roles: ${SIGNUP_ROLES.join(', ')}.`,
            400
          )
        );
      }

      const newUserPayload = {
        phone,
        role: requestedRole,
      };

      if (requestedRole === 'companion') {
        newUserPayload.companionProfile = {
          kycStatus: 'pending',
          isAvailable: false,
        };
      }

      user = await User.create(newUserPayload);
      isNewUser = true;
    }

    const token = generateAccessToken(user);

    return sendSuccess(res, 200, 'OTP verified successfully', {
      token,
      isNewUser,
      user,
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * GET /api/auth/me
 * Get current authenticated user's profile.
 */
const getMyProfile = async (req, res, next) => {
  try {
    return sendSuccess(res, 200, 'User profile fetched successfully', {
      user: req.user,
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * PUT /api/auth/profile
 * Update authenticated user's profile details and address.
 */
const updateProfile = async (req, res, next) => {
  try {
    const user = req.user;
    const {
      fullName,
      email,
      gender,
      age,
      profilePhoto,
      address,
      qualification,
      preferredCustomerGender,
      isAvailable,
      servicesOffered,
    } = req.body;

    if (fullName !== undefined) user.fullName = String(fullName).trim();
    if (email !== undefined) user.email = email ? String(email).trim().toLowerCase() : undefined;
    if (gender !== undefined) user.gender = gender;
    if (age !== undefined) user.age = Number(age);

    if (req.file) {
      user.profilePhoto = await resolveUploadedFileUrl(req.file, 'profiles');
    } else if (profilePhoto !== undefined) {
      user.profilePhoto = String(profilePhoto).trim();
    }

    const parsedAddress = parseAddress(address);
    if (parsedAddress) {
      user.address = {
        street:
          parsedAddress.street !== undefined
            ? String(parsedAddress.street).trim()
            : user.address?.street || '',
        city:
          parsedAddress.city !== undefined
            ? String(parsedAddress.city).trim()
            : user.address?.city || '',
        pincode:
          parsedAddress.pincode !== undefined
            ? String(parsedAddress.pincode).trim()
            : user.address?.pincode || '',
        coordinates:
          parsedAddress.coordinates !== undefined
            ? parsedAddress.coordinates
            : user.address?.coordinates,
      };
    }

    if (user.role === 'companion') {
      if (!user.companionProfile) {
        user.companionProfile = {};
      }
      if (qualification !== undefined) {
        user.companionProfile.qualification = String(qualification).trim();
      }
      if (preferredCustomerGender !== undefined) {
        if (!PREFERRED_CUSTOMER_GENDERS.includes(preferredCustomerGender)) {
          return next(
            new AppError(
              `Invalid preferredCustomerGender. Allowed: ${PREFERRED_CUSTOMER_GENDERS.join(', ')}.`,
              400
            )
          );
        }
        user.companionProfile.preferredCustomerGender = preferredCustomerGender;
      }
      if (servicesOffered !== undefined) {
        user.companionProfile.servicesOffered = parseServicesOffered(servicesOffered);
      }
      if (isAvailable !== undefined) {
        const wantAvailable = isAvailable === true || isAvailable === 'true';
        if (wantAvailable && user.companionProfile.kycStatus !== 'verified') {
          return next(
            new AppError('Cannot mark companion as available until KYC is verified.', 400)
          );
        }
        user.companionProfile.isAvailable = wantAvailable;
      }
    }

    await user.save();

    return sendSuccess(res, 200, 'Profile updated successfully', { user });
  } catch (error) {
    return next(error);
  }
};

/**
 * POST /api/auth/companion/kyc
 * Upload KYC documents (aadhaar, idCard, selfie) and select services offered.
 */
const submitCompanionKyc = async (req, res, next) => {
  try {
    const user = req.user;
    const files = req.files || {};

    if (!user.companionProfile) {
      user.companionProfile = {};
    }

    const services = parseServicesOffered(req.body.servicesOffered);
    if (services.length === 0) {
      return next(
        new AppError(
          `Please select at least one service from: ${COMPANION_SERVICES.join(', ')}.`,
          400
        )
      );
    }

    const existingDocs = user.companionProfile.kycDocs || {};
    const aadhaarFile = files.aadhaar?.[0] || files.aadhaarUrl?.[0];
    const idCardFile = files.idCard?.[0] || files.idCardUrl?.[0];
    const selfieFile = files.selfie?.[0] || files.selfieUrl?.[0];

    const [uploadedAadhaar, uploadedIdCard, uploadedSelfie] = await Promise.all([
      aadhaarFile ? resolveUploadedFileUrl(aadhaarFile, 'kyc') : '',
      idCardFile ? resolveUploadedFileUrl(idCardFile, 'kyc') : '',
      selfieFile ? resolveUploadedFileUrl(selfieFile, 'kyc') : '',
    ]);

    const aadhaarUrl = uploadedAadhaar || req.body.aadhaarUrl || existingDocs.aadhaarUrl || '';
    const idCardUrl = uploadedIdCard || req.body.idCardUrl || existingDocs.idCardUrl || '';
    const selfieUrl = uploadedSelfie || req.body.selfieUrl || existingDocs.selfieUrl || '';

    if (!aadhaarUrl || !idCardUrl || !selfieUrl) {
      return next(
        new AppError(
          'All three KYC documents (aadhaar, idCard, and selfie) are required.',
          400
        )
      );
    }

    if (req.body.preferredCustomerGender !== undefined) {
      if (!PREFERRED_CUSTOMER_GENDERS.includes(req.body.preferredCustomerGender)) {
        return next(
          new AppError(
            `Invalid preferredCustomerGender. Allowed: ${PREFERRED_CUSTOMER_GENDERS.join(', ')}.`,
            400
          )
        );
      }
      user.companionProfile.preferredCustomerGender = req.body.preferredCustomerGender;
    }

    if (req.body.qualification !== undefined) {
      user.companionProfile.qualification = String(req.body.qualification).trim();
    }

    user.companionProfile.servicesOffered = services;
    user.companionProfile.kycDocs = { aadhaarUrl, idCardUrl, selfieUrl };
    user.companionProfile.kycStatus = 'pending';
    user.companionProfile.kycRejectionReason = '';
    user.companionProfile.isAvailable = false;

    await user.save();

    return sendSuccess(res, 200, 'Companion KYC submitted successfully and is pending verification', {
      user,
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * PATCH /api/auth/fcm-token
 * Save or update the authenticated user's Firebase Cloud Messaging (FCM) device token.
 */
const updateFcmToken = async (req, res, next) => {
  try {
    const rawToken = req.body.fcmToken;
    if (!rawToken || typeof rawToken !== 'string' || !rawToken.trim()) {
      return next(new AppError('A valid fcmToken string is required.', 400));
    }

    req.user.fcmToken = rawToken.trim();
    await req.user.save();

    return sendSuccess(res, 200, 'FCM token updated successfully', {
      fcmToken: req.user.fcmToken,
    });
  } catch (error) {
    return next(error);
  }
};

module.exports = {
  sendOtp,
  verifyOtp,
  getMyProfile,
  updateProfile,
  submitCompanionKyc,
  updateFcmToken,
};
