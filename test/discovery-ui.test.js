const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

class Element {
  constructor(tag = 'div') {
    this.tag = tag; this.children = []; this.value = ''; this.textContent = ''; this.style = {};
    const classes = new Set();
    this.classList = { add: x => classes.add(x), remove: x => classes.delete(x), contains: x => classes.has(x), toggle: (x, on) => on ? classes.add(x) : classes.delete(x) };
  }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = children; }
  setAttribute(name, value) { this[name] = value; }
  addEventListener(type, handler) { this[`on${type}`] = handler; }
  get options() { return this.children; }
}

test('renderer trata metadados como texto, revoga projeto e ignora varredura obsoleta', async () => {
  const elements = new Map(), nav = new Element('button');
  const $ = id => { if (!elements.has(id)) elements.set(id, new Element()); return elements.get(id); };
  $('detail').classList.add('hidden');
  const node = (tag, text, className) => { const el = new Element(tag); if (text !== undefined) el.textContent = String(text); if (className) el.classList.add(className); return el; };
  const item = { id: 'one', tool: 'cursor', type: 'skill', scope: 'project', project: 'C:\\projeto', name: '<img src=x onerror=alert(1)>', path: 'C:\\projeto\\SKILL.md', version: null, sha256: 'a'.repeat(64), size: 10 };
  let release, drawerTrigger, closed = false;
  const call = async (name) => {
    if (name === 'config') return { discoveryProjects: [item.project] };
    if (name === 'discoveryMonitorState') return { enabled: false, status: 'off', watchers: 0, history: [] };
    if (name === 'discoveryGlobalScan') return new Promise(resolve => { release = () => resolve({ items: [item], skipped: [], stats: { files: 1, cached: 0 }, scannedAt: new Date().toISOString() }); });
    if (name === 'discoveryProjectRemove') return [];
    throw Error(name);
  };
  const context = { $, node, call, confirm: () => true, showToast: () => {}, showDetails: trigger => { drawerTrigger = trigger; $('detail').classList.remove('hidden'); }, closeDetails: () => { closed = true; $('detail').classList.add('hidden'); }, action: async fn => fn(), document: { querySelector: () => nav }, window: { maestro: { onDiscoveryMonitor: () => {} } }, Date, Set, String };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'renderer', 'discovery.js'), 'utf8'), context);
  await nav.onclick();
  const first = $('discScan').onclick(); release(); await first;
  const row = $('discRows').children[0];
  assert.equal(row.children[0].children[0].textContent, item.name);
  assert.equal(row.children[0].children[0].children.length, 0, 'metadado não cria elemento HTML');
  row.onkeydown({ key: 'Enter', preventDefault() {} });
  assert.equal(drawerTrigger, row);
  const stale = $('discScan').onclick();
  await $('discProjects').children[0].children[1].onclick();
  assert.equal(closed, true);
  assert.equal($('discRows').children.length, 0, 'revogação remove inventário visível');
  release(); await stale;
  assert.equal($('discRows').children.length, 0, 'resultado antigo não reaparece');
  assert.match($('discStatus').textContent, /Varra de novo/);
});

test('biblioteca sinaliza parcial, mantém inventário ao cancelar, mostra novos, identidade compartilhada e pagina', async () => {
  const elements = new Map(), nav = new Element('button');
  const $ = id => { if (!elements.has(id)) elements.set(id, new Element()); return elements.get(id); };
  $('detail').classList.add('hidden');
  const node = (tag, text, className) => { const el = new Element(tag); if (text !== undefined) el.textContent = String(text); if (className) el.classList.add(className); return el; };
  const mk = (n, tool = 'claude-code', name = `skill-${n}`) => ({ id: `${tool}-${n}`, tool, type: 'skill', scope: 'global', name, path: `C:\\u\\${tool}\\${n}\\SKILL.md`, sha256: 'b'.repeat(64), size: 1, status: 'installed', compatibility: 'proven', confidence: 'high', origin: tool, description: { purpose: 'Faz algo.', whenToUse: 'Quando precisar.', category: 'Skill', source: 'inferred' } });
  const many = Array.from({ length: 200 }, (_, n) => mk(n));
  const scans = [
    { items: [...many, mk('x', 'codex', 'skill-0')], skipped: [{ path: 'C:\\negado', reason: 'EACCES' }], partial: true, stats: { files: 201, cached: 0 }, scannedAt: new Date().toISOString() },
    { cancelled: true, partial: true, items: [], skipped: [], stats: { files: 3, cached: 0 } },
    { items: [...many, mk('x', 'codex', 'skill-0'), mk('novo', 'codex', 'novo')], skipped: [], partial: false, stats: { files: 2, cached: 200 }, scannedAt: new Date().toISOString() }
  ];
  let shown;
  const call = async name => {
    if (name === 'config') return { discoveryProjects: [] };
    if (name === 'discoveryMonitorState') return { enabled: false, status: 'off', watchers: 0, history: [] };
    if (name === 'installHistory') return [];
    if (name === 'discoveryGlobalScan') return scans.shift();
    throw Error(name);
  };
  const context = { $, node, call, confirm: () => true, showToast: () => {}, showDetails: () => { shown = true; }, closeDetails: () => {}, action: async fn => fn(), document: { querySelector: () => nav }, window: { maestro: { onDiscoveryMonitor: () => {} } } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'renderer', 'discovery.js'), 'utf8'), context);
  await nav.onclick();
  await $('discScan').onclick();
  for (const id of ['discPartial', 'libPartial', 'ovPartial']) { assert.equal($(id).classList.contains('hidden'), false, id); assert.match($(id).textContent, /parcial/); }
  assert.equal($('discRows').children.length, 150, 'DOM limitado por página');
  assert.equal($('discMore').classList.contains('hidden'), false);
  $('discMore').onclick();
  assert.equal($('discRows').children.length, 201);
  assert.equal($('discRows').children[0]['data-ident'], 'shared', 'mesmo tipo e nome em Claude Code e Codex usa identidade compartilhada');
  assert.equal($('discRows').children[1]['data-ident'], 'claude');
  assert.equal($('ovShared').textContent, '2', 'conta os itens com identidade compartilhada, como a barra');
  $('discSearch').value = 'Codex'; $('discSearch').oninput();
  assert.equal($('discRows').children.length, 1, 'busca encontra a ferramenta');
  $('discSearch').value = ''; $('discSearch').oninput();
  $('discSharedOnly').checked = true; $('discSharedOnly').onchange();
  assert.equal($('discRows').children.length, 2, 'filtro de compartilhados usa identidade por tipo e nome');
  $('discSharedOnly').checked = false; $('discSharedOnly').onchange();
  $('discSort').value = 'name-desc'; $('discSort').onchange();
  assert.equal($('discRows').children[0].children[0].children[0].textContent, 'skill-99', 'ordenação por nome preserva a paginação');
  $('discSort').value = ''; $('discSort').onchange();
  $('discMore').onclick();
  await $('discScan').onclick();
  assert.match($('discStatus').textContent, /cancelada.*mantido/);
  assert.equal($('discRows').children.length, 201, 'cancelamento não substitui o inventário');
  assert.equal($('discHistory').children[0]['data-state'], 'cancelled');
  await $('discScan').onclick();
  assert.equal($('libPartial').classList.contains('hidden'), true, 'varredura completa remove o aviso');
  assert.deepEqual($('discNew').children.map(li => li.children[0].textContent), ['novo']);
  $('discRows').children[1].onclick();
  assert.ok(shown);
  const facts = $('detailBody').children.find(c => c.tag === 'dl').children.map(c => c.textContent).join('|');
  assert.match(facts, /Comprovada\. Indica formato reconhecido, não instalação efetiva/);
});

