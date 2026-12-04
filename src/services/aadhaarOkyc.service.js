const crypto = require('crypto');
const AppError = require('../utils/appError');

const SUPPORTED_KYC_MODES = ['mock', 'cashfree', 'setu'];

const getKycMode = () => {
  const mode = (process.env.KYC_MODE || 'mock').trim().toLowerCase();
  return SUPPORTED_KYC_MODES.includes(mode) ? mode : 'mock';
};

const normalizeAadhaarNumber = (rawAadhaar) => {
  const digits = String(rawAadhaar || '').replace(/[\s-]/g, '').trim();
  if (!/^\d{12}$/.test(digits)) {
    throw new AppError('Please provide a valid 12-digit Aadhaar number.', 400);
  }
  return digits;
};

/**
 * Send Aadhaar OKYC OTP via mock mode or configured provider (Cashfree / Setu).
 * @param {{ aadhaarNumber: string }} params
 */
const sendAadhaarOtp = async ({ aadhaarNumber }) => {
  const digits = normalizeAadhaarNumber(aadhaarNumber);
  const aadhaarLast4 = digits.slice(-4);
  const mode = getKycMode();

  if (mode === 'mock') {
    const refId = `okyc_mock_${crypto.randomBytes(6).toString('hex')}`;
    return {
      mode,
      refId,
      aadhaarLast4,
      expiresInSeconds: 600,
    };
  }

  const apiKey = (process.env.OKYC_PROVIDER_API_KEY || '').trim();
  const apiSecret = (process.env.OKYC_PROVIDER_API_SECRET || '').trim();
  const baseUrl = (process.env.OKYC_PROVIDER_BASE_URL || '').trim();

  if (!apiKey || !apiSecret) {
    throw new AppError(
      `KYC_MODE=${mode} requires OKYC_PROVIDER_API_KEY and OKYC_PROVIDER_API_SECRET.`,
      500
    );
  }

  const endpoint =
    mode === 'cashfree'
      ? `${baseUrl || 'https://api.cashfree.com'}/verification/offline-aadhaar/otp`
      : `${baseUrl || 'https://dg.setu.co'}/api/okyc`;

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-client-id': apiKey,
      'x-client-secret': apiSecret,
    },
    body: JSON.stringify({ aadhaar_number: digits }),
  });

  if (!response.ok) {
    const errBody = await response.text();
    throw new AppError(`Failed to initiate Aadhaar OKYC OTP: ${errBody}`, 502);
  }

  const result = await response.json();
  return {
    mode,
    refId: result.ref_id || result.id || result.requestId || '',
    aadhaarLast4,
    expiresInSeconds: 600,
  };
};

/**
 * Verify Aadhaar OKYC OTP via mock mode or configured provider (Cashfree / Setu).
 * @param {{ refId: string, otp: string, aadhaarLast4: string, fallbackName?: string }} params
 */
const verifyAadhaarOtp = async ({
  refId,
  otp,
  aadhaarLast4 = '',
  fallbackName = '',
}) => {
  const trimmedOtp = String(otp || '').trim();
  if (!trimmedOtp) {
    throw new AppError('Aadhaar OTP is required.', 400);
  }

  const mode = getKycMode();

  if (mode === 'mock') {
    const expectedOtp = (process.env.MOCK_AADHAAR_OTP || '123456').trim();
    if (trimmedOtp !== expectedOtp) {
      throw new AppError('Invalid Aadhaar OTP.', 400);
    }

    return {
      verified: true,
      mode,
      fullName: (fallbackName || '').trim() || 'Verified CareBuddy Partner',
      aadhaarLast4,
    };
  }

  const apiKey = (process.env.OKYC_PROVIDER_API_KEY || '').trim();
  const apiSecret = (process.env.OKYC_PROVIDER_API_SECRET || '').trim();
  const baseUrl = (process.env.OKYC_PROVIDER_BASE_URL || '').trim();

  if (!apiKey || !apiSecret) {
    throw new AppError(
      `KYC_MODE=${mode} requires OKYC_PROVIDER_API_KEY and OKYC_PROVIDER_API_SECRET.`,
      500
    );
  }

  const endpoint =
    mode === 'cashfree'
      ? `${baseUrl || 'https://api.cashfree.com'}/verification/offline-aadhaar/verify`
      : `${baseUrl || 'https://dg.setu.co'}/api/okyc/${encodeURIComponent(refId)}/verify`;

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-client-id': apiKey,
      'x-client-secret': apiSecret,
    },
    body: JSON.stringify({ ref_id: refId, otp: trimmedOtp }),
  });

  if (!response.ok) {
    const errBody = await response.text();
    throw new AppError(`Aadhaar OKYC verification failed: ${errBody}`, 400);
  }

  const result = await response.json();
  return {
    verified: true,
    mode,
    fullName:
      result.name ||
      result.full_name ||
      fallbackName ||
      'Verified CareBuddy Partner',
    aadhaarLast4,
  };
};

module.exports = {
  getKycMode,
  normalizeAadhaarNumber,
  sendAadhaarOtp,
  verifyAadhaarOtp,
};
