const AppError = require('./appError');
const { calculateCommissionSplit } = require('../config/commission');

const SERVICE_TYPES = [
  'hospital_visit',
  'shopping_helper',
  'bank_govt_work',
  'medicine_errand',
];

const DURATION_TYPES = [
  '2_hours_shopping',
  'half_day_4hrs',
  'full_day_8hrs',
];

const DURATION_LABELS = {
  '2_hours_shopping': '2 Hours (Shopping / Quick Errand)',
  half_day_4hrs: 'Half Day (4 Hours)',
  full_day_8hrs: 'Full Day (8 Hours)',
};

const DURATION_MINUTES = {
  '2_hours_shopping': 120,
  half_day_4hrs: 240,
  full_day_8hrs: 480,
};

const PRICING_MATRIX = {
  shopping_helper: {
    '2_hours_shopping': { baseAmount: 349, platformFee: 50, totalAmount: 399 },
    half_day_4hrs: { baseAmount: 529, platformFee: 70, totalAmount: 599 },
    full_day_8hrs: { baseAmount: 899, platformFee: 100, totalAmount: 999 },
  },
  hospital_visit: {
    '2_hours_shopping': { baseAmount: 399, platformFee: 50, totalAmount: 449 },
    half_day_4hrs: { baseAmount: 529, platformFee: 70, totalAmount: 599 },
    full_day_8hrs: { baseAmount: 949, platformFee: 100, totalAmount: 1049 },
  },
  bank_govt_work: {
    '2_hours_shopping': { baseAmount: 349, platformFee: 50, totalAmount: 399 },
    half_day_4hrs: { baseAmount: 499, platformFee: 70, totalAmount: 569 },
    full_day_8hrs: { baseAmount: 899, platformFee: 100, totalAmount: 999 },
  },
  medicine_errand: {
    '2_hours_shopping': { baseAmount: 299, platformFee: 50, totalAmount: 349 },
    half_day_4hrs: { baseAmount: 449, platformFee: 70, totalAmount: 519 },
    full_day_8hrs: { baseAmount: 799, platformFee: 100, totalAmount: 899 },
  },
};

/**
 * Calculate transparent fare breakdown for a serviceType and durationType.
 * @param {string} serviceType
 * @param {string} durationType
 * @returns {object}
 */
const calculateFare = (serviceType, durationType) => {
  if (!SERVICE_TYPES.includes(serviceType)) {
    throw new AppError(
      `Invalid serviceType. Allowed values: ${SERVICE_TYPES.join(', ')}.`,
      400
    );
  }

  if (!DURATION_TYPES.includes(durationType)) {
    throw new AppError(
      `Invalid durationType. Allowed values: ${DURATION_TYPES.join(', ')}.`,
      400
    );
  }

  const tier = PRICING_MATRIX[serviceType][durationType];
  const commission = calculateCommissionSplit(tier.totalAmount);

  return {
    serviceType,
    durationType,
    durationLabel: DURATION_LABELS[durationType],
    bookedDurationMinutes: DURATION_MINUTES[durationType] || 120,
    currency: 'INR',
    baseAmount: tier.baseAmount,
    platformFee: tier.platformFee,
    totalAmount: tier.totalAmount,
    platformCommissionPercent: commission.commissionPercent,
    platformCommissionAmount: commission.platformCommissionAmount,
    companionEarningAmount: commission.companionEarningAmount,
  };
};

/**
 * Calculate Haversine distance in kilometers between two lat/lng points.
 * @param {number} lat1
 * @param {number} lng1
 * @param {number} lat2
 * @param {number} lng2
 * @returns {number}
 */
const calculateDistanceKm = (lat1, lng1, lat2, lng2) => {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const EARTH_RADIUS_KM = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Number((EARTH_RADIUS_KM * c).toFixed(2));
};

module.exports = {
  SERVICE_TYPES,
  DURATION_TYPES,
  DURATION_LABELS,
  DURATION_MINUTES,
  PRICING_MATRIX,
  calculateFare,
  calculateDistanceKm,
};
