// Verifica um app empacotado: Electron Fuses no binário, ASAR obrigatório e assinatura Authenticode.
// Uso: node scripts/verify-package.js <pasta win-unpacked> [--require-signature] [--publisher "Nome"]
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SENTINEL = Buffer.from('dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX');
// Índices do fuse wire V1 (@electron/fuses) e o valor exigido ('0' desligado, '1' ligado).
const REQUIRED_FUSES = Object.freeze({ 0: ['RunAsNode', '0'], 1: ['EnableCookieEncryption', '1'], 2: ['EnableNodeOptionsEnvironmentVariable', '0'], 3: ['EnableNodeCliInspectArguments', '0'], 4: ['EnableEmbeddedAsarIntegrityValidation', '1'], 5: ['OnlyLoadAppFromAsar', '1'], 8: ['WasmTrapHandlers', '1'] });

function readFuses(exe) {
  const data = fs.readFileSync(exe);
  const at = data.indexOf(SENTINEL);
  if (at === -1 || data.indexOf(SENTINEL, at + 1) !== -1) throw Error('Sentinela de fuses ausente ou duplicada.');
  const pos = at + SENTINEL.length, version = data[pos], length = data[pos + 1];
  // Versão é byte numérico (FuseVersion.V1 = 1), como em @electron/fuses.
  if (version !== 1 || !length || pos + 2 + length > data.length) throw Error('Fuse wire inválido.');
  return { version, wire: [...data.subarray(pos + 2, pos + 2 + length)].map(b => String.fromCharCode(b)) };
}

function verifyFuses(exe) {
  const failures = [];
  const { wire } = readFuses(exe);
  for (const [index, [name, expected]] of Object.entries(REQUIRED_FUSES)) if (wire[index] !== expected) failures.push(`Fuse ${name} = ${wire[index] ?? 'ausente'} (exigido ${expected}).`);
  return { wire: wire.join(''), failures };
}

function verifyAsar(resources, { requireHelper = true } = {}) {
  const failures = [], asarFile = path.join(resources, 'app.asar');
  if (!fs.existsSync(asarFile)) return { failures: ['resources/app.asar ausente.'] };
  if (fs.existsSync(path.join(resources, 'app'))) failures.push('Pasta resources/app presente: código fora do ASAR.');
  const entries = new Set(require('@electron/asar').listPackage(asarFile).map(x => x.replace(/\\/g, '/')));
  for (const required of ['/package.json', '/main/index.js', '/preload/index.js', ...(requireHelper ? ['/native/fs-helper.json'] : [])]) if (!entries.has(required)) failures.push(`ASAR sem ${required}.`);
  if (!requireHelper && [...entries].some(entry => entry.startsWith('/native/'))) failures.push('Build local contém componente nativo privilegiado no ASAR.');
  return { entries: entries.size, failures };
}

// Literais que só existem no build de teste do helper (/define:MAESTRO_TEST_OPS): a operação 'hold' e o
// marcador 'testOps' da resposta de 'version'. O .NET grava literais em UTF-16LE. Checagem estática: nada é executado.
const HELPER_TEST_MARKERS = Object.freeze(['hold', 'testOps'].map(text => Buffer.from(text, 'utf16le')));
// Palavra inteira: o código UTF-16 antes e depois do marcador não pode ser letra ASCII ('threshold' não conta como 'hold').
const letterAt = (bytes, i) => i >= 0 && i + 1 < bytes.length && bytes[i + 1] === 0 && /[A-Za-z]/.test(String.fromCharCode(bytes[i]));
const helperHasTestOps = bytes => HELPER_TEST_MARKERS.some(marker => {
  for (let i = bytes.indexOf(marker); i !== -1; i = bytes.indexOf(marker, i + 1)) if (!letterAt(bytes, i - 2) && !letterAt(bytes, i + marker.length)) return true;
  return false;
});

