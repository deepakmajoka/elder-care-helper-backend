const mongoose = require('mongoose');

const SOS_STATUSES = ['active', 'acknowledged', 'resolved'];

const sosAlertSchema = new mongoose.Schema(
  {
    booking: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Booking',
      required: [true, 'Booking reference is required'],
    },
    bookingCode: {
      type: String,
      trim: true,
      default: '',
    },
    triggeredBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'triggeredBy user reference is required'],
    },
    triggeredByRole: {
      type: String,
      trim: true,
      required: true,
    },
    location: {
      lat: {
        type: Number,
        required: [true, 'Latitude (lat) is required for SOS alert'],
      },
      lng: {
        type: Number,
        required: [true, 'Longitude (lng) is required for SOS alert'],
      },
      address: {
        type: String,
        trim: true,
        default: '',
      },
    },
    message: {
      type: String,
      trim: true,
      default: 'Emergency SOS triggered during active trip!',
    },
    priority: {
      type: String,
      default: 'HIGH',
    },
    status: {
      type: String,
      enum: {
        values: SOS_STATUSES,
        message: 'Invalid SOS status: {VALUE}',
      },
      default: 'active',
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

sosAlertSchema.index({ booking: 1, createdAt: -1 });
sosAlertSchema.index({ status: 1, createdAt: -1 });

const SosAlert = mongoose.model('SosAlert', sosAlertSchema);

module.exports = SosAlert;
module.exports.SOS_STATUSES = SOS_STATUSES;
