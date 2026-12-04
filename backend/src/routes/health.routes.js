import { Router } from 'express';
import { getPool } from '../config/database.js';

const router = Router();

export function livenessCheck(req, res) {
  return res.json({ status: 'ok' });
}

export async function healthCheck(req, res) {
  try {
    await getPool().query('SELECT 1');
    return res.json({
      status: 'ok',
      message: 'SANTÉ+ backend fonctionne.',
      dependencies: { database: 'ok' }
    });
  } catch {
    return res.status(503).json({
      status: 'unavailable',
      message: 'Service momentanément indisponible.',
      dependencies: { database: 'unavailable' }
    });
  }
}

router.get('/', healthCheck);

export default router;
