// Verificação manual da P1.3 com Electron real e appData isolado.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

if (process.versions.electron) {
  const { app, BrowserWindow, dialog } = require('electron');
  app.setPath('appData', process.env.MAESTRO_CHECK_DATA);
  const report = { errors: [] };
  app.on('web-contents-created', (_event, wc) => {
    wc.on('console-message', (_e, level, message) => { if (level === 3) report.errors.push(message); });
    wc.on('preload-error', (_e, file, error) => report.errors.push(`${file}: ${error.message}`));
    wc.once('did-finish-load', async () => {
      try {
        const window = BrowserWindow.fromWebContents(wc);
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
          document.getElementById('discScan').click();
          for (let n = 0; n < 200 && !/concluída|parcial/.test(document.getElementById('discStatus').textContent); n++) await new Promise(resolve => setTimeout(resolve, 100));
          document.querySelector('nav button[data-view="library"]').click();
          const row = document.querySelector('#discRows tr');
          row?.focus(); row?.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter',bubbles:true}));
          const drawerOpened = !document.getElementById('detail').classList.contains('hidden');
          document.getElementById('closeDetail').click();
          return { heading: document.querySelector('#discovery h1').textContent, status: document.getElementById('discStatus').textContent,
            sandbox: typeof process === 'undefined' && typeof require === 'undefined', monitorDefaultOff, monitorOn, monitorOff, rows: document.querySelectorAll('#discRows tr').length,
            drawerOpened, focusReturned: document.activeElement === row, width: innerWidth,
            controlsWithin: [...document.querySelectorAll('#discovery input, #discovery select, #discovery button')].every(el => { const r = el.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; }) };
        })()`);
        await wc.executeJavaScript('window.maestro.discoveryMonitorSet(true)');
        const cpuBefore = process.cpuUsage(), rssBefore = process.memoryUsage().rss;
        await new Promise(resolve => setTimeout(resolve, 3000));
        const cpuAfter = process.cpuUsage(cpuBefore);
        report.resources = { monitorMainCpuMsOver3s: (cpuAfter.user + cpuAfter.system) / 1000, mainRssMiBBefore: Math.round(rssBefore / 1048576), mainRssMiBAfter: Math.round(process.memoryUsage().rss / 1048576), appWorkingSetMiB: Math.round(app.getAppMetrics().reduce((sum, m) => sum + (m.memory?.workingSetSize || 0), 0) / 1024) };
        await wc.executeJavaScript('window.maestro.discoveryMonitorSet(false)');
      } catch (error) { report.errors.push(error.stack || error.message); }
      fs.writeFileSync(process.env.MAESTRO_CHECK_OUT, JSON.stringify(report));
      app.quit();
    });
  });
  setTimeout(() => { report.errors.push('timeout'); fs.writeFileSync(process.env.MAESTRO_CHECK_OUT, JSON.stringify(report)); app.quit(); }, 45000).unref();
  require('../main/index');
} else {
  const assert = require('node:assert/strict');
  const { spawnSync } = require('node:child_process');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-runtime-'));
  const appData = path.join(tmp, 'appdata'), skills = path.join(tmp, 'skills'), out = path.join(tmp, 'report.json');
  try {
    fs.mkdirSync(path.join(appData, 'Maestro'), { recursive: true });
    fs.mkdirSync(skills);
    fs.writeFileSync(path.join(appData, 'Maestro', 'configuracoes.json'), JSON.stringify({ skillsPath: skills, autoStart: false }));
    const env = { ...process.env, MAESTRO_CHECK_DATA: appData, MAESTRO_CHECK_OUT: out };
    delete env.ELECTRON_RUN_AS_NODE;
    const run = spawnSync(require('electron'), [__filename], { env, encoding: 'utf8', windowsHide: true, timeout: 50000 });
    assert.ok(fs.existsSync(out), run.stderr || String(run.error));
    const report = JSON.parse(fs.readFileSync(out, 'utf8'));
    console.log(report);
    assert.deepEqual(report.errors, []);
    assert.equal(report.page.heading, 'Descoberta');
    assert.match(report.page.status, /concluída|parcial/);
    assert.equal(report.page.sandbox, true);
    assert.equal(report.page.monitorDefaultOff, true);
    assert.equal(report.page.monitorOn, true);
    assert.equal(report.page.monitorOff, true);
    assert.equal(report.page.drawerOpened, true);
    assert.equal(report.page.focusReturned, true);
    // O gerenciador de janelas pode manter a janela maximizada em sessões remotas.
    assert.equal(report.page.controlsWithin, true);
    assert.equal(report.picker.ok, true);
    assert.deepEqual(report.picker.value, []);
    assert.deepEqual(report.pickerOptions.properties, ['openDirectory']);
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
