import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { deleteAccount, exportAccountData } from '../controllers/privacy.controller.js';
import {
  register,
  login,
  logout,
  me,
  forgotPassword,
  resetPassword,
  verifyContact
} from '../controllers/auth.controller.js';
import { requireSessionConfig } from '../middlewares/requireSessionConfig.js';
import { requireAuthenticatedUser } from '../middlewares/requireAuthenticatedUser.js';

const router = Router();
const loginLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { error: 'Trop de tentatives. Réessayez dans quelques minutes.' }
});
const privacyLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 3,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req) => req.session.userId,
  message: { error: 'Trop de demandes de données. Réessayez plus tard.' }
});

router.use(requireSessionConfig);
router.post('/register', loginLimit, register);
router.post('/login', loginLimit, login);
router.post('/forgot-password', loginLimit, forgotPassword);
router.post('/reset-password', loginLimit, resetPassword);
router.post('/verify-contact', loginLimit, requireAuthenticatedUser, verifyContact);
router.get('/export', requireAuthenticatedUser, privacyLimit, exportAccountData);
router.delete('/account', requireAuthenticatedUser, privacyLimit, deleteAccount);
router.post('/logout', logout);
router.get('/me', me);

export default router;
