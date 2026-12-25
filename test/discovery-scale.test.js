const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DiscoveryEngine, ADAPTERS, DISCOVERY_LIMITS, runBatches } = require('../main/discovery');
const { loadCheckpoint, saveCheckpoint } = require('../main/discovery-persistence');

function home(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-scale-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}
const put = (file, text = '') => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); return file; };
const skill = (dir, name, body = name) => put(path.join(dir, name, 'SKILL.md'), `---\nname: ${name}\n---\n${body}`);
// Cada lote passa pelo disco, como num reinício do aplicativo.
function resume(engine, root, options = {}) {
  const file = path.join(root, '..', `${path.basename(root)}.checkpoint.json`);
  let first = true;
  return runBatches(async () => {
    const state = first ? null : loadCheckpoint(file, [root], []);
    assert.ok(first || state, 'checkpoint recusado');
    first = false;
    const result = await engine.completeBatch({ state, roots: [root], tools: options.tools || [] });
    if (result.checkpoint) saveCheckpoint(file, result.checkpoint); else fs.rmSync(file, { force: true });
    return result;
  }, options);
}

test('os tetos de memória continuam finitos', () => {
  assert.equal(DISCOVERY_LIMITS.items, 50000);
  assert.equal(DISCOVERY_LIMITS.entries, 100000);
});

test('pasta com mais de 500 itens é processada em lotes retomáveis, sem perda nem repetição', async t => {
  const root = home(t);
  for (let i = 0; i < 1200; i++) put(path.join(root, 'agents', `a-${i}.md`), `---\nname: a-${i}\n---\n`);
  const result = await resume(new DiscoveryEngine({ home: root, adapters: [], limits: { files: 250 } }), root);
  assert.equal(result.batches, 5);
  assert.equal(new Set(result.items.map(i => i.id)).size, 1200);
  assert.equal(result.partial, false);
});

test('orçamento de pastas por lote persiste o progresso mesmo sem arquivos candidatos', async t => {
  const root = home(t);
  for (let i = 0; i < 12; i++) fs.mkdirSync(path.join(root, `d-${i}`));
  const result = await resume(new DiscoveryEngine({ home: root, adapters: [], limits: { batchDirectories: 5 } }), root);
  assert.equal(result.batches, 3);
  assert.equal(result.stats.directories, 13);
});

test('teto de recursos é relatado como omissão', async t => {
  const root = home(t);
  for (let i = 0; i < 4; i++) skill(root, `s-${i}`);
  const result = await resume(new DiscoveryEngine({ home: root, adapters: [], limits: { items: 2 } }), root);
  assert.equal(result.items.length, 2);
  assert.equal(result.partial, true);
  assert.ok(result.skipped.some(s => s.reason === 'item-limit'));
});

test('caminhos declarados acima de um lote continuam declarados e a ferramenta aparece uma vez', async t => {
  const root = home(t);
  for (let i = 0; i < 5; i++) skill(path.join(root, '.claude', 'skills'), `s-${i}`);
  const result = await resume(new DiscoveryEngine({ home: root, adapters: ADAPTERS, limits: { files: 2 } }), root, { tools: ['claude-code'] });
  const found = result.items.filter(i => i.type === 'skill');
  assert.equal(found.length, 5);
  assert.ok(found.every(i => !i.tree && i.status === 'installed'));
  assert.equal(result.items.filter(i => i.type === 'tool').length, 1);
  assert.ok(!result.skipped.some(s => s.reason === 'limit'));
});

