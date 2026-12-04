import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { createPatientDocument, deletePatientDocument, downloadPatientDocument, listPatientDocuments, patientDocumentUpload } from '../controllers/patientDocument.controller.js';
import { requireAuthenticatedUser } from '../middlewares/requireAuthenticatedUser.js';
import { requireRole } from '../middlewares/requireRole.js';
import { requireSessionConfig } from '../middlewares/requireSessionConfig.js';

const router = Router();
const uploadLimit = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req) => req.session.userId,
  message: { error: 'Trop de dépôts de documents. Réessayez plus tard.' }
});
router.use(requireSessionConfig, requireAuthenticatedUser, requireRole('PATIENT'));
router.get('/', listPatientDocuments);
router.post('/', uploadLimit, patientDocumentUpload.single('file'), createPatientDocument);
router.get('/:id', downloadPatientDocument);
router.delete('/:id', deletePatientDocument);
export default router;
