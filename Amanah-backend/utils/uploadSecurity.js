import path from 'path';
import crypto from 'crypto';

const ALLOWED_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);
const ALLOWED_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.pdf']);
const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024;

const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** @param {NodeBuffer} b */
const hasJpegSig = (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
/** @param {NodeBuffer} b */
const hasPngSig = (b) => b.length >= 8 && PNG_SIG.every((byte, idx) => b[idx] === byte);
/** @param {NodeBuffer} b */
const hasWebpSig = (b) =>
  b.length >= 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP';
/** @param {NodeBuffer} b */
const hasPdfSig = (b) => b.toString('ascii', 0, 5) === '%PDF-';

const MAGIC_CHECKERS = new Map([
  ['.jpg', hasJpegSig],
  ['.jpeg', hasJpegSig],
  ['.png', hasPngSig],
  ['.webp', hasWebpSig],
  ['.pdf', hasPdfSig]
]);

/**
 * @param {string} ext
 * @param {unknown} buffer
 * @returns {boolean}
 */
const hasValidMagicBytes = (ext, buffer) => {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return false;
  const check = MAGIC_CHECKERS.get(ext);
  return check ? check(buffer) : false;
};

/**
 * @param {{ originalname?: unknown, mimetype?: string, size?: number }} params
 * @returns {string}
 */
const assertAllowedFileMetadata = ({ originalname, mimetype, size }) => {
  if (!originalname || typeof originalname !== 'string') throw new Error('Invalid file name.');
  if (size && size > MAX_FILE_SIZE_BYTES) {
    throw new Error(
      `File exceeds maximum permitted size of ${MAX_FILE_SIZE_BYTES / (1024 * 1024)}MB.`
    );
  }
  const ext = path.extname(originalname).toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    throw new Error(`File extension '${ext}' is not permitted. Allowed: .jpg, .png, .webp, .pdf`);
  }
  if (mimetype && !ALLOWED_MIME_TYPES.has(mimetype.toLowerCase())) {
    throw new Error(`MIME type '${mimetype}' is not permitted.`);
  }
  if (path.basename(originalname, ext).includes('.') || originalname.includes('\0')) {
    throw new Error('Dangerous or double file extensions detected.');
  }
  return ext;
};

/**
 * @param {{ originalname?: unknown, mimetype?: string, size?: number, buffer?: unknown }} params
 */
export const validateFileUpload = ({ originalname, mimetype, size, buffer }) => {
  const ext = assertAllowedFileMetadata({ originalname, mimetype, size });
  if (!hasValidMagicBytes(ext, buffer)) {
    throw new Error(`File content does not match declared '${ext}' format.`);
  }
  return {
    valid: true,
    safeFilename: `${Date.now()}_${crypto.randomBytes(16).toString('hex')}${ext}`,
    sanitizedExtension: ext,
    mimetype
  };
};
