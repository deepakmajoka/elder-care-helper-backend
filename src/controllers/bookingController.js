const crypto = require('crypto');
const mongoose = require('mongoose');
const Booking = require('../models/Booking');
const Payment = require('../models/Payment');
const User = require('../models/User');
const Review = require('../models/Review');
const SosAlert = require('../models/SosAlert');
const {
  BOOKING_STATUSES,
  PREFERRED_COMPANION_GENDERS,
  MATCH_RADIUS_PREFERENCES,
} = require('../models/Booking');
const AppError = require('../utils/appError');
const { sendSuccess } = require('../utils/apiResponse');
const { calculateFare, calculateDistanceKm } = require('../utils/pricing');
const { calculateCommissionSplit } = require('../config/commission');
const { resolveUploadedFileUrl } = require('../utils/cloudinary');
const {
  sendPushNotification,
  sendNotificationToUser,
} = require('../utils/sendNotification');

const APPROVED_KYC_STATUSES = ['approved', 'verified'];
const MAX_MATCH_RADIUS_KM = 8;
const MAX_MATCH_RADIUS_METERS = 8000;
const GRACE_PERIOD_MINUTES = 15;
const OVERTIME_SLAB_MINUTES = 30;
const OVERTIME_RATE_PER_SLAB_INR = 99;
const ACTIVE_START_STAGES = [
  'in_progress',
  'reached_hospital_or_market',
  'consultation_or_shopping_done',
];
const SERVICE_TITLES = {
  hospital_visit: 'Hospital Visit Companion',
  shopping_helper: 'Shopping Helper (Mall / Market)',
  bank_govt_work: 'Bank & Govt Work',
  medicine_errand: 'Medicine & Lab Errand',
};

const ACTIVE_STATUSES = [
  'pending_assignment',
  'assigned',
  'companion_on_way',
  'reached_pickup',
  'in_progress',
  'reached_hospital_or_market',
  'consultation_or_shopping_done',
  'awaiting_overtime_payment',
];
const PAST_STATUSES = ['completed', 'cancelled'];

const COMPANION_PROGRESSION_STATUSES = [
  'companion_on_way',
  'reached_pickup',
  'in_progress',
  'reached_hospital_or_market',
  'consultation_or_shopping_done',
  'completed',
];

const DEFAULT_STATUS_MESSAGES = {
  companion_on_way: 'Companion is on the way to the pickup location.',
  reached_pickup: 'Companion has arrived at the pickup location.',
  in_progress: 'Care / shopping assistance session is in progress.',
  reached_hospital_or_market: 'Reached hospital / market destination.',
  consultation_or_shopping_done: 'Consultation / shopping completed; heading back.',
  awaiting_overtime_payment:
    'Drop PIN verified. Overtime payment is pending before trip completion.',
  completed: 'Booking completed safely.',
};

const isMockPaymentMode = () =>
  String(process.env.PAYMENT_MODE || '').trim().toLowerCase() === 'mock' ||
  !(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET);

/**
 * Emit real-time booking_updated event to the booking's Socket.IO room.
 * @param {object} req
 * @param {object} booking
 * @param {object|null} latestUpdate
 */
const emitBookingUpdated = (req, booking, latestUpdate = null) => {
  const io = req.app.get('io');
  if (!io || !booking) return;

  const bookingId = booking._id.toString();
  io.to(`booking_${bookingId}`).emit('booking_updated', {
    bookingId,
    bookingCode: booking.bookingCode,
    status: booking.status,
    isStartPinVerified: Boolean(booking.isStartPinVerified),
    isDropPinVerified: Boolean(booking.isDropPinVerified),
    actualStartTime: booking.actualStartTime || null,
    actualEndTime: booking.actualEndTime || null,
    bookedDurationMinutes: booking.bookedDurationMinutes || 120,
    actualDurationMinutes: booking.actualDurationMinutes ?? null,
    extraMinutesBilled: booking.extraMinutesBilled || 0,
    overtimeAmount: booking.overtimeAmount || 0,
    overtimePaymentStatus: booking.overtimePaymentStatus || 'none',
    pricing: booking.pricing,
    companionEarningAmount: booking.companionEarningAmount,
    platformCommissionAmount: booking.platformCommissionAmount,
    latestUpdate,
    timelineUpdates: booking.timelineUpdates || [],
    updatedAt: booking.updatedAt || new Date().toISOString(),
  });
};

/**
 * Load a booking by ID and ensure it is assigned to the requesting companion.
 * @param {string} bookingId
 * @param {string} companionId
 * @returns {Promise<import('mongoose').Document>}
 */
const findAssignedBookingForCompanion = async (bookingId, companionId) => {
  if (!mongoose.Types.ObjectId.isValid(bookingId)) {
    throw new AppError('Invalid booking ID.', 400);
  }

  const booking = await Booking.findById(bookingId);
  if (!booking) {
    throw new AppError('Booking not found.', 404);
  }

  if (
    !booking.assignedCompanion ||
    booking.assignedCompanion.toString() !== companionId.toString()
  ) {
    throw new AppError('You are not the assigned companion for this booking.', 403);
  }

  return booking;
};

/**
 * Build MongoDB query filter matching open bookings against a companion's
 * offered services, gender, and preferred customer gender.
 * @param {object} companion
 * @param {string} [bookingId]
 * @returns {object}
 */
const buildCompanionJobMatchFilter = (companion, bookingId = null) => {
  const profile = companion.companionProfile || {};
  const servicesOffered = Array.isArray(profile.servicesOffered)
    ? profile.servicesOffered
    : [];

  const allowedPreferredGenders = ['any'];
  if (companion.gender === 'male' || companion.gender === 'female') {
    allowedPreferredGenders.push(companion.gender);
  }

  const filter = {
    status: 'pending_assignment',
    assignedCompanion: null,
    serviceType: { $in: servicesOffered },
    preferredCompanionGender: { $in: allowedPreferredGenders },
  };

  if (bookingId) {
    filter._id = bookingId;
  }

  if (profile.preferredCustomerGender === 'female_only') {
    filter['beneficiaryDetails.gender'] = 'female';
  } else if (profile.preferredCustomerGender === 'elderly_only') {
    filter['beneficiaryDetails.age'] = { $gte: 60 };
  }

  return filter;
};

