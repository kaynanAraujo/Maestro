const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { DiscoveryMonitor, MAX_WATCHERS, MAX_HISTORY } = require('../main/discovery-monitor');

function fixture(t, options = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-monitor-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const base = path.join(root, '.tool'); fs.mkdirSync(base);
  const file = path.join(base, 'settings.json'); fs.writeFileSync(file, '{}');
  const project = path.join(root, 'project'); fs.mkdirSync(project);
  const store = { dataDir: root, config: { discoveryProjects: [] }, save: (f, v) => fs.writeFileSync(f, JSON.stringify(v)) };
  const watchers = new Map();
  const watch = (dir, callback) => { const w = new EventEmitter(); w.close = () => { w.closed = true; }; w.trigger = name => callback('change', name); watchers.set(dir, w); return w; };
  const adapter = { id: 'test', tool: 'Test', global: () => [{ base, files: [['settings.json', 'config', 'mcpJson']], dirs: [['skills', 'skill', { manifest: 'SKILL.md' }]] }], project: dir => [{ base: dir, files: [['AGENTS.md', 'config']] }] };
  const monitor = new DiscoveryMonitor(store, () => {}, { home: root, adapters: [adapter], watch, debounce: 20, ...options });
  t.after(() => monitor.stop());
  return { root, base, file, project, store, watchers, monitor };
}

test('baseline versionada, adição/modificação/remoção e histórico limitado sem conteúdo', async t => {
  const f = fixture(t); await f.monitor.start();
  assert.equal(f.monitor.snapshot().history.length, 0);
  f.monitor.state.history = Array(MAX_HISTORY).fill({ at: new Date().toISOString(), type: 'added', item: f.monitor.state.baseline[0] });
  fs.writeFileSync(f.file, '{"secret":"TOKEN-PRIVATE"}'); await f.monitor.refresh();
  assert.equal(f.monitor.snapshot().history[0].type, 'modified');
  assert.equal(f.monitor.snapshot().history.length, MAX_HISTORY);
  fs.mkdirSync(path.join(f.base, 'skills')); fs.mkdirSync(path.join(f.base, 'skills', 'demo'));
  const skill = path.join(f.base, 'skills', 'demo', 'SKILL.md');
  fs.writeFileSync(skill, '---\nname: Demo\n---\n');
  await f.monitor.refresh(); assert.equal(f.monitor.snapshot().history[0].type, 'added');
  fs.writeFileSync(skill, '---\nname: Renomeado\n---\n');
  await f.monitor.refresh(); assert.equal(f.monitor.snapshot().history[0].type, 'modified');
  fs.unlinkSync(f.file); await f.monitor.refresh();
  assert.equal(f.monitor.snapshot().history[0].type, 'removed');
  const saved = fs.readFileSync(f.monitor.file, 'utf8');
  assert.doesNotMatch(saved, /TOKEN-PRIVATE/); assert.equal(JSON.parse(saved).version, 1);
  assert.ok(f.monitor.snapshot().history.length <= MAX_HISTORY);
});

test('varredura incompleta preserva baseline, cancelamento e revogação fecham watchers', async t => {
  const f = fixture(t); await f.monitor.start();
  const baseline = f.monitor.state.baseline;
  const twin = f.file + '.link'; fs.linkSync(f.file, twin); await f.monitor.refresh(); // hardlink é recusado: varredura incompleta
  assert.equal(f.monitor.snapshot().status, 'incomplete');
  assert.deepEqual(f.monitor.state.baseline, baseline);
  fs.unlinkSync(twin);
  f.store.config.discoveryProjects = [f.project]; await f.monitor.projectsChanged();
  fs.writeFileSync(path.join(f.project, 'AGENTS.md'), 'agente'); await f.monitor.refresh();
  assert.equal(f.monitor.snapshot().history[0].type, 'added');
  const old = [...f.watchers.values()];
  f.store.config.discoveryProjects = []; await f.monitor.projectsChanged();
  assert.ok(old.every(w => w.closed));
  assert.equal(f.monitor.snapshot().history.length, 0, 'revogação apaga histórico do projeto sem emitir remoção');
  f.monitor.stop(); assert.equal(f.monitor.snapshot().watchers, 0);
});

test('estado persistido malformado não chega ao IPC', t => {
  const f = fixture(t);
  fs.writeFileSync(f.monitor.file, JSON.stringify({ version: 1, baseline: null, history: [{ type: 'added', item: { name: 'senha' } }] }));
  const restored = new DiscoveryMonitor(f.store, () => {}, { home: f.root, adapters: f.monitor.adapters, watch: f.monitor.watch });
  assert.deepEqual(restored.snapshot().history, []);
});

