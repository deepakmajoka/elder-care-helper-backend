const mongoose = require('mongoose');
const { SERVICE_TYPES, DURATION_TYPES } = require('../utils/pricing');

const PREFERRED_COMPANION_GENDERS = ['any', 'female', 'male'];
const BENEFICIARY_GENDERS = ['male', 'female', 'other'];
const PAYMENT_STATUSES = ['pending', 'paid', 'refunded'];
const BOOKING_STATUSES = [
  'pending_assignment',
  'assigned',
  'companion_on_way',
  'reached_pickup',
  'in_progress',
  'reached_hospital_or_market',
  'consultation_or_shopping_done',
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
    paymentStatus: {
      type: String,
      enum: {
        values: PAYMENT_STATUSES,
        message: 'Invalid payment status: {VALUE}',
      },
      default: 'pending',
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
    specialInstructions: {
      type: String,
      trim: true,
      default: '',
    },
    pricing: {
      type: pricingSchema,
      required: true,
    },
    assignedCompanion: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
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
module.exports.BOOKING_STATUSES = BOOKING_STATUSES;
