import { Router } from 'express';
import { requireSessionConfig } from '../middlewares/requireSessionConfig.js';
import { requireAuthenticatedUser } from '../middlewares/requireAuthenticatedUser.js';
import {
  getMySubscription,
  createCheckout,
  getPayment,
  cancelSubscription
} from '../controllers/subscription.controller.js';

const router = Router();
router.use(requireSessionConfig, requireAuthenticatedUser);
router.get('/me', getMySubscription);
router.post('/checkout', createCheckout);
router.get('/payments/:id', getPayment);
router.post('/cancel', cancelSubscription);

export default router;