const parseLngLatPair = (rawCoords, fallbackLocation = null) => {
  if (Array.isArray(rawCoords) && rawCoords.length === 2) {
    const lng = Number(rawCoords[0]);
    const lat = Number(rawCoords[1]);
    if (
      Number.isFinite(lng) &&
      Number.isFinite(lat) &&
      lng >= -180 &&
      lng <= 180 &&
      lat >= -90 &&
      lat <= 90
    ) {
      return [lng, lat];
    }
  }
  if (
    fallbackLocation &&
    fallbackLocation.lng !== undefined &&
    fallbackLocation.lat !== undefined
  ) {
    const lng = Number(fallbackLocation.lng);
    const lat = Number(fallbackLocation.lat);
    if (
      Number.isFinite(lng) &&
      Number.isFinite(lat) &&
      lng >= -180 &&
      lng <= 180 &&
      lat >= -90 &&
      lat <= 90
    ) {
      return [lng, lat];
    }
  }
  return undefined;
};

const resolveBookingTargetLatLng = (bookingObj) => {
  const pref = bookingObj.matchRadiusPreference || 'pickup';
  const destCoords = bookingObj.destinationCoords;
  const pickCoords = bookingObj.pickupCoords;

  if (pref === 'destination' && Array.isArray(destCoords) && destCoords.length === 2) {
    return { lng: destCoords[0], lat: destCoords[1] };
  }
  if (
    pref === 'destination' &&
    typeof bookingObj.destinationLocation?.lat === 'number' &&
    typeof bookingObj.destinationLocation?.lng === 'number'
  ) {
    return {
      lng: bookingObj.destinationLocation.lng,
      lat: bookingObj.destinationLocation.lat,
    };
  }
  if (Array.isArray(pickCoords) && pickCoords.length === 2) {
    return { lng: pickCoords[0], lat: pickCoords[1] };
  }
  if (
    typeof bookingObj.pickupLocation?.lat === 'number' &&
    typeof bookingObj.pickupLocation?.lng === 'number'
  ) {
    return {
      lng: bookingObj.pickupLocation.lng,
      lat: bookingObj.pickupLocation.lat,
    };
  }
  return null;
};

const stripStartPin = (bookingOrDoc) => {
  if (!bookingOrDoc) return bookingOrDoc;
  const obj =
    typeof bookingOrDoc.toObject === 'function'
      ? bookingOrDoc.toObject()
      : { ...bookingOrDoc };
  delete obj.startPin;
  delete obj.dropPin;
  return obj;
};

/**
 * Resolve companion coordinates from query params (?lat=&lng=), GeoJSON currentLocation ([lng, lat]), or legacy address.coordinates ([lat, lng]).
 * @param {object} req
 * @returns {{ lat: number, lng: number }|null}
 */
const resolveCompanionCoordinates = (req) => {
  if (req.query.lat !== undefined && req.query.lng !== undefined) {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    if (Number.isFinite(lat) && Number.isFinite(lng)) {
      return { lat, lng };
    }
  }

  const geoCoords = req.user.currentLocation?.coordinates;
  if (
    Array.isArray(geoCoords) &&
    geoCoords.length === 2 &&
    Number.isFinite(geoCoords[0]) &&
    Number.isFinite(geoCoords[1])
  ) {
    return { lng: geoCoords[0], lat: geoCoords[1] };
  }

  const coords = req.user.address?.coordinates;
  if (
    Array.isArray(coords) &&
    coords.length === 2 &&
    Number.isFinite(coords[0]) &&
    Number.isFinite(coords[1])
  ) {
    return { lat: coords[0], lng: coords[1] };
  }

  return null;
};

/**
 * POST /api/bookings/calculate-fare
 * Returns transparent pricing based on serviceType and durationType.
 */
const calculateBookingFare = async (req, res, next) => {
  try {
    const { serviceType, durationType } = req.body;
    const fare = calculateFare(serviceType, durationType);

    return sendSuccess(res, 200, 'Fare calculated successfully', fare);
  } catch (error) {
    return next(error);
  }
};

/**
 * POST /api/bookings
 * Create a new care or shopping companion booking ONLY after verified online payment.
 */
