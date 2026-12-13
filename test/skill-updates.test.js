const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store } = require('../main/store');
const { SkillUpdates } = require('../main/skill-updates');
function setup(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-updates-p0-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const root = path.join(tmp, 'skills'); fs.mkdirSync(root);
  const folder = path.join(root, 'demo'); fs.mkdirSync(folder);
  const file = path.join(folder, 'SKILL.md'); fs.writeFileSync(file, '---\nname: demo\ndescription: Demo\n---\nOriginal');
  const store = new Store(path.join(tmp, 'data'), path.join(__dirname, '..', 'dados', 'catalogo.json')); store.setPath(root);
  return { store, updates: new SkillUpdates(store), folder, file };
}
test('origem exige commit imutável e registra SHA-256 local', async t => {
  const { updates } = setup(t);
  await assert.rejects(updates.remember('demo', 'https://github.com/example/repo', 'main'), /Commit/);
  await updates.remember('demo', 'https://github.com/example/repo', 'a'.repeat(40));
  assert.equal(updates.source('demo').commit, 'a'.repeat(40));
  assert.match(updates.source('demo').sha256, /^[a-f0-9]{64}$/);
  assert.equal(updates.source('demo').hashVersion, 2);
});
test('origem antiga é identificada sem recalcular ou gravar baseline', t => {
  const { updates, store } = setup(t);
  const legacy = { demo: { url: 'https://github.com/example/repo', commit: 'a'.repeat(40), sha256: 'b'.repeat(64), baseline: 'b'.repeat(64) } };
  fs.writeFileSync(updates.file, JSON.stringify(legacy));
  assert.equal(updates.source('demo').hashVersion, 1);
  assert.deepEqual(JSON.parse(fs.readFileSync(updates.file, 'utf8')), legacy);
});
test('falha e consentimento de rede não alteram a Skill', async t => {
  const { store, updates, file } = setup(t);
  await assert.rejects(updates.check('demo'), /suspensa/);
  store.config.networkConsent = true;
  await assert.rejects(updates.update('demo'), /bloqueada/);
  assert.match(fs.readFileSync(file, 'utf8'), /Original/);
});
test('alterações locais permanecem mesmo com overwrite solicitado', async t => {
  const { updates, file } = setup(t);
  fs.appendFileSync(file, '\nLocal');
  await assert.rejects(updates.update('demo', true), /bloqueada/);
  assert.match(fs.readFileSync(file, 'utf8'), /Original\nLocal/);
});
test('origem antiga sem referência não autoriza ativação', async t => {
  const { updates, store, file } = setup(t);
  fs.writeFileSync(store.installFile, JSON.stringify([{ result: 'Sucesso', skill: 'demo', url: 'https://github.com/example/repo' }]));
  assert.equal(updates.source('demo').commit, null);
  await assert.rejects(updates.update('demo', true), /bloqueada/);
  assert.match(fs.readFileSync(file, 'utf8'), /Original/);
});
test('update não cria diretórios de troca nem remove backup', async t => {
  const { updates, folder, file } = setup(t);
  await assert.rejects(updates.update('demo', true), /bloqueada/);
  assert.equal(fs.existsSync(folder + '.maestro-new'), false);
  assert.equal(fs.existsSync(folder + '.maestro-old'), false);
  assert.match(fs.readFileSync(file, 'utf8'), /Original/);
});
