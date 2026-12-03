const mongoose = require('mongoose');
const Booking = require('../models/Booking');
const User = require('../models/User');
const Review = require('../models/Review');
const SosAlert = require('../models/SosAlert');
const { BOOKING_STATUSES, PREFERRED_COMPANION_GENDERS } = require('../models/Booking');
const AppError = require('../utils/appError');
const { sendSuccess } = require('../utils/apiResponse');
const { calculateFare, calculateDistanceKm } = require('../utils/pricing');
const { resolveUploadedFileUrl } = require('../utils/cloudinary');
const { sendNotificationToUser } = require('../utils/sendNotification');

const ACTIVE_STATUSES = [
  'pending_assignment',
  'assigned',
  'companion_on_way',
  'reached_pickup',
  'in_progress',
  'reached_hospital_or_market',
  'consultation_or_shopping_done',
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
  completed: 'Booking completed safely.',
};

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

/**
 * Resolve companion coordinates from query params (?lat=&lng=) or user address.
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
 * Create a new care or shopping companion booking.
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
      specialInstructions,
    } = req.body;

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

    const fare = calculateFare(serviceType, durationType);

    const booking = await Booking.create({
      bookedBy: req.user._id,
      beneficiaryDetails,
      serviceType,
      preferredCompanionGender: preferredCompanionGender || 'any',
      durationType,
      scheduledDate: parsedDate,
      timeSlot: String(timeSlot).trim(),
      pickupLocation,
      destinationLocation: destinationLocation || {},
      specialInstructions: specialInstructions ? String(specialInstructions).trim() : '',
      pricing: {
        baseAmount: fare.baseAmount,
        platformFee: fare.platformFee,
        totalAmount: fare.totalAmount,
        paymentStatus: 'pending',
      },
      assignedCompanion: null,
      status: 'pending_assignment',
    });

    return sendSuccess(res, 201, 'Booking created successfully', { booking });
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
          'fullName phone profilePhoto gender age companionProfile.rating companionProfile.totalTrips companionProfile.qualification'
        )
        .populate('bookedBy', 'fullName phone'),
      Booking.countDocuments(query),
    ]);

    return sendSuccess(res, 200, 'Bookings fetched successfully', {
      bookings,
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
    if (companion.companionProfile?.kycStatus !== 'verified') {
      return next(
        new AppError('Your companion KYC must be verified to view available jobs.', 403)
      );
    }

    const maxDistanceKm =
      req.query.maxDistanceKm !== undefined
        ? Math.max(1, Number(req.query.maxDistanceKm) || 25)
        : 25;

    const matchFilter = buildCompanionJobMatchFilter(companion);
    const openBookings = await Booking.find(matchFilter)
      .sort({ scheduledDate: 1, createdAt: -1 })
      .populate('bookedBy', 'fullName phone');

    const companionCoords = resolveCompanionCoordinates(req);

    const jobs = openBookings
      .map((booking) => {
        const bookingObj = booking.toObject();
        const pickupLat = bookingObj.pickupLocation?.lat;
        const pickupLng = bookingObj.pickupLocation?.lng;

        let distanceKm = null;
        if (
          companionCoords &&
          typeof pickupLat === 'number' &&
          typeof pickupLng === 'number'
        ) {
          distanceKm = calculateDistanceKm(
            companionCoords.lat,
            companionCoords.lng,
            pickupLat,
            pickupLng
          );
        }

        return {
          ...bookingObj,
          distanceKm,
        };
      })
      .filter((job) => job.distanceKm === null || job.distanceKm <= maxDistanceKm)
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

    if (companion.companionProfile?.kycStatus !== 'verified') {
      return next(
        new AppError('Your companion KYC must be verified to accept jobs.', 403)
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
        'fullName phone profilePhoto gender age companionProfile.rating companionProfile.totalTrips'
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
      booking: updatedBooking,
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

    if (booking.status === 'completed' || booking.status === 'cancelled') {
      return next(
        new AppError(`Cannot update status once booking is ${booking.status}.`, 400)
      );
    }

    const entry = {
      status,
      message:
        message && String(message).trim()
          ? String(message).trim()
          : DEFAULT_STATUS_MESSAGES[status] || `Status updated to ${status}`,
      photoUrl: '',
      timestamp: new Date(),
      updatedBy: req.user._id,
    };

    const wasCompleted = booking.status === 'completed';
    booking.status = status;
    booking.timelineUpdates.push(entry);
    await booking.save();

    if (status === 'completed' && !wasCompleted) {
      await User.findByIdAndUpdate(req.user._id, {
        $inc: { 'companionProfile.totalTrips': 1 },
      });
    }

    const latestUpdate =
      booking.timelineUpdates[booking.timelineUpdates.length - 1];
    emitBookingUpdated(req, booking, latestUpdate);

    await sendNotificationToUser(booking.bookedBy, {
      title: `Booking Update (${booking.bookingCode})`,
      body: entry.message,
      data: {
        type: 'status_updated',
        bookingId: booking._id.toString(),
        bookingCode: booking.bookingCode,
        status: booking.status,
      },
    });

    return sendSuccess(res, 200, 'Booking status updated successfully', {
      booking,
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
      booking,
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
        'fullName phone profilePhoto gender age companionProfile.rating companionProfile.totalTrips companionProfile.qualification'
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

module.exports = {
  calculateBookingFare,
  createBooking,
  getMyBookings,
  getAvailableJobs,
  acceptBooking,
  updateBookingStatus,
  uploadBookingProof,
  getBookingLiveStatus,
  submitBookingReview,
  triggerBookingSos,
  cancelBooking,
  getCompanionReviews,
  emitBookingUpdated,
};