// Helper nativo: executável fora do ASAR (app.asar.unpacked) com SHA-256 igual ao fixado no manifesto dentro do ASAR
// e sem operações de teste.
function verifyHelper(resources) {
  const failures = [], exe = path.join(resources, 'app.asar.unpacked', 'native', 'bin', 'maestro-fs-helper.exe');
  let manifest;
  try { manifest = JSON.parse(require('@electron/asar').extractFile(path.join(resources, 'app.asar'), path.join('native', 'fs-helper.json')).toString('utf8')); }
  catch { return { exe, failures: ['Manifesto do helper nativo ausente ou ilegível no ASAR.'] }; }
  if (!fs.existsSync(exe)) failures.push('Executável do helper nativo ausente em app.asar.unpacked.');
  else {
    const bytes = fs.readFileSync(exe);
    if (require('node:crypto').createHash('sha256').update(bytes).digest('hex') !== manifest.sha256) failures.push('Hash do helper nativo não corresponde ao manifesto.');
    if (helperHasTestOps(bytes)) failures.push('Helper nativo contém operações de teste (build de teste empacotado).');
  }
  return { exe, sha256: manifest.sha256, failures };
}

// Consulta Authenticode pelo PowerShell do sistema; o caminho vai por variável de ambiente, nunca interpolado.
function verifySignature(file, { publisher, platform = process.platform, run = spawnSync } = {}) {
  if (platform !== 'win32') return { status: 'Unavailable', failures: ['Authenticode só pode ser verificado no Windows.'] };
  const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const script = '$s = Get-AuthenticodeSignature -LiteralPath $env:MAESTRO_VERIFY_FILE; [pscustomobject]@{ Status = [string]$s.Status; Subject = [string]$s.SignerCertificate.Subject } | ConvertTo-Json -Compress';
  const result = run(ps, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], { env: { SystemRoot: process.env.SystemRoot, MAESTRO_VERIFY_FILE: path.resolve(file) }, encoding: 'utf8', shell: false, windowsHide: true, timeout: 60000 });
  let info;
  try { info = JSON.parse(String(result.stdout || '').trim()); } catch { return { status: 'Error', failures: ['Não foi possível consultar a assinatura Authenticode.'] }; }
  const failures = [];
  if (info.Status !== 'Valid') failures.push(`Assinatura Authenticode não válida: ${info.Status || 'desconhecida'}.`);
  else if (publisher && !new RegExp(`(?:^|, )CN="?${publisher.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"?(?:,|$)`).test(info.Subject)) failures.push('Certificado não corresponde ao publicador configurado.');
  return { status: info.Status, subject: info.Subject || null, failures };
}

function verifyPackage(dir, { requireSignature = false, requireHelper = true, publisher, exeName = 'Maestro.exe', signature = verifySignature } = {}) {
  const exe = path.join(dir, exeName), report = { exe, failures: [] };
  if (!fs.existsSync(exe)) return { ...report, failures: [`${exeName} ausente.`] };
  try { report.fuses = verifyFuses(exe); report.failures.push(...report.fuses.failures); } catch (error) { report.failures.push(error.message); }
  try { report.asar = verifyAsar(path.join(dir, 'resources'), { requireHelper }); report.failures.push(...report.asar.failures); } catch (error) { report.failures.push(`ASAR ilegível: ${error.message}`); }
  if (requireHelper) { report.helper = verifyHelper(path.join(dir, 'resources')); report.failures.push(...report.helper.failures); }
  else if (fs.existsSync(path.join(dir, 'resources', 'app.asar.unpacked', 'native'))) report.failures.push('Build local contém helper nativo privilegiado fora do ASAR.');
  if (requireSignature) {
    report.signature = signature(exe, { publisher }); report.failures.push(...report.signature.failures);
    if (requireHelper && fs.existsSync(report.helper.exe)) { report.helperSignature = signature(report.helper.exe, { publisher }); report.failures.push(...report.helperSignature.failures.map(x => `Helper: ${x}`)); }
  }
  report.ok = report.failures.length === 0;
  return report;
}

if (require.main === module) {
  const argv = process.argv.slice(2), dir = argv.find(x => !x.startsWith('--'));
  const publisherAt = argv.indexOf('--publisher');
  if (!dir) { console.error('Informe a pasta do app empacotado.'); process.exit(2); }
  const report = verifyPackage(path.resolve(dir), { requireSignature: argv.includes('--require-signature'), publisher: publisherAt >= 0 ? argv[publisherAt + 1] : undefined });
  console.log(JSON.stringify(report, null, 2));
  process.exitCode = report.ok ? 0 : 1;
}
module.exports = { SENTINEL, REQUIRED_FUSES, readFuses, verifyFuses, verifyAsar, verifyHelper, helperHasTestOps, verifySignature, verifyPackage };
