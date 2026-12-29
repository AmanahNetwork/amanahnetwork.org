import express from 'express';
import { botProtection } from '../middleware/security.js';
import { authLimiter, otpLimiter } from '../middleware/rateLimiters.js';
import { validateBody } from '../middleware/validate.js';
import {
  loginSchema,
  resetPasswordSchema,
  sendOtpSchema,
  verifyOtpSchema
} from '../config/schemas.js';
import {
  forgotPassword,
  login,
  logout,
  resetPassword,
  sendOtp,
  verifyOtp
} from '../controllers/authController.js';

const router = express.Router();

router.post('/api/auth/login', authLimiter, botProtection, validateBody(loginSchema), login);
router.post('/api/auth/logout', logout);
router.post('/api/auth/send-otp', otpLimiter, botProtection, validateBody(sendOtpSchema), sendOtp);
router.post(
  '/api/auth/verify-otp',
  authLimiter,
  botProtection,
  validateBody(verifyOtpSchema),
  verifyOtp
);
router.post('/api/auth/forgot-password', authLimiter, botProtection, forgotPassword);
router.post(
  '/api/auth/reset-password',
  authLimiter,
  botProtection,
  validateBody(resetPasswordSchema),
  resetPassword
);

export default router;
