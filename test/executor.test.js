const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { execute, sha256 } = require('../main/executor');
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-executor-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const executable = path.join(dir, 'tool.exe'); fs.writeFileSync(executable, 'synthetic');
  return { dir, executable };
}
// Provedor sintético: os testes de validação não dependem de Job Object real.
const containment = { attach() {}, terminate() {} };
function fakeSpawn(output = '') {
  const calls = [];
  const spawnImpl = (file, args, options) => {
    calls.push({ file, args, options });
    const child = new EventEmitter(); child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.kill = () => { child.emit('close', null); };
    process.nextTick(() => { child.stdout.emit('data', Buffer.from(output)); child.emit('close', 0); });
    return child;
  };
  return { calls, spawnImpl };
}
test('executor exige hash e argumentos válidos antes de spawn', async t => {
  const { dir, executable } = fixture(t); const { calls, spawnImpl } = fakeSpawn();
  await assert.rejects(execute({ executable, expectedSha256: '0'.repeat(64), cwd: dir, spawnImpl, containment }), /verificado/);
  await assert.rejects(execute({ executable, expectedSha256: await sha256(executable), cwd: dir, args: ['a\n'] , spawnImpl, containment }), /inválida/);
  assert.equal(calls.length, 0);
});
test('executor não herda segredos e limita saída', async t => {
  const { dir, executable } = fixture(t); const { calls, spawnImpl } = fakeSpawn('token=supersecretpassword');
  const result = await execute({ executable, expectedSha256: await sha256(executable), cwd: dir, spawnImpl, containment });
  assert.doesNotMatch(result.output, /supersecretpassword/);
  assert.equal(calls[0].options.shell, false);
  assert.equal(calls[0].options.env.GH_TOKEN, undefined);
  const noisy = fakeSpawn('x'.repeat(100));
  await assert.rejects(execute({ executable, expectedSha256: await sha256(executable), cwd: dir, maxOutput: 10, spawnImpl: noisy.spawnImpl, containment }), /Limite de saída/);
});
