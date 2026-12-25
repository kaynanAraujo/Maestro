const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DiscoveryEngine } = require('../main/discovery');

const put = (file, value) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, value); return file; };
const fixture = t => { const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-v2-')); t.after(() => fs.rmSync(root, { recursive: true, force: true })); return root; };

test('descoberta mantém skills válidas abaixo de pastas auxiliares', async t => {
  const root = fixture(t);
  const files = ['.trash', 'learned', 'synced'].map(name => put(path.join(root, name, 'valida', 'SKILL.md'), '---\nname: valida\ndescription: Skill válida\n---\n'));
  const engine = new DiscoveryEngine({ home: root, adapters: [] });
  const result = await engine.scan({ mode: 'custom', tools: ['cursor'], roots: [root] });
  for (const file of files) assert.ok(result.items.some(item => item.path === file));
});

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
  assert.equal(result.items.find(i => i.path === variant).duplicateBasis, undefined, 'mesmo nome com conteúdo diferente não é duplicata');
  assert.equal(result.items.find(i => i.path === c).type, 'agent');
  assert.doesNotMatch(JSON.stringify(result) + JSON.stringify(engine.cache), /sk-SEGREDO/);
  const warm = await engine.scan({ mode: 'custom', tools: ['cursor'], roots: [path.dirname(path.dirname(path.dirname(a))), path.join(root, 'disco-b')] });
  assert.equal(warm.stats.files, 0); assert.ok(warm.stats.cached >= 3);
  fs.writeFileSync(c, '---\nname: Auxiliar 2\n---\ntexto');
  const changed = await engine.scan({ mode: 'custom', tools: ['cursor'], roots: [path.join(root, 'disco-b')] });
  assert.equal(changed.stats.files, 1);
  assert.ok(changed.items.some(i => i.name === 'Auxiliar 2'));
});

test('descrições normalizam espaços e preservam texto longo sem vazamento', async t => {
  const root = fixture(t);
  put(path.join(root, 'skills', 'demo', 'SKILL.md'), `---\nname: demo\ndescription: "Primeira   linha\\nSegunda parte ${'x'.repeat(520)}"\n---\ntexto`);
  const engine = new DiscoveryEngine({ home: root, adapters: [] });
  const result = await engine.scan({ mode: 'custom', tools: ['cursor'], roots: [root] });
  const item = result.items.find(i => i.name === 'demo');
  assert.equal(item.description.source, 'metadata');
  assert.ok(item.description.original.length <= 2000);
  assert.ok(item.description.summary.length <= 180);
  assert.doesNotMatch(item.description.purpose, /\n/);
  assert.doesNotMatch(item.description.purpose, /\s{2,}/);
});

test('metadados multilinha preservam original seguro e explicam uso em português', async t => {
  const root = fixture(t);
  put(path.join(root, 'skills', 'review', 'SKILL.md'), '---\nname: review\ndescription: |\n  Revisa código e explica riscos.\n  Sugere correções antes de alterar arquivos.\n---\ntexto');
  const engine = new DiscoveryEngine({ home: root, adapters: [] });
  const result = await engine.scan({ mode: 'custom', tools: ['cursor'], roots: [root] });
  const item = result.items.find(i => i.name === 'review');
  assert.match(item.description.original, /Revisa código/);
  assert.match(item.description.original, /Sugere correções/);
  assert.match(item.description.whenToUse, /Use esta skill/);
  assert.equal(item.description.source, 'metadata');
  assert.ok(result.stats.descriptionMetadata >= 1);
});

test('limites de arquivos e itens completos retornam varredura parcial em vez de erro', async t => {
  const root = fixture(t);
  for (let i = 0; i < 3; i++) {
    put(path.join(root, `skill-${i}`, 'SKILL.md'), `---\nname: skill-${i}\ndescription: Revisa o recurso ${i}.\n---\ntexto`);
  }
  const engine = new DiscoveryEngine({ home: root, adapters: [], limits: { files: 1, items: 1 } });
  const result = await engine.scan({ mode: 'custom', tools: ['cursor'], roots: [root] });
  assert.equal(result.cancelled, false);
  assert.equal(result.partial, true);
  assert.ok(result.items.length <= 1);
  assert.ok(result.skipped.some(item => item.reason === 'limit'));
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

test('descrição sobre tokens sem valor secreto mantém metadados', async t => {
  const root = fixture(t);
  put(path.join(root, 'skill', 'SKILL.md'), '---\nname: token-guide\ndescription: Explica como gerenciar tokens com segurança.\n---\n');
  const result = await new DiscoveryEngine({ home: root, adapters: [] }).scan({ mode: 'custom', roots: [root] });
  assert.equal(result.items[0].description.source, 'metadata');
  assert.match(result.items[0].description.original, /gerenciar tokens/);
  put(path.join(root, 'secret', 'SKILL.md'), '---\nname: secret\ndescription: "Use token: abc123"\n---\n');
  const again = await new DiscoveryEngine({ home: root, adapters: [] }).scan({ mode: 'custom', roots: [root] });
  assert.equal(again.items.find(item => item.name === 'secret').description.source, 'inferred');
  assert.doesNotMatch(JSON.stringify(again), /abc123/);
});
