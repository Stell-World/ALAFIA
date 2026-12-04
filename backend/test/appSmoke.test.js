import test from 'node:test';
import assert from 'node:assert/strict';

test('API smoke checks: liveness, readiness, CORS, security headers and JSON errors', async (t) => {
  delete process.env.DATABASE_URL;
  delete process.env.SESSION_SECRET;
  process.env.NODE_ENV = 'test';
  process.env.FRONTEND_ORIGIN = 'https://frontend.example.test';

  const { default: app } = await import('../src/app.js');
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  t.after(() => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())));

  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const allowedOrigin = await fetch(`${baseUrl}/health`, { headers: { Origin: process.env.FRONTEND_ORIGIN } });
  assert.equal(allowedOrigin.status, 200);
  assert.equal((await allowedOrigin.json()).status, 'ok');
  assert.equal(allowedOrigin.headers.get('access-control-allow-origin'), process.env.FRONTEND_ORIGIN);
  assert.equal(allowedOrigin.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(allowedOrigin.headers.get('x-frame-options'), 'DENY');
  assert.equal(allowedOrigin.headers.get('cache-control'), 'no-store');

  const readiness = await fetch(`${baseUrl}/api/health`);
  assert.equal(readiness.status, 503);
  assert.deepEqual(await readiness.json(), {
    status: 'unavailable',
    message: 'Service momentanément indisponible.',
    dependencies: { database: 'unavailable' }
  });

  const missingConfig = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { Origin: process.env.FRONTEND_ORIGIN, 'Content-Type': 'application/json' },
    body: JSON.stringify({ firstName: 'Demo' })
  });
  assert.equal(missingConfig.status, 503);
  const configError = await missingConfig.json();
  assert.equal(configError.error.code, 'SERVICE_UNAVAILABLE');
  assert.match(configError.error.message, /Authentification indisponible/);

  const rejectedOrigin = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { Origin: 'https://unexpected.example.test', 'Content-Type': 'application/json' },
    body: '{}'
  });
  assert.equal(rejectedOrigin.status, 403);
  assert.equal((await rejectedOrigin.json()).error.code, 'FORBIDDEN');

  const legacyAssistant = await fetch(`${baseUrl}/api/assistant`, {
    method: 'POST',
    headers: { Origin: process.env.FRONTEND_ORIGIN, 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: 'J’ai une forte oppression dans la poitrine' })
  });
  assert.equal(legacyAssistant.status, 200);
  assert.match((await legacyAssistant.json()).reply, /urgence/i);

  const invalidJson = await fetch(`${baseUrl}/api/auth/register`, {
    method: 'POST',
    headers: { Origin: process.env.FRONTEND_ORIGIN, 'Content-Type': 'application/json' },
    body: '{not-json'
  });
  assert.equal(invalidJson.status, 400);
  const parseError = await invalidJson.json();
  assert.equal(parseError.error.code, 'VALIDATION_ERROR');
  assert.equal(parseError.error.message, 'Requête JSON invalide.');
  assert.equal(JSON.stringify(parseError).includes('stack'), false);

  const missingRoute = await fetch(`${baseUrl}/api/not-a-route`);
  assert.equal(missingRoute.status, 404);
  assert.equal((await missingRoute.json()).error.code, 'NOT_FOUND');
});
