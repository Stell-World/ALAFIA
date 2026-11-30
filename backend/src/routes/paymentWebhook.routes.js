import { Router } from 'express';
import { handleSandboxWebhook } from '../controllers/subscription.controller.js';

const router = Router();
router.post('/:provider', handleSandboxWebhook);

export default router;
