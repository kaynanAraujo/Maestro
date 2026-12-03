const test = require('node:test');
const assert = require('node:assert/strict');
const { validateArgs } = require('../main/ipc-schema');
test('IPC rejeita estruturas excessivas, chaves perigosas e tipos inválidos', () => {
  assert.doesNotThrow(() => validateArgs(['demo', { enabled: true }]));
  assert.throws(() => validateArgs(['x'.repeat(20001)]));
  assert.throws(() => validateArgs([JSON.parse('{"__proto__":{"admin":true}}')]));
  assert.throws(() => validateArgs([new Date()]));
  let nested = 0; for (let i = 0; i < 10; i++) nested = [nested];
  assert.throws(() => validateArgs([nested]));
});
