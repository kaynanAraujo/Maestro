const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { Store } = require('../main/store');
const seed = path.join(__dirname, '..', 'dados', 'catalogo.json');

test('migração registra formato 4, cria backup e preserva dados pessoais', t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-migration-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const data = path.join(tmp, 'data'); fs.mkdirSync(data);
  const catalog = { pessoal: { paraQueServe: 'Minha anotação', quandoUsar: 'Quando eu quiser' } };
  const profiles = { Trabalho: { pessoal: 'Só manual' } };
  const history = [{ skill: 'pessoal', action: 'Alterei o modo' }];
  fs.writeFileSync(path.join(data, 'catalogo.json'), JSON.stringify(catalog));
  fs.writeFileSync(path.join(data, 'perfis.json'), JSON.stringify(profiles));
  fs.writeFileSync(path.join(data, 'historico.json'), JSON.stringify(history));
  fs.writeFileSync(path.join(data, 'formato.json'), JSON.stringify({ version: 1 }));
  new Store(data, seed);
  assert.equal(JSON.parse(fs.readFileSync(path.join(data, 'formato.json'))).version, 4);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(data, 'catalogo.json'))), catalog);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(data, 'perfis.json'))), profiles);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(data, 'historico.json'))), history);
  const backups = fs.readdirSync(path.join(data, '_backups'));
  assert.ok(backups.length >= 4);
  assert.ok(backups.some(id => fs.existsSync(path.join(data, '_backups', id, 'catalogo.json'))));
});

test('versão semântica consta no changelog e no nome previsto do instalador', () => {
  const pkg = require('../package.json');
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
  assert.equal(pkg.version, '2.0.0');
  const lock = require('../package-lock.json');
  assert.equal(lock.version, pkg.version);
  assert.equal(lock.packages[''].version, pkg.version);
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'NOVIDADES.md'), 'utf8'), new RegExp(`## ${pkg.version.replace(/\./g, '\\.')}`));
  assert.equal(pkg.build.nsis.artifactName, 'Maestro-Setup-${version}.exe');
});

test('launcher limpa ELECTRON_RUN_AS_NODE somente no filho', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'start.js'), 'utf8');
  const parent = { ELECTRON_RUN_AS_NODE: '1', KEEP: 'value' };
  const process = { env: parent, exitCode: 0 };
  let child;
  vm.runInNewContext(source, { process, require: name => name === 'electron' ? 'electron.exe' : { spawnSync: (exe, args, options) => { child = { exe, args, options }; return { status: 0 }; } } });
  assert.equal(parent.ELECTRON_RUN_AS_NODE, '1');
  assert.equal(child.options.env.ELECTRON_RUN_AS_NODE, undefined);
  assert.equal(child.options.env.KEEP, 'value');
  assert.equal(child.exe, 'electron.exe');
  assert.deepEqual(Array.from(child.args), ['.']);
  assert.equal(process.exitCode, 0);
});
