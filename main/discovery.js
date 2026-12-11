// P1.1 — Discovery Engine Core. Inventário somente leitura de ferramentas de IA em caminhos conhecidos.
// Nunca lista raízes livremente: cada adapter declara uma allowlist de arquivos e pastas relativos.
// Não executa nada, não segue links/junctions, não devolve conteúdo e não lê arquivos de credenciais.
const fsp = require('node:fs').promises;
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { performance } = require('node:perf_hooks');
const YAML = require('yaml');

const DISCOVERY_LIMITS = Object.freeze({ files: 2000, bytes: 64 * 1024 * 1024, file: 8 * 1024 * 1024, entries: 500, items: 10000, projects: 50, ms: 15000 });
const SCOPES = Object.freeze(['global', 'project']);
// Suba ao mudar o formato da entrada ou o comportamento de qualquer parser: cache de outra versão é descartado inteiro.
const CACHE_VERSION = 5;
const label = v => (typeof v === 'string' && v.length <= 200 && !/[\u0000-\u001f\u007f]/.test(v) ? v : null);
const safeDescription = v => {
  if (typeof v !== 'string') return null;
  const text = v.replace(/\s+/g, ' ').trim().slice(0, 2000);
  if (!text || /[\u0000-\u001f\u007f]/.test(text)) return null;
  return !/(?:https?:\/\/|\b(?:password|secret|token|api[-_ ]?key|credential|bearer)\b|sk-[\w-]{10,})/i.test(text) ? text : null;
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
const names = list => [...new Set(list)].filter(n => /^[\w.@-]{1,120}$/.test(n)).slice(0, DISCOVERY_LIMITS.entries);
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
      return { children: names(Object.keys(j?.plugins || {})).map(name => ({ type: 'plugin', name, version: label([j.plugins[name]].flat()[0]?.version) })) };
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
        const identities = new Map(), hashes = new Map();
        const describeStart = performance.now();
        for (const item of run.items) {
          if (!TYPES.has(item.type)) continue;
          const identity = `${item.type}\0${item.name.toLowerCase()}`;
          const hash = `${item.type}\0${item.sha256}\0${['mcp', 'plugin'].includes(item.type) ? item.name : ''}`;
          if (hashes.has(hash)) { item.duplicateOf = hashes.get(hash); item.duplicateBasis = 'hash'; }
          else if (identities.has(identity)) { item.duplicateOf = identities.get(identity); item.duplicateBasis = 'identity'; }
          if (!identities.has(identity)) identities.set(identity, item.id);
          if (!hashes.has(hash)) hashes.set(hash, item.id);
        }
        for (const item of run.items) if (TYPES.has(item.type)) this.describe(item, run.nextCache);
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
    const roots = [];
    for (const letter of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
      aborted(run.signal);
      const root = `${letter}:\\`;
      try { if ((await fsp.lstat(root)).isDirectory()) roots.push(root); }
      catch (e) { if (e.code !== 'ENOENT' && e.code !== 'ENODEV') run.skipped.push({ path: root, reason: e.code || 'error' }); }
    }
    return roots;
  }

  // Caminha somente por diretórios reais; só abre manifestos e documentos candidatos.
  async scanTrees(roots, projects, tools, run, mode) {
    const queue = roots.map(root => ({ dir: path.resolve(root), depth: 0 }));
    const visited = new Set();
    let directories = 0;
    const maxDepth = mode === 'complete' ? 9 : 6;
    const maxDirectories = mode === 'complete' ? 100000 : 12000;
    for (let cursor = 0; cursor < queue.length; cursor++) {
      aborted(run.signal);
      const { dir, depth } = queue[cursor];
      if (visited.has(norm(dir))) continue;
      visited.add(norm(dir));
      if (!await this.safeDir(dir, run)) continue;
      run.directories = ++directories;
      if (directories > maxDirectories) { run.skipped.push({ path: dir, reason: 'directory-limit' }); break; }
      if (directories % 100 === 0) this.onProgress({ directories, files: run.files, cached: run.cached, items: run.items.length, current: dir });
      let entries;
      try { entries = await fsp.readdir(dir, { withFileTypes: true }); }
      catch (e) { run.skipped.push({ path: dir, reason: e.code || 'error' }); continue; }
      if (entries.length > this.limits.entries) { run.skipped.push({ path: dir, reason: 'too-many-entries' }); continue; }
      const parts = dir.toLowerCase().split(/[\\/]+/);
      const source = [...parts].reverse().map(p => SOURCE_DIRS[p]).find(Boolean) || 'unknown';
      const scopeProject = projects.find(p => norm(dir) === norm(p) || norm(dir).startsWith(norm(p) + path.sep)) || null;
      const target = { scope: scopeProject ? 'project' : 'global', project: scopeProject };
      for (const entry of entries) {
        aborted(run.signal);
        const child = path.join(dir, entry.name), lower = entry.name.toLowerCase();
        if (entry.isDirectory()) {
          if (depth < maxDepth && (!SKIP_DIRS.has(lower) || (lower === 'cache' && parts.includes('plugins'))) && !lower.startsWith('.cache')) {
            if (queue.length < maxDirectories) queue.push({ dir: child, depth: depth + 1 });
            else if (!run.skipped.some(s => s.reason === 'directory-limit')) run.skipped.push({ path: child, reason: 'directory-limit' });
          }
          continue;
        }
        if (entry.isSymbolicLink()) { run.skipped.push({ path: child, reason: 'link' }); continue; }
        if (!entry.isFile() || (source !== 'unknown' && !tools.includes(source))) continue;
        const parent = path.basename(dir).toLowerCase();
        let type, parser;
        if (lower === 'skill.md') { type = 'skill'; parser = 'frontmatter'; }
        else if (parent === 'agents' && /(?:\.agent)?\.md$/.test(lower)) { type = 'agent'; parser = 'frontmatter'; }
        else if ((parent === 'commands' || parent === 'prompts') && /(?:\.prompt)?\.md$/.test(lower)) { type = 'command'; parser = 'frontmatter'; }
        else if (parts.includes('plugins') && (lower === 'plugin.json' || lower === 'package.json')) { type = 'plugin'; parser = 'manifestJson'; }
        else if (lower === '.mcp.json' || lower === 'mcp.json') { type = 'config'; parser = source === 'vscode' ? 'vscodeMcp' : 'mcpJson'; }
        if (!type) continue;
        const adapter = { id: source, tool: source };
        await this.addFile(adapter, target, child, type, parser, run, type === 'skill' ? path.basename(dir) : path.basename(entry.name, path.extname(entry.name)));
      }
      if (run.files >= this.limits.files || run.items.length >= this.limits.items) { run.skipped.push({ path: dir, reason: 'limit' }); break; }
    }
    this.onProgress({ directories, files: run.files, cached: run.cached, items: run.items.length, done: true });
  }

  describe(item, nextCache) {
    const meta = nextCache[norm(item.path)] || null;
    const category = { skill: 'Skill', agent: 'Agente', mcp: 'Integração MCP', plugin: 'Plugin', command: 'Comando' }[item.type];
    const description = safeDescription(meta?.meta?.description);
    const purpose = descriptionPurpose(category, item.name, item.type, description);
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
    item.status = item.duplicateOf ? 'duplicate' : item.tool === 'unknown' || item.path.toLowerCase().split(/[\\/]+/).includes('cache') ? 'stored' : 'installed';
    const parts = item.path ? item.path.toLowerCase().split(/[\\/]+/) : [];
    item.installation = item.tool === 'unknown'
      ? 'indeterminada'
      : parts.includes('backup') || parts.includes('backups') || parts.includes('_backups')
        ? 'backup'
        : parts.includes('cache') || parts.includes('caches')
          ? 'cache'
          : 'deteccao-no-disco';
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
      throw fail('limit');
    }
    if (run.bytes + st.size > this.limits.bytes) throw fail('limit');
    const handle = await fsp.open(file, 'r');
    try {
      const fst = await handle.stat();
      if (!fst.isFile() || fst.nlink > 1 || fst.ino !== st.ino || fst.size !== st.size) throw fail('changed');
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
    run.seen.add(key);
    let entry = this.cache.files[key];
    if (entry && entry.size === st.size && entry.mtimeMs === st.mtimeMs && entry.ctimeMs === st.ctimeMs && entry.ino === String(st.ino) && entry.parser === (parser || null) && /^[a-f0-9]{64}$/.test(entry.sha256)) run.cached++;
    else {
      let buf;
      try { buf = await this.read(file, st, run); } catch (e) { if (!e.code || e.code === 'cancelled') throw e; run.skipped.push({ path: file, reason: e.code }); return; }
      entry = { parser: parser || null, size: st.size, mtimeMs: st.mtimeMs, ctimeMs: st.ctimeMs, ino: String(st.ino), sha256: crypto.createHash('sha256').update(buf).digest('hex'), ...(parser ? PARSERS[parser](buf) : {}) };
    }
    aborted(run.signal);
    run.nextCache[key] = entry;
    const base = { tool: adapter.id, scope: target.scope, project: target.project, path: file, sha256: entry.sha256, size: entry.size };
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

module.exports = { CACHE_VERSION, DiscoveryEngine, ADAPTERS, DISCOVERY_LIMITS, SCOPES, validateProject, PARSERS };
