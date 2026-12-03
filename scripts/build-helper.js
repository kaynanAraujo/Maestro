// Compila o helper nativo (native/maestro-fs-helper.cs) com o csc do .NET Framework do próprio Windows
// e fixa o SHA-256 do executável em native/fs-helper.json. Não baixa nem instala nada.
// Uso: node scripts/build-helper.js [--check]  (--check só confere se o binário corresponde ao fonte)
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const native = path.join(root, 'native');
const source = path.join(native, 'maestro-fs-helper.cs');
const exe = path.join(native, 'bin', 'maestro-fs-helper.exe');
const manifestFile = path.join(native, 'fs-helper.json');
const sha256 = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

function compilerPath() {
  const windows = process.env.SystemRoot || 'C:\\Windows';
  for (const framework of ['Framework64', 'Framework']) {
    const csc = path.join(windows, 'Microsoft.NET', framework, 'v4.0.30319', 'csc.exe');
    if (fs.existsSync(csc)) return csc;
  }
  throw Error('csc.exe do .NET Framework 4 não encontrado; o helper não pode ser compilado e as mutações no Windows ficam bloqueadas.');
}

function state() {
  if (!fs.existsSync(manifestFile) || !fs.existsSync(exe)) return { current: false, reason: 'binário ou manifesto ausente' };
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  if (manifest.sourceSha256 !== sha256(source)) return { current: false, reason: 'fonte alterado desde a compilação' };
  if (manifest.sha256 !== sha256(exe)) return { current: false, reason: 'binário não corresponde ao hash fixado' };
  return { current: true, manifest };
}

// Compila o fonte em 'out'. testOps liga /define:MAESTRO_TEST_OPS (operação 'hold'), só para testes.
function compile(out, { testOps = false } = {}) {
  if (process.platform !== 'win32') throw Error('O helper nativo só é compilado no Windows.');
  const csc = compilerPath();
  fs.mkdirSync(path.dirname(out), { recursive: true });
  const tmp = `${out}.${process.pid}.tmp`;
  const args = ['/nologo', '/optimize+', '/target:exe', '/platform:anycpu', ...(testOps ? ['/define:MAESTRO_TEST_OPS'] : []), `/out:${tmp}`, source];
  const result = spawnSync(csc, args, { shell: false, windowsHide: true, encoding: 'utf8', timeout: 120000, env: { SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR, TEMP: process.env.TEMP, TMP: process.env.TMP } });
  if (result.status !== 0) { fs.rmSync(tmp, { force: true }); throw Error(`Compilação do helper falhou:\n${result.stdout}${result.stderr}`); }
  fs.renameSync(tmp, out);
  return csc;
}

// Binário de produção (empacotado): sempre sem operações de teste.
function build() {
  const csc = compile(exe);
  const manifest = { version: 1, file: 'bin/maestro-fs-helper.exe', sha256: sha256(exe), sourceSha256: sha256(source), compiler: csc, builtAt: new Date().toISOString() };
  fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n');
  return manifest;
}

// Binário de teste: inclui 'hold'. Nunca é gravado em native/ (de onde sai o pacote) nem fixado no manifesto.
function buildTestHelper(out) {
  const target = path.resolve(out), rel = path.relative(native, target);
  if (!rel.startsWith('..') && !path.isAbsolute(rel)) throw Error('O helper de teste não pode ser gravado dentro de native/.');
  compile(target, { testOps: true });
  return target;
}

if (require.main === module) {
  const current = state();
  if (process.argv.includes('--check')) {
    console.log(current.current ? `Helper atualizado: ${current.manifest.sha256}` : `Helper desatualizado: ${current.reason}`);
    process.exitCode = current.current ? 0 : 1;
  } else {
    const manifest = current.current ? current.manifest : build();
    console.log(`Helper ${current.current ? 'já estava atualizado' : 'compilado'}: ${manifest.sha256}`);
  }
}
module.exports = { build, buildTestHelper, state, compilerPath, source, exe, manifestFile };
