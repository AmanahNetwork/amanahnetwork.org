import path from 'path';
import crypto from 'crypto';

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf'
]);

const ALLOWED_EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.pdf'
]);

const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024; // 5 MB

const hasValidMagicBytes = (ext, buffer) => {
  if (!buffer || !Buffer.isBuffer(buffer) || buffer.length < 4) return true;

  if (ext === '.jpg' || ext === '.jpeg') {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (ext === '.png') {
    return (
      buffer.length >= 8 &&
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47 &&
      buffer[4] === 0x0d &&
      buffer[5] === 0x0a &&
      buffer[6] === 0x1a &&
      buffer[7] === 0x0a
    );
  }
  if (ext === '.webp') {
    return (
      buffer.length >= 12 &&
      buffer.toString('ascii', 0, 4) === 'RIFF' &&
      buffer.toString('ascii', 8, 12) === 'WEBP'
    );
  }
  if (ext === '.pdf') {
    return buffer.toString('ascii', 0, 5) === '%PDF-';
  }
  return false;
};

export const validateFileUpload = ({ originalname, mimetype, size, buffer }) => {
  if (!originalname || typeof originalname !== 'string') {
    throw new Error('Invalid file name.');
  }

  if (size && size > MAX_FILE_SIZE_BYTES) {
    throw new Error(`File exceeds maximum permitted size of ${MAX_FILE_SIZE_BYTES / (1024 * 1024)}MB.`);
  }

  const ext = path.extname(originalname).toLowerCase();
  if (!ALLOWED_EXTENSIONS.has(ext)) {
    throw new Error(`File extension '${ext}' is not permitted. Allowed: .jpg, .png, .webp, .pdf`);
  }

  if (mimetype && !ALLOWED_MIME_TYPES.has(mimetype.toLowerCase())) {
    throw new Error(`MIME type '${mimetype}' is not permitted.`);
  }

  const baseNameWithoutExt = path.basename(originalname, ext);
  if (baseNameWithoutExt.includes('.') || originalname.includes('\0')) {
    throw new Error('Dangerous or double file extensions detected.');
  }

  if (!hasValidMagicBytes(ext, buffer)) {
    throw new Error(`File content does not match declared '${ext}' format.`);
  }

  const secureFilename = `${Date.now()}_${crypto.randomBytes(16).toString('hex')}${ext}`;

  return {
    valid: true,
    safeFilename: secureFilename,
    sanitizedExtension: ext,
    mimetype
  };
};