test('mudança transitória entre duas leituras não gera alerta', async t => {
  const f = fixture(t); await f.monitor.start();
  fs.unlinkSync(f.file);
  const scan = f.monitor.engine.scan.bind(f.monitor.engine); let calls = 0;
  f.monitor.engine.scan = async (...args) => {
    const result = await scan(...args);
    if (++calls === 2) result.items.push({ ...f.monitor.state.baseline[0] });
    return result;
  };
  await f.monitor.refresh();
  assert.equal(calls, 2);
  assert.equal(f.monitor.snapshot().status, 'incomplete');
  assert.equal(f.monitor.snapshot().history.length, 0);
});

test('hardlink e desativação durante confirmação preservam a baseline', async t => {
  const f = fixture(t); await f.monitor.start();
  const original = f.monitor.state.baseline;
  const linked = path.join(f.base, 'linked.json'); fs.linkSync(f.file, linked);
  await f.monitor.refresh();
  assert.equal(f.monitor.snapshot().status, 'incomplete');
  assert.deepEqual(f.monitor.state.baseline, original);
  fs.unlinkSync(linked); fs.writeFileSync(f.file, '{"updated":true}');
  const pending = f.monitor.refresh();
  await new Promise(resolve => setTimeout(resolve, 40)); f.monitor.stop();
  await pending;
  assert.deepEqual(f.monitor.state.baseline, original);
  assert.equal(f.monitor.snapshot().watchers, 0);
});

test('eventos repetidos geram uma varredura; limite de watchers falha fechado', async t => {
  const f = fixture(t); await f.monitor.start();
  let scans = 0; const scan = f.monitor.engine.scan.bind(f.monitor.engine);
  f.monitor.engine.scan = async (...args) => { scans++; return scan(...args); };
  for (let i = 0; i < 30; i++) f.watchers.get(f.base).trigger('settings.json');
  await new Promise(resolve => setTimeout(resolve, 100));
  assert.equal(scans, 1);
  assert.ok(f.monitor.snapshot().watchers <= MAX_WATCHERS);
  const extra = Array.from({ length: MAX_WATCHERS + 1 }, (_, i) => [`d${i}`, 'skill', { manifest: 'SKILL.md' }]);
  f.monitor.adapters[0].global = () => [{ base: f.base, dirs: extra }];
  await f.monitor.refresh();
  assert.equal(f.monitor.snapshot().status, 'incomplete');
  assert.equal(f.monitor.snapshot().watchers, 0);
});

test('resposta tardia após desligar não sobrescreve estado nem emite', async t => {
  const events = [];
  const f = fixture(t); f.monitor.onChange = s => events.push(s.status);
  const running = f.monitor.start();
  f.monitor.stop(); await running;
  assert.equal(f.monitor.snapshot().status, 'off');
  assert.equal(events.at(-1), 'off');
  assert.equal(f.watchers.size === 0 || [...f.watchers.values()].every(w => w.closed), true);
});

test('JSON com comentários não trava o monitor em incompleto e mudança é detectada', async t => {
  const f = fixture(t); fs.writeFileSync(f.file, '// comentário\n{}');
  await f.monitor.start();
  assert.equal(f.monitor.snapshot().status, 'ready');
  fs.writeFileSync(f.file, '// outro comentário\n{}'); await f.monitor.refresh();
  assert.equal(f.monitor.snapshot().history[0]?.type, 'modified');
});

test('reconciliação periódica detecta mudança cujo evento do fs.watch se perdeu', async t => {
  const f = fixture(t, { reconcile: 60 }); await f.monitor.start();
  fs.writeFileSync(f.file, '{"a":1}'); // nenhum watcher dispara
  for (let i = 0; i < 100 && !f.monitor.snapshot().history.length; i++) await new Promise(r => setTimeout(r, 20));
  assert.equal(f.monitor.snapshot().history[0]?.type, 'modified');
  f.monitor.stop(); assert.equal(f.monitor.reconciler, null);
});

test('eventos contínuos não adiam a varredura indefinidamente', async t => {
  const f = fixture(t); await f.monitor.start();
  let scans = 0; const scan = f.monitor.engine.scan.bind(f.monitor.engine); f.monitor.engine.scan = o => { scans++; return scan(o); };
  const w = f.watchers.get(f.base), end = Date.now() + 400;
  while (Date.now() < end) { w.trigger('settings.json'); await new Promise(r => setTimeout(r, 5)); } // evento a cada 5 ms, debounce de 20 ms
  assert.ok(scans > 0, 'varredura ocorreu durante a rajada');
});
