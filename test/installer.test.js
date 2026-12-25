const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store } = require('../main/store');
const { Installer, validateInput, parsePastedCommand } = require('../main/installer');
const url = 'https://github.com/flowkit-labs/skills';
test('valida origem, domínio, nome e rejeita injeção', () => {
  assert.deepEqual(validateInput(url, 'website-builder'), { url, skill: 'website-builder' });
  for (const bad of ['http://github.com/a/b', 'https://github.com.evil.com/a/b', 'https://user@github.com/a/b', 'https://github.com/a/b?x=1']) assert.throws(() => validateInput(bad, 'ok'));
  assert.throws(() => validateInput(url, 'nome; calc'));
  assert.equal(validateInput('https://git.exemplo.com/a/b', '', ['git.exemplo.com']).url, 'https://git.exemplo.com/a/b');
});
test('comando colado aceita apenas flags conhecidas, mas nunca é executado', () => {
  assert.deepEqual(parsePastedCommand(`npx skills add ${url} --skill website-builder -g -a claude-code`), { url, skill: 'website-builder' });
  assert.throws(() => parsePastedCommand(`npx skills add ${url} --skill website-builder; calc`));
  assert.throws(() => parsePastedCommand(`npx skills add ${url} --exec calc`));
});
function setup(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-install-p0-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const active = path.join(tmp, 'skills'); fs.mkdirSync(active);
  const store = new Store(path.join(tmp, 'data'), path.join(__dirname, '..', 'dados', 'catalogo.json'));
  store.setPath(active); store.config.installConsent = true;
  return { installer: new Installer(store), active, store };
}
test('instalação de origem válida não toca na pasta ativa sem scanner', t => {
  const { installer, active } = setup(t);
  assert.throws(() => installer.preflight({ url, skill: 'website-builder' }), /suspensa/);
  assert.throws(() => installer.start({ url, skill: 'website-builder' }), /bloqueada/);
  assert.deepEqual(fs.readdirSync(active), []);
});
test('falha de análise não gera histórico de sucesso nem escrita ativa', t => {
  const { installer, active, store } = setup(t);
  assert.throws(() => installer.start({ url, skill: 'website-builder' }), /bloqueada/);
  assert.deepEqual(installer.history(), []);
  assert.equal(fs.existsSync(store.installFile), false);
  assert.deepEqual(fs.readdirSync(active), []);
});
test('cancelamento sem processo é idempotente', t => {
  const { installer, active } = setup(t);
  assert.equal(installer.cancel(), false);
  assert.deepEqual(fs.readdirSync(active), []);
});
