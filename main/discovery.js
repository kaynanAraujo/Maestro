// P1.1 — Discovery Engine Core. Inventário somente leitura de ferramentas de IA em caminhos conhecidos.
// Nunca lista raízes livremente: cada adapter declara uma allowlist de arquivos e pastas relativos.
// Não executa nada, não segue links/junctions, não devolve conteúdo e não lê arquivos de credenciais.
const fsp = require('node:fs').promises;
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { performance } = require('node:perf_hooks');
const YAML = require('yaml');
const { enumerateWindowsDrives } = require('./windows-drives');
const { categoryFor } = require('./catalog');

const DISCOVERY_LIMITS = Object.freeze({ files: 2000, bytes: 64 * 1024 * 1024, file: 8 * 1024 * 1024, // entries/items são tetos de memória, não de lote: acima deles o excedente é relatado, nunca omitido em silêncio.
// Cada lote é limitado por files, bytes, batchDirectories e pelo relógio; a posição dentro da pasta fica no checkpoint.
entries: 100000, items: 50000, batchDirectories: 10000, projects: 50, ms: 15000 });
// Servidores MCP e plugins declarados num único arquivo.
const NAMES_CAP = 500;
const SCOPES = Object.freeze(['global', 'project']);
// Suba ao mudar o formato da entrada ou o comportamento de qualquer parser: cache de outra versão é descartado inteiro.
const CACHE_VERSION = 7;
// O checkpoint recusa listas enormes; o excedente vira contagem por motivo, nunca some.
const SKIPPED_CAP = 40000;
// A completa vai mais fundo que os demais modos; links são recusados, então não há ciclo.
const COMPLETE_DEPTH = 16;
const label = v => (typeof v === 'string' && v.length <= 200 && !/[\u0000-\u001f\u007f]/.test(v) ? v : null);
const safeDescription = v => {
  if (typeof v !== 'string') return null;
  const text = v.replace(/\s+/g, ' ').trim().slice(0, 2000);
  if (!text || /[\u0000-\u001f\u007f]/.test(text)) return null;
  return !/(?:https?:\/\/|sk-[\w-]{10,}|\b(?:password|secret|token|api[-_ ]?key|credential|bearer)\b\s*(?:[:=]\s*\S+|\s+[A-Za-z0-9_+/-]{24,}))/i.test(text) ? text : null;
};
const descriptionSummary = text => {
  if (!text) return null;
  const first = text.split(/(?<=[.!?])\s+/u)[0] || text;
  return first.length <= 180 ? first : `${first.slice(0, 177).trimEnd()}...`;
};
const descriptionPurpose = (category, name, type, description) => {
  if (description) {
    const summary = descriptionSummary(description);
    if (summary) return summary;
  }
  return `${category} ${name}.`;
};

