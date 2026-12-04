// P0: análise local e conservadora. Nenhum conteúdo descoberto é executado.
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const crypto = require('node:crypto');
const YAML = require('yaml');
const { defaultFsOps } = require('./win-fs');

const LIMITS = Object.freeze({ files: 1000, bytes: 50 * 1024 * 1024, file: 10 * 1024 * 1024, skill: 2 * 1024 * 1024, yaml: 64 * 1024, depth: 12, ms: 15000, backup: 100 * 1024 * 1024, backupTotal: 1024 * 1024 * 1024, backupCount: 1000, quarantineTotal: 512 * 1024 * 1024, quarantineCount: 200, retainRefusedArtifacts: 20, retainBackupsPerSkill: 20, logRetentionDays: 30 });
const reserved = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i;
function validName(name) {
  return typeof name === 'string' && name.length <= 120 && /^[\p{L}\p{N}][\p{L}\p{N}._ -]*$/u.test(name) && !/[. ]$/.test(name) && !reserved.test(name) && name !== '.' && name !== '..' && name !== '_removidas';
}
function safeEntry(name) {
  if (!validName(name) || name.includes(':')) throw Error('Nome de arquivo inseguro.');
}
function redact(value) {
  return String(value).replace(/(?:gh[pousr]_|github_pat_|AKIA)[A-Za-z0-9_]{12,}/g, '[REDACTED]')
    .replace(/(token|password|secret|api[_-]?key)\s*[:=]\s*\S+/gi, '$1=[REDACTED]').slice(0, 12000);
}
class SecurityPolicy {
  // Só um veredito normalizado, aprovado, sem achados e vinculado ao hash inventariado libera ativação.
  static assert(result, expectedSha256) {
    const r = ScannerAdapter.validate(result);
    if (r.status !== 'approved' || r.findings.length) throw Error('Análise incompleta ou reprovada; ativação bloqueada.');
    if (expectedSha256 !== undefined && (!/^[a-f0-9]{64}$/.test(expectedSha256) || r.sha256 !== expectedSha256)) throw Error('Veredito não corresponde ao artefato inventariado; ativação bloqueada.');
    return r;
  }
}
class ArtifactInventory {
  async inspect(root, limits = LIMITS, { allowDisabled = false } = {}) {
    const started = Date.now(), hash = crypto.createHash('sha256');
    const result = { files: 0, bytes: 0, findings: [], sha256: null };
    const walk = async (dir, depth) => {
      if (depth > limits.depth || Date.now() - started > limits.ms) throw Error('Limite de profundidade ou tempo excedido.');
      const entries = (await fsp.readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        safeEntry(entry.name);
        const file = path.join(dir, entry.name);
        const stat = await fsp.lstat(file);
        if (stat.isSymbolicLink() || (!stat.isDirectory() && !stat.isFile()) || stat.nlink > 1) throw Error('Link, reparse point ou tipo de arquivo inseguro.');
        if (stat.isDirectory()) { await walk(file, depth + 1); continue; }
        result.files++; result.bytes += stat.size;
        if (result.files > limits.files || result.bytes > limits.bytes || stat.size > limits.file) throw Error('Limite de arquivos ou bytes excedido.');
        if ((entry.name === 'SKILL.md' || entry.name === 'SKILL.md.disabled') && stat.size > limits.skill) throw Error('SKILL.md excede o limite.');
        // Caminho e tamanho delimitados antes do conteúdo: {x:"yz"} e {xy:"z"} não colidem.
        hash.update(`${path.relative(root, file)}\0${stat.size}\0`);
        const stream = fs.createReadStream(file);
        for await (const chunk of stream) { if (Date.now() - started > limits.ms) { stream.destroy(); throw Error('Tempo de análise excedido.'); } hash.update(chunk); }
        const after = await fsp.lstat(file);
        if (after.dev !== stat.dev || after.ino !== stat.ino || after.size !== stat.size || after.mtimeMs !== stat.mtimeMs) throw Error('Arquivo mudou durante a análise.');
      }
    };
    const rootStat = await fsp.lstat(root);
    if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) throw Error('Origem não é diretório seguro.');
    await walk(root, 0);
    // Skill desligada (SKILL.md.disabled) só é aceita quando o chamador permite (restauração de backup).
    let skill = path.join(root, 'SKILL.md');
    if (allowDisabled && !(await exists(skill))) skill += '.disabled';
    const stat = await fsp.lstat(skill);
    if (!stat.isFile() || stat.nlink > 1 || stat.size > limits.skill) throw Error('Manifesto inseguro.');
    const raw = await fsp.readFile(skill, 'utf8');
    const match = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?=\r?\n|$)/.exec(raw);
    if (!match || Buffer.byteLength(match[1]) > limits.yaml) throw Error('Frontmatter ausente ou excessivo.');
    const doc = YAML.parseDocument(match[1], { uniqueKeys: true, maxAliasCount: 0 });
    const values = doc.toJS({ maxAliasCount: 0 });
    if (doc.errors.length || !values || typeof values.description !== 'string') throw Error('YAML inválido.');
    result.sha256 = hash.digest('hex');
    return result;
  }
}
const SCAN_STATES = Object.freeze(['pending', 'approved', 'rejected', 'inconclusive']);
// Interface sem fornecedor: nenhum scanner externo é integrado na P0.
class ScannerAdapter {
  async scan(_artifact, _inventory) { return { status: 'inconclusive', findings: ['Nenhum scanner aprovado configurado.'] }; }
  // Devolve sempre um objeto novo; qualquer forma inesperada vira "inconclusive".
  static validate(result) {
    const invalid = reason => ({ status: 'inconclusive', findings: [reason], sha256: null });
    if (!result || typeof result !== 'object' || Array.isArray(result)) return invalid('Resposta do scanner inválida.');
    const { status, findings, sha256 } = result;
    if (!SCAN_STATES.includes(status) || !Array.isArray(findings) || findings.length > 200 || findings.some(x => typeof x !== 'string' || x.length > 2000)) return invalid('Resposta do scanner inválida.');
    if (sha256 != null && (typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256))) return invalid('Hash do scanner inválido.');
    const clean = { status, findings: findings.map(x => redact(x)), sha256: sha256 ?? null };
    if (status === 'approved' && clean.findings.length) clean.status = 'rejected';
    return clean;
  }
  // Ausência, exceção, timeout, cancelamento ou resposta inválida nunca aprovam.
  // O scanner recebe um AbortSignal; ao esgotar o tempo, ele é cancelado (não apenas ignorado).
  static async run(scanner, artifact, inventory, { timeoutMs = 60000, signal } = {}) {
    if (!scanner || typeof scanner.scan !== 'function') return { status: 'inconclusive', findings: ['Scanner ausente.'], sha256: null };
    let timer;
    const controller = new AbortController();
    const cancel = () => controller.abort(Error('Análise cancelada.'));
    if (signal?.aborted) return { status: 'inconclusive', findings: ['Análise cancelada.'], sha256: null };
    signal?.addEventListener('abort', cancel, { once: true });
    try {
      const timeout = new Promise(resolve => { timer = setTimeout(() => { resolve({ status: 'inconclusive', findings: ['Tempo de análise esgotado.'], sha256: null }); controller.abort(Error('Tempo de análise esgotado.')); }, timeoutMs); });
      const cancelled = new Promise(resolve => controller.signal.addEventListener('abort', () => resolve({ status: 'inconclusive', findings: ['Análise cancelada.'], sha256: null }), { once: true }));
      const verdict = ScannerAdapter.validate(await Promise.race([Promise.resolve().then(() => scanner.scan(artifact, inventory, { signal: controller.signal })), timeout, cancelled]));
      if (controller.signal.aborted) return { status: 'inconclusive', findings: [signal?.aborted ? 'Análise cancelada.' : 'Tempo de análise esgotado.'], sha256: null };
      // O hash vinculado ao veredito é sempre o do inventário local, nunca um valor inventado pelo scanner.
      if (verdict.status === 'approved' && verdict.sha256 !== inventory?.sha256) return { status: 'inconclusive', findings: ['Veredito sem vínculo com o inventário.'], sha256: null };
      return verdict;
    } catch (error) { return { status: 'inconclusive', findings: [`Falha do scanner: ${redact(error?.message || error).slice(0, 500)}`], sha256: null }; }
    finally { clearTimeout(timer); signal?.removeEventListener('abort', cancel); }
  }
}
// Mede uma árvore sem seguir links; interrompe ao passar do limite.
async function measureTree(dir, { cap = Infinity, depthLimit = 32 } = {}) {
  const total = { bytes: 0, entries: 0 };
  const walk = async (file, depth) => {
    if (depth > depthLimit) throw Error('Árvore excede a profundidade permitida.');
    const st = await fsp.lstat(file);
    if (st.isSymbolicLink() || (!st.isFile() && !st.isDirectory())) throw Error('Área contém link ou reparse point; medição recusada.');
    total.entries++;
    if (st.isFile()) { total.bytes += st.size; if (total.bytes > cap) throw Error('Quota excedida.'); return; }
    for (const name of await fsp.readdir(file)) await walk(path.join(file, name), depth + 1);
  };
  await walk(dir, 0);
  return total;
}
const QUARANTINE_STATUS = 'status.json';
const ARTIFACT_NAME = /^artifact-[A-Za-z0-9]{6}$/;
// Artefatos em análise neste processo: nunca entram como candidatos de limpeza.
const IN_FLIGHT = new Set();
class QuarantineManager {
  constructor(dataDir, limits = LIMITS) { this.root = path.join(dataDir, 'quarantine'); this.limits = limits; }
  // Lista artefatos: 'refused' (recusado e marcado), 'concluded' (pasta vazia após promoção) ou 'unknown' (sem status).
  async artifacts() {
    if (!(await exists(this.root))) return [];
    const list = [];
    for (const name of await fsp.readdir(this.root)) {
      if (!ARTIFACT_NAME.test(name)) continue;
      const dir = path.join(this.root, name), st = await fsp.lstat(dir);
      if (!st.isDirectory() || st.isSymbolicLink()) continue;
      const entries = (await fsp.readdir(dir)).filter(n => n !== QUARANTINE_STATUS);
      let status = null;
      try { status = JSON.parse(await fsp.readFile(path.join(dir, QUARANTINE_STATUS), 'utf8')); } catch {}
      const state = entries.length === 0 ? 'concluded' : status?.status === 'refused' ? 'refused' : 'unknown';
      list.push({ path: dir, state, at: Date.parse(status?.at) || st.mtimeMs, skill: typeof status?.skill === 'string' ? status.skill : null, operation: typeof status?.operation === 'string' ? status.operation : null, inFlight: IN_FLIGHT.has(dir) });
    }
    return list;
  }
  // Quota global da quarentena (inclui cópias de rollback): bytes e quantidade de artefatos. Nada é apagado aqui;
  // o erro tem código próprio para que o fluxo ofereça a limpeza confirmada.
  async assertQuota(incomingBytes) {
    if (!(await exists(this.root))) return;
    const quotaError = () => Object.assign(Error('Quota da quarentena atingida; revise os artefatos em quarentena antes de continuar.'), { code: 'QUARANTINE_QUOTA' });
    let used;
    try { used = await measureTree(this.root, { cap: this.limits.quarantineTotal }); } catch (e) { throw e.message === 'Quota excedida.' ? quotaError() : e; }
    // Pastas vazias de promoções concluídas não ocupam espaço e não contam na quantidade.
    let artifacts = (await this.artifacts()).filter(a => a.state !== 'concluded').length;
    if (await exists(path.join(this.root, 'rollback'))) artifacts += (await fsp.readdir(path.join(this.root, 'rollback'))).length;
    if (used.bytes + incomingBytes > this.limits.quarantineTotal || artifacts >= this.limits.quarantineCount) throw quotaError();
  }
  artifactOf(staged) {
    const dir = path.dirname(path.resolve(staged));
    if (path.dirname(dir) !== this.root || !ARTIFACT_NAME.test(path.basename(dir))) throw Error('Artefato fora da quarentena.');
    return dir;
  }
  // Marca o artefato como recusado (operação, skill, motivo). Não apaga nada.
  async markRefused(staged, { operation, skill, reason }) {
    const dir = this.artifactOf(staged);
    await fsp.writeFile(path.join(dir, QUARANTINE_STATUS), JSON.stringify({ status: 'refused', operation: String(operation), skill: String(skill), reason: redact(reason || '').slice(0, 300), at: new Date().toISOString() }), { mode: 0o600 });
  }
  release(staged) { try { IN_FLIGHT.delete(this.artifactOf(staged)); } catch {} }
  async stage(source, name, { incomingBytes = 0 } = {}) {
    safeEntry(name);
    if (!Number.isFinite(incomingBytes) || incomingBytes < 0) throw Error('Tamanho de entrada inválido.');
    await this.assertQuota(incomingBytes);
    await fsp.mkdir(this.root, { recursive: true, mode: 0o700 });
    const dest = await fsp.mkdtemp(path.join(this.root, 'artifact-'));
    IN_FLIGHT.add(dest);
    // Falha fechada: link, junction, reparse point visível ou hardlink interrompe a cópia (antes eram ignorados em silêncio).
    const filter = async file => { const st = await fsp.lstat(file); if (st.isSymbolicLink() || (!st.isFile() && !st.isDirectory()) || (st.isFile() && st.nlink > 1)) throw Error('Link, reparse point ou hardlink na origem; cópia para quarentena recusada.'); return true; };
    try { await fsp.cp(source, path.join(dest, name), { recursive: true, errorOnExist: true, force: false, dereference: false, verbatimSymlinks: true, filter }); return path.join(dest, name); }
    catch (error) {
      // Retém o staging para inspeção (não apaga), marcado como recusado para entrar na política de limpeza confirmada.
      IN_FLIGHT.delete(dest);
      await fsp.writeFile(path.join(dest, QUARANTINE_STATUS), JSON.stringify({ status: 'refused', operation: 'copy', skill: name, reason: redact(error.message).slice(0, 300), at: new Date().toISOString() }), { mode: 0o600 }).catch(() => {});
      throw error;
    }
  }
}
// Quota cheia: oferece a limpeza confirmada (confirmCleanup) e repete a operação uma vez. Sem confirmação, nada muda.
async function withQuarantineRoom(operation, confirmCleanup) {
  try { return await operation(); }
  catch (error) {
    if (error?.code !== 'QUARANTINE_QUOTA') throw error;
    const deleted = await confirmCleanup();
    if (!deleted) throw error;
    return operation();
  }
}
// Promoção transacional: staging -> journal durável -> validação -> troca por rename -> verificação -> commit.
// As trocas usam as operações de arquivo da plataforma: no Windows, o helper nativo por handle; sem helper
// verificado, promoção e recuperação ficam bloqueadas.
const TX_PHASES = Object.freeze(['prepared', 'validated', 'old-moved', 'promoted', 'verified']);
const sha = text => crypto.createHash('sha256').update(text).digest('hex');
// Locks em uso neste processo: recover() nunca remove o lock de uma promoção em andamento.
const ACTIVE_LOCKS = new Set();
function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}
class ArtifactTransaction {
  constructor(root, { targetRoot, platform = process.platform, ops = defaultFsOps(), onPhase = null, inventory = new ArtifactInventory() } = {}) {
    if (typeof targetRoot !== 'string' || !path.isAbsolute(targetRoot)) throw Error('Transação exige raiz de destino absoluta.');
    this.root = path.resolve(root); this.targetRoot = path.resolve(targetRoot);
    this.journal = path.join(this.root, 'transaction.json'); this.lock = path.join(this.root, 'transaction.lock');
    this.rollbackRoot = path.join(this.root, 'rollback');
    this.platform = platform; this.ops = ops; this.blocked = !ops || ops.blocked === true;
    this.onPhase = onPhase; this.inventory = inventory;
  }
  assertPlatform(action) { if (this.blocked) throw Error(`${action} bloqueada: validação por handle nativo indisponível (${this.ops?.reason || 'sem operações de arquivo verificadas'}).`); }
  rootOf(file) {
    if (file.startsWith(this.root + path.sep)) return this.root;
    if (path.dirname(file) === this.targetRoot) return this.targetRoot;
    throw Error('Operação fora das raízes da transação.');
  }
  async move(from, to) { this.ops.move(this.rootOf(from), from, this.rootOf(to), to); }
  async acquireLock() {
    const fh = await fsp.open(this.lock, 'wx', 0o600).catch(e => { throw e.code === 'EEXIST' ? Error('Outra transação está ativa ou pendente de recuperação.') : e; });
    try { await fh.writeFile(JSON.stringify({ pid: process.pid, token: crypto.randomBytes(8).toString('hex') })); await fh.sync(); } finally { await fh.close(); }
    ACTIVE_LOCKS.add(this.lock);
  }
  async lockOwner() {
    try { const owner = JSON.parse(await fsp.readFile(this.lock, 'utf8')); return Number.isInteger(owner?.pid) ? owner : null; }
    catch (e) { return null; }
  }
  within(file) { const r = path.resolve(file); return r.startsWith(this.root + path.sep) && r !== this.journal && r !== this.lock ? r : null; }
  target(file) { const r = path.resolve(file); if (path.dirname(r) !== this.targetRoot || !validName(path.basename(r))) throw Error('Destino fora da raiz autorizada.'); return r; }
  async syncDir(dir) {
    if (this.platform === 'win32') return; // Windows não permite fsync de diretório via Node; ver SECURITY-P0.md.
    const fh = await fsp.open(dir, 'r'); try { await fh.sync(); } finally { await fh.close(); }
  }
  async writeJournal(record) {
    const body = JSON.stringify(record), tmp = this.journal + '.tmp';
    const fh = await fsp.open(tmp, 'w', 0o600);
    try { await fh.writeFile(JSON.stringify({ body, sha256: sha(body) })); await fh.sync(); } finally { await fh.close(); }
    await fsp.rename(tmp, this.journal); await this.syncDir(this.root);
  }
  async readJournal() {
    let raw; try { raw = await fsp.readFile(this.journal, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
    let record;
    try { const outer = JSON.parse(raw); if (typeof outer.body !== 'string' || sha(outer.body) !== outer.sha256) throw Error(); record = JSON.parse(outer.body); }
    catch { throw Error('Journal inválido ou corrompido; recuperação bloqueada.'); }
    if (record?.version !== 1 || !TX_PHASES.includes(record.phase) || typeof record.hadActive !== 'boolean' || !/^[a-f0-9]{64}$/.test(record.expectedSha256)) throw Error('Journal inválido ou corrompido; recuperação bloqueada.');
    if (typeof record.staged !== 'string' || typeof record.backup !== 'string' || typeof record.active !== 'string' || !this.within(record.staged) || !path.resolve(record.backup).startsWith(this.rollbackRoot + path.sep)) throw Error('Journal fora da raiz autorizada.');
    this.target(record.active);
    return record;
  }
  async phase(record, phase) { record.phase = phase; await this.writeJournal(record); if (this.onPhase) await this.onPhase(phase, { ...record }); }
  async assertSameVolume(staged) {
    const [s, r, t] = await Promise.all([fsp.lstat(staged), fsp.lstat(this.root), fsp.lstat(this.targetRoot)]);
    if (!s.isDirectory() || s.isSymbolicLink() || !r.isDirectory() || r.isSymbolicLink() || !t.isDirectory() || t.isSymbolicLink()) throw Error('Staging ou destino não é diretório seguro.');
    if (s.dev !== t.dev || r.dev !== t.dev) throw Error('Staging e destino precisam estar no mesmo volume para troca atômica.');
    // Detecta junction/link em ancestrais abaixo da raiz (checagem estática; não elimina TOCTOU).
    const norm = p => (this.platform === 'win32' ? p.toLowerCase() : p);
    const rootReal = await fsp.realpath(this.root);
    if (norm(await fsp.realpath(staged)) !== norm(path.join(rootReal, path.relative(this.root, staged)))) throw Error('Staging não é diretório seguro: caminho contém link ou reparse point.');
  }
  async digest(folder) { return (await this.inventory.inspect(folder, LIMITS, { allowDisabled: true })).sha256; }
  async promote(source, target, { verdict, expectedSha256 } = {}) {
    this.assertPlatform('Promoção');
    // Estado pendente tem precedência sobre qualquer outra checagem: só recover() o resolve.
    if (await exists(this.journal) || await exists(this.lock)) throw Error('Transação pendente ou ativa; execute a recuperação antes de promover.');
    const staged = this.within(source), active = this.target(target);
    if (!staged || staged.startsWith(this.rollbackRoot + path.sep)) throw Error('Staging fora da área autorizada.');
    SecurityPolicy.assert(verdict, expectedSha256);
    await this.assertSameVolume(staged);
    await fsp.mkdir(this.rollbackRoot, { recursive: true, mode: 0o700 });
    await this.acquireLock();
    // Com journal existente, o lock permanece em disco: só recover() libera um estado pendente.
    if (await exists(this.journal)) { ACTIVE_LOCKS.delete(this.lock); throw Error('Transação pendente; execute a recuperação antes de promover.'); }
    const id = crypto.randomBytes(8).toString('hex');
    const record = { version: 1, id, phase: 'prepared', staged, active, backup: path.join(this.rollbackRoot, `${path.basename(active)}-${id}`), expectedSha256, hadActive: await exists(active) };
    try {
      await this.phase(record, 'prepared');
      if (await this.digest(staged) !== expectedSha256) throw Error('Staging mudou após a análise; promoção cancelada.');
      await this.phase(record, 'validated');
      if (record.hadActive) { await this.move(active, record.backup); await this.phase(record, 'old-moved'); }
      if (await exists(active)) throw Error('Destino reapareceu durante a promoção; promoção cancelada.');
      await this.move(staged, active); await this.syncDir(this.targetRoot);
      await this.phase(record, 'promoted');
      if (await this.digest(active) !== expectedSha256) throw Error('Artefato ativo diverge do aprovado; revertendo.');
      await this.phase(record, 'verified');
      await this.finish();
      return { active, rollback: record.hadActive ? record.backup : null };
    } catch (error) {
      try { await this.rollback(record); await this.finish(); }
      catch (rollbackError) { ACTIVE_LOCKS.delete(this.lock); throw Error(`${error.message} Rollback incompleto (${rollbackError.message}); journal preservado para recuperação.`); }
      throw error;
    }
  }
  // Decide pelo journal e pelo estado em disco; nunca apaga a versão anterior nem o staging.
  async rollback(record) {
    const i = TX_PHASES.indexOf(record.phase);
    const mayHavePromoted = i >= 2 || (i === 1 && !record.hadActive);
    const mayHaveMovedOld = record.hadActive && i >= 1;
    if (mayHavePromoted && !(await exists(record.staged)) && await exists(record.active)) await this.move(record.active, record.staged);
    if (mayHaveMovedOld && await exists(record.backup) && !(await exists(record.active))) await this.move(record.backup, record.active);
    const ok = record.hadActive ? (await exists(record.active)) && !(await exists(record.backup)) : !(await exists(record.active));
    if (!ok || !(await exists(record.staged))) throw Error('Estado inconsistente após rollback; intervenção manual necessária.');
  }
  async finish() {
    await fsp.rm(this.journal, { force: true }); await fsp.rm(this.journal + '.tmp', { force: true });
    await this.syncDir(this.root); await fsp.rm(this.lock, { force: true }); ACTIVE_LOCKS.delete(this.lock);
  }
  // Há journal ou lock em disco (transação pendente ou em andamento)?
  async pending() { return (await exists(this.journal)) || (await exists(this.lock)); }
  // Executar na inicialização. Nunca remove o lock de uma promoção ativa (neste ou em outro processo vivo).
  async recover() {
    this.assertPlatform('Recuperação');
    if (ACTIVE_LOCKS.has(this.lock)) throw Error('Promoção em andamento neste processo; recuperação recusada.');
    const owner = await this.lockOwner();
    if (owner && owner.pid !== process.pid && pidAlive(owner.pid)) throw Error('Transação ativa em outro processo; recuperação recusada.');
    const record = await this.readJournal();
    if (!record) { await fsp.rm(this.journal + '.tmp', { force: true }); await fsp.rm(this.lock, { force: true }); return 'clean'; }
    if (record.phase === 'verified') {
      if (await this.digest(record.active) !== record.expectedSha256) throw Error('Artefato ativo diverge do aprovado; recuperação bloqueada.');
      await this.finish(); return 'committed';
    }
    await this.rollback(record); await this.finish(); return 'rolled-back';
  }
}
async function exists(file) { try { await fsp.lstat(file); return true; } catch (e) { if (e.code === 'ENOENT') return false; throw e; } }
// Retenção limitada: ao atingir o limite, bloqueia; só exclui rotacionados antigos com política explícita.
class AuditLogger {
  constructor(dataDir, { maxBytes = 1024 * 1024, maxRotated = 10, deleteOldest = false } = {}) {
    if (!Number.isInteger(maxBytes) || maxBytes < 16384 || !Number.isInteger(maxRotated) || maxRotated < 1 || maxRotated > 1000) throw Error('Política de retenção inválida.');
    this.file = path.join(dataDir, 'security-audit.jsonl'); Object.assign(this, { maxBytes, maxRotated, deleteOldest: deleteOldest === true });
    this.queue = Promise.resolve();
  }
  // Rotacionados mais antigos que N dias (pelo carimbo do nome). Só lista; exclusão exige confirmação explícita.
  async olderThan(days, now = Date.now()) {
    const limit = now - days * 24 * 60 * 60 * 1000;
    return (await this.rotated()).filter(file => Number(path.basename(file).split('.')[2].split('-')[0]) < limit);
  }
  async rotated() {
    const dir = path.dirname(this.file), pattern = /^security-audit\.jsonl\.\d{13}-[a-f0-9]{8}\.old$/;
    let names = []; try { names = await fsp.readdir(dir); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    return names.filter(n => pattern.test(n)).sort().map(n => path.join(dir, n));
  }
  // Gravações serializadas: rotações concorrentes não se sobrepõem.
  record(event) { const next = this.queue.then(() => this.write(event)); this.queue = next.catch(() => {}); return next; }
  async write(event) {
    const line = JSON.stringify({ at: new Date().toISOString(), event: redact(event) }) + '\n';
    let size = 0; try { const st = await fsp.lstat(this.file); if (!st.isFile() || st.nlink > 1) throw Error('Log de auditoria inseguro.'); size = st.size; } catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (size && size + Buffer.byteLength(line) > this.maxBytes) {
      const old = await this.rotated();
      if (old.length >= this.maxRotated) {
        if (!this.deleteOldest) throw Error('Quota de logs de auditoria atingida; a política não autoriza exclusão.');
        for (const file of old.slice(0, old.length - this.maxRotated + 1)) { const st = await fsp.lstat(file); if (!st.isFile() || st.nlink > 1) throw Error('Log rotacionado inseguro; retenção bloqueada.'); await fsp.unlink(file); }
      }
      await fsp.rename(this.file, `${this.file}.${Date.now()}-${crypto.randomBytes(4).toString('hex')}.old`);
    }
    await fsp.appendFile(this.file, line, { mode: 0o600 });
  }
}
module.exports = { LIMITS, validName, redact, SecurityPolicy, ArtifactInventory, ScannerAdapter, QuarantineManager, ArtifactTransaction, AuditLogger, SCAN_STATES, TX_PHASES, measureTree, exists, withQuarantineRoom };
