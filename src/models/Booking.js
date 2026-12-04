const crypto = require('crypto');
const mongoose = require('mongoose');
const { SERVICE_TYPES, DURATION_TYPES } = require('../utils/pricing');
const { calculateCommissionSplit } = require('../config/commission');

const PREFERRED_COMPANION_GENDERS = ['any', 'female', 'male'];
const BENEFICIARY_GENDERS = ['male', 'female', 'other'];
const PAYMENT_STATUSES = ['paid', 'refunded'];
const PAYMENT_METHODS = ['online'];
const PAYOUT_STATUSES = ['pending', 'paid'];
const OVERTIME_PAYMENT_STATUSES = ['none', 'pending', 'paid'];
const MATCH_RADIUS_PREFERENCES = ['pickup', 'destination'];

const isValidLngLatPair = (val) => {
  if (val === undefined || val === null || val.length === 0) return true;
  return (
    Array.isArray(val) &&
    val.length === 2 &&
    val.every((num) => typeof num === 'number' && Number.isFinite(num)) &&
    val[0] >= -180 &&
    val[0] <= 180 &&
    val[1] >= -90 &&
    val[1] <= 90
  );
};
const BOOKING_STATUSES = [
  'pending_assignment',
  'assigned',
  'companion_on_way',
  'reached_pickup',
  'in_progress',
  'reached_hospital_or_market',
  'consultation_or_shopping_done',
  'awaiting_overtime_payment',
  'completed',
  'cancelled',
];

const timelineUpdateSchema = new mongoose.Schema(
  {
    status: {
      type: String,
      required: true,
      trim: true,
    },
    message: {
      type: String,
      trim: true,
      default: '',
    },
    photoUrl: {
      type: String,
      trim: true,
      default: '',
    },
    timestamp: {
      type: Date,
      default: Date.now,
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
  },
  { _id: true }
);

const beneficiaryDetailsSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Beneficiary name is required'],
      trim: true,
    },
    age: {
      type: Number,
      min: [1, 'Beneficiary age must be at least 1'],
      max: [120, 'Beneficiary age cannot exceed 120'],
    },
    gender: {
      type: String,
      enum: {
        values: BENEFICIARY_GENDERS,
        message: 'Invalid beneficiary gender: {VALUE}',
      },
    },
    phone: {
      type: String,
      required: [true, 'Beneficiary phone number is required'],
      trim: true,
    },
    relation: {
      type: String,
      trim: true,
      default: 'Self',
    },
  },
  { _id: false }
);

const pickupLocationSchema = new mongoose.Schema(
  {
    address: {
      type: String,
      required: [true, 'Pickup address is required'],
      trim: true,
    },
    landmark: {
      type: String,
      trim: true,
      default: '',
    },
    lat: { type: Number },
    lng: { type: Number },
  },
  { _id: false }
);

const destinationLocationSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      trim: true,
      default: '',
    },
    address: {
      type: String,
      trim: true,
      default: '',
    },
    lat: { type: Number },
    lng: { type: Number },
  },
  { _id: false }
);

const pricingSchema = new mongoose.Schema(
  {
    baseAmount: {
      type: Number,
      required: true,
      min: 0,
    },
    platformFee: {
      type: Number,
      required: true,
      min: 0,
    },
    totalAmount: {
      type: Number,
      required: true,
      min: 0,
    },
    paymentMethod: {
      type: String,
      enum: {
        values: PAYMENT_METHODS,
        message: 'Invalid payment method: {VALUE}. Only online payment is allowed.',
      },
      required: true,
      default: 'online',
    },
    paymentStatus: {
      type: String,
      enum: {
        values: PAYMENT_STATUSES,
        message: 'Invalid payment status: {VALUE}',
      },
      required: [true, 'Verified online paymentStatus is required'],
    },
    razorpayOrderId: {
      type: String,
      trim: true,
      default: '',
    },
    razorpayPaymentId: {
      type: String,
      trim: true,
      default: '',
    },
  },
  { _id: false }
);

