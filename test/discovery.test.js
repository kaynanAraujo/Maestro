// P1.1 — Discovery Engine Core: inventário normalizado e garantias de segurança (somente leitura, sem links, sem segredos).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { DiscoveryEngine, validateProject, CACHE_VERSION } = require('../main/discovery');

const SECRET = 'sk-segredo-NAO-PODE-VAZAR';
const sha = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const put = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); return file; };
const skill = (name, version = '1.0.0') => `---\nname: ${name}\nversion: ${version}\ndescription: x\n---\nCorpo`;

function fixture(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-disc-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const home = path.join(tmp, 'home'), proj = path.join(tmp, 'proj'), outside = path.join(tmp, 'fora');
  put(path.join(home, '.claude', 'skills', 'demo', 'SKILL.md'), skill('demo', '2.1.0'));
  put(path.join(home, '.claude', 'agents', 'revisor.md'), '---\nname: revisor\n---\nx');
  put(path.join(home, '.claude', 'commands', 'deploy.md'), 'sem frontmatter');
  put(path.join(home, '.claude', 'settings.json'), JSON.stringify({ env: { API_KEY: SECRET } }));
  put(path.join(home, '.claude', '.credentials.json'), JSON.stringify({ token: SECRET }));
  put(path.join(home, '.claude', 'plugins', 'installed_plugins.json'), JSON.stringify({ version: 2, plugins: { 'ecc@ecc': [{ scope: 'user', version: '1.4.0', installPath: outside }] } }));
  put(path.join(home, '.claude.json'), JSON.stringify({ oauthAccount: { token: SECRET }, mcpServers: { github: { command: 'npx', env: { GITHUB_TOKEN: SECRET } } } }));
  put(path.join(home, '.codex', 'config.toml'), `model = "x"\n[mcp_servers.docs]\ncommand = "npx"\n[mcp_servers.docs.env]\nTOKEN = "${SECRET}"\n[mcp_servers."meu-mcp"]\nurl = "http://x"\n`);
  put(path.join(home, '.codex', 'auth.json'), JSON.stringify({ OPENAI_API_KEY: SECRET }));
  put(path.join(home, '.codex', 'skills', 'cx', 'SKILL.md'), skill('cx'));
  put(path.join(home, '.codex', 'prompts', 'revisar.md'), 'prompt');
  put(path.join(proj, '.claude', 'skills', 'local', 'SKILL.md'), skill('local'));
  put(path.join(proj, '.claude', 'skills', 'copia', 'SKILL.md'), skill('demo', '2.1.0'));
  put(path.join(proj, '.mcp.json'), JSON.stringify({ mcpServers: { banco: { env: { PASSWORD: SECRET } } } }));
  put(path.join(proj, 'AGENTS.md'), 'regras');
  put(path.join(outside, 'SKILL.md'), skill('externa'));
  put(path.join(outside, 'segredo.md'), SECRET);
  return { tmp, home, proj, outside };
}
const find = (r, pred) => r.items.filter(pred);

