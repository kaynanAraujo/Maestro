// Pendência P0-6: verificação do app empacotado (Fuses e ASAR) e guarda de Authenticode.
// Usa binários e ASAR sintéticos; nenhum certificado é criado ou simulado.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const asar = require('@electron/asar');
const { SENTINEL, readFuses, verifyPackage, verifySignature, helperHasTestOps } = require('../scripts/verify-package');
const buildHelper = require('../scripts/build-helper');
const root = path.join(__dirname, '..');
function tmp(t) { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-pkg-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; }
const binary = wire => Buffer.concat([Buffer.alloc(512, 7), SENTINEL, Buffer.from([1, wire.length]), Buffer.from(wire, 'latin1'), Buffer.alloc(512, 9)]);

const helperBytes = Buffer.from('helper sintético, não executável');
const helperSha = require('node:crypto').createHash('sha256').update(helperBytes).digest('hex');
async function packaged(t, { wire = '010011011', files = ['package.json', 'main/index.js', 'preload/index.js', 'native/fs-helper.json'], looseApp = false, helper = helperBytes, manifestSha = helperSha } = {}) {
  const dir = tmp(t), src = path.join(dir, 'src'), resources = path.join(dir, 'app', 'resources');
  for (const file of files) {
    fs.mkdirSync(path.dirname(path.join(src, file)), { recursive: true });
    fs.writeFileSync(path.join(src, file), file === 'native/fs-helper.json' ? JSON.stringify({ version: 1, file: 'bin/maestro-fs-helper.exe', sha256: manifestSha }) : '// sintético');
  }
  fs.mkdirSync(resources, { recursive: true });
  await asar.createPackage(src, path.join(resources, 'app.asar'));
  if (helper) { const bin = path.join(resources, 'app.asar.unpacked', 'native', 'bin'); fs.mkdirSync(bin, { recursive: true }); fs.writeFileSync(path.join(bin, 'maestro-fs-helper.exe'), helper); }
  if (looseApp) fs.mkdirSync(path.join(resources, 'app'));
  fs.writeFileSync(path.join(dir, 'app', 'Maestro.exe'), binary(wire));
  return path.join(dir, 'app');
}

test('fuse wire exigido é aceito; cada fuse inseguro é apontado', async t => {
  const ok = verifyPackage(await packaged(t));
  assert.deepEqual(ok.failures, []); assert.equal(ok.ok, true);
  // Wire padrão do Electron, igual ao observado no dist/win-unpacked existente.
  const bad = verifyPackage(await packaged(t, { wire: '10110001' }));
  assert.equal(bad.ok, false);
  for (const name of ['RunAsNode', 'EnableCookieEncryption', 'EnableNodeOptionsEnvironmentVariable', 'EnableNodeCliInspectArguments', 'EnableEmbeddedAsarIntegrityValidation', 'OnlyLoadAppFromAsar', 'WasmTrapHandlers']) assert.ok(bad.failures.some(f => f.includes(name)), name);
  // Electron 45: índice 8 (WasmTrapHandlers) precisa estar ligado.
  assert.deepEqual(verifyPackage(await packaged(t, { wire: '010011010' })).failures, ['Fuse WasmTrapHandlers = 0 (exigido 1).']);
  assert.ok(verifyPackage(await packaged(t, { wire: '0100' })).failures.some(f => f.includes('OnlyLoadAppFromAsar = ausente')));
});

test('sentinela ausente, duplicada ou versão desconhecida é recusada', t => {
  const dir = tmp(t), exe = path.join(dir, 'x.exe');
  fs.writeFileSync(exe, Buffer.alloc(100)); assert.throws(() => readFuses(exe), /Sentinela/);
  fs.writeFileSync(exe, Buffer.concat([binary('01001100'), binary('01001100')])); assert.throws(() => readFuses(exe), /duplicada/);
  fs.writeFileSync(exe, Buffer.concat([SENTINEL, Buffer.from([2, 1, 48])])); assert.throws(() => readFuses(exe), /inválido/);
});

test('ASAR obrigatório, completo e sem código solto em resources/app', async t => {
  assert.ok(verifyPackage(await packaged(t, { files: ['package.json', 'main/index.js'] })).failures.some(f => f.includes('/preload/index.js')));
  assert.ok(verifyPackage(await packaged(t, { looseApp: true })).failures.some(f => f.includes('fora do ASAR')));
  // Helper nativo: ausente, adulterado ou sem manifesto no ASAR reprova o pacote.
  assert.ok(verifyPackage(await packaged(t, { helper: null })).failures.some(f => f.includes('helper nativo ausente')));
  assert.ok(verifyPackage(await packaged(t, { helper: Buffer.from('adulterado') })).failures.some(f => f.includes('Hash do helper')));
  assert.ok(verifyPackage(await packaged(t, { files: ['package.json', 'main/index.js', 'preload/index.js'] })).failures.some(f => f.includes('Manifesto do helper')));
  const app = await packaged(t); fs.rmSync(path.join(app, 'resources', 'app.asar'));
  assert.ok(verifyPackage(app).failures.some(f => f.includes('app.asar ausente')));
  assert.ok(verifyPackage(path.join(app, 'nada')).failures.some(f => f.includes('Maestro.exe ausente')));
});

