import express from 'express';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import healthRoutes, { livenessCheck } from './routes/health.routes.js';
import assistantRoutes from './routes/assistant.routes.js';
import chatRoutes from './routes/chat.routes.js';
import conversationRoutes from './routes/conversation.routes.js';
import patientRoutes from './routes/patient.routes.js';
import medicationRoutes from './routes/medication.routes.js';
import pregnancyRoutes from './routes/pregnancy.routes.js';
import appointmentRoutes from './routes/appointment.routes.js';
import authRoutes from './routes/auth.routes.js';
import healthProfileRoutes from './routes/healthProfile.routes.js';
import subscriptionRoutes from './routes/subscription.routes.js';
import paymentWebhookRoutes from './routes/paymentWebhook.routes.js';
import notificationPreferencesRoutes from './routes/notificationPreferences.routes.js';
import reminderRoutes from './routes/reminder.routes.js';
import notificationRoutes from './routes/notification.routes.js';
import professionalRoutes from './routes/professional.routes.js';
import adminRoutes from './routes/admin.routes.js';
import patientDocumentRoutes from './routes/patientDocument.routes.js';
import localDataImportRoutes from './routes/localDataImport.routes.js';
import { errorHandler } from './middlewares/errorHandler.js';
import { createSessionMiddleware } from './middlewares/session.js';

const app = express();

function errorCodeForStatus(status) {
  return ({ 400: 'VALIDATION_ERROR', 401: 'AUTHENTICATION_REQUIRED', 403: 'FORBIDDEN', 404: 'NOT_FOUND', 409: 'CONFLICT', 413: 'PAYLOAD_TOO_LARGE', 429: 'RATE_LIMITED', 503: 'SERVICE_UNAVAILABLE' })[status] || 'INTERNAL_SERVER_ERROR';
}

app.use((req, res, next) => {
  const originalJson = res.json.bind(res);
  res.json = (body) => {
    if (body && typeof body.error === 'string') {
      body = { ...body, error: { code: errorCodeForStatus(res.statusCode), message: body.error } };
    }
    return originalJson(body);
  };
  next();
});

const allowedOrigins = (process.env.FRONTEND_ORIGIN || 'http://localhost:5173')
  .split(',')
  .map((origin) => origin.trim());

app.use(cors({ origin: allowedOrigins, credentials: true }));
app.use(express.json({
  limit: '50kb',
  verify(req, res, buffer) {
    req.rawBody = Buffer.from(buffer);
  }
}));
app.disable('x-powered-by');

if (process.env.NODE_ENV === 'production') app.set('trust proxy', 1);

app.use((req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; base-uri 'none'");
  if (process.env.NODE_ENV === 'production') res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  const origin = req.get('origin');
  const changesState = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
  const signedWebhook = req.path.startsWith('/api/webhooks/payments/');
  if (changesState && !signedWebhook) {
    if ((origin && !allowedOrigins.includes(origin)) || (!origin && process.env.NODE_ENV === 'production')) {
      return res.status(403).json({ error: 'Origine non autorisée.' });
    }
  }
  next();
});

if (process.env.DATABASE_URL && process.env.SESSION_SECRET?.length >= 32) {
  app.use(createSessionMiddleware());
}

app.use('/api/assistant', rateLimit({
  windowMs: 60 * 1000,
  max: 15,
  message: { error: 'Trop de demandes. Patientez une minute.' }
}));

app.use('/api/health', healthRoutes);
app.get('/health', livenessCheck);
app.use('/api/auth', authRoutes);
app.use('/api/chat', rateLimit({
  windowMs: 60 * 1000,
  max: 15,
  message: { error: 'Trop de demandes. Patientez une minute.' }
}), chatRoutes);
app.use('/api/conversations', conversationRoutes);
app.use('/api/patients/me/measurements', patientRoutes);
app.use('/api/patients/me/health-profile', healthProfileRoutes);
app.use('/api/patients/me/documents', patientDocumentRoutes);
app.use('/api/patients/me/import', localDataImportRoutes);
app.use('/api/patients/me/medications', medicationRoutes);
app.use('/api/patients/me/pregnancy', pregnancyRoutes);
app.use('/api/patients/me/appointments', appointmentRoutes);
app.use('/api/patients/me/notification-preferences', notificationPreferencesRoutes);
app.use('/api/patients/me/reminders', reminderRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/professionals', professionalRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/subscriptions', subscriptionRoutes);
app.use('/api/webhooks/payments', paymentWebhookRoutes);
app.use('/api/assistant', assistantRoutes);

app.use((req, res) => res.status(404).json({ error: 'Route introuvable.' }));

app.use(errorHandler);

export default app;
