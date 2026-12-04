import { Router } from 'express';
import { requireSessionConfig } from '../middlewares/requireSessionConfig.js';
import { requireAuthenticatedUser } from '../middlewares/requireAuthenticatedUser.js';
import { getNotificationPreferences, updateNotificationPreferences } from '../controllers/notifications.controller.js';

const router = Router();
router.use(requireSessionConfig, requireAuthenticatedUser);
router.get('/', getNotificationPreferences);
router.patch('/', updateNotificationPreferences);

export default router;
