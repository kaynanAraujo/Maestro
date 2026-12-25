// Operações de arquivo sensíveis (inspecionar, mover, excluir) por plataforma.
// Windows: somente via helper nativo (native/maestro-fs-helper.exe) com caminho absoluto fixo, SHA-256
// conferido antes de cada execução e argumentos validados. Helper ausente, adulterado ou incompatível
// => todas as mutações ficam bloqueadas (falha fechada).
// POSIX: fs do Node com checagens lstat (sem garantia por handle; ver SECURITY-P0.md).
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const NATIVE_DIR = path.join(__dirname, '..', 'native');
const EXE_NAME = 'maestro-fs-helper.exe';
const sha256File = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
// No app empacotado o executável fica fora do ASAR (asarUnpack); o manifesto fica dentro, protegido pela integridade do ASAR.
const unpacked = file => file.replace(/([\\/])app\.asar([\\/])/, '$1app.asar.unpacked$2');

// Caminho local absoluto e canônico; o helper repete a mesma validação.
function windowsPath(value) {
  if (typeof value !== 'string' || value.length < 3 || value.length > 4000) throw Error('Caminho inválido para operação nativa.');
  if (/[\u0000-\u001f"<>|?*/]/.test(value) || !/^[A-Za-z]:\\/.test(value) || value.indexOf(':', 2) !== -1) throw Error('Caminho inválido para operação nativa.');
  if (path.win32.resolve(value) !== value || (value.length > 3 && value.endsWith('\\'))) throw Error('Caminho não canônico para operação nativa.');
  return value;
}

class WindowsFsHelper {
  constructor({ dir = NATIVE_DIR, timeoutMs = 30000 } = {}) {
    let manifest;
    try { manifest = JSON.parse(fs.readFileSync(path.join(dir, 'fs-helper.json'), 'utf8')); } catch { throw Error('manifesto do helper ausente ou ilegível'); }
    if (manifest?.version !== 1 || manifest.file !== `bin/${EXE_NAME}` || !/^[a-f0-9]{64}$/.test(manifest.sha256)) throw Error('manifesto do helper inválido');
    this.exe = path.resolve(unpacked(path.join(dir, 'bin', EXE_NAME)));
    if (!path.isAbsolute(this.exe)) throw Error('caminho do helper não é absoluto');
    this.sha256 = manifest.sha256; this.timeoutMs = timeoutMs; this.blocked = false;
    this.verify();
    if (this.run(['version']).version !== 1) throw Error('versão do helper incompatível');
  }
  verify() {
    let st; try { st = fs.lstatSync(this.exe); } catch { throw Error('executável do helper ausente'); }
    if (!st.isFile() || st.isSymbolicLink() || st.nlink > 1 || st.size > 1024 * 1024) throw Error('executável do helper inseguro');
    if (sha256File(this.exe) !== this.sha256) throw Error('hash do executável do helper não confere');
  }
  run(args) {
    if (!Array.isArray(args) || args.length > 5 || args.some(x => typeof x !== 'string')) throw Error('Argumentos inválidos para o helper.');
    this.verify(); // hash conferido imediatamente antes de cada execução
    const env = Object.fromEntries(['SystemRoot', 'WINDIR'].filter(k => typeof process.env[k] === 'string').map(k => [k, process.env[k]]));
    const result = spawnSync(this.exe, args, { shell: false, windowsHide: true, env, timeout: this.timeoutMs, maxBuffer: 65536, encoding: 'utf8' });
    if (result.error) throw Error(`Helper nativo não executou: ${result.error.code || result.error.message}`);
    let out;
    try { out = JSON.parse(String(result.stdout).trim().split(/\r?\n/).pop()); } catch { throw Error('Resposta inválida do helper nativo.'); }
    if (!out || out.ok !== true) {
      const error = Error(`Operação nativa recusada: ${out?.error || 'desconhecido'}${out?.win32 ? ` (Win32 ${out.win32})` : ''}.`);
      error.code = out?.error; throw error;
    }
    return out;
  }
  inspect(root, target) { return this.run(['inspect', windowsPath(root), windowsPath(target)]); }
  move(srcRoot, src, dstRoot, dst) { return this.run(['move', windowsPath(srcRoot), windowsPath(src), windowsPath(dstRoot), windowsPath(dst)]); }
  remove(root, target) { return this.run(['delete', windowsPath(root), windowsPath(target)]); }
}

function blockedOps(reason) {
  const fail = () => { throw Error(`Mutação bloqueada no Windows: helper nativo indisponível ou não verificado (${reason}).`); };
  return { blocked: true, reason, inspect: fail, move: fail, remove: fail };
}

// POSIX: sem handle nativo; checagens por lstat e rename/rm que não seguem links.
const inside = (root, file) => { const r = path.resolve(root), f = path.resolve(file); if (!f.startsWith(r + path.sep)) throw Error('Operação fora da raiz autorizada.'); return f; };
const posixOps = Object.freeze({
  blocked: false,
  inspect(root, target) {
    const file = inside(root, target);
    let st; try { st = fs.lstatSync(file); } catch (e) { if (e.code === 'ENOENT') return { ok: true, exists: false }; throw e; }
    return { ok: true, exists: true, directory: st.isDirectory(), reparse: st.isSymbolicLink(), links: st.nlink };
  },
  move(srcRoot, src, dstRoot, dst) {
    const from = inside(srcRoot, src), to = inside(dstRoot, dst), st = fs.lstatSync(from);
    if (st.isSymbolicLink()) throw Error('Operação nativa recusada: source-is-reparse-point.');
    if (st.isFile() && st.nlink > 1) throw Error('Operação nativa recusada: source-is-hardlink.');
    try { fs.lstatSync(to); throw Error('Operação nativa recusada: destination-exists.'); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    fs.renameSync(from, to); return { ok: true, moved: true };
  },
  remove(root, target) { fs.rmSync(inside(root, target), { recursive: true }); return { ok: true }; }
});

function createFsOps({ platform = process.platform, dir } = {}) {
  if (platform !== 'win32') return posixOps;
  try { return new WindowsFsHelper({ dir }); } catch (error) { return blockedOps(error.message); }
}
let shared;
// Instância única por processo (o hash continua conferido a cada operação).
function defaultFsOps() { return (shared ||= createFsOps()); }
module.exports = { WindowsFsHelper, createFsOps, defaultFsOps, blockedOps, posixOps, windowsPath, NATIVE_DIR };
