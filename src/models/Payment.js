const mongoose = require('mongoose');
const { SERVICE_TYPES, DURATION_TYPES } = require('../utils/pricing');

const PAYMENT_RECORD_STATUSES = ['created', 'paid'];

const paymentSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    serviceType: {
      type: String,
      enum: SERVICE_TYPES,
      default: undefined,
    },
    durationType: {
      type: String,
      enum: DURATION_TYPES,
      default: undefined,
    },
    amount: {
      type: Number,
      required: true,
      min: 0,
    },
    currency: {
      type: String,
      default: 'INR',
      trim: true,
    },
    razorpayOrderId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    razorpayPaymentId: {
      type: String,
      trim: true,
      default: '',
    },
    status: {
      type: String,
      enum: PAYMENT_RECORD_STATUSES,
      default: 'created',
    },
    mode: {
      type: String,
      enum: ['live', 'mock'],
      default: 'mock',
    },
    booking: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Booking',
      default: null,
    },
    verifiedAt: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

paymentSchema.index({ user: 1, createdAt: -1 });

const Payment = mongoose.model('Payment', paymentSchema);

module.exports = Payment;
module.exports.PAYMENT_RECORD_STATUSES = PAYMENT_RECORD_STATUSES;
