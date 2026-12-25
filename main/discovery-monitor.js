// Monitoramento local opcional. Os caminhos vêm exclusivamente das allowlists do Discovery Engine.
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const os = require('node:os');
const { DiscoveryEngine, ADAPTERS, DISCOVERY_LIMITS, validateProject } = require('./discovery');

const VERSION = 1, MAX_WATCHERS = 256, MAX_HISTORY = 200, DEBOUNCE_MS = 750, RECONCILE_MS = 5 * 60 * 1000;
// JSON inválido mantém o item e o hash; só os nomes MCP somem. Qualquer outro motivo torna a varredura incompleta.
const incomplete = r => r.cancelled || r.skipped.some(s => s.reason !== 'invalid-json');
const norm = p => process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p);
const identity = i => [i.tool, i.type, i.scope, norm(i.path), ['mcp', 'plugin'].includes(i.type) ? i.name : ''].join('\0');
const fingerprint = i => `${i.sha256}:${i.version || ''}:${i.name}`;
const validItem = i => i && typeof i === 'object' && typeof i.id === 'string' && i.id.length <= 64 && typeof i.tool === 'string' && i.tool.length <= 40 && ['skill', 'agent', 'mcp', 'plugin', 'command', 'config'].includes(i.type) && ['global', 'project'].includes(i.scope) && (i.project === null || (typeof i.project === 'string' && path.isAbsolute(i.project) && i.project.length <= 1024)) && typeof i.name === 'string' && i.name.length <= 200 && !/[\u0000-\u001f\u007f]/.test(i.name) && typeof i.path === 'string' && path.isAbsolute(i.path) && i.path.length <= 2048 && /^[a-f0-9]{64}$/.test(i.sha256) && (i.version === null || (typeof i.version === 'string' && i.version.length <= 200));