const bookingSchema = new mongoose.Schema(
  {
    bookingCode: {
      type: String,
      required: true,
      unique: true,
      trim: true,
      uppercase: true,
    },
    bookedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'bookedBy user reference is required'],
    },
    beneficiaryDetails: {
      type: beneficiaryDetailsSchema,
      required: [true, 'Beneficiary details are required'],
    },
    serviceType: {
      type: String,
      required: [true, 'Service type is required'],
      enum: {
        values: SERVICE_TYPES,
        message: 'Invalid serviceType: {VALUE}',
      },
    },
    preferredCompanionGender: {
      type: String,
      enum: {
        values: PREFERRED_COMPANION_GENDERS,
        message: 'Invalid preferredCompanionGender: {VALUE}',
      },
      default: 'any',
    },
    durationType: {
      type: String,
      required: [true, 'Duration type is required'],
      enum: {
        values: DURATION_TYPES,
        message: 'Invalid durationType: {VALUE}',
      },
    },
    scheduledDate: {
      type: Date,
      required: [true, 'Scheduled date is required'],
    },
    timeSlot: {
      type: String,
      required: [true, 'Time slot is required'],
      trim: true,
    },
    pickupLocation: {
      type: pickupLocationSchema,
      required: [true, 'Pickup location is required'],
    },
    destinationLocation: {
      type: destinationLocationSchema,
      default: () => ({}),
    },
    pickupCoords: {
      type: [Number],
      default: undefined,
      validate: {
        validator: isValidLngLatPair,
        message: 'pickupCoords must be valid [lng, lat] numbers.',
      },
    },
    destinationCoords: {
      type: [Number],
      default: undefined,
      validate: {
        validator: isValidLngLatPair,
        message: 'destinationCoords must be valid [lng, lat] numbers.',
      },
    },
    matchRadiusPreference: {
      type: String,
      enum: {
        values: MATCH_RADIUS_PREFERENCES,
        message: 'Invalid matchRadiusPreference: {VALUE}',
      },
      default: 'pickup',
    },
    lastPartnerLocation: {
      type: new mongoose.Schema(
        {
          type: {
            type: String,
            enum: ['Point'],
            default: 'Point',
          },
          coordinates: {
            type: [Number],
            validate: {
              validator: isValidLngLatPair,
              message: 'lastPartnerLocation coordinates must be valid [lng, lat] numbers.',
            },
          },
          locationText: { type: String, trim: true, default: '' },
          city: { type: String, trim: true, default: '' },
          state: { type: String, trim: true, default: '' },
          updatedAt: { type: Date, default: Date.now },
        },
        { _id: false }
      ),
      default: undefined,
    },
    startPin: {
      type: String,
      trim: true,
    },
    isStartPinVerified: {
      type: Boolean,
      default: false,
    },
    dropPin: {
      type: String,
      trim: true,
    },
    isDropPinVerified: {
      type: Boolean,
      default: false,
    },
    actualStartTime: {
      type: Date,
      default: null,
    },
    actualEndTime: {
      type: Date,
      default: null,
    },
    bookedDurationMinutes: {
      type: Number,
      default: 120,
      min: 0,
    },
    actualDurationMinutes: {
      type: Number,
      default: null,
      min: 0,
    },
    extraMinutesBilled: {
      type: Number,
      default: 0,
      min: 0,
    },
    overtimeAmount: {
      type: Number,
      default: 0,
      min: 0,
    },
    overtimePaymentStatus: {
      type: String,
      enum: {
        values: OVERTIME_PAYMENT_STATUSES,
        message: 'Invalid overtimePaymentStatus: {VALUE}',
      },
      default: 'none',
    },
    overtimeRazorpayOrderId: {
      type: String,
      trim: true,
      default: '',
    },
    overtimeRazorpayPaymentId: {
      type: String,
      trim: true,
      default: '',
    },
    specialInstructions: {
      type: String,
      trim: true,
      default: '',
    },
    pricing: {
      type: pricingSchema,
      required: true,
    },
    platformCommissionAmount: {
      type: Number,
      required: true,
      min: 0,
    },
    companionEarningAmount: {
      type: Number,
      required: true,
      min: 0,
    },
    payoutStatus: {
      type: String,
      enum: {
        values: PAYOUT_STATUSES,
        message: 'Invalid payout status: {VALUE}',
      },
      default: 'pending',
    },
    payoutSettledAt: {
      type: Date,
      default: null,
    },
    payoutSettledBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    payoutReference: {
      type: String,
      trim: true,
      default: '',
    },
    assignedCompanion: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    offerExpiresAt: {
      type: Date,
      default: null,
    },
    status: {
      type: String,
      enum: {
        values: BOOKING_STATUSES,
        message: 'Invalid booking status: {VALUE}',
      },
      default: 'pending_assignment',
    },
    timelineUpdates: {
      type: [timelineUpdateSchema],
      default: [],
    },
    isReviewed: {
      type: Boolean,
      default: false,
    },
    cancellationReason: {
      type: String,
      trim: true,
      default: '',
    },
    cancelledBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

/**
 * Enforce compulsory verified online payment on creation and ensure commission split is stored.
 */