test('inventário normalizado de Claude Code e Codex, global e por projeto, com SHA-256 e versão', async t => {
  const { home, proj } = fixture(t);
  const r = await new DiscoveryEngine({ home }).scan({ projects: [proj] });
  assert.equal(r.cancelled, false);
  for (const item of r.items) {
    assert.deepEqual(Object.keys(item).filter(k => k !== 'duplicateOf').sort(), ['id', 'name', 'path', 'project', 'scope', 'sha256', 'size', 'tool', 'type', 'version']);
    assert.ok(['tool', 'skill', 'agent', 'command', 'mcp', 'plugin', 'config'].includes(item.type));
  }
  assert.deepEqual(find(r, i => i.type === 'tool').map(i => i.name), ['Claude Code', 'Codex']);
  const demo = find(r, i => i.name === 'demo' && i.scope === 'global')[0];
  assert.equal(demo.tool, 'claude-code'); assert.equal(demo.version, '2.1.0');
  assert.equal(demo.sha256, sha(path.join(home, '.claude', 'skills', 'demo', 'SKILL.md')));
  assert.equal(find(r, i => i.type === 'agent')[0].name, 'revisor');
  assert.deepEqual(find(r, i => i.type === 'command').map(i => i.name).sort(), ['deploy', 'revisar']);
  assert.deepEqual(find(r, i => i.type === 'plugin').map(i => [i.name, i.version]), [['ecc@ecc', '1.4.0']]);
  assert.deepEqual(find(r, i => i.type === 'mcp').map(i => `${i.tool}/${i.scope}/${i.name}`).sort(), ['claude-code/global/github', 'claude-code/project/banco', 'codex/global/docs', 'codex/global/meu-mcp']);
  const local = find(r, i => i.name === 'local')[0];
  assert.equal(local.scope, 'project'); assert.equal(local.project, path.resolve(proj));
  assert.equal(find(r, i => i.tool === 'codex' && i.scope === 'project' && i.name === 'AGENTS.md').length, 1);
  assert.equal(new Set(r.items.map(i => i.id)).size, r.items.length, 'ids únicos');
});

test('não coleta segredos nem abre arquivos de credenciais', async t => {
  const { home, proj } = fixture(t);
  const opened = [], open = fs.promises.open;
  fs.promises.open = async (file, flags, ...rest) => { opened.push([path.basename(String(file)), flags]); return open(file, flags, ...rest); };
  t.after(() => { fs.promises.open = open; });
  const engine = new DiscoveryEngine({ home });
  const r = await engine.scan({ projects: [proj] });
  assert.doesNotMatch(JSON.stringify(r), new RegExp(SECRET));
  assert.doesNotMatch(JSON.stringify(engine.cache), new RegExp(SECRET), 'cache também não guarda valores');
  assert.ok(opened.length > 0 && opened.every(([, flags]) => flags === 'r'), 'só abre em modo leitura');
  assert.ok(!opened.some(([name]) => name === '.credentials.json' || name === 'auth.json'));
  assert.ok(!r.items.some(i => /credentials|auth\.json/.test(i.path || '')));
});

