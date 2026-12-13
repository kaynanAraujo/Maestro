// Pendência P0-7: estados do scanner e política. Nenhum fornecedor externo; scanners são sintéticos.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ScannerAdapter, SecurityPolicy, SCAN_STATES } = require('../main/security');
const { Store } = require('../main/store');
const { blockedOps } = require('../main/win-fs');
const sha = 'a'.repeat(64), inventory = { sha256: sha };
const blocks = r => assert.throws(() => SecurityPolicy.assert(r, sha), /bloqueada/);

test('estados definidos e somente approved sem achados e com hash vinculado libera', () => {
  assert.deepEqual([...SCAN_STATES], ['pending', 'approved', 'rejected', 'inconclusive']);
  assert.equal(SecurityPolicy.assert({ status: 'approved', findings: [], sha256: sha }, sha).status, 'approved');
  for (const status of ['pending', 'rejected', 'inconclusive']) blocks({ status, findings: [], sha256: sha });
  blocks({ status: 'approved', findings: ['achado'], sha256: sha });
  blocks({ status: 'approved', findings: [], sha256: 'b'.repeat(64) });
  blocks({ status: 'approved', findings: [] });
  assert.throws(() => SecurityPolicy.assert({ status: 'approved', findings: [], sha256: sha }, 'curto'), /bloqueada/);
});

test('resposta inválida vira inconclusive e o resultado é uma cópia normalizada', () => {
  for (const bad of [null, undefined, 'approved', [], { status: 'APPROVED', findings: [] }, { status: 'approved' }, { status: 'approved', findings: 'x' }, { status: 'approved', findings: [1] }, { status: 'approved', findings: [], sha256: 'xyz' }, { status: 'approved', findings: Array(201).fill('x') }]) {
    assert.equal(ScannerAdapter.validate(bad).status, 'inconclusive', JSON.stringify(bad));
    blocks(bad);
  }
  const input = { status: 'approved', findings: [], sha256: sha, extra: () => 'x' };
  const out = ScannerAdapter.validate(input);
  assert.notEqual(out, input); assert.deepEqual(Object.keys(out).sort(), ['findings', 'sha256', 'status']);
  assert.equal(ScannerAdapter.validate({ status: 'approved', findings: ['x'], sha256: sha }).status, 'rejected');
  assert.doesNotMatch(ScannerAdapter.validate({ status: 'rejected', findings: ['token=supersecretpassword'] }).findings[0], /supersecretpassword/);
});

test('scanner ausente, com exceção, timeout ou sem vínculo nunca aprova', async () => {
  for (const scanner of [null, undefined, {}, { scan: 'x' }]) assert.equal((await ScannerAdapter.run(scanner, 'a', inventory)).status, 'inconclusive');
  assert.match((await ScannerAdapter.run({ scan: () => { throw Error('token=supersecretpassword'); } }, 'a', inventory)).findings[0], /Falha do scanner/);
  assert.doesNotMatch((await ScannerAdapter.run({ scan: async () => { throw Error('token=supersecretpassword'); } }, 'a', inventory)).findings[0], /supersecretpassword/);
  const slow = await ScannerAdapter.run({ scan: () => new Promise(r => setTimeout(() => r({ status: 'approved', findings: [], sha256: sha }), 200)) }, 'a', inventory, { timeoutMs: 20 });
  assert.equal(slow.status, 'inconclusive'); assert.match(slow.findings[0], /Tempo/);
  assert.equal((await ScannerAdapter.run({ scan: async () => ({ status: 'approved', findings: [] }) }, 'a', inventory)).status, 'inconclusive');
  assert.equal((await ScannerAdapter.run({ scan: async () => ({ status: 'approved', findings: [], sha256: 'b'.repeat(64) }) }, 'a', inventory)).status, 'inconclusive');
  assert.equal((await ScannerAdapter.run({ scan: async () => ({ status: 'pending', findings: [] }) }, 'a', inventory)).status, 'pending');
  assert.equal((await ScannerAdapter.run({ scan: async () => ({ status: 'approved', findings: [], sha256: sha }) }, 'a', inventory)).status, 'approved');
  assert.equal((await ScannerAdapter.run(new ScannerAdapter(), 'a', inventory)).status, 'inconclusive', 'adaptador padrão não aprova');
});

test('importação só ativa com scanner aprovado e operações verificadas; sem helper no Windows, bloqueia', async t => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-scan-')); t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const skills = path.join(base, 'skills'), source = path.join(base, 'origem'); fs.mkdirSync(skills); fs.mkdirSync(source);
  fs.writeFileSync(path.join(source, 'SKILL.md'), '---\nname: demo\ndescription: Teste\n---\nnão executado');
  const store = new Store(path.join(base, 'data'), path.join(__dirname, '..', 'dados', 'catalogo.json')); store.setPath(skills);
  for (const scanner of [{ scan: async () => ({ status: 'pending', findings: [] }) }, { scan: async () => ({ status: 'rejected', findings: ['x'] }) }, { scan: async () => { throw Error('falhou'); } }]) {
    await assert.rejects(store.import('demo', source, { scanner }), /bloqueada/);
    assert.deepEqual(fs.readdirSync(skills), []);
  }
  const approved = { scan: async (_a, inv) => ({ status: 'approved', findings: [], sha256: inv.sha256 }) };
  // Sem operações de arquivo verificadas (helper ausente/adulterado no Windows), nem o veredito aprovado ativa.
  const blockedStore = new Store(path.join(base, 'data2'), path.join(__dirname, '..', 'dados', 'catalogo.json'), { fsOps: blockedOps('helper ausente (teste)') }); blockedStore.setPath(skills);
  await assert.rejects(blockedStore.import('demo', source, { scanner: approved }), /bloqueada.*handle nativo/);
  assert.deepEqual(fs.readdirSync(skills), []);
  // Com helper verificado (Windows) ou fs POSIX, o veredito aprovado e vinculado ao hash ativa por transação.
  assert.equal(await store.import('demo', source, { scanner: approved }), true);
  assert.match(fs.readFileSync(path.join(skills, 'demo', 'SKILL.md'), 'utf8'), /não executado/);
});

test('timeout cancela o scanner pelo AbortSignal', async () => {
  let aborted = false;
  const scanner = { scan: (_a, _i, { signal }) => new Promise(resolve => { signal.addEventListener('abort', () => { aborted = true; resolve({ status: 'approved', findings: [], sha256: sha }); }); }) };
  const verdict = await ScannerAdapter.run(scanner, 'a', inventory, { timeoutMs: 20 });
  assert.equal(aborted, true, 'scanner recebeu o cancelamento');
  assert.equal(verdict.status, 'inconclusive', 'resposta após o cancelamento nunca aprova');
});