class DiscoveryMonitor {
  constructor(store, onChange = () => {}, { home = os.homedir(), adapters = ADAPTERS, watch = fs.watch, debounce = DEBOUNCE_MS, reconcile = RECONCILE_MS } = {}) {
    this.store = store; this.onChange = onChange; this.home = home; this.adapters = adapters; this.watch = watch; this.debounce = debounce; this.reconcileMs = reconcile;
    this.engine = new DiscoveryEngine({ home, adapters });
    this.file = path.join(store.dataDir, 'descoberta-monitor.json');
    this.watchers = new Map(); this.timer = null; this.reconciler = null; this.running = false; this.generation = 0;
    this.state = { version: VERSION, baseline: null, history: [] };
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (saved.version === VERSION && (saved.baseline === null || Array.isArray(saved.baseline)) && Array.isArray(saved.history) && saved.baseline?.length <= DISCOVERY_LIMITS.items && saved.history.length <= MAX_HISTORY && saved.baseline?.every(validItem) !== false && saved.history.every(c => c && ['added', 'modified', 'removed'].includes(c.type) && typeof c.at === 'string' && c.at.length <= 40 && validItem(c.item))) this.state = saved;
    } catch { /* baseline incompatível ou ausente: novo baseline sem alertas retroativos */ }
    const authorized = new Set(store.config.discoveryProjects || []);
    this.state.baseline = this.state.baseline?.filter(i => i.scope !== 'project' || authorized.has(i.project)) || null;
    this.state.history = this.state.history.filter(c => c.item.scope !== 'project' || authorized.has(c.item.project));
    this.status = 'off';
  }
  snapshot() { return { enabled: this.running, status: this.status, watchers: this.watchers.size, baselineAt: this.state.baselineAt || null, history: this.state.history.slice(0, MAX_HISTORY) }; }
  emit() { this.onChange(this.snapshot()); }
  stop() {
    this.running = false; this.generation++; this.engine.cancel(); clearTimeout(this.timer); this.timer = null; clearInterval(this.reconciler); this.reconciler = null;
    for (const watcher of this.watchers.values()) watcher.close();
    this.watchers.clear(); this.status = 'off'; this.emit();
  }
  async start() {
    if (this.running) return this.snapshot();
    this.running = true; const generation = ++this.generation;
    // fs.watch pode perder eventos (buffer cheio, rede, suspensão): reconciliação periódica pelo mesmo caminho do debounce.
    this.reconciler = setInterval(() => this.schedule(), this.reconcileMs); this.reconciler.unref?.();
    await this.refresh(generation); return this.snapshot(); }
  async projectsChanged() {
    const authorized = new Set(this.store.config.discoveryProjects || []);
    this.state.baseline = this.state.baseline?.filter(i => i.scope !== 'project' || authorized.has(i.project)) || null;
    this.state.history = this.state.history.filter(c => c.item.scope !== 'project' || authorized.has(c.item.project));
    this.store.save(this.file, this.state, { backup: false });
    if (!this.running) { this.emit(); return; }
    this.generation++; this.engine.cancel(); clearTimeout(this.timer); this.timer = null;
    for (const watcher of this.watchers.values()) watcher.close(); this.watchers.clear();
    await this.refresh(this.generation);
  }
  schedule() {
    // Janela fixa, não debounce reiniciável: escrita contínua (ex.: ~/.claude.json) não pode adiar a varredura para sempre.
    if (!this.running || this.timer) return;
    this.timer = setTimeout(() => { this.timer = null; this.refresh(this.generation).catch(() => {}); }, this.debounce);
  }
  async safeDir(dir) {
    try { const st = await fsp.lstat(dir); return st.isDirectory() && !st.isSymbolicLink() && norm(await fsp.realpath(dir)) === norm(dir); }
    catch (e) { if (e.code === 'ENOENT') return false; throw e; }
  }
  async sources(projects) {
    const plan = new Map();
    const add = (dir, name) => { if (!plan.has(dir)) plan.set(dir, new Set()); plan.get(dir).add(name); };
    const target = async (t, anchor) => {
      const relative = path.relative(anchor, t.base);
      if (relative.startsWith('..') || path.isAbsolute(relative)) throw Error('Fonte fora da raiz autorizada.');
      let parent = anchor;
      for (const part of relative.split(path.sep).filter(Boolean)) { add(parent, part); parent = path.join(parent, part); }
      for (const [rel] of t.files || []) {
        let dir = t.base; const parts = rel.split('/');
        for (const part of parts.slice(0, -1)) { add(dir, part); dir = path.join(dir, part); }
        add(dir, parts.at(-1));
      }
      for (const [rel, , opt] of t.dirs || []) {
        let dir = t.base;
        for (const part of rel.split('/')) { add(dir, part); dir = path.join(dir, part); }
        add(dir, opt.manifest ? '*' : `*${opt.ext}`);
        if (opt.manifest && await this.safeDir(dir)) {
          const children = await fsp.readdir(dir, { withFileTypes: true });
          if (children.length > this.engine.limits.entries) throw Error('Pasta com itens demais para monitorar.');
          for (const child of children) if (child.isDirectory()) add(path.join(dir, child.name), opt.manifest);
        }
      }
    };
    for (const adapter of this.adapters) {
      for (const t of adapter.global(this.home)) await target(t, this.home);
      for (const project of projects) for (const t of adapter.project(project)) await target(t, project);
    }
    if (plan.size > MAX_WATCHERS) throw Error('Limite de watchers atingido.');
    return plan;
  }
  async bind(plan, generation) {
    const next = new Map();
    try {
      for (const watcher of this.watchers.values()) watcher.close();
      this.watchers.clear();
      for (const [dir, allowed] of plan) {
        if (!this.running || generation !== this.generation) return;
        if (!(await this.safeDir(dir))) continue;
        const watcher = this.watch(dir, (_event, filename) => {
          if (!this.running || generation !== this.generation) return;
          const name = filename && String(filename);
          if (!name || allowed.has(name) || allowed.has('*') || [...allowed].some(x => x.startsWith('*.') && name.toLowerCase().endsWith(x.slice(1)))) this.schedule();
        });
        watcher.on('error', () => { if (generation === this.generation) { this.status = 'incomplete'; this.emit(); this.schedule(); } });
        next.set(dir, watcher);
      }
      if (!this.running || generation !== this.generation) return;
      this.watchers = next; this.emit();
    } catch (e) { for (const watcher of next.values()) watcher.close(); throw e; }
    finally { if (!this.running || generation !== this.generation) for (const watcher of next.values()) watcher.close(); }
  }
  async refresh(generation = this.generation) {
    const stale = () => !this.running || generation !== this.generation;
    if (stale() || this.refreshing) { if (this.refreshing) this.pending = true; return; }
    this.refreshing = true; this.status = 'scanning'; this.emit();
    try {
      const projects = [];
      for (const p of (this.store.config.discoveryProjects || []).slice(0, this.engine.limits.projects)) projects.push(await validateProject(p, this.home));
      const plan = await this.sources(projects);
      await this.bind(plan, generation);
      if (stale()) return;
      const roots = [];
      for (const p of (this.store.config.discoveryRoots || []).slice(0, this.engine.limits.projects)) {
        try { roots.push(await validateProject(p, this.home)); } catch { /* pasta removida */ }
      }
      const result = await this.engine.scan({ projects, roots, mode: 'incremental' });
      if (stale()) return;
      if (incomplete(result)) { this.status = 'incomplete'; return; }
      const current = result.items.filter(i => i.type !== 'tool').map(i => ({ id: i.id, tool: i.tool, type: i.type, scope: i.scope, project: i.project, name: i.name, path: i.path, sha256: i.sha256, version: i.version }));
      const authorized = new Set(projects);
      const previous = this.state.baseline?.filter(i => i.scope !== 'project' || authorized.has(i.project)) || null;
      const old = new Map((previous || []).map(i => [identity(i), i]));
      const now = new Map(current.map(i => [identity(i), i]));
      const changes = [];
      if (previous) {
        for (const item of current) { const previous = old.get(identity(item)); if (!previous || fingerprint(previous) !== fingerprint(item)) changes.push({ type: previous ? 'modified' : 'added', item }); }
        for (const item of previous) if (!now.has(identity(item))) changes.push({ type: 'removed', item });
      }
      if (changes.length) {
        await new Promise(resolve => setTimeout(resolve, 300));
        if (stale()) return;
        const check = await this.engine.scan({ projects, roots, mode: 'incremental' });
        const confirmed = new Map(check.items.filter(i => i.type !== 'tool').map(i => [identity(i), fingerprint(i)]));
        if (stale()) return;
        if (incomplete(check) || confirmed.size !== now.size || [...now].some(([id, item]) => confirmed.get(id) !== fingerprint(item))) { this.status = 'incomplete'; return; }
      }
      const at = new Date().toISOString();
      const next = { version: VERSION, baselineAt: at, baseline: current, history: [...changes.map(c => ({ at, ...c })), ...this.state.history.filter(c => c.item.scope !== 'project' || authorized.has(c.item.project))].slice(0, MAX_HISTORY) };
      if (stale()) return; // resposta tardia: projeto revogado ou monitor desligado durante a varredura
      this.store.save(this.file, next, { backup: false });
      this.state = next; this.status = 'ready';
    } catch { if (!stale()) { for (const watcher of this.watchers.values()) watcher.close(); this.watchers.clear(); this.status = 'incomplete'; } }
    finally {
      this.refreshing = false; if (!stale()) this.emit();
      if (this.pending && this.running) { this.pending = false; this.schedule(); }
    }
  }
}
module.exports = { DiscoveryMonitor, RECONCILE_MS, VERSION, MAX_WATCHERS, MAX_HISTORY };
