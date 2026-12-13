// Teste de carregamento via file:// do app empacotado, com dados isolados numa pasta temporária.
// Uso: node scripts/file-protocol-check.js <pasta win-unpacked>
// Rodado pelo Node: prepara pastas temporárias, executa o Electron com este mesmo arquivo e confere o resultado.
// Rodado pelo Electron: fixa appData na pasta temporária ANTES de carregar main/index.js de dentro do app.asar.
// shortcut: usa o Electron de node_modules (mesma versão do pacote), não o Maestro.exe; fuses são conferidos à parte por verify-package.js.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

if (process.versions.electron) {
  const { app } = require('electron');
  const { MAESTRO_HARNESS_APPDATA: appData, MAESTRO_HARNESS_ASAR: asar, MAESTRO_HARNESS_OUT: out } = process.env;
  app.setPath('appData', appData); // antes do require: index.js deriva userData de appData ao ser carregado
  const result = { console: [], failures: [] };
  const finish = page => { fs.writeFileSync(out, JSON.stringify({ ...result, page }, null, 1)); app.quit(); };
  app.on('web-contents-created', (_e, wc) => {
    wc.on('console-message', (e, level, message) => result.console.push({ level: e.level ?? level, message: e.message ?? message }));
    wc.on('preload-error', (_e, file, error) => result.failures.push(`preload-error ${file}: ${error.message}`));
    wc.on('did-fail-load', (_e, code, desc, url) => result.failures.push(`did-fail-load ${code} ${desc} ${url}`));
    wc.on('render-process-gone', (_e, details) => result.failures.push(`render-process-gone ${details.reason}`));
    wc.once('did-finish-load', async () => {
      // Espera a interface preencher a lista (via preload e IPC) e mais um pouco para erros tardios da inicialização.
      const probe = `({ url: location.href, protocol: location.protocol, preloadKeys: typeof window.maestro === 'object' && window.maestro ? Object.keys(window.maestro) : null,
        heading: document.querySelector('#skills h1')?.textContent, cards: document.querySelectorAll('#cards > *').length, cardText: [...document.querySelectorAll('#cards > *')].map(c => c.textContent.slice(0, 60)), footer: document.querySelector('#footerVersion')?.textContent || '' })`;
      let page;
      for (let i = 0; i < 40; i++) { page = await wc.executeJavaScript(probe); if (page.cards > 0 && page.footer) break; await new Promise(r => setTimeout(r, 250)); }
      setTimeout(() => finish(page), 1500);
    });
  });
  setTimeout(() => { result.failures.push('timeout: a interface não terminou de carregar'); finish(null); }, 45000).unref();
  require(path.join(asar, 'main', 'index.js'));
} else {
  const assert = require('node:assert/strict');
  const { spawnSync } = require('node:child_process');
  const unpacked = process.argv[2];
  if (!unpacked) { console.error('Informe a pasta win-unpacked.'); process.exit(2); }
  const asar = path.resolve(unpacked, 'resources', 'app.asar');
  assert.ok(fs.existsSync(asar), `app.asar ausente em ${asar}`);
  const running = spawnSync('tasklist', ['/FI', 'IMAGENAME eq Maestro.exe', '/NH'], { encoding: 'utf8', windowsHide: true }).stdout;
  assert.ok(!/Maestro\.exe/i.test(running), 'Feche o Maestro antes de rodar o teste.');

  // Estado real que não pode mudar: a pasta de dados do Maestro e a lista de pastas em %APPDATA%.
  const roaming = process.env.APPDATA, realData = path.join(roaming, 'Maestro');
  const snapshot = dir => { const out = []; const walk = d => { for (const n of fs.readdirSync(d)) { const p = path.join(d, n), s = fs.lstatSync(p); out.push(`${path.relative(dir, p)}|${s.size}|${s.mtimeMs}`); if (s.isDirectory() && !s.isSymbolicLink()) walk(p); } }; if (fs.existsSync(dir)) walk(dir); return out.sort(); };
  const before = { data: snapshot(realData), roaming: fs.readdirSync(roaming).sort() };

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-file-'));
  const appData = path.join(tmp, 'appdata'), skills = path.join(tmp, 'skills'), out = path.join(tmp, 'result.json');
  fs.mkdirSync(path.join(appData, 'Maestro'), { recursive: true });
  fs.mkdirSync(path.join(skills, 'exemplo'), { recursive: true });
  fs.writeFileSync(path.join(skills, 'exemplo', 'SKILL.md'), '---\nname: exemplo\ndescription: Skill sintética do teste de file://\n---\nConteúdo sintético.\n');
  // Sem isto, o app usaria a pasta de skills real (~/.claude/skills).
  fs.writeFileSync(path.join(appData, 'Maestro', 'configuracoes.json'), JSON.stringify({ skillsPath: skills, autoStart: false }));

  const env = { ...process.env, MAESTRO_HARNESS_APPDATA: appData, MAESTRO_HARNESS_ASAR: asar, MAESTRO_HARNESS_OUT: out };
  delete env.ELECTRON_RUN_AS_NODE;
  const run = spawnSync(require('electron'), [__filename], { env, encoding: 'utf8', windowsHide: true, timeout: 60000 });
  assert.ok(fs.existsSync(out), `o harness não gravou resultado (status ${run.status}): ${run.stderr || run.error || ''}`);
  const result = JSON.parse(fs.readFileSync(out, 'utf8')), page = result.page;
  const errors = result.console.filter(m => m.level === 'error' || m.level === 3);

  const report = { electron: require('electron/package.json').version, page, console: result.console, failures: result.failures, tempData: fs.readdirSync(path.join(appData, 'Maestro')) };
  console.log(JSON.stringify(report, null, 1));
  assert.deepEqual(result.failures, []);
  assert.equal(page.protocol, 'file:');
  assert.ok(page.url.replace(/\\/g, '/').includes('/app.asar/renderer/index.html'), page.url);
  assert.ok(Array.isArray(page.preloadKeys) && page.preloadKeys.length > 0, 'preload não exposto (window.maestro)');
  assert.equal(page.heading, 'Suas skills');
  assert.ok(page.cards >= 1, 'a lista de skills não foi renderizada');
  assert.ok(page.footer.length > 0, 'rodapé sem versão: IPC não respondeu');
  assert.deepEqual(errors, [], 'erros de console na inicialização');
  assert.ok(report.tempData.length > 1, 'o app não gravou na pasta temporária');
  assert.deepEqual(snapshot(realData), before.data, '%APPDATA%\\Maestro foi alterado');
  assert.deepEqual(fs.readdirSync(roaming).sort(), before.roaming, 'nova pasta criada em %APPDATA%');
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('OK: file:// carregado, preload exposto, sem erros de console, %APPDATA%\\Maestro intacto.');
}
