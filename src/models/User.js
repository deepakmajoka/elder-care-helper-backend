const mongoose = require('mongoose');

const USER_ROLES = ['customer', 'companion', 'admin'];
const GENDERS = ['male', 'female', 'other'];
const COMPANION_SERVICES = [
  'hospital_visit',
  'bank_govt_work',
  'shopping_helper',
  'medicine_errand',
];
const KYC_STATUSES = ['pending', 'verified', 'approved', 'rejected'];
const PREFERRED_CUSTOMER_GENDERS = ['any', 'female_only', 'elderly_only'];

const geoPointSchema = new mongoose.Schema(
  {
    type: {
      type: String,
      enum: ['Point'],
      required: true,
      default: 'Point',
    },
    coordinates: {
      type: [Number],
      required: true,
      validate: {
        validator: (val) =>
          Array.isArray(val) &&
          val.length === 2 &&
          val.every((num) => typeof num === 'number' && Number.isFinite(num)) &&
          val[0] >= -180 &&
          val[0] <= 180 &&
          val[1] >= -90 &&
          val[1] <= 90,
        message: 'currentLocation coordinates must be valid [lng, lat] numbers.',
      },
    },
  },
  { _id: false }
);

const addressSchema = new mongoose.Schema(
  {
    street: { type: String, trim: true, default: '' },
    city: { type: String, trim: true, default: '' },
    pincode: { type: String, trim: true, default: '' },
    coordinates: {
      type: [Number],
      default: undefined,
      validate: {
        validator: (val) => {
          if (val === undefined || val === null || val.length === 0) return true;
          return (
            Array.isArray(val) &&
            val.length === 2 &&
            val.every((num) => typeof num === 'number' && Number.isFinite(num))
          );
        },
        message: 'Coordinates must be an array of [lat, lng] numbers.',
      },
    },
  },
  { _id: false }
);

const kycDocsSchema = new mongoose.Schema(
  {
    aadhaarUrl: { type: String, trim: true, default: '' },
    idCardUrl: { type: String, trim: true, default: '' },
    selfieUrl: { type: String, trim: true, default: '' },
  },
  { _id: false }
);

const companionProfileSchema = new mongoose.Schema(
  {
    servicesOffered: {
      type: [String],
      enum: {
        values: COMPANION_SERVICES,
        message: 'Invalid service offered: {VALUE}',
      },
      default: [],
    },
    qualification: {
      type: String,
      trim: true,
      default: '',
    },
    kycStatus: {
      type: String,
      enum: {
        values: KYC_STATUSES,
        message: 'Invalid KYC status: {VALUE}',
      },
      default: 'pending',
    },
    kycRejectionReason: {
      type: String,
      trim: true,
      default: '',
    },
    kycDocs: {
      type: kycDocsSchema,
      default: () => ({}),
    },
    preferredCustomerGender: {
      type: String,
      enum: {
        values: PREFERRED_CUSTOMER_GENDERS,
        message: 'Invalid preferred customer gender: {VALUE}',
      },
      default: 'any',
    },
    isAvailable: {
      type: Boolean,
      default: false,
    },
    rating: {
      type: Number,
      default: 5.0,
      min: 0,
      max: 5,
    },
    totalTrips: {
      type: Number,
      default: 0,
      min: 0,
    },
    upiId: {
      type: String,
      trim: true,
      default: '',
    },
    bankAccountNumber: {
      type: String,
      trim: true,
      default: '',
    },
    ifscCode: {
      type: String,
      trim: true,
      uppercase: true,
      default: '',
    },
    accountHolderName: {
      type: String,
      trim: true,
      default: '',
    },
  },
  { _id: false }
);

const userSchema = new mongoose.Schema(
  {
    fullName: {
      type: String,
      trim: true,
      default: '',
    },
    phone: {
      type: String,
      required: [true, 'Phone number is required'],
      unique: true,
      trim: true,
    },
    email: {
      type: String,
      trim: true,
      lowercase: true,
      default: undefined,
    },
    gender: {
      type: String,
      enum: {
        values: GENDERS,
        message: 'Invalid gender: {VALUE}',
      },
    },
    age: {
      type: Number,
      min: [1, 'Age must be at least 1'],
      max: [120, 'Age cannot exceed 120'],
    },
    profilePhoto: {
      type: String,
      trim: true,
      default: '',
    },
    fcmToken: {
      type: String,
      trim: true,
      default: null,
    },
    role: {
      type: String,
      enum: {
        values: USER_ROLES,
        message: 'Invalid role: {VALUE}',
      },
      default: 'customer',
    },
    address: {
      type: addressSchema,
      default: () => ({}),
    },
    city: {
      type: String,
      trim: true,
      default: '',
    },
    state: {
      type: String,
      trim: true,
      default: '',
    },
    pincode: {
      type: String,
      trim: true,
      default: '',
    },
    currentLocation: {
      type: geoPointSchema,
      default: undefined,
    },
    isOnline: {
      type: Boolean,
      default: false,
    },
    isAadhaarVerified: {
      type: Boolean,
      default: false,
    },
    aadhaarVerifiedName: {
      type: String,
      trim: true,
      default: '',
    },
    aadhaarLast4: {
      type: String,
      trim: true,
      default: '',
    },
    aadhaarOtpSession: {
      type: new mongoose.Schema(
        {
          refId: { type: String, trim: true, default: '' },
          aadhaarLast4: { type: String, trim: true, default: '' },
          expiresAt: { type: Date, default: null },
        },
        { _id: false }
      ),
      select: false,
      default: undefined,
    },
    companionProfile: {
      type: companionProfileSchema,
      default: undefined,
    },
  },
  {
    timestamps: true,
    versionKey: false,
  }
);

userSchema.index({ currentLocation: '2dsphere' }, { sparse: true });
userSchema.index({ role: 1, isOnline: 1, 'companionProfile.kycStatus': 1 });
userSchema.index({ role: 1, 'companionProfile.kycStatus': 1 });

const User = mongoose.model('User', userSchema);

module.exports = User;
module.exports.USER_ROLES = USER_ROLES;
module.exports.GENDERS = GENDERS;
module.exports.COMPANION_SERVICES = COMPANION_SERVICES;
module.exports.KYC_STATUSES = KYC_STATUSES;
module.exports.PREFERRED_CUSTOMER_GENDERS = PREFERRED_CUSTOMER_GENDERS;
