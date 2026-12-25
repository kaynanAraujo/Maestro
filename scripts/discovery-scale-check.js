// Mede a biblioteca no Electron real com inventários sintéticos, em appData e perfil isolados.
// Uso: node scripts/discovery-scale-check.js [quantidades...]
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

if (process.versions.electron) {
  const { app } = require('electron');
  app.setPath('appData', process.env.MAESTRO_SCALE_DATA);
  // Janela encoberta por outra para de desenhar no Windows e a medição, que espera o quadro, nunca terminaria.
  app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
  app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
  app.on('web-contents-created', (_event, wc) => {
    const errors = [];
    wc.on('console-message', (_e, level, message) => { if (level === 3) errors.push(message); });
    wc.once('did-finish-load', async () => {
      let report;
      try {
        report = await wc.executeJavaScript(`(async () => {
          const $ = id => document.getElementById(id), frame = () => new Promise(r => requestAnimationFrame(() => setTimeout(r, 0)));
          const time = async fn => { const start = performance.now(); fn(); void $('discRows').offsetHeight; await frame(); return Math.round(performance.now() - start); };
          const load = performance.now();
          document.querySelector('nav button[data-view="library"]').click();
          for (let n = 0; n < 600 && !$('discRows').children.length; n++) await new Promise(r => setTimeout(r, 50));
          const loadMs = Math.round(performance.now() - load);
          await new Promise(r => setTimeout(r, 500));
          const type = value => { $('discSearch').value = value; $('discSearch').dispatchEvent(new Event('input', { bubbles: true })); };
          const select = (id, value) => { $(id).value = value; $(id).dispatchEvent(new Event('change', { bubbles: true })); };
          const searchMs = [];
          for (const q of ['r', 're', 'res', 'recurso-42', '']) searchMs.push(await time(() => type(q)));
          type('recurso-42'); const matches = $('discShown').textContent; type('');
          const filterMs = await time(() => select('discType', 'agent'));
          const filtered = $('discShown').textContent;
          select('discType', '');
          const sortMs = await time(() => select('discSort', 'tool'));
          const pageMs = await time(() => $('discMore').click());
          const cards = $('discRows').children.length;
          for (let i = 0; i < 8; i++) $('discMore').click();
          return { loadMs, searchMs, filterMs, sortMs, pageMs, matches, filtered, cardsAfterOnePage: cards, cardsAfterTenPages: $('discRows').children.length, domNodes: document.getElementsByTagName('*').length, heapMiB: Math.round((performance.memory?.usedJSHeapSize || 0) / 1048576) };
        })()`);
        report.workingSetMiB = Math.round(app.getAppMetrics().reduce((sum, m) => sum + m.memory.workingSetSize, 0) / 1024);
      } catch (e) { report = { failed: e.message }; }
      fs.writeFileSync(process.env.MAESTRO_SCALE_OUT, JSON.stringify({ ...report, errors }));
      app.quit();
    });
  });
  require('../main/index.js');
} else {
  const { spawnSync } = require('node:child_process');
  const types = ['skill', 'agent', 'mcp', 'plugin', 'command'], tools = ['claude-code', 'codex', 'vscode', 'unknown'];
  const item = n => ({ id: n.toString(16).padStart(32, '0'), tool: tools[n % tools.length], type: types[n % types.length], scope: 'global', project: null, name: `recurso-${n}`, path: `C:\\fixture\\pasta-${n}\\SKILL.md`, sha256: n.toString(16).padStart(64, '0'), size: 100, version: '1.0.0', tree: true, status: 'stored', installation: 'deteccao-no-disco', compatibility: 'proven', confidence: 'high', description: { original: `Descrição sintética do recurso ${n} para medir busca.`, purpose: `Recurso ${n} de exemplo.`, whenToUse: `Use quando precisar do recurso ${n}.`, category: 'Web', source: 'metadata' } });
  const sizes = process.argv.length > 2 ? process.argv.slice(2).map(Number) : [7000, 10000, 20000];
  let failed = false;
  for (const count of sizes) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-scale-ui-'));
    try {
      const data = path.join(root, 'appdata'), out = path.join(root, 'report.json');
      fs.mkdirSync(path.join(data, 'Maestro'), { recursive: true });
      fs.writeFileSync(path.join(data, 'Maestro', 'descoberta-inventario.json'), JSON.stringify({ version: 1, mode: 'complete', scannedAt: new Date().toISOString(), cancelled: false, partial: false, skipped: [], stats: {}, items: Array.from({ length: count }, (_, n) => item(n)) }));
      const env = { ...process.env, MAESTRO_SCALE_DATA: data, MAESTRO_SCALE_OUT: out, USERPROFILE: root, HOME: root };
      delete env.ELECTRON_RUN_AS_NODE;
      const run = spawnSync(require('electron'), [__filename], { env, timeout: 120000, stdio: process.env.MAESTRO_SCALE_VERBOSE ? 'inherit' : 'ignore' });
      const report = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : { failed: `sem relatório (exit ${run.status})` };
      if (report.failed || report.errors?.length || !report.cardsAfterOnePage) failed = true;
      console.log(JSON.stringify({ items: count, ...report }));
    } finally { fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
  }
  process.exitCode = failed ? 1 : 0;
}
