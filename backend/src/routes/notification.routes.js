import { Router } from 'express';
import { requireSessionConfig } from '../middlewares/requireSessionConfig.js';
import { requireAuthenticatedUser } from '../middlewares/requireAuthenticatedUser.js';
import { listNotifications, markNotificationRead } from '../controllers/notifications.controller.js';

const router = Router();
router.use(requireSessionConfig, requireAuthenticatedUser);
router.get('/', listNotifications);
router.post('/:id/read', markNotificationRead);

export default router;
