// Verificação manual da P1.3 com Electron real e appData isolado.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DISCOVERY_LIMITS } = require('../main/discovery');
// O prazo global cobre cada varredura permitida, a varredura completa e as esperas explícitas da sonda.
const runtimeTimeoutMs = (process.env.MAESTRO_MEMORY_PROBE === '1' ? 24 : 8) * DISCOVERY_LIMITS.ms + 120000 + (process.env.MAESTRO_MEMORY_PROBE === '1' ? 30000 : 0) + 20000;

if (process.versions.electron) {
  const { app, BrowserWindow, dialog } = require('electron');
  if (process.env.MAESTRO_CHECK_FIXTURE_HOME) {
    const { DiscoveryEngine } = require('../main/discovery');
    DiscoveryEngine.prototype.driveRoots = async function () { return [process.env.MAESTRO_CHECK_FIXTURE_HOME]; };
    const completeBatch = DiscoveryEngine.prototype.completeBatch;
    DiscoveryEngine.prototype.completeBatch = function (options) {
      if (!options.state) this.cache = { version: this.cache.version, files: {} };
      return completeBatch.call(this, options);
    };
  }
  app.setPath('appData', process.env.MAESTRO_CHECK_DATA);
  const report = { errors: [] };
  const started = Date.now();
  const phase = (name, details = {}) => { report.phase = { name, elapsedMs: Date.now() - started, ...details }; (report.phases ||= []).push(report.phase); };
  app.on('web-contents-created', (_event, wc) => {
    wc.on('console-message', (_e, level, message) => { if (level === 3) report.errors.push(message); });
    wc.on('preload-error', (_e, file, error) => report.errors.push(`${file}: ${error.message}`));
    wc.once('did-finish-load', async () => {
      try {
        phase('loaded');
        const window = BrowserWindow.fromWebContents(wc);
        if (process.env.MAESTRO_CHECK_SECOND === '1') {
          const inventory = await wc.executeJavaScript('window.maestro.discoveryInventoryLoad()');
          const history = await wc.executeJavaScript('window.maestro.discoveryHistoryLoad()');
          const auto = await wc.executeJavaScript('window.maestro.discoveryAutoScanState()');
          const completeState = await wc.executeJavaScript('window.maestro.discoveryCompleteState()');
          const resume = completeState.value?.resumable ? await wc.executeJavaScript(`window.maestro.discoveryCompleteResume().then(r => ({ ok: r.ok, files: r.value?.stats?.files, resumable: r.value?.resumable, items: r.value?.items.filter(i => i.type !== 'tool').length }))`) : null;
          await wc.executeJavaScript('window.maestro.discoveryCompleteCancel()');
          report.restart = { inventory, history, auto, completeState, resume };
          fs.writeFileSync(process.env.MAESTRO_CHECK_OUT, JSON.stringify(report));
          app.quit();
          return;
        }
        window.setMinimumSize(320, 600);
        for (let i = 0; i < 20; i++) {
          window.unmaximize(); window.setSize(460, 700);
          await new Promise(resolve => setTimeout(resolve, 100));
          if ((await wc.executeJavaScript('innerWidth')) <= 460) break;
        }
        const showOpenDialog = dialog.showOpenDialog;
        dialog.showOpenDialog = async (_window, options) => { report.pickerOptions = options; return { canceled: true, filePaths: [] }; };
        report.picker = await wc.executeJavaScript('window.maestro.discoveryProjectAdd()');
        dialog.showOpenDialog = showOpenDialog;
        report.page = await wc.executeJavaScript(`(async () => {
          document.querySelector('nav button[data-view="discovery"]').click();
          await new Promise(resolve => setTimeout(resolve, 100));
          const monitorDefaultOff = !document.getElementById('discMonitorEnabled').checked;
          document.getElementById('discMonitorEnabled').click();
          await new Promise(resolve => setTimeout(resolve, 500));
          const monitorOn = (await window.maestro.discoveryMonitorState()).value.enabled;
          document.getElementById('discMonitorEnabled').click();
          await new Promise(resolve => setTimeout(resolve, 100));
          const monitorOff = !(await window.maestro.discoveryMonitorState()).value.enabled;
          document.getElementById('discAutoScanEnabled').click();
          await new Promise(resolve => setTimeout(resolve, 100));
          const autoEnabled = (await window.maestro.discoveryAutoScanState()).value.enabled;
          document.getElementById('discScan').click();
          for (let n = 0; n < 200 && !/concluída|parcial/.test(document.getElementById('discStatus').textContent); n++) await new Promise(resolve => setTimeout(resolve, 100));
          document.querySelector('nav button[data-view="library"]').click();
          const search = document.getElementById('discSearch');
          const query = document.querySelector('#discRows .res h3')?.textContent || '';
          const started = performance.now();
          search.value = query; search.dispatchEvent(new Event('input', { bubbles: true }));
          const filterMs = Math.round((performance.now() - started) * 100) / 100;
          const matches = [...document.querySelectorAll('#discRows .res')];
          const searchMatches = matches.length > 0 && matches.length < 150 && matches.some(tr => tr.querySelector('h3')?.textContent === query);
          search.value = ''; search.dispatchEvent(new Event('input', { bubbles: true }));
          const shared = document.getElementById('discSharedOnly'); shared.click();
          const sharedMatches = [...document.querySelectorAll('#discRows .res')].every(card => card.querySelector('.res-foot').textContent.includes('Compartilhado')); shared.click();
          const sort = document.getElementById('discSort'); sort.value = 'name'; sort.dispatchEvent(new Event('change', { bubbles: true }));
          const names = [...document.querySelectorAll('#discRows .res h3')].map(el => el.textContent);
          const sorted = names.every((name, index) => !index || names[index - 1].localeCompare(name, 'pt-BR') <= 0);
          sort.value = ''; sort.dispatchEvent(new Event('change', { bubbles: true }));
          const row = document.querySelector('#discRows .res');
          row?.focus(); row?.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter',bubbles:true}));
          const drawerOpened = !document.getElementById('detail').classList.contains('hidden');
          document.getElementById('closeDetail').click();
          return { heading: document.querySelector('#discovery h1').textContent, status: document.getElementById('discStatus').textContent,
            sandbox: typeof process === 'undefined' && typeof require === 'undefined', monitorDefaultOff, monitorOn, monitorOff, autoEnabled, rows: document.querySelectorAll('#discRows .res').length,
            drawerOpened, focusReturned: document.activeElement === row, width: innerWidth, filterMs, domElements: document.querySelectorAll('*').length, searchMatches, sharedMatches, sorted,
            controlsWithin: [...document.querySelectorAll('#discovery input, #discovery select, #discovery button')].every(el => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; }) };
        })()`);
        phase('page', { status: report.page.status });
        report.inventory = await wc.executeJavaScript('window.maestro.discoveryInventoryLoad()');
        report.history = await wc.executeJavaScript('window.maestro.discoveryHistoryLoad()');
        report.layout = [];
        for (const width of [360, 460, 768, 900, 1024, 1440]) {
          window.unmaximize(); window.setSize(width, 800);
          await new Promise(resolve => setTimeout(resolve, 120));
          const layout = await wc.executeJavaScript(`(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth, search: !!document.getElementById('discSearch'), detail: !!document.querySelector('#detail .disc-facts') }))()`);
          report.layout.push(layout);
          if (process.env.MAESTRO_EVIDENCE && [360, 1440].includes(width)) {
            for (const view of ['overview', 'library', 'discovery']) {
              await wc.executeJavaScript(`document.querySelector('nav button[data-view="${view}"]').click(); document.querySelector('main').scrollTop = 0`);
              await new Promise(resolve => setTimeout(resolve, 500));
              fs.mkdirSync(process.env.MAESTRO_EVIDENCE, { recursive: true });
              fs.writeFileSync(path.join(process.env.MAESTRO_EVIDENCE, `${view}-${width}.png`), await wc.capturePage().then(image => image.toPNG()));
              const overflow = await wc.executeJavaScript(`[...document.querySelectorAll('main > .view:not(.hidden) *')].filter(el => { const r = el.getBoundingClientRect(); return r.width && (r.right > innerWidth + 1 || r.left < -1); }).slice(0, 5).map(el => el.tagName + '.' + el.className)`);
              (report.overflow ||= []).push({ view, width, overflow });
            }
          }
          if (process.env.MAESTRO_EVIDENCE && [1440, 360].includes(width)) {
            fs.mkdirSync(process.env.MAESTRO_EVIDENCE, { recursive: true });
            await wc.executeJavaScript(`document.querySelector('nav button[data-view="library"]').click()`);
            if (width) {
              await wc.executeJavaScript(`(document.querySelector('#discRows .res[data-type=skill]') || document.querySelector('#discRows .res'))?.click()`);
              await new Promise(resolve => setTimeout(resolve, 150));
              fs.writeFileSync(path.join(process.env.MAESTRO_EVIDENCE, `details-${width}.png`), await wc.capturePage().then(image => image.toPNG()));
              await wc.executeJavaScript(`document.getElementById('closeDetail').click()`);
            }
          }
        }
        await wc.executeJavaScript('window.maestro.discoveryMonitorSet(true)');
        const cpuBefore = process.cpuUsage(), rssBefore = process.memoryUsage().rss;
        await new Promise(resolve => setTimeout(resolve, 3000));
        const cpuAfter = process.cpuUsage(cpuBefore);
        report.resources = { monitorMainCpuMsOver3s: (cpuAfter.user + cpuAfter.system) / 1000, mainRssMiBBefore: Math.round(rssBefore / 1048576), mainRssMiBAfter: Math.round(process.memoryUsage().rss / 1048576), appWorkingSetMiB: Math.round(app.getAppMetrics().reduce((sum, m) => sum + (m.memory?.workingSetSize || 0), 0) / 1024) };
        await wc.executeJavaScript('window.maestro.discoveryMonitorSet(false)');
        const idleCpuBefore = process.cpuUsage();
        await new Promise(resolve => setTimeout(resolve, 3000));
        const idleCpuAfter = process.cpuUsage(idleCpuBefore);
        report.resources.idleMainCpuMsOver3s = (idleCpuAfter.user + idleCpuAfter.system) / 1000;
        report.resources.processes = app.getAppMetrics().map(metric => ({
          pid: metric.pid,
          type: metric.type,
          workingSetMiB: Math.round((metric.memory?.workingSetSize || 0) / 1024),
          peakWorkingSetMiB: Math.round((metric.memory?.peakWorkingSetSize || 0) / 1024),
          privateBytesMiB: Math.round((metric.memory?.privateBytes || 0) / 1024)
        }));
        report.repeat = [];
        const sample = async () => ({
          workingSetMiB: Math.round(app.getAppMetrics().reduce((sum, metric) => sum + (metric.memory?.workingSetSize || 0), 0) / 1024),
          processes: app.getAppMetrics().map(metric => ({ type: metric.type, workingSetMiB: Math.round((metric.memory?.workingSetSize || 0) / 1024), privateMiB: Math.round((metric.memory?.privateBytes || 0) / 1024) })),
          renderer: await wc.executeJavaScript(`({ dom: document.querySelectorAll('*').length, heapMiB: performance.memory?.usedJSHeapSize ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null })`)
        });
        report.repeat.push(await sample());
        for (let i = 0; i < 8; i++) {
          phase('repeat-start', { index: i + 1 });
          const scan = await wc.executeJavaScript(`window.maestro.discoveryGlobalScan({ mode: 'fast', tools: ['claude-code', 'codex', 'cursor', 'gemini-cli', 'opencode', 'vscode'], scopes: ['global', 'project'] }).then(r => ({ ok: r.ok, cancelled: r.value?.cancelled, files: r.value?.stats?.files, cached: r.value?.stats?.cached, directories: r.value?.stats?.directories, timingsMs: r.value?.stats?.timingsMs }))`);
          if (!scan.ok || scan.cancelled) throw Error('Varredura repetida falhou');
          report.repeat.push({ scan, ...await sample() });
          phase('repeat-done', { index: i + 1, scan });
        }
        if (process.env.MAESTRO_MEMORY_PROBE === '1') {
          phase('memory-probe');
          report.probe = { afterEight: await sample() };
          await new Promise(resolve => setTimeout(resolve, 10000));
          report.probe.idleAfterEight = await sample();
          for (let i = 0; i < 16; i++) await wc.executeJavaScript('window.maestro.discoveryInventoryLoad().then(r => r.ok)');
          report.probe.afterIpcControl = await sample();
          await new Promise(resolve => setTimeout(resolve, 10000));
          report.probe.idleAfterIpc = await sample();
          for (let i = 0; i < 16; i++) {
            phase('prolonged-start', { index: i + 1 });
            const scan = await wc.executeJavaScript("window.maestro.discoveryGlobalScan({ mode: 'fast', tools: ['claude-code', 'codex', 'cursor', 'gemini-cli', 'opencode', 'vscode'], scopes: ['global', 'project'] }).then(r => ({ ok: r.ok, cancelled: r.value?.cancelled, files: r.value?.stats?.files, cached: r.value?.stats?.cached, directories: r.value?.stats?.directories, timingsMs: r.value?.stats?.timingsMs }))");
            if (!scan.ok || scan.cancelled) throw Error('Varredura prolongada falhou');
            phase('prolonged-done', { index: i + 1, scan });
          }
          report.probe.afterTwentyFour = await sample();
          await new Promise(resolve => setTimeout(resolve, 10000));
          report.probe.idleAfterTwentyFour = await sample();
        }
        const originalMessageBox = dialog.showMessageBox;
        phase('complete-start');
        dialog.showMessageBox = async () => ({ response: 1 });
        try {
          const complete = pause => wc.executeJavaScript(`(async () => {
            let batches = 0;
            const stop = window.maestro.onDiscoveryProgress(p => { if (p.snapshot) { batches++; if (${pause} && batches === 1) window.maestro.discoveryCompletePause(); } });
            const r = await window.maestro.discoveryGlobalScan({ mode: 'complete', tools: ['claude-code', 'codex', 'cursor', 'gemini-cli', 'opencode', 'vscode'], scopes: ['global', 'project'] });
            stop();
            const items = r.value?.items.filter(i => i.type !== 'tool') || [];
            return { ok: r.ok, error: r.error, batches, files: r.value?.stats?.files, items: items.length, unique: new Set(items.map(i => i.id)).size, resumable: r.value?.resumable, partial: r.value?.partial };
          })()`);
          report.completeAuto = await complete(false);
          report.complete = await complete(true);
        } finally { dialog.showMessageBox = originalMessageBox; }
        phase('complete-done', { complete: report.complete });
      } catch (error) { report.errors.push(error.stack || error.message); }
      phase('finished');
      fs.writeFileSync(process.env.MAESTRO_CHECK_OUT, JSON.stringify(report));
      app.quit();
    });
  });
  setTimeout(() => { phase('timeout', { blockedAt: report.phase }); report.errors.push('timeout'); fs.writeFileSync(process.env.MAESTRO_CHECK_OUT, JSON.stringify(report)); app.quit(); }, runtimeTimeoutMs).unref();
  require('../main/index');
} else {
  const assert = require('node:assert/strict');
  const { spawnSync } = require('node:child_process');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-runtime-'));
  const appData = path.join(tmp, 'appdata'), skills = path.join(tmp, 'skills'), out = path.join(tmp, 'report.json');
  try {
    fs.mkdirSync(path.join(appData, 'Maestro'), { recursive: true });
    fs.mkdirSync(skills);
    if (process.env.MAESTRO_CHECK_FIXTURE === '1') {
      const home = path.join(tmp, 'home');
      for (let bucket = 0; bucket < 5; bucket++) for (let index = 0; index < 440; index++) {
        const dir = path.join(home, `bucket-${bucket}`, `skill-${index}`);
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(path.join(dir, 'SKILL.md'), `---\nname: fixture-${bucket}-${index}\n---\n`);
      }
    }
    if (process.env.MAESTRO_CHECK_FIXTURE === '1') {
      const home = path.join(tmp, 'home');
      const put = (rel, text) => { const file = path.join(home, rel); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
      const md = (name, description) => `---\nname: ${name}\ndescription: ${description}\n---\n`;
      put('.claude/skills/revisar-codigo/SKILL.md', md('revisar-codigo', 'Revisa mudanças de código e aponta riscos antes do commit.'));
      put('.claude/agents/arquiteto.md', md('arquiteto', 'Planeja a arquitetura de funcionalidades complexas.'));
      put('.codex/skills/revisar-codigo/SKILL.md', md('revisar-codigo', 'Revisa mudanças de código e aponta riscos antes do commit.'));
      put('.copilot/skills/interface/SKILL.md', md('interface', 'Cria componentes de interface acessíveis para a web.'));
      put('.cursor/mcp.json', JSON.stringify({ mcpServers: { documentos: {} } }));
      put('.gemini/commands/resumo.toml', 'description = "Resume o projeto"');
      put('.config/opencode/agents/testes.md', md('testes', 'Escreve e executa testes automatizados.'));
    }
    fs.writeFileSync(path.join(appData, 'Maestro', 'configuracoes.json'), JSON.stringify({ skillsPath: skills, autoStart: false }));
    const env = { ...process.env, MAESTRO_CHECK_DATA: appData, MAESTRO_CHECK_OUT: out };
    if (process.env.MAESTRO_CHECK_FIXTURE === '1') {
      env.MAESTRO_CHECK_FIXTURE_HOME = path.join(tmp, 'home');
      env.USERPROFILE = env.MAESTRO_CHECK_FIXTURE_HOME;
      env.HOME = env.MAESTRO_CHECK_FIXTURE_HOME;
    }
    delete env.ELECTRON_RUN_AS_NODE;
    const run = spawnSync(require('electron'), [__filename], { env, encoding: 'utf8', windowsHide: true, timeout: runtimeTimeoutMs + 5000 });
    assert.ok(fs.existsSync(out), run.stderr || String(run.error));
    const report = JSON.parse(fs.readFileSync(out, 'utf8'));
    fs.rmSync(out, { force: true });
    const restartEnv = { ...env, MAESTRO_CHECK_SECOND: '1' };
    const restartRun = spawnSync(require('electron'), [__filename], { env: restartEnv, encoding: 'utf8', windowsHide: true, timeout: 95000 });
    assert.ok(fs.existsSync(out), restartRun.stderr || String(restartRun.error));
    const restart = JSON.parse(fs.readFileSync(out, 'utf8'));
    report.restart = restart.restart;
    console.log(JSON.stringify({ errors: report.errors, phases: report.phases, page: report.page, layout: report.layout, resources: report.resources, repeat: process.env.MAESTRO_MEMORY_PROBE === '1' ? [report.repeat[0], report.repeat.at(-1)] : report.repeat, probe: report.probe, inventory: { items: report.inventory.value?.items.length, partial: report.inventory.value?.partial, stats: report.inventory.value?.stats }, history: report.history.value?.length, completeAuto: report.completeAuto, complete: report.complete, overflow: report.overflow, restart: { inventory: report.restart.inventory.ok, history: report.restart.history.ok, auto: report.restart.auto.value, completeState: report.restart.completeState.value, resume: report.restart.resume } }, null, 2));
    assert.deepEqual(report.errors, []);
    assert.equal(report.page.heading, 'Descoberta');
    assert.match(report.page.status, /concluída|parcial/);
    assert.equal(report.page.sandbox, true);
    assert.equal(report.page.monitorDefaultOff, true);
    assert.equal(report.page.monitorOn, true);
    assert.equal(report.page.monitorOff, true);
    assert.equal(report.page.autoEnabled, true);
    assert.equal(report.restart.auto.value?.enabled, true);
    assert.equal(report.restart.inventory.ok, true);
    assert.equal(report.restart.history.ok, true);
    assert.equal(report.completeAuto.ok, true);
    assert.equal(report.completeAuto.resumable, false, 'os lotes continuam sozinhos até esgotar a fila');
    assert.equal(report.completeAuto.unique, report.completeAuto.items, 'sem duplicar itens entre lotes');
    assert.equal(report.complete.ok, true);
    if (process.env.MAESTRO_CHECK_FIXTURE === '1') {
      assert.ok(report.completeAuto.batches >= 1 && report.completeAuto.files > 2000);
      assert.equal(report.complete.resumable, true, 'pausa preserva o checkpoint');
      assert.equal(report.restart.completeState.value?.resumable, true);
      assert.equal(report.restart.resume?.ok, true);
      assert.equal(report.restart.resume.resumable, false);
      assert.ok(report.restart.resume.files > report.complete.files);
      assert.equal(report.restart.resume.items, report.completeAuto.items);
    }
    assert.equal(report.page.drawerOpened, true);
    assert.equal(report.page.focusReturned, true);
    assert.equal(report.page.searchMatches, true);
    assert.equal(report.page.sharedMatches, true);
    assert.equal(report.page.sorted, true);
    // O gerenciador de janelas pode manter a janela maximizada em sessões remotas.
    assert.equal(report.page.controlsWithin, true);
    assert.ok(report.layout.every(item => item.scrollWidth <= item.width), 'sem overflow horizontal no documento');
    assert.equal(report.picker.ok, true);
    assert.deepEqual(report.picker.value, []);
    assert.deepEqual(report.pickerOptions.properties, ['openDirectory']);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
