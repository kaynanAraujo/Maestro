const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DiscoveryEngine } = require('../main/discovery');

const put = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, value); return file; };
const fixture = t => { const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-v2-')); t.after(() => fs.rmSync(root, { recursive: true, force: true })); return root; };

test('varredura personalizada encontra recursos fora dos caminhos fixos e classifica evidências', async t => {
  const root = fixture(t);
  const a = put(path.join(root, 'disco-a', 'projeto', '.cursor', 'skills', 'review', 'SKILL.md'), '---\nname: Review\nversion: 2\ndescription: Revisa código.\n---\ntexto');
  const b = put(path.join(root, 'disco-b', 'arquivo', 'SKILL.md'), '---\nname: Review\nversion: 2\ndescription: Revisa código.\n---\ntexto');
  const variant = put(path.join(root, 'disco-b', 'variante', 'SKILL.md'), '---\nname: Review\nversion: 3\n---\ntexto diferente');
  const c = put(path.join(root, 'disco-b', 'agents', 'helper.md'), '---\nname: Auxiliar\n---\ntexto');
  put(path.join(root, 'disco-b', 'auth.json'), 'sk-SEGREDO');
  const engine = new DiscoveryEngine({ home: root, adapters: [] });
  const result = await engine.scan({ mode: 'custom', tools: ['cursor'], roots: [path.dirname(path.dirname(path.dirname(a))), path.join(root, 'disco-b')] });
  assert.equal(result.cancelled, false);
  const skill = result.items.find(i => i.path === a), copy = result.items.find(i => i.path === b);
  assert.equal(skill.origin, 'cursor'); assert.equal(skill.compatibility, 'proven');
  assert.equal(skill.description.purpose, 'Revisa código.'); assert.equal(skill.description.source, 'metadata');
  assert.equal(copy.origin, 'unknown'); assert.equal(new Set([skill.status, copy.status]).has('duplicate'), true);
  assert.equal([skill, copy].filter(i => i.duplicateOf).length, 1);
  assert.equal(result.items.find(i => i.path === variant).duplicateBasis, 'identity');
  assert.equal(result.items.find(i => i.path === c).type, 'agent');
  assert.doesNotMatch(JSON.stringify(result) + JSON.stringify(engine.cache), /sk-SEGREDO/);
  const warm = await engine.scan({ mode: 'custom', tools: ['cursor'], roots: [path.dirname(path.dirname(path.dirname(a))), path.join(root, 'disco-b')] });
  assert.equal(warm.stats.files, 0); assert.ok(warm.stats.cached >= 3);
  fs.writeFileSync(c, '---\nname: Auxiliar 2\n---\ntexto');
  const changed = await engine.scan({ mode: 'custom', tools: ['cursor'], roots: [path.join(root, 'disco-b')] });
  assert.equal(changed.stats.files, 1);
  assert.ok(changed.items.some(i => i.name === 'Auxiliar 2'));
});

test('links, manifesto inválido, pasta negada e cancelamento não interrompem o restante', async t => {
  const root = fixture(t);
  const safe = put(path.join(root, 'safe', 'SKILL.md'), '---\nname: Seguro\n---\ntexto');
  put(path.join(root, 'plugins', 'bad', 'plugin.json'), '{ inválido');
  const outside = fixture(t); put(path.join(outside, 'SKILL.md'), '---\nname: Fora\n---\n');
  fs.symlinkSync(outside, path.join(root, 'link'), 'junction');
  const readdir = fs.promises.readdir;
  fs.promises.readdir = async (dir, ...args) => { if (dir === path.join(root, 'denied')) throw Object.assign(Error('denied'), { code: 'EACCES' }); return readdir(dir, ...args); };
  fs.mkdirSync(path.join(root, 'denied'));
  t.after(() => { fs.promises.readdir = readdir; });
  const engine = new DiscoveryEngine({ home: root, adapters: [] });
  const result = await engine.scan({ mode: 'custom', tools: ['cursor'], roots: [root] });
  assert.ok(result.items.some(i => i.path === safe));
  assert.ok(result.skipped.some(s => s.reason === 'EACCES'));
  assert.ok(result.skipped.some(s => s.reason === 'invalid-json'));
  assert.ok(result.skipped.some(s => s.reason === 'link'));
  assert.ok(!result.items.some(i => i.name === 'Fora'));
  const prior = JSON.stringify(engine.cache);
  const promise = engine.scan({ mode: 'custom', tools: ['cursor'], roots: [root] });
  engine.cancel();
  assert.equal((await promise).cancelled, true);
  assert.equal(JSON.stringify(engine.cache), prior);
});

test('modo completo percorre raízes detectadas e marca leitura parcial', async t => {
  const root = fixture(t);
  put(path.join(root, 'outro-disco', 'nested', 'SKILL.md'), '---\nname: Disco\ndescription: token sk-123456789012345\n---\n');
  const engine = new DiscoveryEngine({ home: root, adapters: [] });
  engine.driveRoots = async () => [path.join(root, 'outro-disco')];
  const result = await engine.scan({ mode: 'complete' });
  assert.ok(result.items.some(i => i.name === 'Disco'));
  assert.equal(result.partial, false);
  assert.equal(result.stats.directories, 2);
  assert.equal(result.items[0].description.source, 'inferred');
  assert.doesNotMatch(JSON.stringify(result) + JSON.stringify(engine.cache), /sk-123456789012345/);
  const limited = await new DiscoveryEngine({ home: root, adapters: [], limits: { entries: 0 } }).scan({ mode: 'custom', roots: [path.join(root, 'outro-disco')] });
  assert.equal(limited.partial, true);
  assert.ok(limited.skipped.some(s => s.reason === 'too-many-entries'));
});
