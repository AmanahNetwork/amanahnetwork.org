// @ts-check
/**
 * Integer minor-unit (paise/cents) money helpers per ADR 0004.
 * All DB write paths dual-write *Minor fields alongside legacy float fields
 * so rollout and rollback stay zero-downtime behind USE_MINOR_UNITS.
 */

export const MINOR_UNITS_PER_MAJOR = 100;

/**
 * Convert major currency units (e.g. INR rupees) into safe integer minor units (paise).
 * @param {number | string} majorAmount
 * @returns {number}
 */
export function toMinorUnits(majorAmount) {
  const num = Number(majorAmount);
  if (!Number.isFinite(num)) {
    throw new TypeError(`Invalid major-unit amount: ${majorAmount}`);
  }
  const minor = Math.round(num * MINOR_UNITS_PER_MAJOR);
  if (!Number.isSafeInteger(minor)) {
    throw new RangeError(`Amount exceeds safe integer minor units: ${majorAmount}`);
  }
  return minor;
}

/**
 * Convert safe integer minor units (paise) into major currency units (rupees).
 * @param {number} minorAmount
 * @returns {number}
 */
export function fromMinorUnits(minorAmount) {
  if (!Number.isSafeInteger(minorAmount)) {
    throw new TypeError(`Minor-unit amount must be a safe integer: ${minorAmount}`);
  }
  return minorAmount / MINOR_UNITS_PER_MAJOR;
}

/**
 * @param {unknown} value
 * @param {{ allowNegative?: boolean }} [options]
 * @returns {value is number}
 */
export function isValidMinorUnits(value, { allowNegative = false } = {}) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) return false;
  return allowNegative ? true : value >= 0;
}

/** @returns {boolean} */
export function shouldUseMinorUnits() {
  return process.env.USE_MINOR_UNITS === 'true';
}
