import { Router } from 'express';
import { requireSessionConfig } from '../middlewares/requireSessionConfig.js';
import { requireAuthenticatedUser } from '../middlewares/requireAuthenticatedUser.js';
import { getHealthProfile, updateHealthProfile } from '../controllers/healthProfile.controller.js';

const router = Router();
router.use(requireSessionConfig, requireAuthenticatedUser);
router.use((req, res, next) => {
  if (req.session.role !== 'PATIENT') return res.status(403).json({ error: 'Accès réservé au profil patient.' });
  next();
});
router.get('/', getHealthProfile);
router.patch('/', updateHealthProfile);

export default router;
