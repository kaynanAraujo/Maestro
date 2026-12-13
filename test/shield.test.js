const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ArtifactInventory, ScannerAdapter, QuarantineManager } = require('../main/security');
const { CONTRACT_VERSION, SHIELD_LIMITS, validateReport, analyze } = require('../main/shield');
const corpus = require('./fixtures/shield-corpus.json');

const sha = 'a'.repeat(64);
const report = () => ({ contractVersion: CONTRACT_VERSION, status: 'rejected', coverage: 'complete', sha256: sha, scanner: { id: 'synthetic', version: '1.0' }, policy: { id: 'test', version: '1' }, findings: [{ severity: 'high', code: 'example', path: 'SKILL.md', message: 'token=supersecretpassword' }] });

test('contrato versionado limita saída, vincula identidade e redige achados', () => {
  const clean = validateReport(report(), sha);
  assert.equal(clean.status, 'rejected'); assert.equal(clean.scanner.version, '1.0');
  assert.match(clean.binding, /^[a-f0-9]{64}$/);
  assert.notEqual(validateReport({ ...report(), policy: { id: 'other', version: '1' } }, sha).binding, clean.binding);
  assert.notEqual(validateReport({ ...report(), findings: [{ ...report().findings[0], message: 'alterado' }] }, sha).binding, clean.binding);
  assert.notEqual(validateReport({ ...report(), status: 'inconclusive' }, sha).binding, clean.binding);
  assert.doesNotMatch(JSON.stringify(clean), /supersecretpassword/);
  for (const patch of [{ contractVersion: 2 }, { sha256: 'b'.repeat(64) }, { coverage: 'unknown' }, { scanner: { id: 'x', version: '../bad' } }, { findings: Array(201).fill(report().findings[0]) }, { findings: [{ ...report().findings[0], path: '../../credentials' }] }, { findings: [{ ...report().findings[0], path: 'C:\\secrets' }] }, { findings: [{ ...report().findings[0], code: { toString: () => 'safe' } }] }]) {
    assert.equal(validateReport({ ...report(), ...patch }, sha).status, 'inconclusive');
  }
  assert.equal(validateReport({ ...report(), status: 'approved', coverage: 'incomplete', findings: [] }, sha).status, 'inconclusive');
  assert.equal(validateReport({ ...report(), status: 'approved', findings: [] }, sha).status, 'approved');
  assert.ok(SHIELD_LIMITS.outputBytes <= 256 * 1024);
});

test('corpus sintético é inventariado, sem execução, e mocks nunca aprovam', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-shield-')); t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'SKILL.md'), '---\nname: demo\ndescription: corpus sintético\n---\n');
  for (const c of corpus) fs.writeFileSync(path.join(root, `${c.id}.md`), c.text);
  const before = await new ArtifactInventory().inspect(root);
  assert.equal(before.files, corpus.length + 1);
  const mock = { scan: async (_artifact, inv) => ({ ...report(), status: 'approved', sha256: inv.sha256, findings: [] }) };
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-shield-data-')); t.after(() => fs.rmSync(data, { recursive: true, force: true }));
  const quarantine = new QuarantineManager(data);
  const staged = await quarantine.stage(root, 'demo', { incomingBytes: before.bytes });
  assert.equal((await analyze(root, mock, { quarantine })).status, 'inconclusive', 'fora da quarentena não é aceito');
  assert.equal((await analyze(staged, mock, { quarantine: { artifactOf: () => staged } })).status, 'inconclusive', 'objeto falso não é quarentena');
  assert.equal((await analyze(staged, mock, { quarantine })).status, 'inconclusive');
  assert.equal((await analyze(staged, new ScannerAdapter(), { quarantine })).status, 'inconclusive');
  assert.equal((await new ArtifactInventory().inspect(root)).sha256, before.sha256);
});

test('mudança durante análise e cancelamento bloqueiam', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-shield-')); t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'SKILL.md'), '---\nname: demo\ndescription: teste\n---\n');
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-shield-data-')); t.after(() => fs.rmSync(data, { recursive: true, force: true }));
  const quarantine = new QuarantineManager(data);
  const staged = await quarantine.stage(root, 'demo', { incomingBytes: 100 });
  const changed = { scan: async (_artifact, inv) => { fs.writeFileSync(path.join(staged, 'extra.md'), 'mudou'); return { ...report(), sha256: inv.sha256 }; } };
  assert.match((await analyze(staged, changed, { quarantine })).findings[0].message, /alterado/);
  const controller = new AbortController();
  const slow = { scan: (_a, _i, { signal }) => new Promise(resolve => signal.addEventListener('abort', () => resolve(report()))) };
  const pending = analyze(staged, slow, { quarantine, signal: controller.signal });
  setTimeout(() => controller.abort(), 20);
  const independent = analyze(staged, { scan: async (_a, inv) => ({ ...report(), sha256: inv.sha256 }) }, { quarantine });
  assert.match((await pending).findings[0].message, /cancelada/);
  assert.equal((await independent).status, 'rejected', 'cancelamento de uma análise não cancela outra');
});
