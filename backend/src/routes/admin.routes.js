import { Router } from 'express';
import { actOnVerification, downloadApplicationDocument, listVerificationRequests, reviewApplication } from '../controllers/professional.controller.js';
import { requireSessionConfig } from '../middlewares/requireSessionConfig.js';
import { requireAuthenticatedUser } from '../middlewares/requireAuthenticatedUser.js';
import { requireRole } from '../middlewares/requireRole.js';

const router = Router();
router.use(requireSessionConfig, requireAuthenticatedUser, requireRole('ADMIN'));
router.get('/professional-verifications', listVerificationRequests);
router.post('/professional-verifications/:id/:action', actOnVerification);
router.get('/professional-applications', listVerificationRequests);
router.post('/professional-applications/:id/review', reviewApplication);
router.get('/professional-documents/:id', downloadApplicationDocument);
export default router;
