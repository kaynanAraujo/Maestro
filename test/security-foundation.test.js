const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store } = require('../main/store');
const { Installer } = require('../main/installer');
const { SkillUpdates } = require('../main/skill-updates');
const { ArtifactInventory, ScannerAdapter, SecurityPolicy, validName, redact } = require('../main/security');
const seed = path.join(__dirname, '..', 'dados', 'catalogo.json');
function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-p0-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const active = path.join(root, 'active'); fs.mkdirSync(active);
  const store = new Store(path.join(root, 'data'), seed); store.setPath(active);
  return { root, active, store };
}
test('inventory limita bytes, links e valida YAML sem executar conteúdo', async t => {
  const { root } = setup(t), skill = path.join(root, 'source'); fs.mkdirSync(skill);
  fs.writeFileSync(path.join(skill, 'SKILL.md'), '---\nname: demo\ndescription: Teste\n---\nInstrução não executada');
  const result = await new ArtifactInventory().inspect(skill);
  assert.match(result.sha256, /^[a-f0-9]{64}$/);
  await assert.rejects(new ArtifactInventory().inspect(skill, { files: 0, bytes: 1000, file: 1000, skill: 1000, yaml: 1000, depth: 2, ms: 1000 }), /Limite/);
  fs.writeFileSync(path.join(skill, 'large.bin'), Buffer.alloc(2048));
  await assert.rejects(new ArtifactInventory().inspect(skill, { files: 10, bytes: 1000, file: 1000, skill: 1000, yaml: 1000, depth: 2, ms: 1000 }), /Limite/);
});
test('importação entra em quarentena e falha fechada sem scanner', async t => {
  const { root, active, store } = setup(t), source = path.join(root, 'source'); fs.mkdirSync(source);
  fs.writeFileSync(path.join(source, 'SKILL.md'), '---\nname: demo\ndescription: Teste\n---\n');
  await assert.rejects(store.import('demo', source), /Análise incompleta/);
  assert.equal(fs.existsSync(path.join(active, 'demo')), false);
  assert.equal(fs.readdirSync(path.join(store.dataDir, 'quarantine')).length, 1);
});
test('instalação e atualização não ativam sem scanner; rede desligada', async t => {
  const { store, active } = setup(t);
  assert.throws(() => new Installer(store).start({ url: 'https://github.com/a/b' }, () => {}), /bloqueada/);
  const updates = new SkillUpdates(store);
  await assert.rejects(updates.check('demo'), /suspensa/);
  await assert.rejects(updates.update('demo'), /bloqueada/);
  assert.deepEqual(fs.readdirSync(active), []);
});
test('política e nomes inseguros falham fechados; logs são redigidos', async () => {
  const result = await new ScannerAdapter().scan();
  assert.throws(() => SecurityPolicy.assert(result), /bloqueada/);
  for (const name of ['CON', 'aux.txt', 'demo.', 'demo ', '..', 'a:b']) assert.equal(validName(name), false);
  assert.doesNotMatch(redact('token=supersecretpassword'), /supersecretpassword/);
});

test('hash do inventário separa caminho, tamanho e conteúdo: {x:"yz"} difere de {xy:"z"}', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-hash-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [name, file, content] of [['A', 'x', 'yz'], ['B', 'xy', 'z']]) {
    fs.mkdirSync(path.join(dir, name));
    fs.writeFileSync(path.join(dir, name, 'SKILL.md'), '---\nname: a\ndescription: d\n---\n');
    fs.writeFileSync(path.join(dir, name, file), content);
  }
  const [a, b] = await Promise.all(['A', 'B'].map(name => new ArtifactInventory().inspect(path.join(dir, name))));
  assert.notEqual(a.sha256, b.sha256);
});
