const test = require('node:test');
const assert = require('node:assert/strict');
const { validateArgs, validateChannel } = require('../main/ipc-schema');
test('IPC rejeita estruturas excessivas, chaves perigosas e tipos inválidos', () => {
  assert.doesNotThrow(() => validateArgs(['demo', { enabled: true }]));
  assert.throws(() => validateArgs(['x'.repeat(20001)]));
  assert.throws(() => validateArgs([JSON.parse('{"__proto__":{"admin":true}}')]));
  assert.throws(() => validateArgs([new Date()]));
  let nested = 0; for (let i = 0; i < 10; i++) nested = [nested];
  assert.throws(() => validateArgs([nested]));
});

test('IPC de persistência e varredura automática usa os schemas novos', () => {
  for (const channel of ['discovery-inventory-load', 'discovery-history-load', 'discovery-auto-scan-state']) {
    assert.doesNotThrow(() => validateChannel(channel, []));
  }
  assert.doesNotThrow(() => validateChannel('discovery-auto-scan-set', [true]));
  assert.throws(() => validateChannel('discovery-auto-scan-set', ['true']));
});
