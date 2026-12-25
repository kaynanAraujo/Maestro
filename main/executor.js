const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { redact } = require('./security');

async function sha256(file) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
// Contenção de descendentes. POSIX: grupo de processos próprio, encerrado inteiro com SIGKILL.
// Windows: só com provedor nativo de Job Object (KILL_ON_JOB_CLOSE); sem ele a execução é recusada.
function processGroupContainment() {
  return {
    spawnOptions: { detached: true },
    attach() {},
    terminate(child) { try { process.kill(-child.pid, 'SIGKILL'); } catch (e) { if (e.code !== 'ESRCH') throw e; } }
  };
}
function defaultContainment(platform = process.platform) { return platform === 'win32' ? null : processGroupContainment(); }
async function execute({ executable, expectedSha256, args = [], cwd, timeoutMs = 30000, maxOutput = 65536, signal, spawnImpl = spawn, containment = defaultContainment() }) {
  if (!path.isAbsolute(executable) || !/^[a-f0-9]{64}$/i.test(expectedSha256) || !Array.isArray(args) || args.length > 64 || args.some(x => typeof x !== 'string' || x.length > 4096 || /[\r\n\0]/.test(x))) throw Error('Executor: configuração inválida.');
  if (!path.isAbsolute(cwd) || timeoutMs < 1 || timeoutMs > 120000 || maxOutput < 1 || maxOutput > 262144) throw Error('Executor: limites inválidos.');
  if (!containment || typeof containment.attach !== 'function' || typeof containment.terminate !== 'function') throw Error('Executor bloqueado: sem contenção de processos descendentes (Job Object) nesta plataforma.');
  // Provedor só pode pedir 'detached' (grupo de processos); nunca shell, env, cwd ou stdio.
  const extra = containment.spawnOptions ?? {};
  if (typeof extra !== 'object' || Array.isArray(extra) || Object.keys(extra).some(k => k !== 'detached') || (extra.detached !== undefined && typeof extra.detached !== 'boolean')) throw Error('Executor: opções do provedor de contenção não permitidas.');
  const stat = await fs.promises.lstat(executable), dir = await fs.promises.lstat(cwd);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink > 1 || !dir.isDirectory() || dir.isSymbolicLink() || (await sha256(executable)) !== expectedSha256.toLowerCase()) throw Error('Executor não verificado.');
  const env = Object.fromEntries(['SystemRoot', 'WINDIR', 'TEMP', 'TMP'].filter(k => typeof process.env[k] === 'string').map(k => [k, process.env[k]]));
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(Error('Execução cancelada.'));
    const child = spawnImpl(executable, args, { detached: extra.detached === true, cwd, env, shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '', ended = false;
    // Encerra a árvore inteira; falha de contenção também rejeita.
    const sweep = () => { try { containment.terminate(child); return null; } catch (error) { return error; } };
    try { containment.attach(child); } catch (error) { ended = true; sweep(); try { child.kill('SIGKILL'); } catch {} return reject(Error(`Contenção de processos falhou: ${error.message}`)); }
    const stop = reason => { if (ended) return; ended = true; clearTimeout(timer); signal?.removeEventListener('abort', abort); const err = sweep(); try { child.kill('SIGKILL'); } catch {} reject(Error(err ? `${reason} Encerramento da árvore falhou: ${err.message}` : reason)); };
    const timer = setTimeout(() => stop('Tempo esgotado.'), timeoutMs);
    const abort = () => stop('Execução cancelada.'); signal?.addEventListener('abort', abort, { once: true });
    const collect = chunk => { output += redact(chunk.toString('utf8')); if (output.length > maxOutput) stop('Limite de saída excedido.'); };
    child.stdout?.on('data', collect); child.stderr?.on('data', collect);
    child.on('error', error => { clearTimeout(timer); signal?.removeEventListener('abort', abort); if (!ended) { ended = true; sweep(); reject(error); } });
    // Mesmo em saída normal, descendentes remanescentes do grupo são encerrados.
    child.on('close', code => { clearTimeout(timer); signal?.removeEventListener('abort', abort); if (!ended) { ended = true; const err = sweep(); if (err) reject(Error(`Encerramento da árvore falhou: ${err.message}`)); else resolve({ code, output }); } });
  });
}
module.exports = { execute, sha256, defaultContainment, processGroupContainment };