test('build local exige ausência do helper, enquanto o oficial continua a exigi-lo', async t => {
  const files = ['package.json', 'main/index.js', 'preload/index.js'];
  const local = await packaged(t, { files, helper: null });
  assert.equal(verifyPackage(local, { requireHelper: false }).ok, true);
  assert.ok(verifyPackage(local).failures.some(f => f.includes('Manifesto do helper')));
  const withHelper = await packaged(t);
  assert.ok(verifyPackage(withHelper, { requireHelper: false }).failures.some(f => f.includes('componente nativo privilegiado')));
  assert.equal(verifyPackage(withHelper).ok, true);
});

test('configuração local separa saída, identifica artefatos e nunca publica', () => {
  const pkg = require('../package.json'), local = require('../scripts/local-build-config');
  const script = fs.readFileSync(path.join(root, 'scripts', 'build-local.js'), 'utf8');
  assert.equal(local.directories.output, 'dist-local');
  assert.equal(local.publish, null);
  assert.match(local.win.executableName, /Local.*UNSIGNED/);
  assert.match(local.nsis.artifactName, /Local.*UNSIGNED/);
  assert.equal(local.win.forceCodeSigning, false);
  assert.equal(local.win.verifyUpdateCodeSignature, true);
  assert.equal(local.nsis.deleteAppDataOnUninstall, false);
  assert.equal(local.nsis.createDesktopShortcut, false);
  assert.ok(local.files.includes('!native/**'));
  assert.ok(!local.files.some(file => file.startsWith('native/')));
  assert.deepEqual(local.electronFuses, pkg.build.electronFuses);
  assert.match(script, /publish: 'never'/);
  assert.match(script, /requireHelper: false/);
  assert.match(pkg.scripts['dist:local'], /build-local\.js/);
  assert.match(pkg.scripts.dist, /^node scripts\/require-signing\.js/);
  assert.equal(pkg.build.win.forceCodeSigning, true);
});

test('helper com operações de teste (hold) reprova o pacote; o binário de produção passa', async t => {
  const sha = bytes => require('node:crypto').createHash('sha256').update(bytes).digest('hex');
  const withHelper = async bytes => verifyPackage(await packaged(t, { helper: bytes, manifestSha: sha(bytes) }));
  const marker = f => f.includes('operações de teste');
  // Sintético (qualquer plataforma): o literal UTF-16LE 'hold' ou 'testOps' reprova mesmo com hash coerente.
  for (const text of ['hold', 'testOps']) {
    const report = await withHelper(Buffer.concat([helperBytes, Buffer.from(text, 'utf16le')]));
    assert.equal(report.ok, false, text); assert.ok(report.failures.some(marker), text);
  }
  assert.equal(helperHasTestOps(Buffer.from('hold')), false, 'só literais .NET (UTF-16LE) contam');
  if (process.platform !== 'win32') return; // binários reais só são compilados no Windows
  // Real: o binário de produção (native/bin, o que o build empacota) passa; o build de teste é reprovado.
  const production = fs.readFileSync(buildHelper.exe);
  const okReport = await withHelper(production);
  assert.deepEqual(okReport.failures, []); assert.equal(okReport.ok, true);
  const testBytes = fs.readFileSync(buildHelper.buildTestHelper(path.join(tmp(t), 'h.exe')));
  const bad = await withHelper(testBytes);
  assert.equal(bad.ok, false); assert.deepEqual(bad.failures.filter(marker).length, 1);
  assert.ok(!bad.failures.some(f => f.includes('Hash')), 'reprovado pelas operações de teste, não pelo hash');
  // O build só empacota de native/ o manifesto e o binário de produção.
  const pkg = require('../package.json');
  assert.deepEqual(pkg.build.files.filter(f => f.startsWith('native/')).sort(), ['native/bin/maestro-fs-helper.exe', 'native/fs-helper.json']);
});

test('marcador de teste casa só a palavra inteira: threshold passa, a operação hold reprova', async t => {
  const sha = bytes => require('node:crypto').createHash('sha256').update(bytes).digest('hex');
  // Literal como no heap #US do .NET: byte de tamanho, texto UTF-16LE e byte final.
  const usString = text => Buffer.concat([Buffer.from([text.length * 2 + 1]), Buffer.from(text, 'utf16le'), Buffer.from([0])]);
  const withHelper = async bytes => verifyPackage(await packaged(t, { helper: bytes, manifestSha: sha(bytes) }));
  const threshold = await withHelper(Buffer.concat([helperBytes, usString('threshold')]));
  assert.deepEqual(threshold.failures, []); assert.equal(threshold.ok, true);
  assert.equal(helperHasTestOps(usString('holder')), false);
  const hold = await withHelper(Buffer.concat([helperBytes, usString('hold')]));
  assert.equal(hold.ok, false); assert.ok(hold.failures.some(f => f.includes('operações de teste')));
});