test('detalhes restauram foco e isolam os controles atrás do painel', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8');
  const code = source.slice(source.indexOf('let detailReturnFocus;'), source.indexOf('function renderGuide()'));
  const elements = new Map(), $ = id => { if (!elements.has(id)) elements.set(id, new Element()); return elements.get(id); };
  const header = new Element(), main = new Element(), nav = new Element('button'), trigger = new Element('tr');
  trigger.isConnected = true; trigger.closest = () => null;
  const document = { activeElement: null, querySelector: selector => selector === 'header' ? header : selector === 'main' ? main : nav };
  for (const el of [trigger, nav, $('closeDetail')]) el.focus = () => { document.activeElement = el; };
  const context = vm.createContext({ $, document, trigger });
  vm.runInContext(code, context);
  vm.runInContext('showDetails(trigger)', context);
  assert.equal(header.inert, true); assert.equal(main.inert, true);
  assert.equal(document.activeElement, $('closeDetail'));
  vm.runInContext('closeDetails()', context);
  assert.equal(header.inert, false); assert.equal(main.inert, false);
  assert.equal(document.activeElement, trigger);
  trigger.isConnected = false;
  vm.runInContext('showDetails(trigger); closeDetails()', context);
  assert.equal(document.activeElement, nav, 'controle removido da árvore usa a navegação como retorno');
  const html = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'index.html'), 'utf8');
  assert.match(html, /id="detail"[^>]*role="dialog"[^>]*aria-modal="true"/);
});

test('controles da varredura completa pausam, retomam e descartam checkpoint', async () => {
  const elements = new Map(), nav = new Element('button');
  const $ = id => { if (!elements.has(id)) elements.set(id, new Element()); return elements.get(id); };
  const node = (tag, text, className) => { const el = new Element(tag); if (text !== undefined) el.textContent = String(text); if (className) el.classList.add(className); return el; };
  let release, paused = 0, cancelled = 0;
  const call = async name => {
    if (name === 'config') return { discoveryProjects: [], discoveryRoots: [] };
    if (name === 'installHistory' || name === 'discoveryHistoryLoad') return [];
    if (name === 'discoveryInventoryLoad') return null;
    if (name === 'discoveryAutoScanState') return { enabled: false };
    if (name === 'discoveryCompleteState') return { resumable: true, files: 2000, directories: 10, skipped: 0 };
    if (name === 'discoveryMonitorState') return { enabled: false, status: 'off', watchers: 0, history: [] };
    if (name === 'discoveryCompleteResume') return new Promise(resolve => { release = resolve; });
    if (name === 'discoveryCompletePause') { paused++; return true; }
    if (name === 'discoveryCompleteCancel') { cancelled++; return false; }
    throw Error(name);
  };
  const context = { $, node, call, confirm: () => true, showToast: () => {}, showDetails: () => {}, closeDetails: () => {}, action: async fn => fn(), document: { querySelector: () => nav }, window: { maestro: { onDiscoveryMonitor: () => {} } } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'renderer', 'discovery.js'), 'utf8'), context);
  await nav.onclick();
  assert.equal($('discResume').classList.contains('hidden'), false);
  const pending = $('discResume').onclick();
  await $('discPause').onclick();
  assert.equal(paused, 1);
  release({ scannedAt: new Date().toISOString(), cancelled: false, resumable: true, partial: true, items: [], skipped: [], stats: { files: 2000, cached: 0, directories: 10, queuedDirectories: 20, roots: 1 } });
  await pending;
  assert.equal($('discResume').classList.contains('hidden'), false);
  await $('discDiscard').onclick();
  assert.equal(cancelled, 1);
  assert.equal($('discResume').classList.contains('hidden'), true);
});
