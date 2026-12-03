// Pendência P0-4: encerramento da árvore de processos. Usa apenas processos sintéticos (node + script de teste),
// nunca conteúdo de Skills. No Windows não há Job Object: o executor deve recusar antes de criar processo.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { execute, sha256, defaultContainment } = require('../main/executor');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-tree-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const executable = path.join(dir, 'tool.exe'); fs.writeFileSync(executable, 'synthetic');
  return { dir, executable };
}
function hangingSpawn(calls) {
  return (file, args, options) => {
    const child = new EventEmitter(); child.pid = 4242; child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
    child.kill = () => { calls.kills++; process.nextTick(() => child.emit('close', null)); };
    calls.options = options; calls.spawned++;
    return child; // nunca termina sozinho
  };
}
function spyContainment(calls, { attachFails = false, terminateFails = false } = {}) {
  return {
    spawnOptions: { detached: true },
    attach(child) { calls.attached = child.pid; if (attachFails) throw Error('job indisponível'); },
    terminate(child) { calls.terminated.push(child.pid); if (terminateFails) throw Error('acesso negado'); }
  };
}
const newCalls = () => ({ spawned: 0, kills: 0, terminated: [], attached: null, options: null });

test('Windows sem Job Object recusa antes de criar qualquer processo', async t => {
  const { dir, executable } = fixture(t); const calls = newCalls();
  assert.equal(defaultContainment('win32'), null);
  assert.equal(typeof defaultContainment('linux').terminate, 'function');
  await assert.rejects(execute({ executable, expectedSha256: await sha256(executable), cwd: dir, spawnImpl: hangingSpawn(calls), containment: defaultContainment('win32') }), /Job Object/);
  await assert.rejects(execute({ executable, expectedSha256: await sha256(executable), cwd: dir, spawnImpl: hangingSpawn(calls), containment: {} }), /Job Object/);
  if (process.platform === 'win32') await assert.rejects(execute({ executable, expectedSha256: await sha256(executable), cwd: dir, spawnImpl: hangingSpawn(calls) }), /Job Object/);
  assert.equal(calls.spawned, 0);
});

test('timeout, cancelamento e saída normal encerram a árvore inteira', async t => {
  const { dir, executable } = fixture(t); const hash = await sha256(executable);
  const timeout = newCalls();
  await assert.rejects(execute({ executable, expectedSha256: hash, cwd: dir, timeoutMs: 20, spawnImpl: hangingSpawn(timeout), containment: spyContainment(timeout) }), /Tempo esgotado/);
  assert.deepEqual(timeout.terminated, [4242]); assert.equal(timeout.attached, 4242); assert.equal(timeout.options.detached, true);
  // Cancelamento depois do spawn: disparado pelo próprio spawn simulado (sem timer fixo, que corria com o cálculo do hash).
  const cancel = newCalls(), controller = new AbortController();
  const spawnThenAbort = (file, args, options) => { const child = hangingSpawn(cancel)(file, args, options); setImmediate(() => controller.abort()); return child; };
  const pending = execute({ executable, expectedSha256: hash, cwd: dir, signal: controller.signal, spawnImpl: spawnThenAbort, containment: spyContainment(cancel) });
  await assert.rejects(pending, /cancelada/);
  assert.deepEqual(cancel.terminated, [4242]);
  // Cancelamento antes do spawn: nenhum processo é criado e não há árvore a encerrar.
  const early = newCalls(), earlyController = new AbortController();
  const earlyRun = execute({ executable, expectedSha256: hash, cwd: dir, signal: earlyController.signal, spawnImpl: hangingSpawn(early), containment: spyContainment(early) });
  earlyController.abort();
  await assert.rejects(earlyRun, /cancelada/);
  assert.equal(early.spawned, 0);
  assert.deepEqual(early.terminated, []);
  const normal = newCalls();
  const ends = (file, args, options) => { const child = hangingSpawn(normal)(file, args, options); process.nextTick(() => child.emit('close', 0)); return child; };
  assert.deepEqual(await execute({ executable, expectedSha256: hash, cwd: dir, spawnImpl: ends, containment: spyContainment(normal) }), { code: 0, output: '' });
  assert.deepEqual(normal.terminated, [4242], 'descendentes remanescentes varridos após saída normal');
});

test('falha ao conter ou encerrar a árvore rejeita a execução', async t => {
  const { dir, executable } = fixture(t); const hash = await sha256(executable);
  const attach = newCalls();
  await assert.rejects(execute({ executable, expectedSha256: hash, cwd: dir, spawnImpl: hangingSpawn(attach), containment: spyContainment(attach, { attachFails: true }) }), /Contenção de processos falhou/);
  assert.ok(attach.kills >= 1 && attach.terminated.length === 1);
  const term = newCalls();
  await assert.rejects(execute({ executable, expectedSha256: hash, cwd: dir, timeoutMs: 20, spawnImpl: hangingSpawn(term), containment: spyContainment(term, { terminateFails: true }) }), /Encerramento da árvore falhou/);
});

test('descendente real é encerrado (POSIX) ou nunca criado (Windows)', async t => {
  const { dir } = fixture(t);
  const heartbeat = path.join(dir, 'neto.pid'), script = path.join(dir, 'pai.js');
  // Pai sintético cria um neto que permanece vivo e registra o próprio PID; nenhum conteúdo de Skill.
  fs.writeFileSync(script, `const { spawn } = require('node:child_process');
const neto = spawn(process.execPath, ['-e', 'require("fs").writeFileSync(process.argv[1], String(process.pid)); setInterval(() => {}, 1000)', ${JSON.stringify(heartbeat)}], { stdio: 'ignore' });
setInterval(() => {}, 1000);`);
  const run = execute({ executable: process.execPath, expectedSha256: await sha256(process.execPath), args: [script], cwd: dir, timeoutMs: 1500 });
  if (process.platform === 'win32') {
    await assert.rejects(run, /Job Object/);
    await new Promise(r => setTimeout(r, 300));
    assert.equal(fs.existsSync(heartbeat), false, 'nenhum processo foi criado');
    return;
  }
  await assert.rejects(run, /Tempo esgotado/);
  const pid = Number(fs.readFileSync(heartbeat, 'utf8'));
  await new Promise(r => setTimeout(r, 300));
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' }, 'neto encerrado junto com o grupo');
});

test('provedor de contenção não pode religar shell nem herdar o ambiente completo', async t => {
  const { dir, executable } = fixture(t); const hash = await sha256(executable);
  for (const spawnOptions of [{ shell: true }, { env: process.env }, { detached: true, cwd: 'C:\\' }, { detached: 'sim' }, ['detached']]) {
    const calls = newCalls();
    await assert.rejects(execute({ executable, expectedSha256: hash, cwd: dir, spawnImpl: hangingSpawn(calls), containment: { ...spyContainment(calls), spawnOptions } }), /não permitidas/, JSON.stringify(spawnOptions));
    assert.equal(calls.spawned, 0);
  }
  const calls = newCalls();
  const ends = (file, args, options) => { const child = hangingSpawn(calls)(file, args, options); process.nextTick(() => child.emit('close', 0)); return child; };
  await execute({ executable, expectedSha256: hash, cwd: dir, spawnImpl: ends, containment: { ...spyContainment(calls), spawnOptions: { detached: true } } });
  assert.equal(calls.options.shell, false);
  assert.equal(calls.options.detached, true);
  assert.deepEqual(Object.keys(calls.options.env).filter(k => !['SystemRoot', 'WINDIR', 'TEMP', 'TMP'].includes(k)), []);
});
