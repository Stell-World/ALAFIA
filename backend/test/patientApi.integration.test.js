import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes, randomInt, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const TEST_DATABASE_URL = process.env.ALAFIA_TEST_DATABASE_URL;
const databaseName = TEST_DATABASE_URL ? new URL(TEST_DATABASE_URL).pathname.replace(/^\//, '') : '';

test('PostgreSQL API: auth, data isolation, payments, professional review and reminders', {
  skip: !TEST_DATABASE_URL
}, async () => {
  assert.equal(databaseName, 'alafia_test', 'ALAFIA_TEST_DATABASE_URL must point to the dedicated alafia_test database.');

  process.env.DATABASE_URL = TEST_DATABASE_URL;
  process.env.SESSION_SECRET = 'alafia-integration-test-secret-32-characters-minimum';
  process.env.FRONTEND_ORIGIN = 'http://localhost:5173';
  process.env.PAYMENT_SANDBOX_WEBHOOK_SECRET = 'alafia-payment-integration-secret';
  process.env.NODE_ENV = 'test';
  process.env.DOCUMENT_ENCRYPTION_KEY = 'ab'.repeat(32);
  const documentsDirectory = await mkdtemp(join(tmpdir(), 'alafia-document-integration-'));
  process.env.PRIVATE_DOCUMENTS_DIR = documentsDirectory;

  const [{ default: app }, { getPool, closePool }] = await Promise.all([
    import('../src/app.js'),
    import('../src/config/database.js')
  ]);
  const { processDueReminders } = await import('../src/services/reminderWorker.js');
  const { processPrivateDocumentCleanup } = await import('../src/services/privateDocumentCleanup.js');
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });

  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const createdUserIds = [];
  const professionalDocumentPaths = [];
  const request = async (path, { cookie, ...options } = {}) => {
    const headers = new Headers(options.headers || {});
    headers.set('Origin', process.env.FRONTEND_ORIGIN);
    if (options.body instanceof FormData) {
      // Let fetch set the multipart boundary for file upload fixtures.
    } else if (options.body && typeof options.body !== 'string') {
      headers.set('Content-Type', 'application/json');
      options.body = JSON.stringify(options.body);
    }
    if (cookie) headers.set('Cookie', cookie);
    const response = await fetch(`${baseUrl}${path}`, { ...options, headers });
    const contentType = response.headers.get('content-type') || '';
    const body = contentType.includes('application/json') ? await response.json() : null;
    const setCookie = response.headers.get('set-cookie');
    return {
      response,
      body,
      cookie: setCookie?.split(';', 1)[0]
    };
  };
  const sendSignedWebhook = (payload, eventId) => {
    const body = JSON.stringify({ eventId, ...payload });
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = createHmac('sha256', process.env.PAYMENT_SANDBOX_WEBHOOK_SECRET)
      .update(`${timestamp}.`).update(body).digest('hex');
    return request('/api/webhooks/payments/sandbox', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Alafia-Timestamp': timestamp,
        'X-Alafia-Signature': signature
      },
      body
    });
  };

  try {
    const suffix = randomUUID();
    const register = async (label, role) => {
      const result = await request('/api/auth/register', {
        method: 'POST',
        body: {
          role,
          firstName: label,
          lastName: 'Integration',
          email: `${label.toLowerCase()}-${suffix}@example.test`,
          phone: `+22177${randomInt(10_000_000, 99_999_999)}`,
          password: 'IntegrationTest#2026!'
        }
      });
      assert.equal(result.response.status, 201, JSON.stringify(result.body));
      assert.equal(result.body.role, 'PATIENT', 'Public registration must never grant a privileged role.');
      assert.ok(result.cookie, 'Registration should establish a persistent session cookie.');
      createdUserIds.push(result.body.userId);
      return { cookie: result.cookie, userId: result.body.userId, email: `${label.toLowerCase()}-${suffix}@example.test` };
    };

    const patientA = await register('PatientA', 'ADMIN');
    const patientB = await register('PatientB', 'PATIENT');

    const sessionA = await request('/api/auth/me', { cookie: patientA.cookie });
    const sessionB = await request('/api/auth/me', { cookie: patientB.cookie });
    assert.equal(sessionA.response.status, 200);
    assert.equal(sessionA.body.user.id, patientA.userId);
    assert.equal(sessionB.response.status, 200);
    assert.equal(sessionB.body.user.id, patientB.userId);

    const verifyContactLocally = async (account, channel) => {
      const oldEnvironment = process.env.NODE_ENV;
      const oldInfo = console.info;
      const lines = [];
      process.env.NODE_ENV = 'development';
      console.info = (...parts) => lines.push(parts.join(' '));
      let challenge;
      try {
        challenge = await request('/api/auth/verify-contact', {
          method: 'POST', cookie: account.cookie, body: { channel }
        });
      } finally {
        console.info = oldInfo;
        process.env.NODE_ENV = oldEnvironment;
      }
      assert.equal(challenge.response.status, 202, JSON.stringify(challenge.body));
      const purpose = channel === 'email' ? 'VERIFY_EMAIL' : 'VERIFY_PHONE';
      const code = lines.join('\n').match(new RegExp(`code ${purpose}: (\\d{6})`))?.[1];
      assert.ok(code, `Development mode should emit the ${channel} test code to the local console.`);
      return request('/api/auth/verify-contact', {
        method: 'POST', cookie: account.cookie, body: { channel, code }
      });
    };
    const phoneVerified = await verifyContactLocally(patientB, 'phone');
    assert.equal(phoneVerified.response.status, 200, JSON.stringify(phoneVerified.body));
    assert.equal(phoneVerified.body.verified, true);
    const verifiedPatient = await request('/api/auth/me', { cookie: patientB.cookie });
    assert.equal(verifiedPatient.body.user.emailVerified, false);
    assert.equal(verifiedPatient.body.user.phoneVerified, true);

    const created = await request('/api/patients/me/measurements', {
      method: 'POST',
      cookie: patientA.cookie,
      body: { type: 'weight', value: 63.5, unit: 'kg', measuredAt: '2026-11-21T10:00:00Z', note: 'test fictif' }
    });
    assert.equal(created.response.status, 201, JSON.stringify(created.body));
    const measurementId = created.body.measurement.id;

    const listA = await request('/api/patients/me/measurements', { cookie: patientA.cookie });
    const listB = await request('/api/patients/me/measurements', { cookie: patientB.cookie });
    assert.equal(listA.response.status, 200);
    assert.deepEqual(listA.body.measurements.map((item) => item.id), [measurementId]);
    assert.equal(listB.response.status, 200);
    assert.deepEqual(listB.body.measurements, []);

    const patchOther = await request(`/api/patients/me/measurements/${measurementId}`, {
      method: 'PATCH', cookie: patientB.cookie, body: { value: 999 }
    });
    assert.equal(patchOther.response.status, 404);
    const deleteOther = await request(`/api/patients/me/measurements/${measurementId}`, {
      method: 'DELETE', cookie: patientB.cookie
    });
    assert.equal(deleteOther.response.status, 404);

    const afterAttempt = await request('/api/patients/me/measurements', { cookie: patientA.cookie });
    assert.equal(afterAttempt.body.measurements[0].value, 63.5);

    const importPayload = {
      schemaVersion: 1,
      importId: randomUUID(),
      measurements: [{ id: 'legacy-measurement-1', type: 'height', value: 167, unit: 'cm', measuredAt: '2026-11-20T08:00:00Z' }]
    };
    const imported = await request('/api/patients/me/import', {
      method: 'POST', cookie: patientA.cookie, body: importPayload
    });
    assert.equal(imported.response.status, 201, JSON.stringify(imported.body));
    assert.equal(imported.body.summary.created.measurements, 1);
    const repeatedImport = await request('/api/patients/me/import', {
      method: 'POST', cookie: patientA.cookie, body: importPayload
    });
    assert.equal(repeatedImport.response.status, 200);
    assert.equal(repeatedImport.body.alreadyImported, true);
    const reusedImportId = await request('/api/patients/me/import', {
      method: 'POST', cookie: patientA.cookie,
      body: { ...importPayload, measurements: [{ ...importPayload.measurements[0], value: 168 }] }
    });
    assert.equal(reusedImportId.response.status, 409);
    const afterImport = await request('/api/patients/me/measurements', { cookie: patientA.cookie });
    assert.equal(afterImport.body.measurements.length, 2);

    const healthWithoutConsent = await request('/api/patients/me/health-profile', {
      method: 'PATCH', cookie: patientA.cookie, body: { allergies: ['pollen'] }
    });
    assert.equal(healthWithoutConsent.response.status, 400);
    const healthWithConsent = await request('/api/patients/me/health-profile', {
      method: 'PATCH', cookie: patientA.cookie,
      body: { healthDataConsent: true, allergies: ['pollen'], preferredLanguage: 'fr' }
    });
    assert.equal(healthWithConsent.response.status, 200, JSON.stringify(healthWithConsent.body));
    assert.deepEqual(healthWithConsent.body.healthProfile.allergies, ['pollen']);
    const revokedHealthConsent = await request('/api/patients/me/health-profile', {
      method: 'PATCH', cookie: patientA.cookie,
      body: { healthDataConsent: false, allergies: [], medicalHistory: [] }
    });
    assert.equal(revokedHealthConsent.response.status, 200);
    assert.deepEqual(revokedHealthConsent.body.healthProfile.allergies, []);

    const pregnancy = await request('/api/patients/me/pregnancy', {
      method: 'PUT', cookie: patientA.cookie,
      body: { discoveryDate: '2026-02-01', lastConsultationDate: '2026-10-10', followUpNotes: 'Données fictives de test' }
    });
    assert.equal(pregnancy.response.status, 200, JSON.stringify(pregnancy.body));
    assert.equal(String(pregnancy.body.pregnancy.discoveryDate).slice(0, 10), '2026-02-01');
    assert.equal((await request('/api/patients/me/pregnancy', { cookie: patientB.cookie })).body.pregnancy, null);

    const appointment = await request('/api/patients/me/appointments', {
      method: 'POST', cookie: patientA.cookie,
      body: { startsAt: new Date(Date.now() + 86_400_000).toISOString(), timezone: 'Africa/Dakar', reason: 'Consultation fictive', reminderChannels: ['platform'] }
    });
    assert.equal(appointment.response.status, 201, JSON.stringify(appointment.body));
    const appointmentId = appointment.body.appointment.id;
    const foreignAppointmentEdit = await request(`/api/patients/me/appointments/${appointmentId}`, {
      method: 'PATCH', cookie: patientB.cookie, body: { reason: 'Modification interdite' }
    });
    assert.equal(foreignAppointmentEdit.response.status, 404);

    const savedEmergencyChat = await request('/api/chat', {
      method: 'POST', cookie: patientA.cookie,
      body: { messages: [{ role: 'user', content: 'J’ai une forte oppression dans la poitrine' }], saveConversation: true }
    });
    assert.equal(savedEmergencyChat.response.status, 200, JSON.stringify(savedEmergencyChat.body));
    assert.ok(savedEmergencyChat.body.conversationId);
    const foreignConversation = await request(`/api/conversations/${savedEmergencyChat.body.conversationId}`, { cookie: patientB.cookie });
    assert.equal(foreignConversation.response.status, 404);
    const privateConversation = await request(`/api/conversations/${savedEmergencyChat.body.conversationId}`, { cookie: patientA.cookie });
    assert.equal(privateConversation.response.status, 200);
    assert.equal(privateConversation.body.conversation.messages.length, 2);
    const removedConversation = await request(`/api/conversations/${savedEmergencyChat.body.conversationId}`, {
      method: 'DELETE', cookie: patientA.cookie
    });
    assert.equal(removedConversation.response.status, 204);

    const reportForm = new FormData();
    reportForm.set('type', 'MEDICAL_REPORT');
    reportForm.set('consent', 'true');
    reportForm.set('file', new Blob(['%PDF-1.4\nSynthetic test document\n%%EOF'], { type: 'application/pdf' }), 'synthetic.pdf');
    const uploadedDocument = await request('/api/patients/me/documents', {
      method: 'POST', cookie: patientA.cookie, body: reportForm
    });
    assert.equal(uploadedDocument.response.status, 201, JSON.stringify(uploadedDocument.body));
    const patientDocumentId = uploadedDocument.body.document.id;
    const documentStorage = await getPool().query('SELECT storage_key, scan_status FROM patient_documents WHERE id = $1', [patientDocumentId]);
    assert.equal(documentStorage.rows[0].scan_status, 'NOT_SCANNED');
    const encryptedDocumentPath = join(documentsDirectory, `${documentStorage.rows[0].storage_key}.enc`);
    const encryptedDocument = await readFile(encryptedDocumentPath);
    assert.equal(encryptedDocument.subarray(0, 7).toString(), 'ALAFIA1');
    const foreignDocument = await request(`/api/patients/me/documents/${patientDocumentId}`, { cookie: patientB.cookie });
    assert.equal(foreignDocument.response.status, 404);
    const ownDocument = await request(`/api/patients/me/documents/${patientDocumentId}`, { cookie: patientA.cookie });
    assert.equal(ownDocument.response.status, 200);
    assert.equal(Buffer.from(await ownDocument.response.arrayBuffer()).toString(), '%PDF-1.4\nSynthetic test document\n%%EOF');

    const idempotencyKey = `checkout-${suffix}`;
    const freeSubscription = await request('/api/subscriptions/me', { cookie: patientB.cookie });
    assert.equal(freeSubscription.body.subscription.status, 'FREE');
    const checkout = await request('/api/subscriptions/checkout', {
      method: 'POST', cookie: patientA.cookie,
      headers: { 'Idempotency-Key': idempotencyKey },
      body: { planId: 'standard', paymentMethod: 'bank_card' }
    });
    assert.equal(checkout.response.status, 201, JSON.stringify(checkout.body));
    assert.equal(checkout.body.payment.amount, 15000);
    assert.equal(checkout.body.payment.status, 'PENDING');
    const paymentId = checkout.body.payment.id;

    const retry = await request('/api/subscriptions/checkout', {
      method: 'POST', cookie: patientA.cookie,
      headers: { 'Idempotency-Key': idempotencyKey },
      body: { planId: 'standard', paymentMethod: 'bank_card' }
    });
    assert.equal(retry.response.status, 200);
    assert.equal(retry.body.payment.id, paymentId);

    const conflict = await request('/api/subscriptions/checkout', {
      method: 'POST', cookie: patientA.cookie,
      headers: { 'Idempotency-Key': idempotencyKey },
      body: { planId: 'standard', paymentMethod: 'mobile_money', phoneNumber: '+221770000001' }
    });
    assert.equal(conflict.response.status, 409);

    const hiddenPayment = await request(`/api/subscriptions/payments/${paymentId}`, { cookie: patientB.cookie });
    assert.equal(hiddenPayment.response.status, 404);

    const mobileCheckout = await request('/api/subscriptions/checkout', {
      method: 'POST', cookie: patientB.cookie,
      headers: { 'Idempotency-Key': `mobile-${suffix}` },
      body: { planId: 'standard', paymentMethod: 'mobile_money', phoneNumber: '+221770000001' }
    });
    assert.equal(mobileCheckout.response.status, 201, JSON.stringify(mobileCheckout.body));
    assert.equal(mobileCheckout.body.payment.paymentMethod, 'mobile_money');
    assert.equal(mobileCheckout.body.payment.status, 'PENDING');
    const cancelPending = await request('/api/subscriptions/cancel', { method: 'POST', cookie: patientB.cookie });
    assert.equal(cancelPending.response.status, 200);
    assert.equal(cancelPending.body.effective, 'immediately');
    const cancelledMobilePayment = await request(`/api/subscriptions/payments/${mobileCheckout.body.payment.id}`, { cookie: patientB.cookie });
    assert.equal(cancelledMobilePayment.body.payment.status, 'CANCELLED');
    const expiredFixture = await getPool().query(
      `INSERT INTO subscriptions (user_id, plan_id, plan_name, amount_xof, currency, status, started_at, expires_at)
       VALUES ($1, 'standard', 'Standard', 15000, 'XOF', 'ACTIVE', NOW() - INTERVAL '40 days', NOW() - INTERVAL '10 days')
       RETURNING id`,
      [patientB.userId]
    );
    const expiredSubscription = await request('/api/subscriptions/me', { cookie: patientB.cookie });
    assert.equal(expiredSubscription.body.subscription.status, 'EXPIRED');
    const expiredDatabaseStatus = await getPool().query('SELECT status FROM subscriptions WHERE id = $1', [expiredFixture.rows[0].id]);
    assert.equal(expiredDatabaseStatus.rows[0].status, 'EXPIRED');

    const invalidSignature = await request('/api/webhooks/payments/sandbox', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Alafia-Timestamp': String(Math.floor(Date.now() / 1000)), 'X-Alafia-Signature': '0'.repeat(64) },
      body: JSON.stringify({ eventId: `invalid-${suffix}`, paymentId, status: 'paid', amount: 15000, currency: 'XOF' })
    });
    assert.equal(invalidSignature.response.status, 401);

    const paidPayload = { paymentId, status: 'paid', amount: 15000, currency: 'XOF' };
    const paid = await sendSignedWebhook(paidPayload, `paid-${suffix}`);
    assert.equal(paid.response.status, 202, JSON.stringify(paid.body));
    const duplicatePaid = await sendSignedWebhook(paidPayload, `paid-${suffix}`);
    assert.equal(duplicatePaid.response.status, 200);
    assert.equal(duplicatePaid.body.duplicate, true);

    const active = await request('/api/subscriptions/me', { cookie: patientA.cookie });
    assert.equal(active.body.subscription.status, 'ACTIVE');
    const paidPayment = await request(`/api/subscriptions/payments/${paymentId}`, { cookie: patientA.cookie });
    assert.equal(paidPayment.body.payment.status, 'PAID');
    const cancelActive = await request('/api/subscriptions/cancel', { method: 'POST', cookie: patientA.cookie });
    assert.equal(cancelActive.response.status, 200);
    assert.equal(cancelActive.body.effective, 'at_period_end');
    assert.equal((await request('/api/subscriptions/me', { cookie: patientA.cookie })).body.subscription.cancelAtPeriodEnd, true);

    const refund = await sendSignedWebhook({ ...paidPayload, status: 'refunded' }, `refund-${suffix}`);
    assert.equal(refund.response.status, 202);
    const cancelled = await request('/api/subscriptions/me', { cookie: patientA.cookie });
    assert.equal(cancelled.body.subscription.status, 'CANCELLED');

    // Professional verification is exercised with metadata-only documents in this isolated test DB.
    // File storage and antivirus scanning remain a separate staging/vendor validation.
    await getPool().query(
      'UPDATE users SET email_verified_at = NOW(), phone_verified_at = NOW() WHERE id = $1',
      [patientA.userId]
    );
    const savedApplication = await request('/api/professionals/me/application', {
      method: 'PUT', cookie: patientA.cookie,
      body: { profession: 'Médecin', specialty: 'Médecine générale', city: 'Dakar', country: 'Sénégal' }
    });
    assert.equal(savedApplication.response.status, 200, JSON.stringify(savedApplication.body));
    const applicationId = savedApplication.body.application.id;
    const incompleteSubmission = await request('/api/professionals/me/application/submit', {
      method: 'POST', cookie: patientA.cookie
    });
    assert.equal(incompleteSubmission.response.status, 409);
    for (const documentType of ['IDENTITY', 'LICENSE']) {
      const uploadForm = new FormData();
      uploadForm.set('file', new Blob(['%PDF-1.4\nSynthetic professional test document\n%%EOF'], { type: 'application/pdf' }), `${documentType.toLowerCase()}.pdf`);
      let missingConsentUpload = null;
      if (documentType === 'IDENTITY') {
        const missingConsentForm = new FormData();
        missingConsentForm.set('file', new Blob(['%PDF-1.4\nSynthetic professional test document\n%%EOF'], { type: 'application/pdf' }), 'identity.pdf');
        missingConsentUpload = await request(`/api/professionals/me/application/documents/${documentType.toLowerCase()}`, {
          method: 'POST', cookie: patientA.cookie, body: missingConsentForm
        });
      }
      if (missingConsentUpload) assert.equal(missingConsentUpload.response.status, 400);
      uploadForm.set('consent', 'true');
      const uploaded = await request(`/api/professionals/me/application/documents/${documentType.toLowerCase()}`, {
        method: 'POST', cookie: patientA.cookie, body: uploadForm
      });
      assert.equal(uploaded.response.status, 201, JSON.stringify(uploaded.body));
      assert.equal(uploaded.body.document.type, documentType);
      const stored = await getPool().query('SELECT storage_key, scan_status FROM professional_documents WHERE id = $1', [uploaded.body.document.id]);
      assert.equal(stored.rows[0].scan_status, 'NOT_SCANNED');
      const encryptedPath = join(documentsDirectory, `${stored.rows[0].storage_key}.enc`);
      professionalDocumentPaths.push(encryptedPath);
      assert.equal((await readFile(encryptedPath)).subarray(0, 7).toString(), 'ALAFIA1');
      const inaccessibleDoc = await request(`/api/professionals/me/application/documents/${uploaded.body.document.id}`, { cookie: patientB.cookie });
      assert.equal(inaccessibleDoc.response.status, 404);
      if (documentType === 'IDENTITY') {
        const ownDoc = await request(`/api/professionals/me/application/documents/${uploaded.body.document.id}`, { cookie: patientA.cookie });
        assert.equal(ownDoc.response.status, 200);
        assert.equal(Buffer.from(await ownDoc.response.arrayBuffer()).toString(), '%PDF-1.4\nSynthetic professional test document\n%%EOF');
      }
    }
    const submittedApplication = await request('/api/professionals/me/application/submit', {
      method: 'POST', cookie: patientA.cookie
    });
    assert.equal(submittedApplication.response.status, 200, JSON.stringify(submittedApplication.body));
    assert.equal(submittedApplication.body.application.status, 'PENDING_VERIFICATION');
    const hiddenApplication = await request('/api/professionals/search', { cookie: patientB.cookie });
    assert.equal(hiddenApplication.response.status, 200);
    assert.equal(hiddenApplication.body.professionals.some((item) => item.id === patientA.userId), false);
    const deniedAdminAccess = await request('/api/admin/professional-verifications', { cookie: patientB.cookie });
    assert.equal(deniedAdminAccess.response.status, 403);

    const admin = await register('IntegrationAdmin', 'ADMIN');
    await getPool().query("UPDATE users SET role = 'ADMIN' WHERE id = $1", [admin.userId]);
    const pendingApplications = await request('/api/admin/professional-verifications?status=pending', { cookie: admin.cookie });
    assert.equal(pendingApplications.response.status, 200, JSON.stringify(pendingApplications.body));
    assert.ok(pendingApplications.body.requests.some((item) => item.id === applicationId));
    const verified = await request(`/api/admin/professional-verifications/${applicationId}/verify`, {
      method: 'POST', cookie: admin.cookie, body: { note: 'Vérification de démonstration' }
    });
    assert.equal(verified.response.status, 200, JSON.stringify(verified.body));
    assert.equal(verified.body.status, 'VERIFIED');
    const professionalHistory = await request('/api/professionals/me', { cookie: patientA.cookie });
    assert.equal(professionalHistory.response.status, 200, JSON.stringify(professionalHistory.body));
    const reviewEvent = professionalHistory.body.request.history.find((event) => event.action === 'VERIFIED');
    assert.ok(reviewEvent);
    assert.equal(reviewEvent.note, 'Vérification de démonstration');
    assert.ok(reviewEvent.createdAt);
    const verificationNotice = await getPool().query(
      `SELECT message, status FROM notifications
       WHERE user_id = $1 AND channel = 'platform' AND reminder_id IS NULL ORDER BY created_at DESC LIMIT 1`,
      [patientA.userId]
    );
    assert.equal(verificationNotice.rows[0]?.status, 'SENT');
    assert.equal(verificationNotice.rows[0]?.message, 'Votre dossier professionnel a été mis à jour.');
    const visibleProfessional = await request('/api/professionals/search?city=Dakar', { cookie: patientB.cookie });
    const publicProfile = visibleProfessional.body.professionals.find((item) => item.id === patientA.userId);
    assert.ok(publicProfile);
    assert.equal(Object.hasOwn(publicProfile, 'email'), false);
    assert.equal(Object.hasOwn(publicProfile, 'phone'), false);

    const rollbackKeys = await getPool().query(
      'SELECT storage_key FROM professional_documents WHERE application_id = $1 ORDER BY document_type',
      [applicationId]
    );
    await getPool().query(`
      CREATE OR REPLACE FUNCTION integration_reject_professional_document_insert()
      RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'forced integration failure'; END;
      $$
    `);
    try {
      await getPool().query(`
        CREATE TRIGGER integration_reject_professional_document_insert
        BEFORE INSERT ON professional_documents
        FOR EACH ROW EXECUTE FUNCTION integration_reject_professional_document_insert()
      `);
      const replacementForm = new FormData();
      replacementForm.set('profile', JSON.stringify({ profession: 'Médecin', specialty: 'Médecine générale', city: 'Dakar', country: 'Sénégal' }));
      replacementForm.set('consent', 'true');
      replacementForm.set('identityDocuments', new Blob(['%PDF-1.4\nReplacement identity\n%%EOF'], { type: 'application/pdf' }), 'replacement-identity.pdf');
      replacementForm.set('diplomas', new Blob(['%PDF-1.4\nReplacement diploma\n%%EOF'], { type: 'application/pdf' }), 'replacement-diploma.pdf');
      const failedReplacement = await request('/api/professionals/registration-requests', {
        method: 'POST', cookie: patientA.cookie, body: replacementForm
      });
      assert.equal(failedReplacement.response.status, 500);

      const stillPresent = await getPool().query(
        'SELECT storage_key FROM professional_documents WHERE application_id = $1 ORDER BY document_type',
        [applicationId]
      );
      assert.deepEqual(stillPresent.rows.map((row) => row.storage_key), rollbackKeys.rows.map((row) => row.storage_key));
      const queuedOldFiles = await getPool().query(
        'SELECT storage_key FROM private_document_cleanup WHERE storage_key = ANY($1::uuid[])',
        [rollbackKeys.rows.map((row) => row.storage_key)]
      );
      assert.equal(queuedOldFiles.rowCount, 0, 'Rollback must not queue restored professional documents for deletion.');
      for (const path of professionalDocumentPaths) await readFile(path);
    } finally {
      await getPool().query('DROP TRIGGER IF EXISTS integration_reject_professional_document_insert ON professional_documents');
      await getPool().query('DROP FUNCTION IF EXISTS integration_reject_professional_document_insert()');
    }

    const rejectedSmsReminder = await request('/api/patients/me/reminders', {
      method: 'POST', cookie: patientB.cookie,
      body: { type: 'custom', label: 'Rappel fictif', scheduledAt: new Date(Date.now() + 60_000).toISOString(), timezone: 'Africa/Dakar', channels: ['sms'] }
    });
    assert.equal(rejectedSmsReminder.response.status, 409);
    assert.deepEqual((await request('/api/patients/me/reminders', { cookie: patientA.cookie })).body.reminders, []);
    const reminder = await request('/api/patients/me/reminders', {
      method: 'POST', cookie: patientB.cookie,
      body: { type: 'custom', label: 'Rappel fictif', scheduledAt: new Date(Date.now() + 60_000).toISOString(), timezone: 'Africa/Dakar', channels: ['platform'] }
    });
    assert.equal(reminder.response.status, 201, JSON.stringify(reminder.body));
    assert.equal(reminder.body.deliveryMode, 'DEMONSTRATION');
    const savedPreferences = await request('/api/patients/me/notification-preferences', {
      method: 'PATCH', cookie: patientB.cookie,
      body: { smsConsent: true, smsEnabled: true, whatsappConsent: true, whatsappEnabled: true }
    });
    assert.equal(savedPreferences.response.status, 200, JSON.stringify(savedPreferences.body));
    assert.equal(savedPreferences.body.preferences.smsConsent, true);
    assert.equal(savedPreferences.body.preferences.whatsappConsent, true);
    const simulatedChannelsReminder = await request('/api/patients/me/reminders', {
      method: 'POST', cookie: patientB.cookie,
      body: { type: 'custom', label: 'Rappel multicanal fictif', scheduledAt: new Date(Date.now() + 60_000).toISOString(), timezone: 'Africa/Dakar', channels: ['sms', 'whatsapp'] }
    });
    assert.equal(simulatedChannelsReminder.response.status, 201, JSON.stringify(simulatedChannelsReminder.body));
    await getPool().query(
      "UPDATE patient_reminders SET scheduled_at = NOW() - INTERVAL '1 minute' WHERE id = ANY($1::uuid[])",
      [[reminder.body.reminder.id, simulatedChannelsReminder.body.reminder.id]]
    );
    await processDueReminders();
    const deliveredReminder = await getPool().query(
      `SELECT r.status AS reminder_status, n.id AS notification_id, n.status AS notification_status, count(*) OVER()::int AS notification_count
       FROM patient_reminders r JOIN notifications n ON n.reminder_id = r.id
       WHERE r.id = $1`,
      [reminder.body.reminder.id]
    );
    assert.equal(deliveredReminder.rows[0]?.reminder_status, 'SENT');
    assert.equal(deliveredReminder.rows[0]?.notification_status, 'SENT');
    assert.equal(deliveredReminder.rows[0]?.notification_count, 1);
    const simulatedDeliveries = await getPool().query(
      `SELECT channel, status, message FROM notifications WHERE reminder_id = $1 ORDER BY channel`,
      [simulatedChannelsReminder.body.reminder.id]
    );
    assert.deepEqual(simulatedDeliveries.rows.map((row) => [row.channel, row.status]), [
      ['sms', 'SIMULATED'], ['whatsapp', 'SIMULATED']
    ]);
    assert.ok(simulatedDeliveries.rows.every((row) => !row.message.includes('fictif')));
    const foreignNotificationRead = await request(`/api/notifications/${deliveredReminder.rows[0].notification_id}/read`, {
      method: 'POST', cookie: patientA.cookie
    });
    assert.equal(foreignNotificationRead.response.status, 404);
    const ownNotificationRead = await request(`/api/notifications/${deliveredReminder.rows[0].notification_id}/read`, {
      method: 'POST', cookie: patientB.cookie
    });
    assert.equal(ownNotificationRead.response.status, 200, JSON.stringify(ownNotificationRead.body));
    const readNotification = await getPool().query('SELECT status, read_at FROM notifications WHERE id = $1', [deliveredReminder.rows[0].notification_id]);
    assert.equal(readNotification.rows[0]?.status, 'READ');
    assert.ok(readNotification.rows[0]?.read_at);
    await processDueReminders();
    const repeatedReminderCount = await getPool().query(
      'SELECT count(*)::int AS count FROM notifications WHERE reminder_id = $1',
      [reminder.body.reminder.id]
    );
    assert.equal(repeatedReminderCount.rows[0].count, 1);
    const repeatedChannelCount = await getPool().query(
      'SELECT count(*)::int AS count FROM notifications WHERE reminder_id = $1',
      [simulatedChannelsReminder.body.reminder.id]
    );
    assert.equal(repeatedChannelCount.rows[0].count, 2);

    const logout = await request('/api/auth/logout', { method: 'POST', cookie: patientA.cookie });
    assert.equal(logout.response.status, 204);
    const revoked = await request('/api/auth/me', { cookie: patientA.cookie });
    assert.equal(revoked.response.status, 401);

    const login = await request('/api/auth/login', {
      method: 'POST',
      body: { email: patientA.email, password: 'IntegrationTest#2026!' }
    });
    assert.equal(login.response.status, 200);
    assert.ok(login.cookie);
    const resetToken = randomBytes(32).toString('base64url');
    const tokenHash = createHash('sha256').update(resetToken).digest('hex');
    await getPool().query(
      `INSERT INTO auth_tokens (user_id, purpose, token_hash, expires_at)
       VALUES ($1, 'PASSWORD_RESET', $2, NOW() + INTERVAL '15 minutes')`,
      [patientA.userId, tokenHash]
    );
    const reset = await request('/api/auth/reset-password', {
      method: 'POST',
      body: { token: resetToken, password: 'IntegrationReset#2026!' }
    });
    assert.equal(reset.response.status, 204);
    assert.equal((await request('/api/auth/me', { cookie: login.cookie })).response.status, 401);
    assert.equal((await request('/api/auth/me', { cookie: patientB.cookie })).response.status, 200);

    const replayedToken = await request('/api/auth/reset-password', {
      method: 'POST',
      body: { token: resetToken, password: 'AnotherReset#2026!' }
    });
    assert.equal(replayedToken.response.status, 400);
    const oldPasswordLogin = await request('/api/auth/login', {
      method: 'POST',
      body: { email: patientA.email, password: 'IntegrationTest#2026!' }
    });
    assert.equal(oldPasswordLogin.response.status, 401);
    const newPasswordLogin = await request('/api/auth/login', {
      method: 'POST',
      body: { email: patientA.email, password: 'IntegrationReset#2026!' }
    });
    assert.equal(newPasswordLogin.response.status, 200);

    const exported = await request('/api/auth/export', { cookie: newPasswordLogin.cookie });
    assert.equal(exported.response.status, 200, JSON.stringify(exported.body));
    assert.equal(exported.body.data.user.id, patientA.userId);
    assert.equal(exported.body.data.measurements.length, 2);
    assert.equal(exported.body.data.payments.length, 1);

    const deletedAccount = await request('/api/auth/account', {
      method: 'DELETE',
      cookie: newPasswordLogin.cookie,
      body: { password: 'IntegrationReset#2026!' }
    });
    assert.equal(deletedAccount.response.status, 204);
    assert.equal((await request('/api/auth/me', { cookie: newPasswordLogin.cookie })).response.status, 401);
    for (const [table, sql] of [
      ['users', 'SELECT 1 FROM users WHERE id = $1 LIMIT 1'],
      ['patient_measurements', 'SELECT 1 FROM patient_measurements WHERE user_id = $1 LIMIT 1'],
      ['patient_health_profiles', 'SELECT 1 FROM patient_health_profiles WHERE user_id = $1 LIMIT 1'],
      ['pregnancy_records', 'SELECT 1 FROM pregnancy_records WHERE user_id = $1 LIMIT 1'],
      ['patient_appointments', 'SELECT 1 FROM patient_appointments WHERE user_id = $1 LIMIT 1'],
      ['patient_documents', 'SELECT 1 FROM patient_documents WHERE user_id = $1 LIMIT 1'],
      ['professional_applications', 'SELECT 1 FROM professional_applications WHERE user_id = $1 LIMIT 1'],
      ['professional_documents', 'SELECT 1 FROM professional_documents d JOIN professional_applications a ON a.id = d.application_id WHERE a.user_id = $1 LIMIT 1'],
      ['professional_verification_history', 'SELECT 1 FROM professional_verification_history h JOIN professional_applications a ON a.id = h.application_id WHERE a.user_id = $1 LIMIT 1'],
      ['subscriptions', 'SELECT 1 FROM subscriptions WHERE user_id = $1 LIMIT 1'],
      ['subscription_payments', 'SELECT 1 FROM subscription_payments WHERE user_id = $1 LIMIT 1'],
      ['patient_reminders', 'SELECT 1 FROM patient_reminders WHERE user_id = $1 LIMIT 1'],
      ['notifications', 'SELECT 1 FROM notifications WHERE user_id = $1 LIMIT 1'],
      ['conversations', 'SELECT 1 FROM conversations WHERE user_id = $1 LIMIT 1'],
      ['auth_tokens', 'SELECT 1 FROM auth_tokens WHERE user_id = $1 LIMIT 1']
    ]) {
      const remaining = await getPool().query(sql, [patientA.userId]);
      assert.equal(remaining.rowCount, 0, `Account deletion must cascade ${table}.`);
    }
    await assert.rejects(readFile(encryptedDocumentPath), { code: 'ENOENT' }, 'Account deletion should also remove encrypted private files.');
    for (const path of professionalDocumentPaths) {
      await assert.rejects(readFile(path), { code: 'ENOENT' }, 'Account deletion should also remove professional documents.');
    }

    const retryStorageKey = randomUUID();
    const retryPath = join(documentsDirectory, `${retryStorageKey}.enc`);
    await mkdir(retryPath);
    await getPool().query('INSERT INTO private_document_cleanup (storage_key) VALUES ($1)', [retryStorageKey]);
    await processPrivateDocumentCleanup();
    const retainedCleanup = await getPool().query(
      'SELECT 1 FROM private_document_cleanup WHERE storage_key = $1', [retryStorageKey]
    );
    assert.equal(retainedCleanup.rowCount, 1, 'A failed file unlink must remain queued for retry.');

    await rm(retryPath, { recursive: true });
    await writeFile(retryPath, 'synthetic encrypted bytes');
    await processPrivateDocumentCleanup();
    const completedCleanup = await getPool().query(
      'SELECT 1 FROM private_document_cleanup WHERE storage_key = $1', [retryStorageKey]
    );
    assert.equal(completedCleanup.rowCount, 0, 'A successful retry must remove the queue entry.');
    await assert.rejects(readFile(retryPath), { code: 'ENOENT' });
  } finally {
    try {
      if (createdUserIds.length) {
        await getPool().query(`DELETE FROM "session" WHERE sess->>'userId' = ANY($1::text[])`, [createdUserIds]);
        await getPool().query('DELETE FROM users WHERE id = ANY($1::uuid[])', [createdUserIds]);
      }
    } finally {
      await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
      await closePool();
      await rm(documentsDirectory, { recursive: true, force: true });
    }
  }
});
