import { getPool } from '../config/database.js';

export function requireRole(...allowedRoles) {
  return async (req, res, next) => {
    if (!req.session?.userId) return res.status(401).json({ error: 'Connexion requise.' });

    try {
      const result = await getPool().query(
        'SELECT role, status FROM users WHERE id = $1',
        [req.session.userId]
      );
      const user = result.rows[0];
      if (!user || user.status !== 'ACTIVE') {
        return res.status(401).json({ error: 'Compte indisponible.' });
      }
      if (!allowedRoles.includes(user.role)) {
        return res.status(403).json({ error: 'Accès réservé à un autre rôle.' });
      }
      req.currentUserRole = user.role;
      return next();
    } catch (error) {
      return next(error);
    }
  };
}