// Extratores devolvem só metadados não sensíveis (nome, versão, nomes de servidores). Valores nunca saem daqui.
function frontmatter(buf) {
  const m = buf.subarray(0, 64 * 1024).toString('utf8').match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return {};
  try { const y = YAML.parse(m[1], { maxAliasCount: 0 }) || {}; return { name: label(y.name), version: label(y.version == null ? null : String(y.version)), description: safeDescription(y.description) }; } catch { return {}; }
}
const names = list => [...new Set(list)].filter(n => /^[\w.@-]{1,120}$/.test(n)).slice(0, NAMES_CAP);
const mcpChildren = value => names(value && typeof value === 'object' && !Array.isArray(value) ? Object.keys(value) : []).map(name => ({ type: 'mcp', name }));
const PARSERS = {
  frontmatter: buf => ({ meta: frontmatter(buf) }),
  manifestJson: buf => { try { const j = JSON.parse(buf.toString('utf8')); return { meta: { name: label(j?.name), version: label(j?.version == null ? null : String(j.version)), description: safeDescription(j?.description) } }; } catch { return { error: 'invalid-json' }; } },
  mcpJson: buf => { try { return { children: mcpChildren(JSON.parse(buf.toString('utf8'))?.mcpServers) }; } catch { return { error: 'invalid-json' }; } },
  vscodeMcp: buf => { try { return { children: mcpChildren(JSON.parse(buf.toString('utf8'))?.servers) }; } catch { return { error: 'invalid-json' }; } },
  opencodeJson: buf => { try { return { children: mcpChildren(JSON.parse(buf.toString('utf8'))?.mcp) }; } catch { return { error: 'invalid-json' }; } },
  mcpToml: buf => ({ children: names([...buf.toString('utf8').matchAll(/^\s*\[mcp_servers\.(?:"([^"\r\n]+)"|([\w-]+))\]\s*$/gm)].map(m => m[1] || m[2])).map(name => ({ type: 'mcp', name })) }),
  claudePlugins: buf => {
    try {
      const j = JSON.parse(buf.toString('utf8'));
      const installPaths = Object.values(j?.plugins || {}).flat().map(entry => entry?.installPath).filter(p => typeof p === 'string' && p.length <= 1024 && path.isAbsolute(p)).slice(0, NAMES_CAP);
      return { installPaths, children: names(Object.keys(j?.plugins || {})).map(name => ({ type: 'plugin', name, version: label([j.plugins[name]].flat()[0]?.version) })) };
    } catch { return { error: 'invalid-json' }; }
  }
};

// Allowlist por ferramenta. `dirs` = pasta com um item por subpasta (manifest) ou por arquivo (ext).
// Arquivos de credenciais (.credentials.json, auth.json) e históricos não constam e nunca são abertos.
const ADAPTERS = Object.freeze([
  {
    id: 'claude-code', tool: 'Claude Code',
    global: home => [
      { base: path.join(home, '.claude'), files: [['settings.json', 'config'], ['CLAUDE.md', 'config'], ['plugins/installed_plugins.json', 'config', 'claudePlugins']],
        dirs: [['skills', 'skill', { manifest: 'SKILL.md' }], ['agents', 'agent', { ext: '.md' }], ['commands', 'command', { ext: '.md' }]] },
      { base: home, files: [['.claude.json', 'config', 'mcpJson']] }
    ],
    project: dir => [
      { base: dir, files: [['CLAUDE.md', 'config'], ['.mcp.json', 'config', 'mcpJson']] },
      { base: path.join(dir, '.claude'), files: [['settings.json', 'config'], ['settings.local.json', 'config']],
        dirs: [['skills', 'skill', { manifest: 'SKILL.md' }], ['agents', 'agent', { ext: '.md' }], ['commands', 'command', { ext: '.md' }]] }
    ]
  },
  {
    id: 'codex', tool: 'Codex',
    global: home => [
      { base: path.join(home, '.codex'), files: [['config.toml', 'config', 'mcpToml'], ['AGENTS.md', 'config'], ['version.json', 'config']],
        dirs: [['skills', 'skill', { manifest: 'SKILL.md' }], ['skills/.system', 'skill', { manifest: 'SKILL.md' }], ['prompts', 'command', { ext: '.md' }]] },
      { base: path.join(home, '.agents'), dirs: [['skills', 'skill', { manifest: 'SKILL.md' }]] }
    ],
    project: dir => [
      { base: dir, files: [['AGENTS.md', 'config']] },
      { base: path.join(dir, '.codex'), files: [['config.toml', 'config', 'mcpToml']], dirs: [['skills', 'skill', { manifest: 'SKILL.md' }]] },
      { base: path.join(dir, '.agents'), dirs: [['skills', 'skill', { manifest: 'SKILL.md' }]] }
    ]
  },
  {
    id: 'cursor', tool: 'Cursor',
    global: home => [{ base: path.join(home, '.cursor'), files: [['mcp.json', 'config', 'mcpJson']], dirs: [['rules', 'config', { ext: '.mdc' }], ['skills', 'skill', { manifest: 'SKILL.md' }], ['agents', 'agent', { ext: '.md' }], ['commands', 'command', { ext: '.md' }]] }],
    project: dir => [{ base: path.join(dir, '.cursor'), files: [['mcp.json', 'config', 'mcpJson']], dirs: [['rules', 'config', { ext: '.mdc' }], ['skills', 'skill', { manifest: 'SKILL.md' }], ['agents', 'agent', { ext: '.md' }], ['commands', 'command', { ext: '.md' }]] }]
  },
  {
    id: 'gemini-cli', tool: 'Gemini CLI',
    global: home => [{ base: path.join(home, '.gemini'), files: [['settings.json', 'config', 'mcpJson'], ['GEMINI.md', 'config']], dirs: [['skills', 'skill', { manifest: 'SKILL.md' }], ['agents', 'agent', { ext: '.md' }], ['commands', 'command', { ext: '.toml' }]] }],
    project: dir => [{ base: dir, files: [['GEMINI.md', 'config']] }, { base: path.join(dir, '.gemini'), files: [['settings.json', 'config', 'mcpJson']], dirs: [['skills', 'skill', { manifest: 'SKILL.md' }], ['agents', 'agent', { ext: '.md' }], ['commands', 'command', { ext: '.toml' }]] }]
  },
  {
    id: 'opencode', tool: 'OpenCode',
    global: home => [{ base: path.join(home, '.config', 'opencode'), files: [['opencode.json', 'config', 'opencodeJson'], ['opencode.jsonc', 'config']], dirs: [['skills', 'skill', { manifest: 'SKILL.md' }], ['agents', 'agent', { ext: '.md' }], ['commands', 'command', { ext: '.md' }]] }],
    project: dir => [{ base: dir, files: [['opencode.json', 'config', 'opencodeJson'], ['opencode.jsonc', 'config']] }, { base: path.join(dir, '.opencode'), files: [['opencode.json', 'config', 'opencodeJson'], ['opencode.jsonc', 'config']], dirs: [['skills', 'skill', { manifest: 'SKILL.md' }], ['agents', 'agent', { ext: '.md' }], ['commands', 'command', { ext: '.md' }]] }]
  },
  {
    id: 'vscode', tool: 'VS Code / Copilot',
    global: home => [{ base: path.join(home, '.copilot'), files: [['mcp-config.json', 'config', 'mcpJson']], dirs: [['skills', 'skill', { manifest: 'SKILL.md' }]] }],
    project: dir => [{ base: path.join(dir, '.github'), files: [['copilot-instructions.md', 'config']], dirs: [['instructions', 'config', { ext: '.instructions.md' }], ['agents', 'agent', { ext: '.agent.md' }], ['prompts', 'command', { ext: '.prompt.md' }], ['skills', 'skill', { manifest: 'SKILL.md' }]] }, { base: path.join(dir, '.vscode'), files: [['mcp.json', 'config', 'vscodeMcp']] }]
  }
]);

const norm = p => (process.platform === 'win32' ? path.resolve(p).toLowerCase() : path.resolve(p));
const SKIP_DIRS = new Set(['$recycle.bin', 'system volume information', 'windows', 'program files', 'program files (x86)', 'programdata', 'node_modules', '.git', 'dist', 'build', 'target', '.venv', 'venv', '__pycache__', 'cache', 'caches', 'temp', 'tmp']);
const SOURCE_DIRS = { '.claude': 'claude-code', '.codex': 'codex', '.cursor': 'cursor', '.gemini': 'gemini-cli', '.opencode': 'opencode', '.vscode': 'vscode', '.github': 'vscode', '.copilot': 'vscode' };
const TYPES = new Set(['skill', 'agent', 'mcp', 'plugin', 'command']);
const fail = code => Object.assign(Error(code), { code });
const aborted = signal => { if (signal?.aborted) throw fail('cancelled'); };
const under = (file, root) => norm(file).startsWith(norm(root) + path.sep);

// Onde o arquivo está diz o que ele é: instalado, catálogo disponível, cópia de trabalho ou descarte.
function placement(item, installed) {
  const parts = item.path ? item.path.toLowerCase().split(/[\\/]+/) : [];
  if (parts.includes('.trash')) return 'lixeira';
  if (parts.includes('backup') || parts.includes('backups') || parts.includes('_backups')) return 'backup';
  if (item.path && installed.some(root => under(item.path, root))) return 'registro';
  if (item.tool === 'unknown') return 'indeterminada';
  if (parts.includes('.tmp')) return 'temporario';
  if (parts.includes('cache') || parts.includes('caches')) return 'cache';
  const plugins = parts.indexOf('plugins');
  if (plugins >= 0 && (parts[plugins + 1] === 'marketplaces' || parts[plugins + 1] === 'bundled-marketplaces')) return 'catalogo';
  return 'deteccao-no-disco';
}
const NOT_INSTALLED = new Set(['lixeira', 'backup', 'temporario', 'cache', 'catalogo']);
// Menor vence: a cópia declarada ou registrada é o original; catálogo, cache e descarte são as cópias.
const originalRank = item => !item.tree && !NOT_INSTALLED.has(item.installation) ? 0 : ['registro', 'deteccao-no-disco', 'indeterminada', 'catalogo', 'cache', 'temporario', 'backup', 'lixeira'].indexOf(item.installation) + 1;
function markDuplicates(items) {
  const best = new Map(), keyOf = item => `${item.type}\0${item.sha256}\0${['mcp', 'plugin'].includes(item.type) ? item.name : ''}`;
  for (const item of items) {
    if (!TYPES.has(item.type)) continue;
    const key = keyOf(item), current = best.get(key);
    if (!current || originalRank(item) < originalRank(current)) best.set(key, item);
  }
  for (const item of items) {
    if (!TYPES.has(item.type)) continue;
    const original = best.get(keyOf(item));
    if (original === item) { delete item.duplicateOf; delete item.duplicateBasis; }
    else { item.duplicateOf = original.id; item.duplicateBasis = 'hash'; }
    if (!item.manual) item.status = item.duplicateOf ? 'duplicate' : NOT_INSTALLED.has(item.installation) || item.installation === 'indeterminada' ? 'stored' : 'installed';
  }
}

// Pasta de projeto autorizada: absoluta, diretório real (sem link em nenhum ancestral), nunca raiz de unidade nem a home.
async function validateProject(dir, home = os.homedir()) {
  if (typeof dir !== 'string' || !path.isAbsolute(dir) || dir.length > 1024 || dir.includes('\0')) throw Error('Pasta de projeto inválida.');
  const resolved = path.resolve(dir);
  if (path.parse(resolved).root === resolved || norm(resolved) === norm(home)) throw Error('Pasta de projeto ampla demais; escolha a pasta do projeto.');
  const st = await fsp.lstat(resolved);
  if (!st.isDirectory() || st.isSymbolicLink() || norm(await fsp.realpath(resolved)) !== norm(resolved)) throw Error('Pasta de projeto inválida: link, junction ou não é diretório.');
  return resolved;
}

class DiscoveryEngine {
  constructor({ home = os.homedir(), adapters = ADAPTERS, limits = {}, cache = null, onProgress = () => {} } = {}) {
    this.home = home; this.adapters = adapters; this.limits = Object.freeze({ ...DISCOVERY_LIMITS, ...limits });
    this.cache = cache?.version === CACHE_VERSION && cache.files && typeof cache.files === 'object' && !Array.isArray(cache.files) ? cache : { version: CACHE_VERSION, files: {} };
    this.controller = null; this.onProgress = onProgress;
  }
  cancel() { this.controller?.abort(); return !!this.controller; }
  pause() { if (!this.controller) return false; this.pauseRequested = true; return true; }

  async completeBatch({ state = null, tools = this.adapters.map(a => a.id), projects = [], roots = null } = {}) {
    if (this.controller) throw Error('Descoberta já em andamento.');
    const controller = this.controller = new AbortController();
    this.pauseRequested = false;
    const timer = setTimeout(() => { this.pauseRequested = true; }, Math.max(this.limits.ms, 120000));
    const run = { items: state?.items || [], skipped: state?.skipped || [], seen: new Set(state?.seen || []), twins: new Map(), files: 0, bytes: 0, cached: 0, signal: controller.signal, nextCache: {}, directories: state?.directories || 0, resumable: true, excluded: state?.excluded || [], totalFilesBase: state?.totalFiles || 0, totalCachedBase: state?.totalCached || 0 };
    let route;
    const started = performance.now();
    const omitted = { ...state?.omitted };
    try {
      route = state?.route || { queue: (roots || await this.driveRoots(run)).map(dir => ({ dir: path.resolve(dir), depth: 0 })), cursor: 0, index: 0, visited: [], directories: 0 };
      let adaptersPending = false;
      if (!state || state.adaptersPending) for (const adapter of this.adapters.filter(item => tools.includes(item.id))) {
        const targets = [...adapter.global(this.home).map(target => ({ ...target, scope: 'global', project: null })), ...projects.flatMap(project => adapter.project(project).map(target => ({ ...target, scope: 'project', project })))];
        const first = run.items.length;
        for (const target of targets) {
          try { await this.scanTarget(adapter, target, run); }
          catch (e) { if (e.code !== 'batch-limit') throw e; adaptersPending = true; break; }
        }
        if (run.items.length > first && run.items.length < this.limits.items && !run.items.some(item => item.id === `${adapter.id}:tool`)) run.items.splice(first, 0, { id: `${adapter.id}:tool`, tool: adapter.id, type: 'tool', scope: 'global', project: null, name: adapter.tool, path: null, version: null, sha256: null, size: null });
        // Lote cheio no meio dos caminhos declarados: o próximo lote repete o estágio (arquivos já vistos não são relidos).
        if (adaptersPending) break;
      }
      if (!adaptersPending) await this.scanTrees([], projects, tools, run, 'complete', route);
      const installed = this.installedRoots(run.nextCache);
      for (const item of run.items) if (TYPES.has(item.type) && !item.description) this.describe(item, run.nextCache, installed);
      markDuplicates(run.items);
      const files = { ...this.cache.files, ...run.nextCache };
      this.cache = { version: CACHE_VERSION, files: route.finished ? Object.fromEntries([...run.seen].filter(key => files[key]).map(key => [key, files[key]])) : files };
      const totalFiles = (state?.totalFiles || 0) + run.files;
      const totalBytes = (state?.totalBytes || 0) + run.bytes;
      const totalCached = (state?.totalCached || 0) + run.cached;
      // O estágio de adapters repetido volta a relatar as mesmas omissões.
      if (state?.adaptersPending) run.skipped = [...new Map(run.skipped.map(skip => [`${skip.path}\0${skip.reason}`, skip])).values()];
      for (const skip of run.skipped.splice(SKIPPED_CAP)) omitted[skip.reason] = (omitted[skip.reason] || 0) + 1;
      const elapsedMs = (state?.elapsedMs || 0) + Math.round(performance.now() - started);
      const next = adaptersPending || (route.cursor < route.queue.length && !route.finished) ? { version: 1, adaptersPending, omitted, elapsedMs, route, items: run.items, skipped: run.skipped, seen: [...run.seen], totalFiles, totalBytes, totalCached, directories: route.directories, tools, projects, excluded: run.excluded, roots: route.queue.filter(q => q.depth === 0).map(q => q.dir) } : null;
      return { scannedAt: new Date().toISOString(), cancelled: false, paused: !!this.pauseRequested, partial: !!next || run.skipped.length > 0, items: run.items, skipped: run.skipped, omitted, stats: { elapsedMs, files: totalFiles, batchFiles: run.files, bytes: totalBytes, cached: totalCached, directories: route.directories, queuedDirectories: route.queue.length, roots: (roots || state?.roots || []).length, durationMs: Math.round(performance.now() - started), remainingDirectories: Math.max(0, route.queue.length - route.cursor) }, checkpoint: next };
    } catch (e) {
      if (e.code !== 'cancelled') throw e;
      return { scannedAt: new Date().toISOString(), cancelled: true, partial: true, items: [], skipped: [], stats: { files: run.files, bytes: run.bytes, cached: run.cached, directories: route?.directories || 0 }, checkpoint: null };
    } finally { clearTimeout(timer); this.controller = null; this.pauseRequested = false; }
  }

  async scan({ tools = this.adapters.map(a => a.id), scopes = SCOPES, projects = [], mode = 'known', roots = [] } = {}) {
    if (this.controller) throw Error('Descoberta já em andamento.');
    const controller = this.controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), mode === 'complete' ? Math.max(this.limits.ms, 120000) : this.limits.ms);
    const run = { items: [], skipped: [], seen: new Set(), twins: new Map(), files: 0, bytes: 0, cached: 0, signal: controller.signal, nextCache: {}, timings: { adapters: 0, tree: 0, describe: 0, cache: 0 } };
    const result = cancelled => {
      const descriptions = run.items.filter(item => item.description);
      const metadataDescriptions = descriptions.filter(item => item.description.source === 'metadata');
      const genericDescriptions = descriptions.filter(item => item.description.source === 'inferred');
      return {
        scannedAt: new Date().toISOString(),
        cancelled,
        items: run.items,
        skipped: run.skipped,
        stats: {
          files: run.files,
          bytes: run.bytes,
          cached: run.cached,
          descriptionMetadata: metadataDescriptions.length,
          genericDescriptions: genericDescriptions.length,
          timingsMs: Object.fromEntries(Object.entries(run.timings).map(([key, value]) => [key, Math.round(value * 100) / 100])),
          ...(mode === 'known' ? {} : { directories: run.directories || 0 })
        },
        ...(mode === 'known' ? {} : { partial: cancelled || run.skipped.length > 0 })
      };
    };
    try {
      const valid = [];
      if (scopes.includes('project')) for (const dir of projects.slice(0, this.limits.projects)) {
        try { valid.push(await validateProject(dir, this.home)); }
        catch (e) { run.skipped.push({ path: String(dir).slice(0, 1024), reason: e.code === 'ENOENT' ? 'missing' : 'unsafe-project' }); }
      }
      for (const adapter of (mode === 'custom' ? [] : this.adapters.filter(a => tools.includes(a.id)))) {
        const targets = [];
        if (scopes.includes('global')) targets.push(...adapter.global(this.home).map(t => ({ ...t, scope: 'global', project: null })));
        for (const p of valid) targets.push(...adapter.project(p).map(t => ({ ...t, scope: 'project', project: p })));
        const start = run.items.length;
        const adapterStart = performance.now();
        for (const target of targets) await this.scanTarget(adapter, target, run);
        run.timings.adapters += performance.now() - adapterStart;
        if (run.items.length > start) {
          if (run.items.length >= this.limits.items) {
            run.skipped.push({ path: adapter.id, reason: 'limit' });
            continue;
          }
          run.items.splice(start, 0, { id: `${adapter.id}:tool`, tool: adapter.id, type: 'tool', scope: 'global', project: null, name: adapter.tool, path: null, version: null, sha256: null, size: null });
        }
      }
      if (mode !== 'known') {
        const treeRoots = mode === 'complete' ? await this.driveRoots(run) : mode === 'custom' ? roots : [this.home, ...valid, ...roots];
        const treeStart = performance.now();
        await this.scanTrees(treeRoots, valid, tools, run, mode);
        run.timings.tree += performance.now() - treeStart;
        const describeStart = performance.now();
        const installed = this.installedRoots(run.nextCache);
        for (const item of run.items) if (TYPES.has(item.type)) this.describe(item, run.nextCache, installed);
        markDuplicates(run.items);
        run.timings.describe += performance.now() - describeStart;
      }
      const cacheStart = performance.now();
      this.cache = { version: CACHE_VERSION, files: run.nextCache };
      run.timings.cache += performance.now() - cacheStart;
      return result(false);
    } catch (e) {
      if (e.code !== 'cancelled') throw e;
      return result(true); // parcial; o cache anterior é mantido
    } finally { clearTimeout(timer); this.controller = null; }
  }

  async driveRoots(run) {
    if (process.platform !== 'win32') return [path.parse(this.home).root];
    aborted(run.signal);
    const { roots, skipped } = await enumerateWindowsDrives();
    aborted(run.signal);
    run.skipped.push(...skipped);
    const accessible = [];
    for (const root of roots) {
      aborted(run.signal);
      try { if ((await fsp.lstat(root)).isDirectory()) accessible.push(root); else run.skipped.push({ path: root, reason: 'not-directory' }); }
      catch (e) { run.skipped.push({ path: root, reason: e.code || 'error' }); }
    }
    return accessible;
  }

  // Caminha somente por diretórios reais; só abre manifestos e documentos candidatos.
  async scanTrees(roots, projects, tools, run, mode, progress = null) {
    const route = progress || { queue: roots.map(root => ({ dir: path.resolve(root), depth: 0 })), cursor: 0, index: 0, visited: [], directories: 0 };
    const queue = route.queue;
    const drives = queue.filter(entry => !entry.depth).map(entry => entry.dir);
    const report = extra => this.onProgress({ directories, files: (run.totalFilesBase || 0) + run.files, cached: (run.totalCachedBase || 0) + run.cached, items: run.items.length, queued: queue.length, visited: route.cursor, drives, skipped: run.skipped.length, ...extra });
    const visited = new Set(route.visited);
    let directories = route.directories;
    const maxDepth = mode === 'complete' ? COMPLETE_DEPTH : 6;
    const maxDirectories = mode === 'complete' ? 100000 : 12000;
    const batchStart = directories;
    for (let cursor = route.cursor; cursor < queue.length; cursor++) {
      route.cursor = cursor;
      if (run.resumable && (this.pauseRequested || directories - batchStart >= this.limits.batchDirectories)) break;
      aborted(run.signal);
      const { dir, depth } = queue[cursor];
      if (run.excluded?.some(root => norm(dir) === norm(root) || norm(dir).startsWith(norm(root) + path.sep))) { run.skipped.push({ path: 'Projeto revogado', reason: 'revoked-project' }); visited.add(norm(dir)); route.index = 0; route.cursor = cursor + 1; continue; }
      if (visited.has(norm(dir))) { route.index = 0; route.cursor = cursor + 1; continue; }
      if (!await this.safeDir(dir, run)) { visited.add(norm(dir)); route.index = 0; route.cursor = cursor + 1; continue; }
      if (run.resumable) {
        let stamp;
        try { stamp = (await fsp.lstat(dir)).mtimeMs; }
        catch (e) { run.skipped.push({ path: dir, reason: e.code || 'changed' }); visited.add(norm(dir)); route.index = 0; route.cursor = cursor + 1; continue; }
        if (route.stamp != null && route.stamp !== stamp) route.index = 0;
        route.stamp = stamp;
      }
      if (directories >= maxDirectories) { run.skipped.push({ path: dir, reason: 'directory-limit' }); route.finished = true; break; }
      if (directories % 100 === 0) report({ current: dir });
      let entries;
      try { entries = await fsp.readdir(dir, { withFileTypes: true }); }
      catch (e) { run.skipped.push({ path: dir, reason: e.code || 'error' }); visited.add(norm(dir)); route.index = 0; route.cursor = cursor + 1; continue; }
      // Estreita (não elimina) a janela entre a checagem da pasta e a listagem.
      if (!await this.safeDir(dir, run)) { visited.add(norm(dir)); route.index = 0; route.cursor = cursor + 1; continue; }
      if (entries.length > this.limits.entries) { run.skipped.push({ path: dir, reason: 'too-many-entries' }); visited.add(norm(dir)); route.index = 0; route.cursor = cursor + 1; continue; }
      const parts = dir.toLowerCase().split(/[\\/]+/);
      const source = [...parts].reverse().map(p => SOURCE_DIRS[p]).find(Boolean) || 'unknown';
      const scopeProject = projects.find(p => norm(dir) === norm(p) || norm(dir).startsWith(norm(p) + path.sep)) || null;
      const target = { scope: scopeProject ? 'project' : 'global', project: scopeProject, tree: true };
      for (let index = route.index; index < entries.length; index++) {
        if (run.resumable && this.pauseRequested) break;
        const entry = entries[index];
        route.index = index + 1;
        aborted(run.signal);
        const child = path.join(dir, entry.name), lower = entry.name.toLowerCase();
        if (run.excluded?.some(root => norm(child) === norm(root) || norm(child).startsWith(norm(root) + path.sep))) { run.skipped.push({ path: 'Projeto revogado', reason: 'revoked-project' }); continue; }
        if (entry.isDirectory()) {
          if (depth < maxDepth && child.length <= 1024 && (!SKIP_DIRS.has(lower) || (lower === 'cache' && parts.includes('plugins'))) && !lower.startsWith('.cache')) {
            if (queue.length < maxDirectories) queue.push({ dir: child, depth: depth + 1 });
            else if (!route.capped) { route.capped = true; run.skipped.push({ path: child, reason: 'directory-limit' }); }
          } else if (mode === 'complete') run.skipped.push({ path: child, reason: depth >= maxDepth ? 'depth-limit' : 'policy' });
          continue;
        }
        if (entry.isSymbolicLink()) { run.skipped.push({ path: child, reason: 'link' }); continue; }
        if (!entry.isFile() || (source !== 'unknown' && !tools.includes(source))) continue;
        const parent = path.basename(dir).toLowerCase();
        let type, parser;
        if (lower === 'skill.md') { type = 'skill'; parser = 'frontmatter'; }
        else if (parent === 'agents' && /(?:\.agent)?\.md$/.test(lower)) { type = 'agent'; parser = 'frontmatter'; }
        else if ((parent === 'commands' || parent === 'prompts') && /(?:\.prompt)?\.md$/.test(lower)) { type = 'command'; parser = 'frontmatter'; }
        // package.json só vale como plugin em plugins/<nome>/ sem manifesto próprio; os demais são pacotes npm internos.
        else if (parts.includes('plugins') && (lower === 'plugin.json' || (lower === 'package.json' && parts.at(-2) === 'plugins' && !entries.some(e => e.name === 'plugin.json' || /^\.[\w-]*plugin$/.test(e.name))))) { type = 'plugin'; parser = 'manifestJson'; }
        else if (lower === '.mcp.json' || lower === 'mcp.json') { type = 'config'; parser = source === 'vscode' ? 'vscodeMcp' : 'mcpJson'; }
        if (!type) continue;
        if (run.resumable && run.items.length >= this.limits.items) { run.skipped.push({ path: child, reason: 'item-limit' }); route.finished = true; break; }
        const adapter = { id: source, tool: source };
        try { await this.addFile(adapter, target, child, type, parser, run, type === 'skill' ? path.basename(dir) : path.basename(entry.name, path.extname(entry.name))); }
        catch (e) { if (run.resumable && e.code === 'batch-limit') { route.index = index; break; } throw e; }
      }
      if (run.resumable && (this.pauseRequested || route.finished || run.files >= this.limits.files || run.bytes >= this.limits.bytes)) break;
      visited.add(norm(dir)); route.index = 0; route.cursor = cursor + 1;
      route.stamp = null;
      run.directories = ++directories; route.directories = directories;
      if (run.files >= this.limits.files || run.items.length >= this.limits.items) { run.skipped.push({ path: dir, reason: 'limit' }); break; }
    }
    route.visited = [...visited];
    if (route.cursor >= queue.length || route.finished) route.finished = true;
    report({ done: true });
  }

  // Só o registro global do Claude Code prova instalação, e só dentro da própria pasta de plugins.
  installedRoots(nextCache) {
    const plugins = path.join(this.home, '.claude', 'plugins'), key = norm(path.join(plugins, 'installed_plugins.json'));
    return ((nextCache[key] || this.cache.files[key])?.installPaths || []).filter(p => under(p, plugins));
  }

  describe(item, nextCache, installed = []) {
    const meta = nextCache[norm(item.path)] || null;
    const kind = { skill: 'Skill', agent: 'Agente', mcp: 'Integração MCP', plugin: 'Plugin', command: 'Comando' }[item.type];
    const description = safeDescription(meta?.meta?.description);
    const category = categoryFor({ name: item.name, description });
    const purpose = descriptionPurpose(kind, item.name, item.type, description);
    const summary = descriptionSummary(description);
    const whenToUse = description
      ? item.type === 'skill'
        ? `Use esta skill quando: ${summary || purpose}`
        : item.type === 'agent'
          ? `Use este agente quando: ${summary || purpose}`
          : `Use este recurso quando: ${summary || purpose}`
      : item.type === 'skill'
        ? `Use esta skill quando a tarefa precisar das instruções específicas de ${item.name}.`
        : item.type === 'agent'
          ? `Use este agente quando uma tarefa exigir o papel ou a especialidade de ${item.name}.`
          : `Use este recurso quando o projeto precisar de ${purpose.toLocaleLowerCase('pt-BR')}`;
    item.origin = item.tool;
    item.compatibility = item.tool === 'unknown' ? item.type === 'skill' ? 'probable' : 'unknown' : 'proven';
    item.installation = placement(item, installed);
    item.confidence = item.tool === 'unknown' ? item.type === 'skill' ? 'medium' : 'low' : 'high';
    item.modifiedAt = meta?.mtimeMs ? new Date(meta.mtimeMs).toISOString() : null;
    item.description = {
      original: description,
      summary,
      purpose,
      whenToUse,
      category,
      features: [{ skill: 'Instruções de tarefa', agent: 'Papel de agente', mcp: 'Servidor MCP configurado', plugin: 'Extensão declarada', command: 'Comando reutilizável' }[item.type]],
      source: description ? 'metadata' : 'inferred'
    };
  }

  // A base precisa ser diretório real; link em qualquer ancestral (realpath diferente) bloqueia o alvo inteiro.
  async scanTarget(adapter, target, run) {
    aborted(run.signal);
    try {
      const st = await fsp.lstat(target.base);
      if (!st.isDirectory() || st.isSymbolicLink() || norm(await fsp.realpath(target.base)) !== norm(target.base)) return void run.skipped.push({ path: target.base, reason: 'link' });
    } catch (e) { if (e.code !== 'ENOENT') run.skipped.push({ path: target.base, reason: e.code || 'error' }); return; }
    for (const [rel, type, parser] of target.files || []) {
      const file = path.join(target.base, rel);
      if (path.dirname(file) === target.base || await this.safeDir(path.dirname(file), run)) await this.addFile(adapter, target, file, type, parser, run);
    }
    for (const [rel, type, opt] of target.dirs || []) {
      const dir = path.join(target.base, rel);
      if (!(await this.safeDir(dir, run))) continue;
      let children;
      try { children = await fsp.readdir(dir, { withFileTypes: true }); }
      catch (e) { run.skipped.push({ path: dir, reason: e.code || 'error' }); continue; }
      let entries = 0;
      for (const entry of children) {
        aborted(run.signal);
        if (++entries > this.limits.entries) { run.skipped.push({ path: dir, reason: 'too-many-entries' }); break; }
        const child = path.join(dir, entry.name);
        if (opt.manifest) { if (await this.safeDir(child, run)) await this.addFile(adapter, target, path.join(child, opt.manifest), type, 'frontmatter', run, entry.name); }
        else if (entry.name.toLowerCase().endsWith(opt.ext)) await this.addFile(adapter, target, child, type, 'frontmatter', run, path.basename(entry.name, opt.ext));
      }
    }
  }
  async safeDir(dir, run) {
    try { const st = await fsp.lstat(dir); if (st.isDirectory() && !st.isSymbolicLink() && norm(await fsp.realpath(dir)) === norm(dir)) return true; if (st.isSymbolicLink() || st.isDirectory()) run.skipped.push({ path: dir, reason: 'link' }); }
    catch (e) { if (e.code !== 'ENOENT') run.skipped.push({ path: dir, reason: e.code || 'error' }); }
    return false;
  }

  // Leitura limitada: lstat (sem seguir links) → open somente leitura → fstat confere que é o mesmo arquivo.
  async read(file, st, run) {
    if (++run.files > this.limits.files) {
      run.files--;
      throw fail(run.resumable ? 'batch-limit' : 'limit');
    }
    if (run.bytes + st.size > this.limits.bytes) { run.files--; throw fail(run.resumable ? 'batch-limit' : 'limit'); }
    const handle = await fsp.open(file, 'r');
    try {
      const fst = await handle.stat();
      if (!fst.isFile() || fst.nlink > 1 || fst.ino !== st.ino || fst.size !== st.size) throw fail('changed');
      // Pasta trocada por junction depois da checagem muda o caminho real. Uma troca desfeita a tempo ainda passa.
      if (norm(await fsp.realpath(file)) !== norm(file)) throw fail('changed');
      const buf = Buffer.alloc(st.size);
      let offset = 0;
      while (offset < buf.length) {
        aborted(run.signal);
        const { bytesRead } = await handle.read(buf, offset, buf.length - offset, offset);
        if (!bytesRead) throw fail('changed');
        offset += bytesRead;
      }
      if ((await handle.read(Buffer.alloc(1), 0, 1, offset)).bytesRead) throw fail('changed');
      aborted(run.signal);
      run.bytes += buf.length;
      return buf;
    } finally { await handle.close(); }
  }

  async addFile(adapter, target, file, type, parser, run, fallbackName = path.basename(file)) {
    aborted(run.signal);
    const key = norm(file);
    let st;
    try { st = await fsp.lstat(file); } catch (e) { if (e.code !== 'ENOENT') run.skipped.push({ path: file, reason: e.code || 'error' }); return; }
    if (st.isSymbolicLink() || !st.isFile()) return void run.skipped.push({ path: file, reason: st.isSymbolicLink() ? 'link' : 'not-file' });
    if (st.nlink > 1) return void run.skipped.push({ path: file, reason: 'hardlink' });
    if (st.size > this.limits.file) return void run.skipped.push({ path: file, reason: 'too-large' });
    if (run.seen.has(key)) return; // dedup por caminho: raízes sobrepostas (projeto dentro de projeto)
    let entry = this.cache.files[key];
    if (entry && entry.size === st.size && entry.mtimeMs === st.mtimeMs && entry.ctimeMs === st.ctimeMs && entry.ino === String(st.ino) && entry.parser === (parser || null) && /^[a-f0-9]{64}$/.test(entry.sha256)) run.cached++;
    else {
      let buf;
      try { buf = await this.read(file, st, run); } catch (e) { if (!e.code || e.code === 'cancelled' || e.code === 'batch-limit') throw e; if (run.resumable) run.seen.add(key); run.skipped.push({ path: file, reason: e.code }); return; }
      entry = { parser: parser || null, size: st.size, mtimeMs: st.mtimeMs, ctimeMs: st.ctimeMs, ino: String(st.ino), sha256: crypto.createHash('sha256').update(buf).digest('hex'), ...(parser ? PARSERS[parser](buf) : {}) };
    }
    aborted(run.signal);
    run.seen.add(key);
    run.nextCache[key] = entry;
    // tree: achado só pela caminhada no disco, fora dos caminhos declarados pela ferramenta.
    const base = { tool: adapter.id, scope: target.scope, project: target.project, path: file, sha256: entry.sha256, size: entry.size, ...(target.tree ? { tree: true } : {}) };
    // dedup por conteúdo: mesmo tipo, nome e SHA-256 em outro lugar fica marcado como duplicata, não some.
    const push = item => {
      if (run.items.length >= this.limits.items) {
        run.skipped.push({ path: file, reason: 'limit' });
        return false;
      }
      const id = crypto.createHash('sha256').update([item.tool, item.type, item.scope, norm(item.path), item.name].join('\0')).digest('hex').slice(0, 32);
      const duplicateKey = [item.type, item.name, item.sha256].join('\0');
      const twin = run.twins.get(duplicateKey);
      run.items.push({ id, ...item, ...(twin ? { duplicateOf: twin } : {}) });
      if (!twin) run.twins.set(duplicateKey, id);
    };
    push({ ...base, type, name: label(entry.meta?.name) || fallbackName, version: label(entry.meta?.version) });
    if (entry.error) run.skipped.push({ path: file, reason: entry.error });
    for (const child of Array.isArray(entry.children) ? entry.children : []) if (['mcp', 'plugin'].includes(child?.type) && names([child.name]).length) push({ ...base, type: child.type, name: child.name, version: label(child.version) });
  }
}

// Continua os lotes até esvaziar a fila, o usuário parar ou um lote não avançar.
async function runBatches(nextBatch, { resume = false, stopped = () => false, onBatch = () => {} } = {}) {
  let batches = 0, mark = '';
  for (;;) {
    const result = await nextBatch(resume || batches > 0);
    if (!result || result.cancelled) return result;
    onBatch(result, ++batches);
    const state = result.checkpoint;
    if (!state) return { ...result, batches };
    const now = [state.route.cursor, state.route.index, state.totalFiles, state.items.length].join(':');
    if (stopped() || now === mark) return { ...result, batches };
    mark = now;
  }
}

module.exports = { runBatches, COMPLETE_DEPTH, SKIPPED_CAP, CACHE_VERSION, DiscoveryEngine, ADAPTERS, DISCOVERY_LIMITS, SCOPES, validateProject, PARSERS };