test('catálogo, cache, temporário, lixeira e backup não contam como instalados; o registro define o original', async t => {
  const root = home(t), plugins = path.join(root, '.claude', 'plugins'), installed = path.join(plugins, 'cache', 'm', 'p', '1.0.0');
  for (const dir of [path.join(plugins, 'marketplaces', 'm', 'p', 'skills'), path.join(installed, 'skills'), path.join(plugins, 'cache', 'm', 'velho', '0.1.0', 'skills')]) skill(dir, 'igual', 'mesmo');
  skill(path.join(plugins, 'marketplaces', 'm', 'p', 'skills'), 'so-catalogo');
  skill(path.join(plugins, '.trash', 'x'), 'apagada');
  skill(path.join(root, '.codex', '.tmp', 'plugins'), 'temporaria');
  skill(path.join(root, '.claude', 'backups'), 'copia');
  put(path.join(plugins, 'installed_plugins.json'), JSON.stringify({ plugins: { 'p@m': [{ installPath: installed, version: '1.0.0' }], 'fora@m': [{ installPath: root }] } }));
  const result = await resume(new DiscoveryEngine({ home: root, adapters: ADAPTERS }), root, { tools: ['claude-code', 'codex'] });
  const by = name => result.items.filter(i => i.name === name && i.type === 'skill');
  const original = by('igual').filter(i => !i.duplicateOf);
  assert.equal(original.length, 1);
  assert.ok(original[0].path.startsWith(installed));
  assert.equal(original[0].installation, 'registro');
  assert.equal(original[0].status, 'installed');
  assert.equal(by('igual').filter(i => i.duplicateOf === original[0].id).length, 2);
  for (const [name, installation] of [['so-catalogo', 'catalogo'], ['apagada', 'lixeira'], ['temporaria', 'temporario'], ['copia', 'backup']]) {
    assert.equal(by(name)[0].installation, installation, name);
    assert.equal(by(name)[0].status, 'stored', name);
  }
});

test('package.json interno não vira plugin', async t => {
  const root = home(t);
  put(path.join(root, 'plugins', 'npm-only', 'package.json'), '{"name":"npm-only"}');
  put(path.join(root, 'plugins', 'completo', 'package.json'), '{"name":"interno"}');
  put(path.join(root, 'plugins', 'completo', '.claude-plugin', 'plugin.json'), '{"name":"completo"}');
  put(path.join(root, 'plugins', 'completo', 'servers', 'package.json'), '{"name":"servidor"}');
  const result = await resume(new DiscoveryEngine({ home: root, adapters: [] }), root);
  assert.deepEqual(result.items.filter(i => i.type === 'plugin').map(i => i.name).sort(), ['completo', 'npm-only']);
});

test('pasta trocada por junction depois da listagem não é lida', async t => {
  const root = home(t), outside = home(t);
  put(path.join(outside, 'SKILL.md'), '---\nname: fora\n---\n');
  const dir = path.join(root, 'alvo');
  put(path.join(dir, 'SKILL.md'), '---\nname: dentro\n---\n');
  const readdir = fs.promises.readdir;
  t.after(() => { fs.promises.readdir = readdir; });
  fs.promises.readdir = async (target, ...args) => {
    const entries = await readdir(target, ...args);
    if (target === dir) { fs.rmSync(dir, { recursive: true }); fs.symlinkSync(outside, dir, 'junction'); }
    return entries;
  };
  const result = await resume(new DiscoveryEngine({ home: root, adapters: [] }), root);
  assert.ok(!result.items.some(i => i.name === 'fora'));
  assert.ok(result.skipped.some(s => s.reason === 'link'));
});

test('falha de leitura nos caminhos declarados não repete o lote para sempre', async t => {
  const root = home(t);
  for (let i = 0; i < 5; i++) skill(path.join(root, '.claude', 'skills'), `s-${i}`);
  const open = fs.promises.open;
  t.after(() => { fs.promises.open = open; });
  fs.promises.open = async (file, ...args) => { if (/s-[0-3]/.test(file)) throw Object.assign(Error('negado'), { code: 'EACCES' }); return open(file, ...args); };
  let batches = 0;
  const result = await resume(new DiscoveryEngine({ home: root, adapters: ADAPTERS, limits: { files: 2 } }), root, { tools: ['claude-code'], stopped: () => ++batches > 20 });
  assert.equal(result.checkpoint, null);
  assert.deepEqual(result.items.filter(i => i.type === 'skill').map(i => i.name), ['s-4']);
  const denied = result.skipped.filter(s => s.reason === 'EACCES').map(s => s.path);
  assert.equal(new Set(denied).size, denied.length, 'sem omissões repetidas');
});
