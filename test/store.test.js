const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { Store } = require('../main/store');
const seed = path.join(__dirname, '..', 'dados', 'catalogo.json');
// Scanner sintético aprovado, vinculado ao hash do inventário (nenhum fornecedor externo).
const approved = { scan: async (_a, inv) => ({ status: 'approved', findings: [], sha256: inv.sha256 }) };
function setup(t) { const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-')); t.after(() => fs.rmSync(tmp, { recursive: true, force: true })); const root = path.join(tmp, 'skills'); fs.mkdirSync(root); const store = new Store(path.join(tmp, 'data'), seed); store.setPath(root); return { tmp, root, store }; }
test('pastas auxiliares sem manifesto não geram avisos nem ocultam skills válidas na raiz', t => {
  const { root, store } = setup(t);
  for (const name of ['.trash', 'learned', 'synced']) fs.mkdirSync(path.join(root, name));
  fs.mkdirSync(path.join(root, 'normal'));
  fs.writeFileSync(path.join(root, 'normal', 'SKILL.md'), '---\nname: normal\ndescription: Válida\n---\n');
  const scanned = store.scan();
  assert.ok(scanned.some(s => s.name === 'normal' && s.mode === 'Automática'));
  for (const name of ['.trash', 'learned', 'synced']) assert.ok(!scanned.some(s => s.name === name));
  assert.deepEqual(store.takeNotices().filter(n => n.type === 'warning'), []);
  fs.writeFileSync(path.join(root, 'learned', 'SKILL.md'), '---\nname: learned\ndescription: Válida\n---\n');
  assert.ok(store.scan().some(s => s.name === 'learned' && s.mode === 'Automática'));
});
test('modos, desfazer, perfis, importação bloqueada, remoção e restauração', async t => {
  const { tmp, root, store } = setup(t);
  store.add('teste', 'Descrição de teste', 'Corpo da skill');
  const file = path.join(root, 'teste', 'SKILL.md');
  const original = fs.readFileSync(file, 'utf8');
  assert.equal(store.scan().find(s => s.name === 'teste').mode, 'Automática');
  store.saveProfile('Padrão');
  const first = store.mode('teste', 'Só manual');
  assert.match(fs.readFileSync(file, 'utf8'), /disable-model-invocation: true/);
  // Restaurar reativa conteúdo: sem scanner aprovado é bloqueado e nada muda; com veredito aprovado, restaura.
  await assert.rejects(store.restore(first.backupId), /Análise incompleta/);
  assert.match(fs.readFileSync(file, 'utf8'), /disable-model-invocation: true/);
  await store.restore(first.backupId, { scanner: approved });
  assert.equal(fs.readFileSync(file, 'utf8'), original);
  store.mode('teste', 'Desligada');
  assert.ok(fs.existsSync(file + '.disabled'));
  assert.deepEqual(store.previewProfile('Padrão').map(c => c.name), ['teste']);
  store.applyProfile('Padrão');
  assert.ok(fs.existsSync(file));
  const importSource = path.join(tmp, 'origem'); fs.mkdirSync(importSource); fs.writeFileSync(path.join(importSource, 'SKILL.md'), original);
  await assert.rejects(store.import('importada', importSource), /Análise incompleta/);
  assert.ok(!fs.existsSync(path.join(root, 'importada')));
  store.remove('teste');
  const entry = store.history().find(h => h.skill === 'teste' && h.action === 'Skill removida');
  await assert.rejects(store.restore(entry.backupId), /Análise incompleta/);
  assert.ok(!fs.existsSync(path.join(root, 'teste')), 'pasta removida não volta sem análise aprovada');
  await store.restore(entry.backupId, { scanner: approved });
  assert.ok(fs.existsSync(path.join(root, 'teste', 'SKILL.md')));
  store.deleteProfile('Padrão');
});
test('watcher detecta skill instalada por fora', async t => {
  const { root, store } = setup(t); let notify;
  const seen = new Promise((resolve, reject) => { const timeout = setTimeout(() => reject(Error('Watcher não disparou')), 3000); notify = () => { clearTimeout(timeout); resolve(); }; });
  store.watch(notify); t.after(() => store.watcher?.close());
  const folder = path.join(root, 'externa'); fs.mkdirSync(folder); fs.writeFileSync(path.join(folder, 'SKILL.md'), '---\nname: externa\ndescription: Externa\n---\n');
  await seen; assert.ok(store.scan().some(s => s.name === 'externa'));
});
test('bloqueia nomes com travessia de caminho', t => { const { store } = setup(t); assert.throws(() => store.folder('../fora')); });

test('perfil reverte todas as skills se uma mudança falhar', t => {
  const { root, store } = setup(t);
  for (const name of ['a', 'b']) { store.add(name, name, 'Corpo'); store.mode(name, 'Desligada'); }
  store.saveProfile('Desligadas');
  for (const name of ['a', 'b']) store.mode(name, 'Automática');
  const before = ['a', 'b'].map(name => fs.readFileSync(path.join(root, name, 'SKILL.md'), 'utf8'));
  const ops = store.fsOps; let moves = 0;
  store.fsOps = { ...ops, move(...args) { if (++moves === 2) throw Error('Falha simulada'); return ops.move(...args); } };
  assert.throws(() => store.applyProfile('Desligadas'), /Falha simulada/);
  for (const [i, name] of ['a', 'b'].entries()) {
    assert.equal(fs.readFileSync(path.join(root, name, 'SKILL.md'), 'utf8'), before[i]);
    assert.equal(fs.existsSync(path.join(root, name, 'SKILL.md.disabled')), false);
  }
  assert.equal(fs.existsSync(store.profileJournal), false);
  assert.equal(store.history().some(item => item.action === 'Perfil Desligadas aplicado'), false);
});
test('journal de perfil interrompido recupera o arquivo ao reabrir', t => {
  const { root, store } = setup(t);
  store.add('demo', 'Demo', 'Corpo');
  const active = path.join(root, 'demo', 'SKILL.md'), original = fs.readFileSync(active);
  const backupId = store.backup(active, 'demo');
  const before = crypto.createHash('sha256').update(original).digest('hex');
  fs.writeFileSync(store.profileJournal, JSON.stringify({ version: 1, entries: [{ name: 'demo', to: 'Desligada', file: 'SKILL.md', before, after: before, backupId }] }));
  store.fsOps.move(root, active, root, active + '.disabled');
  const reopened = new Store(store.dataDir, seed);
  assert.equal(fs.readFileSync(active, 'utf8'), original.toString('utf8'));
  assert.equal(fs.existsSync(active + '.disabled'), false);
  assert.equal(fs.existsSync(reopened.profileJournal), false);
});
