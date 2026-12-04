import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { importLocalPatientData } from '../controllers/localDataImport.controller.js';
import { requireSessionConfig } from '../middlewares/requireSessionConfig.js';
import { requireAuthenticatedUser } from '../middlewares/requireAuthenticatedUser.js';
import { requireRole } from '../middlewares/requireRole.js';

const router = Router();
router.use(requireSessionConfig, requireAuthenticatedUser, requireRole('PATIENT'));
router.post('/', rateLimit({ windowMs: 60 * 60 * 1000, limit: 100, standardHeaders: 'draft-8', legacyHeaders: false }), importLocalPatientData);
export default router;
