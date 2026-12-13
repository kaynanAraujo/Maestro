// Operações de arquivos do Maestro. Nenhum caminho vindo da interface é aceito diretamente.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const YAML = require('yaml');
const { commandFor } = require('./commands');
const { CATEGORIES, enrichEntry } = require('./catalog');
const { LIMITS, validName, QuarantineManager, ArtifactInventory, ScannerAdapter, SecurityPolicy, ArtifactTransaction, AuditLogger, redact } = require('./security');
const { defaultFsOps } = require('./win-fs');

const safeName = /^[\p{L}\p{N}][\p{L}\p{N}._ -]*$/u;
const enc = 'utf8';
const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');
const readJson = (file, fallback) => fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, enc)) : fallback;
// Soma bytes de uma árvore sem seguir links (links não são contados nem seguidos).
const treeBytes = file => { const st = fs.lstatSync(file); if (st.isSymbolicLink()) return 0; if (st.isFile()) return st.size; return fs.readdirSync(file).reduce((n, x) => n + treeBytes(path.join(file, x)), 0); };
class Store {
  constructor(dataDir, initialCatalog, { limits = {}, fsOps = defaultFsOps() } = {}) {
    this.dataDir = path.resolve(dataDir);
    // Mover e excluir conteúdo de skills passa por estas operações (no Windows, helper nativo por handle).
    this.fsOps = fsOps;
    this.limits = Object.freeze({ ...LIMITS, ...limits });
    this.catalogFile = path.join(this.dataDir, 'catalogo.json');
    this.profileFile = path.join(this.dataDir, 'perfis.json');
    this.profileJournal = path.join(this.dataDir, 'perfil-transacao.json');
    this.historyFile = path.join(this.dataDir, 'historico.json');
    this.configFile = path.join(this.dataDir, 'configuracoes.json');
    this.stateFile = path.join(this.dataDir, 'estado.json');
    this.formatFile = path.join(this.dataDir, 'formato.json');
    this.errorsFile = path.join(this.dataDir, 'erros.json');
    this.installFile = path.join(this.dataDir, 'instalacoes.json');
    fs.mkdirSync(this.dataDir, { recursive: true });
    if (!fs.existsSync(this.catalogFile)) fs.copyFileSync(initialCatalog, this.catalogFile);
    this.migrateData();
    this.config = readJson(this.configFile, { skillsPath: path.join(os.homedir(), '.claude', 'skills'), autoStart: false });
    this.config.trustedDomains ||= [];
    this.config.installConsent ||= false;
    this.state = readJson(this.stateFile, { unseen: [] });
    this.notices = [];
    this.warned = new Map();
    this.lastPresent = null;
    this.watcher = null;
    this.audit = new AuditLogger(this.dataDir, { maxRotated: 100 });
    this.recoverProfile();
  }
  // Auditoria nunca interrompe a operação principal; falhas de gravação são ignoradas.
  auditEvent(event) { return this.audit.record(JSON.stringify(event)).catch(() => {}); }
  migrateData() {
    const current = readJson(this.formatFile, { version: 1 });
    if (!Number.isInteger(current.version) || current.version > 4 || current.version < 1) throw Error('Formato de dados desconhecido. Atualize o Maestro antes de continuar.');
    if (current.version === 4) return;
    // O formato 4 acrescenta categoria e campos automáticos ao catálogo; arquivos anteriores são preservados.
    for (const file of [this.catalogFile, this.profileFile, this.historyFile, this.configFile, this.stateFile, this.errorsFile, this.installFile, this.formatFile]) this.backup(file, 'migração');
    const tmp = this.formatFile + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ version: 4, migratedAt: new Date().toISOString(), from: current.version }, null, 2), enc);
    fs.renameSync(tmp, this.formatFile);
  }
  recordError(message) {
    const errors = readJson(this.errorsFile, []);
    errors.unshift({ date: new Date().toISOString(), message: redact(message).slice(0, 500) });
    // Registro de erro nunca gera backup: falhas repetidas não consomem a quota de backups.
    this.save(this.errorsFile, errors.slice(0, 20), { backup: false });
  }
  recentErrors() { return readJson(this.errorsFile, []).slice(0, 5); }
  save(file, value, { backup = true } = {}) {
    if (backup && fs.existsSync(file)) this.backup(file, 'dados');
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2), enc);
    fs.renameSync(tmp, file);
  }
  backup(target, skill) {
    if (!fs.existsSync(target)) return null;
    const limits = this.limits;
    // Mede sem seguir links; interrompe assim que a quota é excedida.
    const measure = (file, cap, label, depth = 0) => {
      if (depth > limits.depth) throw Error(`${label} excede profundidade permitida.`);
      const st = fs.lstatSync(file);
      if (st.isSymbolicLink() || (!st.isFile() && !st.isDirectory()) || st.nlink > 1) throw Error(`${label} contém link ou arquivo inseguro.`);
      if (st.isFile()) return st.size;
      let total = 0;
      for (const entry of fs.readdirSync(file)) { total += measure(path.join(file, entry), cap - total, label, depth + 1); if (total > cap) throw Error(label === 'Área de backups' ? 'Quota global de backups em bytes atingida; revise os backups existentes.' : `${label} excede a quota.`); }
      return total;
    };
    const size = measure(target, limits.backup, 'Backup');
    if (size > limits.backup) throw Error('Backup excede a quota.');
    const backupRoot = path.join(this.dataDir, '_backups');
    if (fs.existsSync(backupRoot)) {
      if (fs.readdirSync(backupRoot).length >= limits.backupCount) throw Error('Quota de backups atingida; revise os backups existentes.');
      // Quota global em bytes: nada é apagado automaticamente; a operação é recusada.
      const used = measure(backupRoot, limits.backupTotal, 'Área de backups', -2); // _backups/<id>/<alvo>
      if (used + size > limits.backupTotal) throw Error('Quota global de backups em bytes atingida; revise os backups existentes.');
    }
    const id = `${stamp()}-${Math.random().toString(36).slice(2, 8)}`;
    const dir = path.join(this.dataDir, '_backups', id);
    fs.mkdirSync(dir, { recursive: true });
    const stat = fs.lstatSync(target);
    if (stat.isSymbolicLink() || stat.size > limits.backup) throw Error('Backup inseguro ou excessivo.');
    if (stat.isDirectory()) fs.cpSync(target, path.join(dir, path.basename(target)), { recursive: true });
    else fs.copyFileSync(target, path.join(dir, path.basename(target)));
    fs.writeFileSync(path.join(dir, 'meta.json'), JSON.stringify({ id, skill, source: target, folder: stat.isDirectory(), date: new Date().toISOString() }), enc);
    return id;
  }
  root() {
    const root = path.resolve(this.config.skillsPath);
    if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) throw Error('A pasta de skills não foi encontrada. Confira em Configurações.');
    return fs.realpathSync(root);
  }
  folder(name) {
    if (!validName(name)) throw Error('Nome de skill inválido.');
    const root = this.root();
    const folder = path.join(root, name);
    if (fs.existsSync(folder) && fs.realpathSync(folder) !== folder && !fs.realpathSync(folder).startsWith(root + path.sep)) throw Error('A skill aponta para fora da pasta configurada.');
    return folder;
  }
  parse(folder) {
    const active = path.join(folder, 'SKILL.md'), disabled = active + '.disabled';
    const file = fs.existsSync(active) ? active : fs.existsSync(disabled) ? disabled : null;
    if (!file) throw Error('A skill não contém SKILL.md.');
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.nlink > 1 || stat.size > LIMITS.skill) throw Error('SKILL.md inseguro ou excessivo.');
    const raw = fs.readFileSync(file, enc);
    const match = /^(\uFEFF?---\r?\n)([\s\S]*?)(\r?\n---)(?=\r?\n|$)/.exec(raw);
    if (!match || Buffer.byteLength(match[2]) > LIMITS.yaml) throw Error(`Frontmatter ausente ou excessivo em ${path.basename(folder)}.`);
    let doc;
    try { doc = YAML.parseDocument(match[2], { uniqueKeys: true, maxAliasCount: 0 }); if (doc.errors.length) throw doc.errors[0]; }
    catch (e) { throw Error(`YAML inválido em ${path.basename(folder)}: ${e.message}`); }
    const values = doc.toJS();
    if (!values || (values.name != null && typeof values.name !== 'string') || typeof values.description !== 'string') throw Error(`name ou description inválido em ${path.basename(folder)}.`);
    const mode = file === disabled ? 'Desligada' : values['disable-model-invocation'] === true ? 'Só manual' : 'Automática';
    const plugin = /[\\/]plugins[\\/]/i.test(folder) || Boolean(values.plugin || values.metadata?.plugin) || /plugin/i.test(values.source || '');
    const title = values.name?.trim() || path.basename(folder);
    return { name: path.basename(folder), title, command: commandFor(values.name, path.basename(folder), plugin), description: values.description, mode, plugin, folder, file, raw, match, doc };
  }
  scan() {
    const root = this.root();
    const catalog = readJson(this.catalogFile, {});
    let changed = false;
    const skills = [];
    const present = new Set();
    for (const dir of fs.readdirSync(root, { withFileTypes: true })) {
      if (!dir.isDirectory() || dir.name === '_removidas') continue;
      if (['.trash', 'learned', 'synced'].includes(dir.name) && !fs.existsSync(path.join(root, dir.name, 'SKILL.md')) && !fs.existsSync(path.join(root, dir.name, 'SKILL.md.disabled'))) continue;
      present.add(dir.name);
      try {
        const folder = this.folder(dir.name);
        if (!fs.existsSync(path.join(folder, 'SKILL.md')) && !fs.existsSync(path.join(folder, 'SKILL.md.disabled'))) throw Error(`Pasta ${dir.name} ignorada: não tem SKILL.md`);
        const s = this.parse(folder);
        const isNew = !catalog[s.name];
        const enriched = enrichEntry(catalog[s.name] || {}, s);
        if (JSON.stringify(enriched) !== JSON.stringify(catalog[s.name])) { catalog[s.name] = enriched; changed = true; }
        if (isNew) {
          this.state.unseen.push(s.name);
          this.save(this.stateFile, this.state, { backup: false });
          this.notices.push({ type: 'new', name: s.name, message: `Nova skill detectada: ${s.name}` });
        }
        skills.push({ name: s.name, title: s.title, command: s.command, description: s.description, mode: s.mode, plugin: s.plugin, note: catalog[s.name], isNew: this.state.unseen.includes(s.name) });
      } catch (e) {
        const message = e.message.startsWith('Pasta ') ? e.message : `Pasta ${dir.name} ignorada: ${e.message}`;
        if (this.warned.get(dir.name) !== message) { this.notices.push({ type: 'warning', name: dir.name, message }); this.warned.set(dir.name, message); this.recordError(message); }
        skills.push({ name: dir.name, error: message, ignored: true });
      }
    }
    for (const name of Object.keys(catalog)) if (!present.has(name)) {
      skills.push({ name, missing: true, note: catalog[name] });
      if (this.lastPresent?.has(name)) this.notices.push({ type: 'missing', name, message: `Skill não encontrada: ${name}` });
    }
    for (const name of this.warned.keys()) if (!present.has(name) || !skills.some(s => s.name === name && s.ignored)) this.warned.delete(name);
    this.lastPresent = present;
    // Salvamento automático (enriquecimento do catálogo): sem backup, para não consumir a quota a cada leitura.
    if (changed) this.save(this.catalogFile, catalog, { backup: false });
    return skills.sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
  }
  takeNotices() { return this.notices.splice(0); }
  markSeen(name) {
    if (this.state.unseen.includes(name)) {
      this.state.unseen = this.state.unseen.filter(x => x !== name);
      this.save(this.stateFile, this.state, { backup: false });
    }
  }
  removeFromCatalog(name) {
    const catalog = readJson(this.catalogFile, {});
    if (!catalog[name]) throw Error('Skill não encontrada no catálogo.');
    if (fs.existsSync(this.folder(name))) throw Error('A pasta ainda existe. Remova a skill antes de apagar a entrada do catálogo.');
    delete catalog[name]; this.save(this.catalogFile, catalog); this.markSeen(name);
  }
  details(name) {
    const s = this.parse(this.folder(name));
    this.markSeen(name);
    const files = [];
    const walk = (dir) => { for (const item of fs.readdirSync(dir, { withFileTypes: true })) { const full = path.join(dir, item.name); if (item.isFile()) files.push(path.relative(s.folder, full)); else if (item.isDirectory() && !item.isSymbolicLink()) walk(full); } };
    walk(s.folder);
    return { ...this.scan().find(x => x.name === name), folder: s.folder, files, content: s.raw };
  }
  log(skill, action, backupId = null) {
    const history = readJson(this.historyFile, []);
    history.unshift({ id: `${stamp()}-${Math.random().toString(36).slice(2, 8)}`, date: new Date().toISOString(), skill, action, backupId });
    // Backup só para dados do usuário (anotações, categorias, perfis); o histórico não consome a quota.
    this.save(this.historyFile, history.slice(0, 200), { backup: false });
  }
  modeText(s, target) {
    let yaml = s.match[2];
    yaml = yaml.replace(/^disable-model-invocation:[^\r\n]*(?:\r?\n)?/m, '');
    if (target === 'Só manual') yaml += `${yaml.endsWith('\n') ? '' : '\n'}disable-model-invocation: true`;
    const check = YAML.parseDocument(yaml, { uniqueKeys: true });
    if (check.errors.length) throw Error('A edição produziu YAML inválido; o backup está disponível.');
    return s.raw.slice(0, s.match.index + s.match[1].length) + yaml + s.raw.slice(s.match.index + s.match[0].length - s.match[3].length);
  }
  mode(name, target, { backup = true, log = true, expectedSha256 = null } = {}) {
    if (!['Automática', 'Só manual', 'Desligada'].includes(target)) throw Error('Modo inválido.');
    const s = this.parse(this.folder(name));
    if (expectedSha256 && crypto.createHash('sha256').update(s.raw).digest('hex') !== expectedSha256) throw Error('Skill alterada durante a aplicação do perfil.');
    if (s.mode === target) return null;
    const backupId = backup ? this.backup(s.file, name) : null;
    const active = path.join(s.folder, 'SKILL.md'), disabled = active + '.disabled';
    const root = this.root();
    if (target === 'Desligada') this.fsOps.move(root, active, root, disabled);
    else {
      if (s.file === disabled) this.fsOps.move(root, disabled, root, active);
      fs.writeFileSync(active, this.modeText(s, target), enc);
    }
    if (log) this.log(name, `${s.mode} → ${target}`, backupId);
    return { backupId, warning: s.plugin && target === 'Só manual' ? 'Esta skill parece vir de plugin e pode ignorar o modo Só manual.' : null };
  }
  note(name, note) {
    this.parse(this.folder(name));
    const catalog = readJson(this.catalogFile, {});
    catalog[name] = { ...catalog[name], paraQueServe: String(note.paraQueServe || ''), quandoUsar: String(note.quandoUsar || ''), paraQueServeManual: true, quandoUsarManual: true };
    this.save(this.catalogFile, catalog); this.log(name, 'Anotação atualizada');
  }
  category(name, category) {
    this.parse(this.folder(name));
    if (!CATEGORIES.includes(category)) throw Error('Categoria inválida.');
    const catalog = readJson(this.catalogFile, {});
    catalog[name] = { ...catalog[name], categoria: category, categoriaManual: true };
    this.save(this.catalogFile, catalog); this.log(name, `Categoria alterada para ${category}`);
  }
  add(name, description, instructions) {
    const folder = this.folder(name);
    if (fs.existsSync(folder)) throw Error('Já existe uma skill com esse nome.');
    const yaml = YAML.stringify({ name, description: String(description || 'Descreva a skill.') }).trimEnd();
    fs.mkdirSync(folder);
    fs.writeFileSync(path.join(folder, 'SKILL.md'), `---\n${yaml}\n---\n\n# ${name}\n\n${instructions || 'Escreva aqui as instruções.'}\n`, enc);
    this.log(name, 'Skill criada'); this.scan();
  }
  async import(name, source, { scanner = new ScannerAdapter(), scanTimeoutMs = 60000 } = {}) {
    if (!validName(name)) throw Error('Nome de skill inválido.');
    const target = this.folder(name);
    if (fs.existsSync(target)) throw Error('Já existe uma skill com esse nome.');
    const original = await new ArtifactInventory().inspect(source);
    const quarantine = new QuarantineManager(this.dataDir, this.limits);
    const transaction = this.transaction(quarantine);
    if (await transaction.pending()) throw Error('Há uma transação pendente ou em andamento; reinicie o Maestro para concluir a recuperação.');
    const staged = await quarantine.stage(source, name, { incomingBytes: original.bytes });
    try {
    const inventory = await new ArtifactInventory().inspect(staged);
    // Detecta troca da origem entre inspeção e cópia (não detecta troca e retorno ao conteúdo original).
    if (inventory.sha256 !== original.sha256) throw Error('A origem mudou durante a cópia para quarentena; importação recusada.');
    const verdict = await ScannerAdapter.run(scanner, staged, inventory, { timeoutMs: scanTimeoutMs });
    await this.auditEvent({ type: 'import-scan', skill: name, status: verdict.status, sha256: inventory.sha256 });
    SecurityPolicy.assert(verdict, inventory.sha256);
    // Promoção só por transação (no Windows, via helper nativo; sem ele, bloqueada). Recuperação só na inicialização.
    await transaction.promote(staged, target, { verdict, expectedSha256: inventory.sha256 });
    this.log(name, 'Skill importada após análise aprovada');
    return true;
    } catch (error) {
      await this.refuseArtifact(quarantine, staged, { operation: 'import', skill: name, reason: error.message });
      throw error;
    } finally { quarantine.release(staged); }
  }
  // Qualquer recusa após a cópia marca o artefato (se ainda estiver em quarentena) para a política de limpeza confirmada.
  async refuseArtifact(quarantine, staged, info) {
    if (fs.existsSync(staged)) await quarantine.markRefused(staged, info).catch(() => {});
  }
  transaction(quarantine = new QuarantineManager(this.dataDir, this.limits)) {
    return new ArtifactTransaction(quarantine.root, { targetRoot: this.root(), ops: this.fsOps });
  }
  // Chamado uma vez na inicialização, antes de qualquer operação.
  async recoverTransactions() {
    const transaction = this.transaction();
    if (!(await transaction.pending())) return 'clean';
    const outcome = await transaction.recover();
    await this.auditEvent({ type: 'transaction-recovery', outcome });
    return outcome;
  }
  remove(name) {
    const folder = this.folder(name); this.parse(folder);
    const backupId = this.backup(folder, name);
    const destRoot = path.join(this.dataDir, '_removidas'); fs.mkdirSync(destRoot, { recursive: true });
    this.fsOps.move(this.root(), folder, this.dataDir, path.join(destRoot, `${name}-${stamp()}`));
    this.log(name, 'Skill removida', backupId);
  }
  profiles() { return readJson(this.profileFile, {}); }
  saveProfile(name) {
    if (!safeName.test(name)) throw Error('Nome de perfil inválido.');
    const profiles = this.profiles(); profiles[name] = Object.fromEntries(this.scan().filter(s => s.mode).map(s => [s.name, s.mode]));
    this.save(this.profileFile, profiles); this.log('', `Perfil ${name} salvo`);
  }
  deleteProfile(name) { const profiles = this.profiles(); if (!profiles[name]) throw Error('Perfil não encontrado.'); delete profiles[name]; this.save(this.profileFile, profiles); this.log('', `Perfil ${name} excluído`); }
  previewProfile(name) {
    const profile = this.profiles()[name]; if (!profile) throw Error('Perfil não encontrado.');
    return this.scan().filter(s => s.mode && profile[s.name] && profile[s.name] !== s.mode).map(s => ({ name: s.name, from: s.mode, to: profile[s.name] }));
  }
  previewManualCommands(name) {
    const profile = this.profiles()[name]; if (!profile) throw Error('Perfil não encontrado.');
    return this.scan().filter(s => s.mode && (profile[s.name] || s.mode) === 'Só manual').map(s => ({ name: s.name, command: s.command, plugin: s.plugin }));
  }
  recoverProfile() {
    if (!fs.existsSync(this.profileJournal)) return;
    const journal = readJson(this.profileJournal);
    if (journal?.version !== 1 || !Array.isArray(journal.entries)) throw Error('Journal de perfil inválido; recuperação bloqueada.');
    for (const entry of journal.entries) {
      if (!validName(entry.name) || !/^[a-f0-9]{64}$/.test(entry.before) || !/^[a-f0-9]{64}$/.test(entry.after) || !/^[\w-]+$/.test(entry.backupId) || !['SKILL.md', 'SKILL.md.disabled'].includes(entry.file)) throw Error('Journal de perfil inválido; recuperação bloqueada.');
      const folder = this.folder(entry.name), active = path.join(folder, 'SKILL.md'), disabled = active + '.disabled';
      const saved = path.join(this.dataDir, '_backups', entry.backupId, entry.file);
      const original = fs.readFileSync(saved);
      if (crypto.createHash('sha256').update(original).digest('hex') !== entry.before) throw Error('Backup do perfil diverge; recuperação bloqueada.');
      const current = fs.existsSync(active) ? active : fs.existsSync(disabled) ? disabled : null;
      if (!current || (fs.existsSync(active) && fs.existsSync(disabled))) throw Error('Estado do perfil ambíguo; recuperação bloqueada.');
      const st = fs.lstatSync(current);
      if (!st.isFile() || st.nlink > 1 || st.size > LIMITS.skill) throw Error('Arquivo do perfil inseguro; recuperação bloqueada.');
      const digest = crypto.createHash('sha256').update(fs.readFileSync(current)).digest('hex');
      if (digest !== entry.before && digest !== entry.after) throw Error('Skill alterada durante a transação; recuperação bloqueada.');
      const target = path.join(folder, entry.file);
      if (current !== target) this.fsOps.move(this.root(), current, this.root(), target);
      fs.writeFileSync(target, original);
    }
    fs.rmSync(this.profileJournal);
  }
  applyProfile(name) {
    if (fs.existsSync(this.profileJournal)) throw Error('Transação de perfil pendente; reinicie o Maestro.');
    const changes = this.previewProfile(name);
    if (!changes.length) return changes;
    const entries = changes.map(change => {
      const skill = this.parse(this.folder(change.name));
      const before = crypto.createHash('sha256').update(skill.raw).digest('hex');
      const after = crypto.createHash('sha256').update(change.to === 'Desligada' ? skill.raw : this.modeText(skill, change.to)).digest('hex');
      return { name: change.name, to: change.to, file: path.basename(skill.file), before, after, backupId: this.backup(skill.file, change.name) };
    });
    const file = fs.openSync(this.profileJournal, 'wx');
    try { fs.writeSync(file, JSON.stringify({ version: 1, entries })); fs.fsyncSync(file); } finally { fs.closeSync(file); }
    try {
      for (const entry of entries) this.mode(entry.name, entry.to, { backup: false, log: false, expectedSha256: entry.before });
      this.log('', `Perfil ${name} aplicado`);
      fs.rmSync(this.profileJournal);
      return changes;
    } catch (error) {
      try { this.recoverProfile(); } catch (rollback) { throw Error(`${error.message} Rollback incompleto: ${rollback.message}`); }
      throw error;
    }
  }
  history() { return readJson(this.historyFile, []); }
  // Restaurar reativa conteúdo: o candidato completo vai para a quarentena, passa pelo scanner e só então
  // é promovido por transação. Sem veredito aprovado, nada muda na pasta ativa.
  async restore(id, { scanner = new ScannerAdapter(), scanTimeoutMs = 60000 } = {}) {
    const entry = this.history().find(x => x.backupId === id);
    if (!entry || typeof id !== 'string' || !/^[\w.-]{1,64}$/.test(id)) throw Error('Backup não encontrado no histórico.');
    const backupDir = path.join(this.dataDir, '_backups', id), metaFile = path.join(backupDir, 'meta.json');
    if (!fs.existsSync(metaFile)) throw Error('Arquivo de backup não encontrado.');
    const meta = JSON.parse(fs.readFileSync(metaFile, enc));
    const item = path.join(backupDir, path.basename(String(meta.source)));
    const target = this.folder(entry.skill);
    const quarantine = new QuarantineManager(this.dataDir, this.limits);
    const transaction = this.transaction(quarantine);
    if (await transaction.pending()) throw Error('Há uma transação pendente ou em andamento; reinicie o Maestro para concluir a recuperação.');
    let staged;
    if (meta.folder) {
      if (fs.existsSync(target)) throw Error('A skill já existe. Remova-a antes de restaurar esta pasta.');
      const original = await new ArtifactInventory().inspect(item, this.limits, { allowDisabled: true });
      staged = await quarantine.stage(item, entry.skill, { incomingBytes: original.bytes });
    } else {
      const file = path.basename(String(meta.source));
      if (!['SKILL.md', 'SKILL.md.disabled'].includes(file)) throw Error('Backup inválido.');
      if (!fs.existsSync(target)) throw Error('A pasta da skill não existe.');
      const st = fs.lstatSync(item);
      if (!st.isFile() || st.nlink > 1 || st.size > this.limits.skill) throw Error('Backup inválido.');
      const current = await new ArtifactInventory().inspect(target, this.limits, { allowDisabled: true });
      staged = await quarantine.stage(target, entry.skill, { incomingBytes: current.bytes + st.size });
      // Candidato = pasta atual com o manifesto do backup no lugar do manifesto atual (cópia privada na quarentena).
      try {
        for (const name of ['SKILL.md', 'SKILL.md.disabled']) fs.rmSync(path.join(staged, name), { force: true });
        fs.copyFileSync(item, path.join(staged, file), fs.constants.COPYFILE_EXCL);
      } catch (error) { await this.refuseArtifact(quarantine, staged, { operation: 'restore', skill: entry.skill, reason: error.message }); quarantine.release(staged); throw error; }
    }
    try {
      const inventory = await new ArtifactInventory().inspect(staged, this.limits, { allowDisabled: true });
      const verdict = await ScannerAdapter.run(scanner, staged, inventory, { timeoutMs: scanTimeoutMs });
      await this.auditEvent({ type: 'restore-scan', skill: entry.skill, backupId: id, status: verdict.status, sha256: inventory.sha256 });
      SecurityPolicy.assert(verdict, inventory.sha256);
      await transaction.promote(staged, target, { verdict, expectedSha256: inventory.sha256 });
      this.log(entry.skill, `Backup ${id} restaurado após análise aprovada`);
    } catch (error) {
      await this.refuseArtifact(quarantine, staged, { operation: 'restore', skill: entry.skill, reason: error.message });
      throw error;
    } finally { quarantine.release(staged); }
  }
  // Retenção: 20 backups mais recentes por skill (inclui cópias de rollback) e logs dos últimos 30 dias.
  // Só lista candidatos; nada é excluído aqui. Itens sem metadados confiáveis ou com link nunca são candidatos.
  // Opções: kinds (backup, rollback, log, quarantine) e keepRefused (quantos recusados recentes manter).
  async retentionPreview({ now = Date.now(), kinds = ['backup', 'rollback', 'log', 'quarantine'], keepRefused = this.limits.retainRefusedArtifacts } = {}) {
    const keep = this.limits.retainBackupsPerSkill, groups = new Map();
    const add = (skill, item) => { if (!groups.has(skill)) groups.set(skill, []); groups.get(skill).push(item); };
    const backupRoot = path.join(this.dataDir, '_backups');
    for (const id of fs.existsSync(backupRoot) ? fs.readdirSync(backupRoot) : []) {
      const dir = path.join(backupRoot, id), st = fs.lstatSync(dir);
      if (!st.isDirectory() || st.isSymbolicLink()) continue;
      let meta = null; try { meta = JSON.parse(fs.readFileSync(path.join(dir, 'meta.json'), enc)); } catch {}
      if (!meta || typeof meta.skill !== 'string' || Number.isNaN(Date.parse(meta.date))) continue;
      add(meta.skill, { kind: 'backup', path: dir, label: `${meta.skill || 'dados'} · ${meta.date}`, date: Date.parse(meta.date) });
    }
    const rollbackRoot = path.join(this.dataDir, 'quarantine', 'rollback');
    for (const name of fs.existsSync(rollbackRoot) ? fs.readdirSync(rollbackRoot) : []) {
      const match = /^(.+)-[a-f0-9]{16}$/.exec(name), dir = path.join(rollbackRoot, name), st = fs.lstatSync(dir);
      if (!match || !st.isDirectory() || st.isSymbolicLink()) continue;
      add(match[1], { kind: 'rollback', path: dir, label: `${match[1]} · versão anterior de ${st.mtime.toISOString()}`, date: st.mtimeMs });
    }
    const candidates = [];
    for (const items of groups.values()) candidates.push(...items.sort((a, b) => b.date - a.date).slice(keep));
    for (const file of await this.audit.olderThan(this.limits.logRetentionDays, now)) candidates.push({ kind: 'log', path: file, label: path.basename(file), date: fs.statSync(file).mtimeMs });
    candidates.push(...await this.quarantineCandidates(keepRefused));
    const selected = candidates.filter(c => kinds.includes(c.kind));
    for (const item of selected) item.bytes = treeBytes(item.path);
    return { keepPerSkill: keep, keepRefused, logDays: this.limits.logRetentionDays, options: { kinds, keepRefused }, candidates: selected, bytes: selected.reduce((n, c) => n + c.bytes, 0) };
  }
  // Quarentena: pastas vazias de promoções concluídas e recusados além dos 'keep' mais recentes (sem status conta como
  // recusado). Nunca: artefato em análise ou referenciado por transação pendente; com journal ilegível, nenhum candidato.
  async quarantineCandidates(keep) {
    const quarantine = new QuarantineManager(this.dataDir, this.limits);
    const journal = path.join(quarantine.root, 'transaction.json');
    let protectedDir = null;
    if (fs.existsSync(journal) || fs.existsSync(path.join(quarantine.root, 'transaction.lock'))) {
      try { const record = await this.transaction(quarantine).readJournal(); if (!record) return []; protectedDir = path.dirname(record.staged); }
      catch { return []; }
    }
    const items = (await quarantine.artifacts()).filter(a => !a.inFlight && a.path !== protectedDir);
    const label = a => `Quarentena · ${a.state === 'concluded' ? 'concluído (pasta vazia)' : a.state === 'refused' ? 'recusado' : 'sem status'} · ${a.skill || 'skill desconhecida'} · ${new Date(a.at).toISOString()}`;
    const done = items.filter(a => a.state === 'concluded');
    const refused = items.filter(a => a.state !== 'concluded').sort((a, b) => b.at - a.at).slice(keep);
    return [...done, ...refused].map(a => ({ kind: 'quarantine', path: a.path, label: label(a), date: a.at }));
  }
  // Exclui somente itens confirmados que continuam candidatos no momento da exclusão.
  async retentionDelete(confirmed) {
    const current = new Map((await this.retentionPreview(confirmed?.options || {})).candidates.map(c => [c.path, c]));
    const deleted = [];
    for (const item of confirmed?.candidates || []) {
      const candidate = current.get(item.path);
      if (!candidate) continue;
      this.fsOps.remove(this.dataDir, candidate.path);
      deleted.push(candidate.label);
    }
    await this.auditEvent({ type: 'retention-delete', deleted: deleted.length, items: deleted.slice(0, 200) });
    return { deleted: deleted.length };
  }
  setPath(candidate) { const resolved = fs.realpathSync(candidate); if (!fs.statSync(resolved).isDirectory()) throw Error('Escolha uma pasta válida.'); this.config.skillsPath = resolved; this.save(this.configFile, this.config); }
  watch(notify) { if (this.watcher) this.watcher.close(); try { this.watcher = fs.watch(this.root(), { recursive: true }, () => notify()); } catch { try { this.watcher = fs.watch(this.root(), () => notify()); } catch { this.watcher = null; } } }
}
module.exports = { Store };