test('somente leitura: nenhuma fonte descoberta muda', async t => {
  const { tmp, home, proj } = fixture(t);
  const snapshot = () => { const out = {}; const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else { const s = fs.statSync(f); out[f] = `${s.size}:${s.mtimeMs}:${sha(f)}`; } } }; walk(tmp); return out; };
  const before = snapshot();
  await new DiscoveryEngine({ home }).scan({ projects: [proj] });
  assert.deepEqual(snapshot(), before);
  const src = fs.readFileSync(path.join(__dirname, '..', 'main', 'discovery.js'), 'utf8');
  assert.doesNotMatch(src, /child_process|require\('node:(?:net|http|https|dgram|tls)'\)|require\('electron'\)|process\.env|\.(?:writeFile|appendFile|unlink|rename|rm|rmdir|mkdir|copyFile|cp|symlink|link|truncate|chmod|utimes)\(|spawn|exec\(|fetch\(/);
});

test('não segue junctions/symlinks nem hardlinks', async t => {
  const { home, proj, outside } = fixture(t);
  fs.symlinkSync(outside, path.join(home, '.claude', 'skills', 'atalho'), 'junction');
  fs.mkdirSync(path.join(home, '.claude', 'skills', 'dentro'));
  fs.linkSync(path.join(outside, 'SKILL.md'), path.join(home, '.claude', 'skills', 'dentro', 'SKILL.md'));
  fs.symlinkSync(outside, path.join(proj, '.codex'), 'junction');
  const r = await new DiscoveryEngine({ home }).scan({ projects: [proj] });
  assert.ok(!r.items.some(i => ['externa', 'atalho', 'dentro'].includes(i.name)));
  const reasons = Object.fromEntries(r.skipped.map(s => [path.basename(s.path) === 'SKILL.md' ? path.basename(path.dirname(s.path)) : path.basename(s.path), s.reason]));
  assert.equal(reasons.atalho, 'link'); assert.equal(reasons.dentro, 'hardlink'); assert.equal(reasons['.codex'], 'link');
});

test('recusa hardlink criado entre lstat e open', async t => {
  const { home, outside } = fixture(t);
  const file = path.join(home, '.claude', 'skills', 'demo', 'SKILL.md');
  const linked = path.join(outside, 'corrida.md');
  const open = fs.promises.open;
  fs.promises.open = async (candidate, ...args) => {
    if (candidate === file) fs.linkSync(file, linked);
    return open(candidate, ...args);
  };
  t.after(() => { fs.promises.open = open; });
  const result = await new DiscoveryEngine({ home }).scan({ tools: ['claude-code'], scopes: ['global'] });
  assert.ok(result.skipped.some(s => s.path === file && s.reason === 'changed'));
  assert.ok(!result.items.some(i => i.name === 'demo'));
});

test('não atravessa junction em pasta intermediária da allowlist', async t => {
  const { home, outside } = fixture(t);
  const pluginDir = path.join(home, '.claude', 'plugins');
  const skillDir = path.join(home, '.codex', 'skills');
  put(path.join(outside, 'plugins', 'installed_plugins.json'), JSON.stringify({ plugins: { 'externo@x': [{ version: '1' }] } }));
  put(path.join(outside, 'skills', '.system', 'external', 'SKILL.md'), skill('externa'));
  fs.rmSync(pluginDir, { recursive: true });
  fs.rmSync(skillDir, { recursive: true });
  fs.symlinkSync(path.join(outside, 'plugins'), pluginDir, 'junction');
  fs.symlinkSync(path.join(outside, 'skills'), skillDir, 'junction');
  const result = await new DiscoveryEngine({ home }).scan({ scopes: ['global'] });
  assert.ok(!result.items.some(i => ['externo@x', 'externa'].includes(i.name)));
  assert.ok(result.skipped.some(s => s.path === pluginDir && s.reason === 'link'));
  assert.ok(result.skipped.some(s => s.path === path.join(skillDir, '.system') && s.reason === 'link'));
});

test('não lê além do tamanho validado quando arquivo cresce', async t => {
  const { home } = fixture(t);
  const file = path.join(home, '.claude', 'skills', 'demo', 'SKILL.md');
  const open = fs.promises.open;
  let largestRead = 0;
  fs.promises.open = async (candidate, ...args) => {
    const handle = await open(candidate, ...args);
    if (candidate !== file) return handle;
    const stat = handle.stat.bind(handle);
    handle.stat = async () => {
      const result = await stat();
      fs.appendFileSync(file, Buffer.alloc(9 * 1024 * 1024));
      return result;
    };
    const read = handle.read.bind(handle);
    handle.read = async (buffer, offset, length, position) => {
      largestRead = Math.max(largestRead, length);
      return read(buffer, offset, length, position);
    };
    return handle;
  };
  t.after(() => { fs.promises.open = open; });
  const result = await new DiscoveryEngine({ home }).scan({ tools: ['claude-code'], scopes: ['global'] });
  assert.ok(largestRead > 0 && largestRead < 1024, 'leitura limitada ao tamanho original');
  assert.ok(result.skipped.some(s => s.path === file && s.reason === 'changed'));
});

test('base com link em ancestral e projetos amplos ou inseguros são recusados', async t => {
  const { tmp, home, outside } = fixture(t);
  const linkedHome = path.join(tmp, 'home-link');
  fs.symlinkSync(home, linkedHome, 'junction');
  const r = await new DiscoveryEngine({ home: linkedHome }).scan({ scopes: ['global'] });
  assert.equal(r.items.length, 0);
  assert.ok(r.skipped.some(s => s.reason === 'link'));
  await assert.rejects(validateProject(path.parse(tmp).root), /ampla/);
  await assert.rejects(validateProject(home, home), /ampla/);
  await assert.rejects(validateProject('relativo'), /inválida/);
  await assert.rejects(validateProject(linkedHome), /link/);
  const s = await new DiscoveryEngine({ home }).scan({ scopes: ['project'], projects: [linkedHome, path.join(outside, 'nao-existe')] });
  assert.deepEqual(s.skipped.map(x => x.reason).sort(), ['missing', 'unsafe-project']);
});

test('deduplica por caminho e marca duplicatas de conteúdo', async t => {
  const { home, proj } = fixture(t);
  const r = await new DiscoveryEngine({ home }).scan({ projects: [proj, proj, path.join(proj, '.')] });
  assert.equal(find(r, i => i.name === 'local').length, 1);
  const [orig, copy] = find(r, i => i.type === 'skill' && i.name === 'demo');
  assert.equal(copy.duplicateOf, orig.id);
  assert.notEqual(copy.path, orig.path);
});

test('cache reaproveita hash e é invalidado por mudança', async t => {
  const { home } = fixture(t);
  const engine = new DiscoveryEngine({ home });
  const first = await engine.scan({ scopes: ['global'] });
  const restored = new DiscoveryEngine({ home, cache: JSON.parse(JSON.stringify(engine.cache)) });
  const second = await restored.scan({ scopes: ['global'] });
  assert.equal(second.stats.files, 0); assert.ok(second.stats.cached > 0);
  assert.deepEqual(second.items.map(i => i.sha256), first.items.map(i => i.sha256));
  const file = path.join(home, '.claude', 'skills', 'demo', 'SKILL.md');
  fs.writeFileSync(file, skill('demo', '3.0.0')); fs.utimesSync(file, new Date(), new Date(Date.now() + 5000));
  const third = await restored.scan({ scopes: ['global'] });
  assert.equal(third.stats.files, 1);
  assert.equal(find(third, i => i.name === 'demo')[0].version, '3.0.0');
  const key = process.platform === 'win32' ? file.toLowerCase() : file;
  const bad = new DiscoveryEngine({ home, cache: { version: CACHE_VERSION, files: { [key]: { size: 1, sha256: 'x', children: [{ type: 'tool', name: '../x' }] } } } });
  assert.equal(find(await bad.scan({ scopes: ['global'] }), i => i.name === 'demo')[0].sha256, sha(file), 'cache inválido é ignorado');
});

test('cache invalida troca de conteúdo com mesmo tamanho e mtime restaurado', async t => {
  const { home } = fixture(t);
  const file = path.join(home, '.claude', 'skills', 'demo', 'SKILL.md');
  const fixedTime = new Date('2024-01-01T00:00:00Z');
  fs.utimesSync(file, fixedTime, fixedTime);
  const engine = new DiscoveryEngine({ home });
  await engine.scan({ tools: ['claude-code'], scopes: ['global'] });
  const before = fs.statSync(file);
  await new Promise(resolve => setTimeout(resolve, 20));
  fs.writeFileSync(file, skill('demo', '9.9.9'));
  fs.utimesSync(file, before.atime, before.mtime);
  assert.equal(fs.statSync(file).size, before.size);
  assert.equal(fs.statSync(file).mtimeMs, before.mtimeMs);
  const result = await engine.scan({ tools: ['claude-code'], scopes: ['global'] });
  assert.equal(find(result, i => i.name === 'demo')[0].version, '9.9.9');
});

test('limites de leitura, cancelamento e varredura concorrente', async t => {
  const { home } = fixture(t);
  const small = await new DiscoveryEngine({ home, limits: { file: 20 } }).scan({ scopes: ['global'] });
  assert.ok(small.skipped.some(s => s.reason === 'too-large'));
  assert.ok(!small.items.some(i => i.type === 'skill'));
  const few = await new DiscoveryEngine({ home, limits: { entries: 0 } }).scan({ scopes: ['global'] });
  assert.ok(few.skipped.some(s => s.reason === 'too-many-entries'));
  const fileLimit = await new DiscoveryEngine({ home, limits: { files: 1 } }).scan({ scopes: ['global'] });
  assert.ok(fileLimit.skipped.some(s => s.reason === 'limit'));
  const itemLimit = await new DiscoveryEngine({ home, limits: { items: 2 } }).scan({ scopes: ['global'] });
  assert.ok(itemLimit.skipped.some(s => s.reason === 'limit'));
  const engine = new DiscoveryEngine({ home });
  const running = engine.scan({ scopes: ['global'] });
  await assert.rejects(engine.scan(), /em andamento/);
  assert.equal(engine.cancel(), true);
  const r = await running;
  assert.equal(r.cancelled, true);
  assert.equal(Object.keys(engine.cache.files).length, 0, 'varredura cancelada não grava cache parcial');
  assert.equal(engine.cancel(), false);
  assert.equal((await new DiscoveryEngine({ home, limits: { ms: 0 } }).scan()).cancelled, true, 'timeout cancela');
});

test('cancelamento durante leitura não publica resultado nem cache', async t => {
  const { home } = fixture(t);
  const file = path.join(home, '.claude', 'skills', 'demo', 'SKILL.md');
  const adapter = { id: 'demo', tool: 'Demo', global: () => [{ base: path.dirname(file), files: [['SKILL.md', 'skill', 'frontmatter']] }], project: () => [] };
  const open = fs.promises.open;
  let entered, release;
  const opened = new Promise(resolve => { entered = resolve; });
  const gate = new Promise(resolve => { release = resolve; });
  fs.promises.open = async (candidate, ...args) => {
    if (candidate === file) { entered(); await gate; }
    return open(candidate, ...args);
  };
  t.after(() => { fs.promises.open = open; release(); });
  const engine = new DiscoveryEngine({ home, adapters: [adapter] });
  const scan = engine.scan({ scopes: ['global'] });
  await opened;
  assert.equal(engine.cancel(), true);
  release();
  const result = await scan;
  assert.equal(result.cancelled, true);
  assert.equal(Object.keys(engine.cache.files).length, 0);
});

test('JSON inválido é registrado sem derrubar a varredura', async t => {
  const { home } = fixture(t);
  fs.writeFileSync(path.join(home, '.claude.json'), '{ quebrado');
  const r = await new DiscoveryEngine({ home }).scan({ scopes: ['global'] });
  assert.ok(r.skipped.some(s => s.reason === 'invalid-json'));
  assert.ok(r.items.some(i => i.name === 'demo'));
});

test('adapters P1.2 inventariam caminhos oficiais e extraem só nomes MCP', async t => {
  const { home, proj } = fixture(t);
  put(path.join(home, '.cursor', 'mcp.json'), JSON.stringify({ mcpServers: { cursorGlobal: { env: { TOKEN: SECRET } } } }));
  put(path.join(home, '.cursor', 'rules', 'global.mdc'), '---\ndescription: regra\n---\ntexto');
  put(path.join(proj, '.cursor', 'skills', 'edit', 'SKILL.md'), skill('edit'));
  put(path.join(proj, '.cursor', 'agents', 'review.md'), '---\nname: review\n---\ntexto');
  put(path.join(proj, '.cursor', 'commands', 'deploy.md'), 'texto');
  put(path.join(proj, '.cursor', 'mcp.json'), JSON.stringify({ mcpServers: { cursorProject: { headers: { Authorization: SECRET } } } }));
  put(path.join(home, '.gemini', 'settings.json'), JSON.stringify({ mcpServers: { geminiGlobal: { env: { TOKEN: SECRET } } } }));
  put(path.join(proj, 'GEMINI.md'), 'instruções');
  put(path.join(proj, '.gemini', 'settings.json'), JSON.stringify({ mcpServers: { geminiProject: { command: SECRET } } }));
  put(path.join(proj, '.gemini', 'skills', 'analyze', 'SKILL.md'), skill('analyze'));
  put(path.join(proj, '.gemini', 'agents', 'research.md'), 'texto');
  put(path.join(proj, '.gemini', 'commands', 'plan.toml'), `prompt = "${SECRET}"`);
  put(path.join(home, '.config', 'opencode', 'opencode.json'), JSON.stringify({ mcp: { openGlobal: { type: 'local', command: [SECRET] } } }));
  put(path.join(proj, 'opencode.jsonc'), `// ${SECRET}\n{ "mcp": { "ignored": {} } }`);
  put(path.join(proj, '.opencode', 'opencode.json'), JSON.stringify({ mcp: { openProject: { type: 'remote', headers: { Authorization: SECRET } } } }));
  put(path.join(proj, '.opencode', 'skills', 'test', 'SKILL.md'), skill('test'));
  put(path.join(proj, '.opencode', 'agents', 'audit.md'), 'texto');
  put(path.join(proj, '.opencode', 'commands', 'check.md'), 'texto');
  put(path.join(home, '.copilot', 'mcp-config.json'), JSON.stringify({ mcpServers: { vsGlobal: { env: { TOKEN: SECRET } } } }));
  put(path.join(home, '.copilot', 'skills', 'personal', 'SKILL.md'), skill('personal'));
  put(path.join(proj, '.github', 'copilot-instructions.md'), 'instruções');
  put(path.join(proj, '.github', 'instructions', 'style.instructions.md'), 'texto');
  put(path.join(proj, '.github', 'agents', 'reviewer.agent.md'), 'texto');
  put(path.join(proj, '.github', 'prompts', 'explain.prompt.md'), 'texto');
  put(path.join(proj, '.github', 'skills', 'shared', 'SKILL.md'), skill('shared'));
  put(path.join(proj, '.vscode', 'mcp.json'), JSON.stringify({ servers: { vsProject: { headers: { Authorization: SECRET } } } }));
  put(path.join(home, '.agents', 'skills', 'codex-global', 'SKILL.md'), skill('codex-global'));
  put(path.join(proj, '.agents', 'skills', 'codex-project', 'SKILL.md'), skill('codex-project'));
  const engine = new DiscoveryEngine({ home });
  const result = await engine.scan({ projects: [proj] });
  assert.deepEqual(find(result, i => i.type === 'tool').map(i => i.name), ['Claude Code', 'Codex', 'Cursor', 'Gemini CLI', 'OpenCode', 'VS Code / Copilot']);
  assert.deepEqual(find(result, i => i.type === 'mcp').map(i => `${i.tool}/${i.name}`).sort(), [
    'claude-code/banco', 'claude-code/github', 'codex/docs', 'codex/meu-mcp',
    'cursor/cursorGlobal', 'cursor/cursorProject', 'gemini-cli/geminiGlobal', 'gemini-cli/geminiProject',
    'opencode/openGlobal', 'opencode/openProject', 'vscode/vsGlobal', 'vscode/vsProject'
  ].sort());
  for (const [tool, type, name] of [['cursor', 'config', 'global'], ['cursor', 'skill', 'edit'], ['gemini-cli', 'command', 'plan'], ['opencode', 'config', 'opencode.jsonc'], ['vscode', 'config', 'style'], ['vscode', 'agent', 'reviewer'], ['vscode', 'command', 'explain'], ['codex', 'skill', 'codex-global'], ['codex', 'skill', 'codex-project']]) assert.ok(result.items.some(i => i.tool === tool && i.type === type && i.name === name), `${tool}/${name}`);
  assert.ok(!result.items.some(i => i.name === 'ignored'), 'JSONC não é interpretado como JSON');
  assert.doesNotMatch(JSON.stringify(result) + JSON.stringify(engine.cache), new RegExp(SECRET));
  const cached = await engine.scan({ projects: [proj] });
  assert.equal(cached.stats.files, 0);
  assert.deepEqual(cached.items, result.items);
});

test('P1.2 não abre credenciais nem atravessa links dos novos adapters', async t => {
  const { home, proj, outside } = fixture(t);
  for (const dir of [path.join(home, '.cursor'), path.join(home, '.gemini'), path.join(home, '.config', 'opencode'), path.join(home, '.copilot')]) {
    put(path.join(dir, 'auth.json'), SECRET);
    put(path.join(dir, 'skills', 'safe', 'SKILL.md'), skill('safe'));
  }
  const linked = path.join(proj, '.cursor');
  fs.symlinkSync(outside, linked, 'junction');
  const opened = [], open = fs.promises.open;
  fs.promises.open = async (file, flags, ...rest) => { opened.push([String(file), flags]); return open(file, flags, ...rest); };
  t.after(() => { fs.promises.open = open; });
  const result = await new DiscoveryEngine({ home }).scan({ projects: [proj] });
  assert.ok(opened.every(([file, flags]) => flags === 'r' && !file.endsWith('auth.json')));
  assert.ok(result.skipped.some(s => s.path === linked && s.reason === 'link'));
  assert.ok(!result.items.some(i => i.path?.startsWith(linked + path.sep)));
});

test('P1.2: JSON com comentários não vaza e links em cada nova base ou ancestral são recusados', async t => {
  const { home, proj, outside } = fixture(t);
  put(path.join(proj, '.vscode', 'mcp.json'), `// ${SECRET}\n{ "servers": { "comentado": {} } }`);
  put(path.join(outside, 'opencode', 'opencode.json'), JSON.stringify({ mcp: { viaLink: {} } }));
  fs.symlinkSync(outside, path.join(home, '.config'), 'junction');
  const links = ['.github', '.opencode', '.gemini', '.agents'].map(d => { const p = path.join(proj, d); fs.symlinkSync(outside, p, 'junction'); return p; });
  const result = await new DiscoveryEngine({ home }).scan({ tools: ['codex', 'gemini-cli', 'opencode', 'vscode'], projects: [proj] });
  assert.ok(result.skipped.some(s => s.path === path.join(proj, '.vscode', 'mcp.json') && s.reason === 'invalid-json'));
  assert.ok(result.items.some(i => i.tool === 'vscode' && i.name === 'mcp.json'));
  assert.ok(!result.items.some(i => ['comentado', 'viaLink', 'externa'].includes(i.name)));
  assert.ok(result.skipped.some(s => s.path === path.join(home, '.config', 'opencode') && s.reason === 'link'));
  for (const p of links) assert.ok(result.skipped.some(s => s.path === p && s.reason === 'link'), p);
  assert.ok(!result.items.some(i => i.path?.startsWith(outside + path.sep)));
  assert.ok(!result.items.some(i => i.tool === 'claude-code' || i.tool === 'cursor'), 'filtro de ferramentas respeitado');
  assert.doesNotMatch(JSON.stringify(result), new RegExp(SECRET));
});

test('cache de outra versão ou de outro parser é descartado (regressão: parser OpenCode corrigido)', async t => {
  const { home } = fixture(t);
  const file = put(path.join(home, '.config', 'opencode', 'opencode.json'), JSON.stringify({ mcp: { atual: {} } }));
  const engine = new DiscoveryEngine({ home });
  await engine.scan({ tools: ['opencode'], scopes: ['global'] });
  const key = Object.keys(engine.cache.files).find(k => k.endsWith('opencode.json'));
  const stale = c => ({ ...c, files: { [key]: { ...c.files[key], children: [] } } }); // entrada gerada pelo parser antigo, sem MCPs
  for (const cache of [{ ...stale(engine.cache), version: 1 }, (c => (c.files[key].parser = 'mcpJson', c))(stale(engine.cache))]) {
    const r = await new DiscoveryEngine({ home, cache }).scan({ tools: ['opencode'], scopes: ['global'] });
    assert.equal(r.stats.cached, 0); assert.ok(r.items.some(i => i.type === 'mcp' && i.name === 'atual'), file);
  }
  const same = await new DiscoveryEngine({ home, cache: JSON.parse(JSON.stringify(engine.cache)) }).scan({ tools: ['opencode'], scopes: ['global'] });
  assert.equal(same.stats.cached, 1);
});