bookingSchema.pre('validate', function enforcePaidBookingAndCommission() {
  if (this.isNew && !this.startPin) {
    this.startPin = String(crypto.randomInt(1000, 10000));
  }

  if (this.isNew && !this.dropPin) {
    this.dropPin = String(crypto.randomInt(1000, 10000));
  }

  if (this.isNew && !this.offerExpiresAt) {
    this.offerExpiresAt = new Date(Date.now() + 60 * 1000);
  }

  if (
    (!Array.isArray(this.pickupCoords) || this.pickupCoords.length !== 2) &&
    typeof this.pickupLocation?.lng === 'number' &&
    typeof this.pickupLocation?.lat === 'number'
  ) {
    this.pickupCoords = [this.pickupLocation.lng, this.pickupLocation.lat];
  } else if (
    Array.isArray(this.pickupCoords) &&
    this.pickupCoords.length === 2 &&
    this.pickupLocation &&
    (this.pickupLocation.lng === undefined || this.pickupLocation.lat === undefined)
  ) {
    this.pickupLocation.lng = this.pickupCoords[0];
    this.pickupLocation.lat = this.pickupCoords[1];
  }

  if (
    (!Array.isArray(this.destinationCoords) || this.destinationCoords.length !== 2) &&
    typeof this.destinationLocation?.lng === 'number' &&
    typeof this.destinationLocation?.lat === 'number'
  ) {
    this.destinationCoords = [
      this.destinationLocation.lng,
      this.destinationLocation.lat,
    ];
  } else if (
    Array.isArray(this.destinationCoords) &&
    this.destinationCoords.length === 2 &&
    this.destinationLocation &&
    (this.destinationLocation.lng === undefined ||
      this.destinationLocation.lat === undefined)
  ) {
    this.destinationLocation.lng = this.destinationCoords[0];
    this.destinationLocation.lat = this.destinationCoords[1];
  }

  if (this.pricing && typeof this.pricing.totalAmount === 'number') {
    if (
      this.platformCommissionAmount === undefined ||
      this.companionEarningAmount === undefined
    ) {
      const split = calculateCommissionSplit(this.pricing.totalAmount);
      this.platformCommissionAmount = split.platformCommissionAmount;
      this.companionEarningAmount = split.companionEarningAmount;
    }
  }

  if (this.isNew) {
    if (!this.pricing || this.pricing.paymentMethod !== 'online') {
      this.invalidate(
        'pricing.paymentMethod',
        'Pay Later or cash payment is disabled. Only online payment is accepted.'
      );
    }
    if (!this.pricing || this.pricing.paymentStatus !== 'paid') {
      this.invalidate(
        'pricing.paymentStatus',
        'Booking cannot be created until online payment is verified (paymentStatus: paid).'
      );
    }
    if (
      !this.pricing?.razorpayOrderId ||
      !this.pricing?.razorpayPaymentId
    ) {
      this.invalidate(
        'pricing.razorpayPaymentId',
        'Verified razorpayOrderId and razorpayPaymentId are required to create a booking.'
      );
    }
  }
});

/**
 * Generate sequential short bookingCode (e.g., CARE-1001) using an atomic MongoDB counter.
 */
bookingSchema.pre('validate', async function generateBookingCode() {
  if (this.bookingCode) {
    return;
  }

  if (mongoose.connection.readyState === 1) {
    const result = await mongoose.connection.collection('counters').findOneAndUpdate(
      { _id: 'bookingCode' },
      [
        {
          $set: {
            seq: {
              $cond: {
                if: { $ifNull: ['$seq', false] },
                then: { $add: ['$seq', 1] },
                else: 1001,
              },
            },
          },
        },
      ],
      { upsert: true, returnDocument: 'after' }
    );

    const seqNum = result?.seq || result?.value?.seq;
    if (seqNum) {
      this.bookingCode = `CARE-${seqNum}`;
      return;
    }
  }

  const fallbackDigits = Math.floor(1000 + Math.random() * 9000);
  this.bookingCode = `CARE-${fallbackDigits}`;
});

bookingSchema.index({ bookedBy: 1, createdAt: -1 });
bookingSchema.index({ status: 1, serviceType: 1, preferredCompanionGender: 1 });
bookingSchema.index({ assignedCompanion: 1, status: 1 });

const Booking = mongoose.model('Booking', bookingSchema);

module.exports = Booking;
module.exports.PREFERRED_COMPANION_GENDERS = PREFERRED_COMPANION_GENDERS;
module.exports.BENEFICIARY_GENDERS = BENEFICIARY_GENDERS;
module.exports.PAYMENT_STATUSES = PAYMENT_STATUSES;
module.exports.PAYMENT_METHODS = PAYMENT_METHODS;
module.exports.PAYOUT_STATUSES = PAYOUT_STATUSES;
module.exports.OVERTIME_PAYMENT_STATUSES = OVERTIME_PAYMENT_STATUSES;
module.exports.BOOKING_STATUSES = BOOKING_STATUSES;
module.exports.MATCH_RADIUS_PREFERENCES = MATCH_RADIUS_PREFERENCES;
