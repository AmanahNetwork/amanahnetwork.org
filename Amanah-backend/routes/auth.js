import express from 'express';
import { botProtection } from '../middleware/security.js';
import { authLimiter, otpLimiter } from '../middleware/rateLimiters.js';
import {
  forgotPassword,
  login,
  logout,
  register,
  resetPassword,
  sendOtp,
  verifyEmailToken,
  verifyOtp
} from '../controllers/authController.js';

const router = express.Router();

router.post('/api/auth/login', authLimiter, botProtection, login);
router.post('/api/auth/logout', logout);
router.post('/api/register', authLimiter, botProtection, register);
router.get('/api/verify/:token', verifyEmailToken);
router.post('/api/auth/send-otp', otpLimiter, botProtection, sendOtp);
router.post('/api/auth/verify-otp', authLimiter, botProtection, verifyOtp);
router.post('/api/auth/forgot-password', authLimiter, botProtection, forgotPassword);
router.post('/api/auth/reset-password', authLimiter, botProtection, resetPassword);

export default router;
