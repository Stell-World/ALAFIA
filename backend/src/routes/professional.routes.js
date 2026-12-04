import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { createRegistrationRequest, deleteMyApplicationDocument, getMyApplication, getMyProfessionalProfile, getVerifiedProfessional, downloadMyApplicationDocument, professionalDocumentUpload, registrationRequestUpload, saveMyApplication, searchVerifiedProfessionals, submitMyApplication, uploadMyDocument } from '../controllers/professional.controller.js';
import { requireSessionConfig } from '../middlewares/requireSessionConfig.js';
import { requireAuthenticatedUser } from '../middlewares/requireAuthenticatedUser.js';
import { requireRole } from '../middlewares/requireRole.js';

const router = Router();
const applicationUploadLimit = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req) => req.session.userId,
  message: { error: 'Trop de dépôts de dossier. Réessayez plus tard.' }
});
router.use(requireSessionConfig, requireAuthenticatedUser, requireRole('PATIENT', 'PROFESSIONAL'));
router.post('/registration-requests', applicationUploadLimit, registrationRequestUpload, createRegistrationRequest);
router.get('/search', searchVerifiedProfessionals);
router.get('/me', getMyProfessionalProfile);
router.patch('/me', saveMyApplication);
router.get('/me/application', getMyApplication);
router.put('/me/application', saveMyApplication);
router.post('/me/application/submit', submitMyApplication);
router.get('/me/application/documents/:id', downloadMyApplicationDocument);
router.delete('/me/application/documents/:id', deleteMyApplicationDocument);
router.post('/me/application/documents/:type', applicationUploadLimit, professionalDocumentUpload.single('file'), uploadMyDocument);
router.get('/:id', getVerifiedProfessional);
export default router;
