const Booking = require('../models/Booking');
const User = require('../models/User');
const { COMPANION_SERVICES, PREFERRED_CUSTOMER_GENDERS } = require('../models/User');
const AppError = require('../utils/appError');
const { sendSuccess } = require('../utils/apiResponse');
const { generateAccessToken } = require('../utils/token');
const { resolveUploadedFileUrl } = require('../utils/cloudinary');

const SIGNUP_ROLES = ['customer', 'companion'];
const APPROVED_KYC_STATUSES = ['approved', 'verified'];
const ACTIVE_TRACKING_STATUSES = [
  'companion_on_way',
  'reached_pickup',
  'in_progress',
  'reached_hospital_or_market',
  'consultation_or_shopping_done',
];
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

    if (typeof req.body.fcmToken === 'string' && req.body.fcmToken.trim()) {
      user.fcmToken = req.body.fcmToken.trim();
      await user.save();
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
      isOnline,
      servicesOffered,
      city,
      state,
      pincode,
      upiId,
      bankAccountNumber,
      ifscCode,
      accountHolderName,
      payoutDetails,
    } = req.body;

    if (fullName !== undefined) user.fullName = String(fullName).trim();
    if (email !== undefined) user.email = email ? String(email).trim().toLowerCase() : undefined;
    if (gender !== undefined) user.gender = gender;
    if (age !== undefined) user.age = Number(age);
    if (city !== undefined) user.city = String(city).trim();
    if (state !== undefined) user.state = String(state).trim();
    if (pincode !== undefined) user.pincode = String(pincode).trim();

    if (req.file) {
      user.profilePhoto = await resolveUploadedFileUrl(req.file, 'profiles');
    } else if (profilePhoto !== undefined) {
      user.profilePhoto = String(profilePhoto).trim();
    }

    const parsedAddress = parseAddress(address);
    if (parsedAddress) {
      const nextCity =
        parsedAddress.city !== undefined
          ? String(parsedAddress.city).trim()
          : user.address?.city || user.city || '';
      const nextPincode =
        parsedAddress.pincode !== undefined
          ? String(parsedAddress.pincode).trim()
          : user.address?.pincode || user.pincode || '';

      user.address = {
        street:
          parsedAddress.street !== undefined
            ? String(parsedAddress.street).trim()
            : user.address?.street || '',
        city: nextCity,
        pincode: nextPincode,
        coordinates:
          parsedAddress.coordinates !== undefined
            ? parsedAddress.coordinates
            : user.address?.coordinates,
      };
      if (nextCity) user.city = nextCity;
      if (nextPincode) user.pincode = nextPincode;
    }

    const requestedOnline =
      isOnline !== undefined ? isOnline : isAvailable;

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
      if (requestedOnline !== undefined) {
        const wantAvailable =
          requestedOnline === true || requestedOnline === 'true';
        if (
          wantAvailable &&
          !APPROVED_KYC_STATUSES.includes(user.companionProfile.kycStatus)
        ) {
          return next(
            new AppError('Cannot mark companion as available until KYC is verified or approved.', 400)
          );
        }
        user.companionProfile.isAvailable = wantAvailable;
        user.isOnline = wantAvailable;
        if (!wantAvailable) {
          user.fcmToken = null;
        }
      }
      if (
        typeof req.body.fcmToken === 'string' &&
        req.body.fcmToken.trim() &&
        user.isOnline
      ) {
        user.fcmToken = req.body.fcmToken.trim();
      } else if (req.body.fcmToken === null) {
        user.fcmToken = null;
      }

      const resolvedUpiId = upiId !== undefined ? upiId : payoutDetails?.upiId;
      const resolvedBankAcc =
        bankAccountNumber !== undefined
          ? bankAccountNumber
          : payoutDetails?.bankAccountNumber;
      const resolvedIfsc =
        ifscCode !== undefined ? ifscCode : payoutDetails?.ifscCode;
      const resolvedHolderName =
        accountHolderName !== undefined
          ? accountHolderName
          : payoutDetails?.accountHolderName;

      if (resolvedUpiId !== undefined) {
        user.companionProfile.upiId = String(resolvedUpiId).trim();
      }
      if (resolvedBankAcc !== undefined) {
        user.companionProfile.bankAccountNumber = String(resolvedBankAcc).trim();
      }
      if (resolvedIfsc !== undefined) {
        user.companionProfile.ifscCode = String(resolvedIfsc).trim().toUpperCase();
      }
      if (resolvedHolderName !== undefined) {
        user.companionProfile.accountHolderName = String(resolvedHolderName).trim();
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
 * Save, update, or clear (pass null / empty string) the authenticated user's FCM device token.
 */
const updateFcmToken = async (req, res, next) => {
  try {
    const rawToken = req.body.fcmToken;
    const shouldClear =
      rawToken === null ||
      rawToken === '' ||
      req.body.clear === true;

    if (shouldClear) {
      req.user.fcmToken = null;
      await req.user.save();

      return sendSuccess(res, 200, 'FCM token cleared successfully', {
        fcmToken: null,
      });
    }

    if (typeof rawToken !== 'string' || !rawToken.trim()) {
      return next(
        new AppError('fcmToken must be a non-empty string or null to clear.', 400)
      );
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

/**
 * PATCH /api/auth/location
 * Partners continuously update current GeoJSON [lng, lat], city, state, and online state.
 * Also broadcasts partner_location_update during active trips.
 */
const updateLocation = async (req, res, next) => {
  try {
    const user = req.user;
    const rawCoords =
      req.body.coordinates || req.body.currentLocation?.coordinates;

    let lng;
    let lat;
    if (Array.isArray(rawCoords) && rawCoords.length === 2) {
      lng = Number(rawCoords[0]);
      lat = Number(rawCoords[1]);
    } else if (req.body.lng !== undefined && req.body.lat !== undefined) {
      lng = Number(req.body.lng);
      lat = Number(req.body.lat);
    }

    if (
      !Number.isFinite(lng) ||
      !Number.isFinite(lat) ||
      lng < -180 ||
      lng > 180 ||
      lat < -90 ||
      lat > 90
    ) {
      return next(
        new AppError(
          'Valid coordinates [lng, lat] or lng and lat numbers are required.',
          400
        )
      );
    }

    user.currentLocation = {
      type: 'Point',
      coordinates: [lng, lat],
    };

    const city =
      req.body.city !== undefined ? String(req.body.city).trim() : user.city;
    const state =
      req.body.state !== undefined ? String(req.body.state).trim() : user.state;
    const pincode =
      req.body.pincode !== undefined
        ? String(req.body.pincode).trim()
        : user.pincode;

    if (req.body.city !== undefined) user.city = city;
    if (req.body.state !== undefined) user.state = state;
    if (req.body.pincode !== undefined) user.pincode = pincode;

    user.address = {
      street: user.address?.street || '',
      city: city || user.address?.city || '',
      pincode: pincode || user.address?.pincode || '',
      coordinates: [lat, lng],
    };

    if (req.body.isOnline !== undefined) {
      const wantOnline =
        req.body.isOnline === true || req.body.isOnline === 'true';
      if (
        wantOnline &&
        user.role === 'companion' &&
        !APPROVED_KYC_STATUSES.includes(user.companionProfile?.kycStatus)
      ) {
        return next(
          new AppError(
            'Cannot go online until your companion KYC is approved or verified.',
            400
          )
        );
      }
      user.isOnline = wantOnline;
      if (user.role === 'companion') {
        if (!user.companionProfile) user.companionProfile = {};
        user.companionProfile.isAvailable = wantOnline;
      }
      if (!wantOnline) {
        user.fcmToken = null;
      }
    }
    if (typeof req.body.fcmToken === 'string' && req.body.fcmToken.trim()) {
      if (user.isOnline || user.role !== 'companion') {
        user.fcmToken = req.body.fcmToken.trim();
      }
    } else if (req.body.fcmToken === null) {
      user.fcmToken = null;
    }

    await user.save();

    const locationText =
      (req.body.locationText || req.body.address || '').trim() ||
      [city, state].filter(Boolean).join(', ');

    if (user.role === 'companion') {
      const activeBookingFilter = {
        assignedCompanion: user._id,
        status: { $in: ACTIVE_TRACKING_STATUSES },
      };
      if (req.body.bookingId) {
        activeBookingFilter._id = req.body.bookingId;
      }

      const activeBookings = await Booking.find(activeBookingFilter);
      const io = req.app.get('io');
      const now = new Date();

      await Promise.all(
        activeBookings.map(async (booking) => {
          booking.lastPartnerLocation = {
            type: 'Point',
            coordinates: [lng, lat],
            locationText,
            city: city || '',
            state: state || '',
            updatedAt: now,
          };
          await booking.save();

          if (io) {
            const room = `booking_${booking._id.toString()}`;
            io.to(room).emit('partner_location_update', {
              bookingId: booking._id.toString(),
              bookingCode: booking.bookingCode,
              partnerId: user._id.toString(),
              coordinates: [lng, lat],
              lng,
              lat,
              locationText,
              city: city || '',
              state: state || '',
              timestamp: now.toISOString(),
            });
            io.to(room).emit('companion_location', {
              bookingId: booking._id.toString(),
              lat,
              lng,
              locationText,
              timestamp: now.toISOString(),
            });
          }
        })
      );
    }

    return sendSuccess(res, 200, 'Location updated successfully', {
      currentLocation: user.currentLocation,
      city: user.city,
      state: user.state,
      pincode: user.pincode,
      isOnline: user.isOnline,
      user,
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
  updateLocation,
};
