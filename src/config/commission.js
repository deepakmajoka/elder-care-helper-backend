const DEFAULT_PLATFORM_COMMISSION_PERCENT = 20;

/**
 * Read platform commission percentage from environment variable (default 20%).
 * @returns {number}
 */
const getPlatformCommissionPercent = () => {
  const raw = process.env.PLATFORM_COMMISSION_PERCENT;
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return DEFAULT_PLATFORM_COMMISSION_PERCENT;
  }

  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 100) {
    return DEFAULT_PLATFORM_COMMISSION_PERCENT;
  }

  return parsed;
};

/**
 * Compute platform commission and companion earning split for a total booking amount.
 * @param {number} totalAmount
 * @returns {{ commissionPercent: number, platformCommissionAmount: number, companionEarningAmount: number }}
 */
const calculateCommissionSplit = (totalAmount) => {
  const commissionPercent = getPlatformCommissionPercent();
  const safeTotal = Math.max(0, Math.round(Number(totalAmount) || 0));
  const platformCommissionAmount = Math.round(
    (safeTotal * commissionPercent) / 100
  );
  const companionEarningAmount = Math.max(0, safeTotal - platformCommissionAmount);

  return {
    commissionPercent,
    platformCommissionAmount,
    companionEarningAmount,
  };
};

module.exports = {
  DEFAULT_PLATFORM_COMMISSION_PERCENT,
  getPlatformCommissionPercent,
  calculateCommissionSplit,
};