test('Authenticode: arquivo real não assinado é recusado; fora do Windows não há aprovação', async t => {
  const app = await packaged(t);
  const report = verifyPackage(app, { requireSignature: true });
  assert.equal(report.ok, false);
  if (process.platform === 'win32') {
    assert.notEqual(report.signature.status, 'Valid');
    assert.ok(report.failures.some(f => /Authenticode não válida/.test(f)));
  } else assert.equal(report.signature.status, 'Unavailable');
  assert.equal(verifySignature(path.join(app, 'Maestro.exe'), { platform: 'linux' }).failures.length, 1);
  // Resposta ilegível da consulta nunca aprova.
  assert.equal(verifySignature(path.join(app, 'Maestro.exe'), { platform: 'win32', run: () => ({ stdout: 'lixo' }) }).failures.length, 1);
});

test('guarda de build público recusa execução sem certificado e publicador', () => {
  const env = { SystemRoot: process.env.SystemRoot || '', PATH: process.env.PATH || '' };
  for (const extra of [{}, { CSC_LINK: 'x' }, { CSC_LINK: 'x', CSC_KEY_PASSWORD: 'y' }]) {
    for (const script of ['require-signing.js', 'build-signed.js']) {
      const run = spawnSync(process.execPath, [path.join(root, 'scripts', script)], { env: { ...env, ...extra }, encoding: 'utf8' });
      assert.notEqual(run.status, 0, `${script} ${JSON.stringify(Object.keys(extra))}`);
      assert.match(run.stderr, /Authenticode/);
    }
  }
  const build = fs.readFileSync(path.join(root, 'scripts', 'build-signed.js'), 'utf8');
  assert.match(build.split('\n')[0], /require\('\.\/require-signing'\)/, 'guarda antes de carregar electron-builder');
  assert.match(build, /verifyPackage\(path\.join\(output, 'win-unpacked'\), \{ requireSignature: true, publisher \}\)/);
  assert.match(build, /if \(failures\.length\) throw Error/);
  const pkg = require('../package.json');
  assert.equal(pkg.build.win.forceCodeSigning, true);
  assert.deepEqual(pkg.build.electronFuses, { runAsNode: false, enableCookieEncryption: true, enableNodeOptionsEnvironmentVariable: false, enableNodeCliInspectArguments: false, enableEmbeddedAsarIntegrityValidation: true, onlyLoadAppFromAsar: true });
  assert.match(pkg.scripts.dist, /^node scripts\/require-signing\.js && node scripts\/build-helper\.js && /);
  assert.deepEqual(pkg.build.asarUnpack, ['native/bin/**']);
  for (const f of ['native/fs-helper.json', 'native/bin/maestro-fs-helper.exe']) assert.ok(pkg.build.files.includes(f), f);
});

test('mitigações sem mudar versões: sem rebuild nativo no build e nome do publicador sem metacaracteres do cmd', () => {
  const pkg = require('../package.json');
  assert.equal(pkg.build.npmRebuild, false, 'node-gyp/tar/@electron/rebuild fora do caminho do build');
  assert.deepEqual(Object.keys(pkg.dependencies).sort(), ['electron-updater', 'yaml'], 'sem módulo nativo em produção que exija rebuild');
  const env = { SystemRoot: process.env.SystemRoot || '', PATH: process.env.PATH || '', CSC_LINK: 'x', CSC_KEY_PASSWORD: 'y' };
  for (const name of ['Empresa & calc', 'A|B', 'x"y', '%PATH%', 'a^b', 'a<b>c', 'nome!', 'x\ny', 'A']) {
    const run = spawnSync(process.execPath, [path.join(root, 'scripts', 'require-signing.js')], { env: { ...env, MAESTRO_PUBLISHER_NAME: name }, encoding: 'utf8' });
    assert.notEqual(run.status, 0, JSON.stringify(name));
    assert.match(run.stderr, /não permitidos|Authenticode/);
  }
  // Nome válido passa só a checagem de formato; não há certificado envolvido (nenhum é criado ou simulado).
  const ok = spawnSync(process.execPath, ['-e', `process.env.CSC_LINK='x';process.env.CSC_KEY_PASSWORD='y';process.env.MAESTRO_PUBLISHER_NAME="Empresa Exemplo Ação Ltda.";require(${JSON.stringify(path.join(root, 'scripts', 'require-signing.js'))});console.log('formato aceito')`], { env: { SystemRoot: env.SystemRoot, PATH: env.PATH }, encoding: 'utf8' });
  assert.equal(ok.status, 0, ok.stderr); assert.match(ok.stdout, /formato aceito/);
});
