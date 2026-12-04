import test from 'node:test';
import assert from 'node:assert/strict';
import { EMERGENCY_REPLY, isEmergencyConcern } from '../src/services/medicalSafety.js';

test('routes common French emergency descriptions to immediate help', () => {
  const examples = [
    'J’ai une forte oppression dans la poitrine',
    "J'ai beaucoup de mal à respirer",
    'Il saigne abondamment',
    'Elle a perdu connaissance',
    'Il fait une crise d’épilepsie',
    'J’ai avalé trop de médicaments',
    'Je veux me tuer',
    'Son visage s’affaisse et son bras ne bouge plus'
  ];
  for (const message of examples) assert.equal(isEmergencyConcern(message), true, message);
  assert.match(EMERGENCY_REPLY, /services d'urgence de votre région/);
});

test('normalizes accents and case without treating ordinary follow-up as an emergency', () => {
  assert.equal(isEmergencyConcern('DOULEUR À LA POITRINE'), true);
  assert.equal(isEmergencyConcern('Comment prendre soin de ma santé ?'), false);
  assert.equal(isEmergencyConcern('J’ai une douleur au dos depuis hier'), false);
  assert.equal(isEmergencyConcern(''), false);
});