const createBooking = async (req, res, next) => {
  try {
    const {
      beneficiaryDetails,
      serviceType,
      preferredCompanionGender,
      durationType,
      scheduledDate,
      timeSlot,
      pickupLocation,
      destinationLocation,
      pickupCoords,
      destinationCoords,
      matchRadiusPreference,
      specialInstructions,
      paymentMethod,
      paymentMode,
      paymentStatus,
      payLater,
      pricing,
    } = req.body;

    const requestedMethod = String(
      paymentMethod || paymentMode || pricing?.paymentMethod || 'online'
    )
      .trim()
      .toLowerCase();

    if (
      payLater === true ||
      payLater === 'true' ||
      ['pay_later', 'paylater', 'cash', 'cod', 'offline'].includes(requestedMethod) ||
      requestedMethod !== 'online'
    ) {
      return next(
        new AppError(
          'Pay Later and cash options are disabled. 100% online payment is compulsory before creating a booking.',
          400
        )
      );
    }

    const requestedPaymentStatus = paymentStatus ?? pricing?.paymentStatus;
    if (
      requestedPaymentStatus !== undefined &&
      String(requestedPaymentStatus).trim().toLowerCase() !== 'paid'
    ) {
      return next(
        new AppError(
          "Booking can only be created after online payment verification (paymentStatus: 'paid').",
          400
        )
      );
    }

    const razorpayOrderId = String(
      req.body.razorpayOrderId || pricing?.razorpayOrderId || ''
    ).trim();
    const razorpayPaymentId = String(
      req.body.razorpayPaymentId || pricing?.razorpayPaymentId || ''
    ).trim();

    if (!razorpayOrderId || !razorpayPaymentId) {
      return next(
        new AppError(
          'Verified online payment is required (razorpayOrderId and razorpayPaymentId must be provided).',
          400
        )
      );
    }

    if (!beneficiaryDetails || typeof beneficiaryDetails !== 'object') {
      return next(new AppError('beneficiaryDetails is required.', 400));
    }

    if (!pickupLocation || !pickupLocation.address) {
      return next(new AppError('pickupLocation.address is required.', 400));
    }

    if (!scheduledDate) {
      return next(new AppError('scheduledDate is required.', 400));
    }

    const parsedDate = new Date(scheduledDate);
    if (Number.isNaN(parsedDate.getTime())) {
      return next(new AppError('Invalid scheduledDate format.', 400));
    }

    if (!timeSlot || !String(timeSlot).trim()) {
      return next(new AppError('timeSlot is required.', 400));
    }

    if (
      preferredCompanionGender !== undefined &&
      !PREFERRED_COMPANION_GENDERS.includes(preferredCompanionGender)
    ) {
      return next(
        new AppError(
          `Invalid preferredCompanionGender. Allowed: ${PREFERRED_COMPANION_GENDERS.join(', ')}.`,
          400
        )
      );
    }

    const resolvedMatchPref = matchRadiusPreference || 'pickup';
    if (!MATCH_RADIUS_PREFERENCES.includes(resolvedMatchPref)) {
      return next(
        new AppError(
          `Invalid matchRadiusPreference. Allowed: ${MATCH_RADIUS_PREFERENCES.join(', ')}.`,
          400
        )
      );
    }

    const resolvedPickupCoords = parseLngLatPair(pickupCoords, pickupLocation);
    const resolvedDestinationCoords = parseLngLatPair(
      destinationCoords,
      destinationLocation
    );

    const fare = calculateFare(serviceType, durationType);

    const paymentRecord = await Payment.findOne({ razorpayOrderId });
    if (!paymentRecord) {
      return next(
        new AppError(
          'Online payment order not found. Please complete /api/payments/create-order and /api/payments/verify first.',
          400
        )
      );
    }

    const isPaymentOwner =
      paymentRecord.user.toString() === req.user._id.toString();
    if (!isPaymentOwner && req.user.role !== 'admin') {
      return next(
        new AppError('Payment order does not belong to the authenticated user.', 403)
      );
    }

    if (paymentRecord.status !== 'paid') {
      return next(
        new AppError(
          'Payment is not verified yet. Complete online payment verification before booking.',
          400
        )
      );
    }

    if (paymentRecord.razorpayPaymentId !== razorpayPaymentId) {
      return next(
        new AppError('Provided razorpayPaymentId does not match verified payment.', 400)
      );
    }

    if (paymentRecord.booking) {
      return next(
        new AppError('This verified payment has already been used for another booking.', 400)
      );
    }

    if (paymentRecord.amount !== fare.totalAmount) {
      return next(
        new AppError(
          `Verified payment amount (₹${paymentRecord.amount}) does not match booking total (₹${fare.totalAmount}).`,
          400
        )
      );
    }

    const commissionSplit = calculateCommissionSplit(fare.totalAmount);
    const offerExpiresAt = new Date(Date.now() + 60 * 1000);

    const booking = await Booking.create({
      bookedBy: req.user._id,
      beneficiaryDetails,
      serviceType,
      preferredCompanionGender: preferredCompanionGender || 'any',
      durationType,
      bookedDurationMinutes: fare.bookedDurationMinutes || 120,
      scheduledDate: parsedDate,
      timeSlot: String(timeSlot).trim(),
      pickupLocation,
      destinationLocation: destinationLocation || {},
      pickupCoords: resolvedPickupCoords,
      destinationCoords: resolvedDestinationCoords,
      matchRadiusPreference: resolvedMatchPref,
      specialInstructions: specialInstructions ? String(specialInstructions).trim() : '',
      pricing: {
        baseAmount: fare.baseAmount,
        platformFee: fare.platformFee,
        totalAmount: fare.totalAmount,
        paymentMethod: 'online',
        paymentStatus: 'paid',
        razorpayOrderId,
        razorpayPaymentId,
      },
      platformCommissionAmount: commissionSplit.platformCommissionAmount,
      companionEarningAmount: commissionSplit.companionEarningAmount,
      payoutStatus: 'pending',
      assignedCompanion: null,
      offerExpiresAt,
      status: 'pending_assignment',
      timelineUpdates: [
        {
          status: 'pending_assignment',
          message: `Booking confirmed with verified online payment of ₹${fare.totalAmount}.`,
          photoUrl: '',
          timestamp: new Date(),
          updatedBy: req.user._id,
        },
      ],
    });

    paymentRecord.booking = booking._id;
    await paymentRecord.save();

    // Geo-match nearby online & KYC-approved partners within 8 km via $nearSphere
    const targetCoords =
      resolvedMatchPref === 'destination'
        ? resolvedDestinationCoords || resolvedPickupCoords
        : resolvedPickupCoords || resolvedDestinationCoords;

    let nearbyPartnersMatched = 0;
    if (Array.isArray(targetCoords) && targetCoords.length === 2) {
      const geoMatchQuery = {
        role: 'companion',
        isOnline: true,
        'companionProfile.kycStatus': { $in: APPROVED_KYC_STATUSES },
        'companionProfile.servicesOffered': serviceType,
        currentLocation: {
          $nearSphere: {
            $geometry: {
              type: 'Point',
              coordinates: targetCoords,
            },
            $maxDistance: MAX_MATCH_RADIUS_METERS,
          },
        },
      };

      if (preferredCompanionGender === 'male' || preferredCompanionGender === 'female') {
        geoMatchQuery.gender = preferredCompanionGender;
      }

      const nearbyCompanions = await User.find(geoMatchQuery).select(
        '_id fullName phone fcmToken companionProfile.preferredCustomerGender'
      );

      const eligibleNearby = nearbyCompanions.filter((comp) => {
        const pref = comp.companionProfile?.preferredCustomerGender || 'any';
        if (pref === 'female_only' && beneficiaryDetails.gender !== 'female') {
          return false;
        }
        if (
          pref === 'elderly_only' &&
          (beneficiaryDetails.age === undefined || Number(beneficiaryDetails.age) < 60)
        ) {
          return false;
        }
        return true;
      });

      nearbyPartnersMatched = eligibleNearby.length;
      const io = req.app.get('io');
      const partnerPayloadBooking = stripStartPin(booking);
      const offerExpiresAtIso = booking.offerExpiresAt
        ? booking.offerExpiresAt.toISOString()
        : new Date(Date.now() + 60 * 1000).toISOString();
      const serviceTitle =
        SERVICE_TITLES[booking.serviceType] ||
        booking.serviceType.replace(/_/g, ' ');

      await Promise.all(
        eligibleNearby.map(async (comp) => {
          const compId = comp._id.toString();
          if (io) {
            io.to(`partner_${compId}`).emit('new_job_available', {
              booking: partnerPayloadBooking,
              bookingId: booking._id.toString(),
              bookingCode: booking.bookingCode,
              serviceType: booking.serviceType,
              companionEarningAmount: booking.companionEarningAmount,
              offerExpiresAt: offerExpiresAtIso,
              matchRadiusKm: MAX_MATCH_RADIUS_KM,
              matchRadiusPreference: resolvedMatchPref,
              timestamp: new Date().toISOString(),
            });
          }

          const hasValidFcmToken =
            typeof comp.fcmToken === 'string' && comp.fcmToken.trim().length > 0;
          if (hasValidFcmToken) {
            await sendPushNotification({
              token: comp.fcmToken,
              title: 'New CareBuddy Job Nearby! (Accept in 60s)',
              body: `${serviceTitle} • Net Earning ₹${booking.companionEarningAmount}`,
              data: {
                bookingId: booking._id.toString(),
                type: 'NEW_JOB',
                offerExpiresAt: offerExpiresAtIso,
                bookingCode: booking.bookingCode,
              },
            });
          }
        })
      );
    }

    return sendSuccess(res, 201, 'Booking created and confirmed with online payment', {
      booking,
      nearbyPartnersMatched,
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * GET /api/bookings/my-bookings
 * Retrieve active and past bookings for the authenticated user.
 */
const getMyBookings = async (req, res, next) => {
  try {
    const { type, status } = req.query;
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));
    const skip = (page - 1) * limit;

    const query =
      req.user.role === 'companion'
        ? {
            $or: [
              { bookedBy: req.user._id },
              { assignedCompanion: req.user._id },
            ],
          }
        : { bookedBy: req.user._id };

    if (type === 'active') {
      query.status = { $in: ACTIVE_STATUSES };
    } else if (type === 'past') {
      query.status = { $in: PAST_STATUSES };
    } else if (status !== undefined) {
      if (!BOOKING_STATUSES.includes(status)) {
        return next(new AppError(`Invalid status filter: ${status}`, 400));
      }
      query.status = status;
    }

    const [bookings, total] = await Promise.all([
      Booking.find(query)
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .populate(
          'assignedCompanion',
          'fullName phone profilePhoto gender age isAadhaarVerified aadhaarLast4 companionProfile.kycStatus companionProfile.rating companionProfile.totalTrips companionProfile.qualification'
        )
        .populate('bookedBy', 'fullName phone'),
      Booking.countDocuments(query),
    ]);

    const safeBookings = bookings.map((item) => {
      const obj = item.toObject();
      const ownerId = obj.bookedBy?._id?.toString() || obj.bookedBy?.toString();
      if (
        req.user.role === 'companion' &&
        ownerId !== req.user._id.toString()
      ) {
        delete obj.startPin;
        delete obj.dropPin;
      }
      return obj;
    });

    return sendSuccess(res, 200, 'Bookings fetched successfully', {
      bookings: safeBookings,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit) || 1,
      },
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * GET /api/bookings/available-jobs
 * Verified companions view nearby open bookings matching their gender preference & services.
 */
const getAvailableJobs = async (req, res, next) => {
  try {
    const companion = req.user;
    if (!APPROVED_KYC_STATUSES.includes(companion.companionProfile?.kycStatus)) {
      return next(
        new AppError('Your companion KYC must be approved or verified to view available jobs.', 403)
      );
    }

    const maxDistanceKm =
      req.query.maxDistanceKm !== undefined
        ? Math.min(MAX_MATCH_RADIUS_KM, Math.max(1, Number(req.query.maxDistanceKm) || MAX_MATCH_RADIUS_KM))
        : MAX_MATCH_RADIUS_KM;

    const matchFilter = buildCompanionJobMatchFilter(companion);
    const openBookings = await Booking.find(matchFilter)
      .sort({ scheduledDate: 1, createdAt: -1 })
      .populate('bookedBy', 'fullName phone');

    const companionCoords = resolveCompanionCoordinates(req);

    const jobs = openBookings
      .map((booking) => {
        const bookingObj = stripStartPin(booking);
        const target = resolveBookingTargetLatLng(bookingObj);

        let distanceKm = null;
        if (companionCoords && target) {
          distanceKm = calculateDistanceKm(
            companionCoords.lat,
            companionCoords.lng,
            target.lat,
            target.lng
          );
        }

        return {
          ...bookingObj,
          distanceKm,
        };
      })
      .filter((job) => {
        if (!companionCoords) return true;
        return job.distanceKm !== null && job.distanceKm <= maxDistanceKm;
      })
      .sort((a, b) => {
        if (a.distanceKm !== null && b.distanceKm !== null) {
          return a.distanceKm - b.distanceKm;
        }
        if (a.distanceKm !== null) return -1;
        if (b.distanceKm !== null) return 1;
        return 0;
      });

    return sendSuccess(res, 200, 'Available jobs fetched successfully', {
      count: jobs.length,
      maxDistanceKm: companionCoords ? maxDistanceKm : null,
      jobs,
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * POST /api/bookings/:id/accept
 * Verified companion atomically accepts an open booking.
 */
const acceptBooking = async (req, res, next) => {
  try {
    const { id } = req.params;
    const companion = req.user;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return next(new AppError('Invalid booking ID.', 400));
    }

    if (!APPROVED_KYC_STATUSES.includes(companion.companionProfile?.kycStatus)) {
      return next(
        new AppError('Your companion KYC must be approved or verified to accept jobs.', 403)
      );
    }

    const atomicFilter = buildCompanionJobMatchFilter(companion, id);

    const updatedBooking = await Booking.findOneAndUpdate(
      atomicFilter,
      {
        $set: {
          assignedCompanion: companion._id,
          status: 'assigned',
        },
        $push: {
          timelineUpdates: {
            status: 'assigned',
            message: 'Companion accepted the booking and has been assigned.',
            timestamp: new Date(),
            updatedBy: companion._id,
          },
        },
      },
      { new: true }
    )
      .populate('bookedBy', 'fullName phone')
      .populate(
        'assignedCompanion',
        'fullName phone profilePhoto gender age isAadhaarVerified aadhaarLast4 companionProfile.kycStatus companionProfile.rating companionProfile.totalTrips'
      );

    if (!updatedBooking) {
      const existing = await Booking.findById(id);
      if (!existing) {
        return next(new AppError('Booking not found.', 404));
      }
      if (existing.status !== 'pending_assignment' || existing.assignedCompanion !== null) {
        return next(
          new AppError(
            'Booking has already been accepted or is no longer open for assignment.',
            409
          )
        );
      }
      return next(
        new AppError(
          'You do not match the required service or gender preferences for this booking.',
          403
        )
      );
    }

    const latestUpdate =
      updatedBooking.timelineUpdates[updatedBooking.timelineUpdates.length - 1] || null;
    emitBookingUpdated(req, updatedBooking, latestUpdate);

    await sendNotificationToUser(updatedBooking.bookedBy?._id || updatedBooking.bookedBy, {
      title: `Companion Assigned (${updatedBooking.bookingCode})`,
      body: `${companion.fullName || 'A verified companion'} accepted your booking.`,
      data: {
        type: 'booking_accepted',
        bookingId: updatedBooking._id.toString(),
        bookingCode: updatedBooking.bookingCode,
      },
    });

    const io = req.app.get('io');
    if (io) {
      io.emit('booking:assigned', {
        bookingId: updatedBooking._id,
        bookingCode: updatedBooking.bookingCode,
        status: updatedBooking.status,
        assignedCompanion: updatedBooking.assignedCompanion?._id || companion._id,
      });
    }

    return sendSuccess(res, 200, 'Booking accepted successfully', {
      booking: stripStartPin(updatedBooking),
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * PATCH /api/bookings/:id/status
 * Assigned companion updates booking progress step and appends to timelineUpdates.
 */
const updateBookingStatus = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { status, message } = req.body;

    if (!status || !COMPANION_PROGRESSION_STATUSES.includes(status)) {
      return next(
        new AppError(
          `Invalid status. Allowed values: ${COMPANION_PROGRESSION_STATUSES.join(', ')}.`,
          400
        )
      );
    }

    const booking = await findAssignedBookingForCompanion(id, req.user._id);

    if (
      booking.status === 'completed' ||
      booking.status === 'cancelled' ||
      booking.status === 'awaiting_overtime_payment'
    ) {
      return next(
        new AppError(`Cannot update status once booking is ${booking.status}.`, 400)
      );
    }

    if (ACTIVE_START_STAGES.includes(status) && !booking.isStartPinVerified) {
      const providedPin =
        req.body.startPin !== undefined ? String(req.body.startPin).trim() : '';
      if (!providedPin || providedPin !== booking.startPin) {
        return next(
          new AppError(
            'Valid 4-digit trip start PIN (startPin) is required to start the active trip.',
            400
          )
        );
      }
      booking.isStartPinVerified = true;
      booking.actualStartTime = new Date();
    } else if (status === 'in_progress' && !booking.actualStartTime) {
      booking.actualStartTime = new Date();
    }

    const wasCompleted = booking.status === 'completed';
    let finalStatus = status;
    let statusMessage =
      message && String(message).trim()
        ? String(message).trim()
        : DEFAULT_STATUS_MESSAGES[status] || `Status updated to ${status}`;

    if (status === 'completed') {
      if (!booking.isDropPinVerified) {
        const providedDropPin =
          req.body.dropPin !== undefined ? String(req.body.dropPin).trim() : '';
        if (
          !booking.dropPin ||
          !providedDropPin ||
          providedDropPin !== booking.dropPin
        ) {
          return next(
            new AppError(
              'Valid 4-digit trip drop PIN (dropPin) is required to complete the trip.',
              400
            )
          );
        }
        booking.isDropPinVerified = true;
      }

      const actualEndTime = new Date();
      const actualStartTime =
        booking.actualStartTime || booking.updatedAt || booking.createdAt || actualEndTime;
      if (!booking.actualStartTime) {
        booking.actualStartTime = actualStartTime;
      }
      booking.actualEndTime = actualEndTime;

      const elapsedMs = Math.max(
        0,
        actualEndTime.getTime() - new Date(actualStartTime).getTime()
      );
      const actualDurationMinutes = Math.ceil(elapsedMs / 60000);
      const bookedDurationMinutes =
        Number(booking.bookedDurationMinutes) > 0
          ? Number(booking.bookedDurationMinutes)
          : 120;

      booking.bookedDurationMinutes = bookedDurationMinutes;
      booking.actualDurationMinutes = actualDurationMinutes;

      const graceLimitMinutes = bookedDurationMinutes + GRACE_PERIOD_MINUTES;
      let extraMinutes = 0;
      let slabs = 0;
      let overtimeAmount = 0;

      if (actualDurationMinutes > graceLimitMinutes) {
        extraMinutes = actualDurationMinutes - bookedDurationMinutes;
        slabs = Math.ceil(extraMinutes / OVERTIME_SLAB_MINUTES);
        overtimeAmount = slabs * OVERTIME_RATE_PER_SLAB_INR;
      }

      booking.extraMinutesBilled = slabs * OVERTIME_SLAB_MINUTES;
      booking.overtimeAmount = overtimeAmount;

      if (overtimeAmount > 0) {
        finalStatus = 'awaiting_overtime_payment';
        booking.overtimePaymentStatus = 'pending';
        if (!message || !String(message).trim()) {
          statusMessage = `Drop PIN verified. Extra time: ${extraMinutes} min (${slabs} × 30-min slab). Overtime charge of ₹${overtimeAmount} is pending payment.`;
        }
      } else {
        finalStatus = 'completed';
        booking.overtimePaymentStatus = 'none';
        const baseTotal = Number(booking.pricing?.totalAmount) || 0;
        const baseSplit = calculateCommissionSplit(baseTotal);
        booking.platformCommissionAmount = baseSplit.platformCommissionAmount;
        booking.companionEarningAmount = baseSplit.companionEarningAmount;
      }
    }

    const entry = {
      status: finalStatus,
      message: statusMessage,
      photoUrl: '',
      timestamp: new Date(),
      updatedBy: req.user._id,
    };

    booking.status = finalStatus;
    booking.timelineUpdates.push(entry);
    await booking.save();

    if (finalStatus === 'completed' && !wasCompleted) {
      await User.findByIdAndUpdate(req.user._id, {
        $inc: { 'companionProfile.totalTrips': 1 },
      });
    }

    const latestUpdate =
      booking.timelineUpdates[booking.timelineUpdates.length - 1];
    emitBookingUpdated(req, booking, latestUpdate);

    await sendNotificationToUser(booking.bookedBy, {
      title:
        finalStatus === 'awaiting_overtime_payment'
          ? `Overtime Payment Due (${booking.bookingCode})`
          : `Booking Update (${booking.bookingCode})`,
      body:
        finalStatus === 'awaiting_overtime_payment'
          ? `Drop PIN verified. Please pay ₹${booking.overtimeAmount} overtime fee to complete your booking.`
          : entry.message,
      data: {
        type:
          finalStatus === 'awaiting_overtime_payment'
            ? 'overtime_payment_due'
            : 'status_updated',
        bookingId: booking._id.toString(),
        bookingCode: booking.bookingCode,
        status: booking.status,
        overtimeAmount: String(booking.overtimeAmount || 0),
      },
    });

    return sendSuccess(res, 200, 'Booking status updated successfully', {
      booking: stripStartPin(booking),
      latestUpdate,
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * POST /api/bookings/:id/upload-proof
 * Assigned companion uploads photo of prescription, lab report, or shopping bill/bags.
 */
const uploadBookingProof = async (req, res, next) => {
  try {
    const { id } = req.params;
    const booking = await findAssignedBookingForCompanion(id, req.user._id);

    if (booking.status === 'cancelled') {
      return next(new AppError('Cannot upload proof for a cancelled booking.', 400));
    }

    const files = req.files || {};
    const uploadedFile =
      files.photo?.[0] || files.proof?.[0] || files.receipt?.[0] || req.file;

    const photoUrl = uploadedFile
      ? await resolveUploadedFileUrl(uploadedFile, 'proofs')
      : req.body.photoUrl
      ? String(req.body.photoUrl).trim()
      : '';

    if (!photoUrl) {
      return next(
        new AppError('Please upload a proof photo file or provide photoUrl.', 400)
      );
    }

    const rawNote = req.body.message || req.body.note || '';
    const message = String(rawNote).trim() || 'Uploaded activity proof photo.';

    const entry = {
      status: booking.status,
      message,
      photoUrl,
      timestamp: new Date(),
      updatedBy: req.user._id,
    };

    booking.timelineUpdates.push(entry);
    await booking.save();

    const latestUpdate =
      booking.timelineUpdates[booking.timelineUpdates.length - 1];
    emitBookingUpdated(req, booking, latestUpdate);

    await sendNotificationToUser(booking.bookedBy, {
      title: `New Proof Uploaded (${booking.bookingCode})`,
      body: entry.message,
      data: {
        type: 'proof_uploaded',
        bookingId: booking._id.toString(),
        bookingCode: booking.bookingCode,
        photoUrl,
      },
    });

    return sendSuccess(res, 200, 'Proof uploaded successfully', {
      booking:
        req.user.role === 'companion' ? stripStartPin(booking) : booking,
      latestUpdate,
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * GET /api/bookings/:id/live-status
 * Returns full booking details and chronological timelineUpdates for live tracking.
 */
const getBookingLiveStatus = async (req, res, next) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return next(new AppError('Invalid booking ID.', 400));
    }

    const booking = await Booking.findById(id)
      .populate('bookedBy', 'fullName phone profilePhoto')
      .populate(
        'assignedCompanion',
        'fullName phone profilePhoto gender age isAadhaarVerified aadhaarLast4 companionProfile.kycStatus companionProfile.rating companionProfile.totalTrips companionProfile.qualification'
      )
      .populate('timelineUpdates.updatedBy', 'fullName role profilePhoto');

    if (!booking) {
      return next(new AppError('Booking not found.', 404));
    }

    const requesterId = req.user._id.toString();
    const isOwner = booking.bookedBy?._id?.toString() === requesterId;
    const isAssignedCompanion =
      booking.assignedCompanion?._id?.toString() === requesterId;
    const isAdmin = req.user.role === 'admin';

    if (!isOwner && !isAssignedCompanion && !isAdmin) {
      return next(
        new AppError('You do not have permission to view this booking.', 403)
      );
    }

    const sortedTimeline = [...(booking.timelineUpdates || [])].sort(
      (a, b) => new Date(a.timestamp) - new Date(b.timestamp)
    );

    const bookingObj = booking.toObject();
    bookingObj.timelineUpdates = sortedTimeline;
    if (!isOwner && !isAdmin) {
      delete bookingObj.startPin;
      delete bookingObj.dropPin;
    }

    return sendSuccess(res, 200, 'Live booking status fetched successfully', {
      booking: bookingObj,
      timelineUpdates: sortedTimeline,
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * POST /api/bookings/:id/review
 * Customer submits 1-5 star rating and feedback after booking completion,
 * recalculating the companion's average rating in the User model.
 */
const submitBookingReview = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { rating, feedback } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return next(new AppError('Invalid booking ID.', 400));
    }

    const numericRating = Number(rating);
    if (!Number.isFinite(numericRating) || numericRating < 1 || numericRating > 5) {
      return next(new AppError('Rating must be a number between 1 and 5.', 400));
    }

    const booking = await Booking.findById(id);
    if (!booking) {
      return next(new AppError('Booking not found.', 404));
    }

    const isOwner = booking.bookedBy.toString() === req.user._id.toString();
    if (!isOwner && req.user.role !== 'admin') {
      return next(
        new AppError('Only the booking customer can review this booking.', 403)
      );
    }

    if (booking.status !== 'completed') {
      return next(
        new AppError('You can only review a booking after it is completed.', 400)
      );
    }

    if (!booking.assignedCompanion) {
      return next(new AppError('No companion was assigned to this booking.', 400));
    }

    const existingReview = await Review.findOne({ booking: booking._id });
    if (existingReview) {
      return next(new AppError('You have already reviewed this booking.', 409));
    }

    const review = await Review.create({
      booking: booking._id,
      customer: booking.bookedBy,
      companion: booking.assignedCompanion,
      rating: numericRating,
      feedback: feedback ? String(feedback).trim() : '',
    });

    booking.isReviewed = true;
    await booking.save();

    const stats = await Review.aggregate([
      { $match: { companion: booking.assignedCompanion } },
      {
        $group: {
          _id: '$companion',
          avgRating: { $avg: '$rating' },
          totalReviews: { $sum: 1 },
        },
      },
    ]);

    const averageRating = stats[0]
      ? Number(stats[0].avgRating.toFixed(2))
      : numericRating;
    const totalReviews = stats[0] ? stats[0].totalReviews : 1;

    await User.findByIdAndUpdate(booking.assignedCompanion, {
      $set: { 'companionProfile.rating': averageRating },
    });

    return sendSuccess(res, 201, 'Review submitted successfully', {
      review,
      companionRating: averageRating,
      totalReviews,
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * POST /api/bookings/:id/sos
 * Triggered by customer or assigned companion during an active trip;
 * persists high-priority SOS alert with GPS coordinates and emits `sos_alert`.
 */
const triggerBookingSos = async (req, res, next) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return next(new AppError('Invalid booking ID.', 400));
    }

    const rawLat = req.body.lat !== undefined ? req.body.lat : req.body.location?.lat;
    const rawLng = req.body.lng !== undefined ? req.body.lng : req.body.location?.lng;
    const lat = Number(rawLat);
    const lng = Number(rawLng);

    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return next(
        new AppError('Valid GPS coordinates (lat and lng) are required for SOS.', 400)
      );
    }

    const booking = await Booking.findById(id)
      .populate('bookedBy', 'fullName phone')
      .populate('assignedCompanion', 'fullName phone gender');

    if (!booking) {
      return next(new AppError('Booking not found.', 404));
    }

    const requesterId = req.user._id.toString();
    const isOwner = booking.bookedBy?._id?.toString() === requesterId;
    const isAssignedCompanion =
      booking.assignedCompanion?._id?.toString() === requesterId;

    if (!isOwner && !isAssignedCompanion && req.user.role !== 'admin') {
      return next(
        new AppError('You do not have permission to trigger SOS for this booking.', 403)
      );
    }

    const tripActiveStatuses = [
      'assigned',
      'companion_on_way',
      'reached_pickup',
      'in_progress',
      'reached_hospital_or_market',
      'consultation_or_shopping_done',
    ];
    if (!tripActiveStatuses.includes(booking.status)) {
      return next(
        new AppError('SOS can only be triggered during an active trip.', 400)
      );
    }

    const address = req.body.address || req.body.location?.address || '';
    const message = req.body.message
      ? String(req.body.message).trim()
      : 'Emergency SOS triggered during active trip!';

    const alert = await SosAlert.create({
      booking: booking._id,
      bookingCode: booking.bookingCode,
      triggeredBy: req.user._id,
      triggeredByRole: req.user.role,
      location: {
        lat,
        lng,
        address: String(address).trim(),
      },
      message,
      priority: 'HIGH',
      status: 'active',
    });

    console.error(
      `[SOS_ALERT] HIGH PRIORITY | Booking: ${booking.bookingCode} (${booking._id}) | By: ${req.user.role} (${req.user.phone}) | GPS: ${lat}, ${lng}`
    );

    const timelineEntry = {
      status: booking.status,
      message: `EMERGENCY SOS (${req.user.role}): ${message}`,
      photoUrl: '',
      timestamp: new Date(),
      updatedBy: req.user._id,
    };
    booking.timelineUpdates.push(timelineEntry);
    await booking.save();

    const alertPayload = {
      alertId: alert._id,
      bookingId: booking._id.toString(),
      bookingCode: booking.bookingCode,
      priority: 'HIGH',
      triggeredBy: {
        id: req.user._id,
        fullName: req.user.fullName,
        phone: req.user.phone,
        role: req.user.role,
      },
      location: alert.location,
      message: alert.message,
      timestamp: alert.createdAt,
    };

    const io = req.app.get('io');
    if (io) {
      const room = `booking_${booking._id.toString()}`;
      io.to(room).emit('sos_alert', alertPayload);
      io.except(room).emit('sos_alert', alertPayload);
    }
    emitBookingUpdated(req, booking, timelineEntry);

    // Notify the other trip participant and admins via FCM (safe fallback if unconfigured)
    const notifyTargets = [];
    if (isOwner && booking.assignedCompanion?._id) {
      notifyTargets.push(booking.assignedCompanion._id);
    } else if (isAssignedCompanion && booking.bookedBy?._id) {
      notifyTargets.push(booking.bookedBy._id);
    }

    const adminUsers = await User.find({ role: 'admin', fcmToken: { $ne: '' } }).select('_id fcmToken');
    for (const adminUser of adminUsers) {
      notifyTargets.push(adminUser);
    }

    await Promise.allSettled(
      notifyTargets.map((target) =>
        sendNotificationToUser(target, {
          title: `EMERGENCY SOS (${booking.bookingCode})`,
          body: `${req.user.role.toUpperCase()}: ${alert.message}`,
          data: {
            type: 'sos_alert',
            bookingId: booking._id.toString(),
            bookingCode: booking.bookingCode,
            lat: String(lat),
            lng: String(lng),
            priority: 'HIGH',
          },
        })
      )
    );

    return sendSuccess(res, 201, 'Emergency SOS alert triggered and broadcasted', {
      alert,
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * PATCH /api/bookings/:id/cancel
 * Customer (booking owner) or admin cancels a booking before the trip is in progress.
 */
const cancelBooking = async (req, res, next) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return next(new AppError('Invalid booking ID.', 400));
    }

    const booking = await Booking.findById(id);
    if (!booking) {
      return next(new AppError('Booking not found.', 404));
    }

    const isOwner = booking.bookedBy.toString() === req.user._id.toString();
    if (!isOwner && req.user.role !== 'admin') {
      return next(
        new AppError('You do not have permission to cancel this booking.', 403)
      );
    }

    const cancellableStatuses = ['pending_assignment', 'assigned', 'companion_on_way'];
    if (!cancellableStatuses.includes(booking.status)) {
      return next(
        new AppError(
          `Cannot cancel booking in '${booking.status}' status.`,
          400
        )
      );
    }

    const reason = req.body.reason ? String(req.body.reason).trim() : 'Cancelled by customer.';

    booking.status = 'cancelled';
    booking.cancellationReason = reason;
    booking.cancelledBy = req.user._id;

    if (booking.pricing?.paymentStatus === 'paid') {
      booking.pricing.paymentStatus = 'refunded';
    }

    const entry = {
      status: 'cancelled',
      message: `Booking cancelled: ${reason}`,
      photoUrl: '',
      timestamp: new Date(),
      updatedBy: req.user._id,
    };
    booking.timelineUpdates.push(entry);
    await booking.save();

    emitBookingUpdated(req, booking, entry);

    if (booking.assignedCompanion) {
      await sendNotificationToUser(booking.assignedCompanion, {
        title: `Booking Cancelled (${booking.bookingCode})`,
        body: entry.message,
        data: {
          type: 'booking_cancelled',
          bookingId: booking._id.toString(),
          bookingCode: booking.bookingCode,
        },
      });
    }

    return sendSuccess(res, 200, 'Booking cancelled successfully', { booking });
  } catch (error) {
    return next(error);
  }
};

/**
 * GET /api/bookings/companion/:companionId/reviews
 * Fetch paginated reviews for a companion.
 */
const getCompanionReviews = async (req, res, next) => {
  try {
    const { companionId } = req.params;

    if (!mongoose.Types.ObjectId.isValid(companionId)) {
      return next(new AppError('Invalid companion ID.', 400));
    }

    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));
    const skip = (page - 1) * limit;

    const [reviews, total, companion] = await Promise.all([
      Review.find({ companion: companionId })
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .populate('customer', 'fullName profilePhoto')
        .populate('booking', 'bookingCode serviceType scheduledDate'),
      Review.countDocuments({ companion: companionId }),
      User.findById(companionId).select('fullName companionProfile.rating companionProfile.totalTrips'),
    ]);

    return sendSuccess(res, 200, 'Companion reviews fetched successfully', {
      averageRating: companion?.companionProfile?.rating ?? 5.0,
      totalTrips: companion?.companionProfile?.totalTrips ?? 0,
      reviews,
      pagination: {
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit) || 1,
      },
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * POST /api/bookings/:id/pay-overtime
 * Customer pays pending overtime fee (supports PAYMENT_MODE=mock and Razorpay HMAC verification).
 * Updates totalAmount, recalculates 80/20 commission split, completes booking, and emits booking_updated.
 */
const payOvertime = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { razorpayOrderId, razorpayPaymentId, razorpaySignature } = req.body || {};

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return next(new AppError('Invalid booking ID.', 400));
    }

    const booking = await Booking.findById(id);
    if (!booking) {
      return next(new AppError('Booking not found.', 404));
    }

    const isOwner = booking.bookedBy.toString() === req.user._id.toString();
    if (!isOwner && req.user.role !== 'admin') {
      return next(
        new AppError('You do not have permission to pay overtime for this booking.', 403)
      );
    }

    if (booking.overtimePaymentStatus === 'paid') {
      return next(
        new AppError('Overtime payment has already been settled for this booking.', 400)
      );
    }

    if (
      booking.status !== 'awaiting_overtime_payment' ||
      booking.overtimePaymentStatus !== 'pending' ||
      !(Number(booking.overtimeAmount) > 0)
    ) {
      return next(
        new AppError('This booking does not have a pending overtime charge.', 400)
      );
    }

    let resolvedOrderId = razorpayOrderId
      ? String(razorpayOrderId).trim()
      : booking.overtimeRazorpayOrderId || '';
    let resolvedPaymentId = razorpayPaymentId ? String(razorpayPaymentId).trim() : '';

    if (!isMockPaymentMode()) {
      if (!resolvedOrderId || !resolvedPaymentId || !razorpaySignature) {
        return next(
          new AppError(
            'razorpayOrderId, razorpayPaymentId, and razorpaySignature are required to verify overtime payment.',
            400
          )
        );
      }

      const expected = crypto
        .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
        .update(`${resolvedOrderId}|${resolvedPaymentId}`)
        .digest('hex');

      const sigBuf = Buffer.from(String(razorpaySignature), 'utf8');
      const expBuf = Buffer.from(expected, 'utf8');
      if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
        return next(new AppError('Invalid Razorpay overtime payment signature.', 400));
      }
    } else {
      if (
        razorpaySignature !== undefined &&
        String(razorpaySignature).trim() === 'invalid_signature'
      ) {
        return next(new AppError('Invalid mock overtime payment signature.', 400));
      }
      if (!resolvedOrderId) {
        resolvedOrderId = `order_mock_overtime_${crypto.randomBytes(6).toString('hex')}`;
      }
      if (!resolvedPaymentId) {
        resolvedPaymentId = `pay_mock_overtime_${crypto.randomBytes(6).toString('hex')}`;
      }
    }

    const baseTotal = Number(booking.pricing?.totalAmount) || 0;
    const overtimeFee = Number(booking.overtimeAmount) || 0;
    const finalTotalAmount = baseTotal + overtimeFee;
    const split = calculateCommissionSplit(finalTotalAmount);

    booking.pricing.totalAmount = finalTotalAmount;
    booking.platformCommissionAmount = split.platformCommissionAmount;
    booking.companionEarningAmount = split.companionEarningAmount;
    booking.overtimePaymentStatus = 'paid';
    booking.overtimeRazorpayOrderId = resolvedOrderId;
    booking.overtimeRazorpayPaymentId = resolvedPaymentId;
    booking.status = 'completed';

    const entry = {
      status: 'completed',
      message: `Overtime payment of ₹${overtimeFee} verified (Total: ₹${finalTotalAmount}). Booking completed safely.`,
      photoUrl: '',
      timestamp: new Date(),
      updatedBy: req.user._id,
    };
    booking.timelineUpdates.push(entry);
    await booking.save();

    if (booking.assignedCompanion) {
      await User.findByIdAndUpdate(booking.assignedCompanion, {
        $inc: { 'companionProfile.totalTrips': 1 },
      });
    }

    const latestUpdate =
      booking.timelineUpdates[booking.timelineUpdates.length - 1];
    emitBookingUpdated(req, booking, latestUpdate);

    if (booking.assignedCompanion) {
      await sendNotificationToUser(booking.assignedCompanion, {
        title: `Overtime Settled & Trip Completed (${booking.bookingCode})`,
        body: `Customer paid ₹${overtimeFee} overtime fee. Total net earning credited: ₹${booking.companionEarningAmount}.`,
        data: {
          type: 'overtime_paid',
          bookingId: booking._id.toString(),
          bookingCode: booking.bookingCode,
          overtimeAmount: String(overtimeFee),
          companionEarningAmount: String(booking.companionEarningAmount),
        },
      });
    }

    return sendSuccess(res, 200, 'Overtime payment verified and booking completed', {
      booking,
      latestUpdate,
    });
  } catch (error) {
    return next(error);
  }
};

module.exports = {
  calculateBookingFare,
  createBooking,
  getMyBookings,
  getAvailableJobs,
  acceptBooking,
  updateBookingStatus,
  uploadBookingProof,
  getBookingLiveStatus,
  payOvertime,
  submitBookingReview,
  triggerBookingSos,
  cancelBooking,
  getCompanionReviews,
  emitBookingUpdated,
};
