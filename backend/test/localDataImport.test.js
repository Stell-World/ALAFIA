import test from 'node:test';
import assert from 'node:assert/strict';
import { validateLocalImportPayload } from '../src/controllers/localDataImport.controller.js';

const base = { schemaVersion: 1, importId: 'd7bd38c0-3422-4fc4-8123-0985e678a321' };

test('accepts a versioned, deduplicatable patient data snapshot', () => {
  const result = validateLocalImportPayload({
    ...base,
    healthProfile: { healthDataConsent: true, allergies: ['Pollen'], medicalHistory: [] },
    measurements: [{ id: 'old-measurement-1', type: 'weight', value: 64.5, unit: 'kg', measuredAt: '2026-11-20T08:00:00Z' }],
    medications: [{ name: 'Vitamine', reminderTimes: ['08:00', '20:30'] }],
    pregnancy: { discoveryDate: '2026-10-01', lastConsultationDate: null, followUpNotes: null },
    appointments: [{ startsAt: '2026-12-01T09:00:00+01:00', timezone: 'Africa/Dakar', reason: 'Consultation', reminderChannels: ['platform'] }]
  });
  assert.equal(result.error, undefined);
  assert.equal(result.value.schemaVersion, 1);
});

test('rejects unsupported versions and unknown top-level properties', () => {
  assert.match(validateLocalImportPayload({ ...base, schemaVersion: 2 }).error, /schemaVersion/);
  assert.match(validateLocalImportPayload({ ...base, password: 'never-import' }).error, /non reconnu/);
});

test('rejects invalid dates, units, times, and timezone names', () => {
  assert.match(validateLocalImportPayload({ ...base, measurements: [{ type: 'weight', value: 60, unit: 'kg', measuredAt: 'yesterday' }] }).error, /date ISO/);
  assert.match(validateLocalImportPayload({ ...base, medications: [{ name: 'Traitement', reminderTimes: ['8h'] }] }).error, /horaires/);
  assert.match(validateLocalImportPayload({ ...base, appointments: [{ startsAt: '2026-12-01T09:00:00Z', timezone: 'Mars/Olympus', reason: 'Visite' }] }).error, /fuseau/);
});

test('requires explicit consent before importing health details', () => {
  const result = validateLocalImportPayload({ ...base, healthProfile: { healthDataConsent: false, allergies: ['Pollen'], medicalHistory: [] } });
  assert.match(result.error, /consentement santé/);
});

test('limits imported list sizes to keep the transaction bounded', () => {
  const measurements = Array.from({ length: 201 }, () => ({ type: 'weight', value: 60, unit: 'kg', measuredAt: '2026-11-20T08:00:00Z' }));
  assert.match(validateLocalImportPayload({ ...base, measurements }).error, /200 éléments/);
});
