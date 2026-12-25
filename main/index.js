const { app, BrowserWindow, ipcMain, dialog, shell, clipboard, Notification } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { Store } = require('./store');
const { SkillMonitor } = require('./monitor');
const { Installer, parsePastedCommand } = require('./installer');
const { UpdateManager } = require('./updater');
const { SkillUpdates } = require('./skill-updates');
const { validateChannel } = require('./ipc-schema');
const { withQuarantineRoom } = require('./security');
const { DiscoveryEngine, validateProject, runBatches, DISCOVERY_LIMITS } = require('./discovery');
const { DiscoveryMonitor } = require('./discovery-monitor');
const { loadInventory, saveInventory, loadHistory, appendHistory, filterInventoryByProjects, loadCheckpoint, saveCheckpoint, clearCheckpoint } = require('./discovery-persistence');
app.setName('Maestro');
app.setPath('userData', path.join(app.getPath('appData'), 'Maestro'));
app.setAppUserModelId('br.com.maestro.skills');

if (!app.requestSingleInstanceLock()) app.quit();
else {
  let win, store, monitor, installer, updates, skillUpdates, discovery, discoveryMonitor;
  const sendChange = (_skills, notices) => {
    if (!win || win.isDestroyed()) return;
    win.webContents.send('skills-changed', notices);
    if (win.isMinimized()) for (const notice of notices.filter(n => n.type === 'new')) {
      if (Notification.isSupported()) new Notification({ title: 'Maestro', body: notice.message, icon: path.join(__dirname, '..', 'assets', 'maestro.png') }).show();
    }
  };
  // Rejeições (origem/schema/permissão) não gravam erros nem backups; só entram na auditoria, limitadas por minuto.
  let rejectionWindow = 0, rejectionCount = 0, rejectionSuppressed = 0;
  const noteRejection = (channel, error) => {
    const now = Date.now();
    if (now - rejectionWindow > 60000) {
      if (rejectionSuppressed) store?.auditEvent({ type: 'ipc-rejected-suppressed', count: rejectionSuppressed });
      rejectionWindow = now; rejectionCount = 0; rejectionSuppressed = 0;
    }
    if (++rejectionCount <= 10) store?.auditEvent({ type: 'ipc-rejected', channel: String(channel).slice(0, 40), reason: String(error.message).slice(0, 120) });
    else rejectionSuppressed++;
  };
  const wrap = (channel, fn) => async (event, ...args) => {
    try {
      if (!win || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame || event.senderFrame.url !== win.webContents.getURL()) throw Error('Origem IPC não autorizada.');
      validateChannel(channel, args, { networkConsent: store?.config?.networkConsent === true });
    } catch (e) { noteRejection(channel, e); return { ok: false, error: e.message || 'Chamada recusada.' }; }
    try { return { ok: true, value: await fn(...args) }; }
    catch (e) { try { store?.recordError(e.message); } catch {} return { ok: false, error: e.message || 'Ocorreu um erro inesperado.' }; }
  };
  const handle = (channel, fn) => ipcMain.handle(channel, wrap(channel, fn));
  app.whenReady().then(() => {
    store = new Store(app.getPath('userData'), path.join(__dirname, '..', 'dados', 'catalogo.json'));
    installer = new Installer(store);
    skillUpdates = new SkillUpdates(store);
    updates = new UpdateManager(state => { if (win && !win.isDestroyed()) win.webContents.send('update-state', state); });
    store.config.autoStart = app.getLoginItemSettings().openAtLogin;
    win = new BrowserWindow({ width: 1200, height: 780, minWidth: 900, minHeight: 600, title: 'Maestro', icon: path.join(__dirname, '..', 'assets', 'maestro.ico'), webPreferences: { preload: path.join(__dirname, '..', 'preload', 'index.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true } });
    win.maximize();
    win.setMenuBarVisibility(false);
    win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
    win.webContents.once('did-finish-load', () => {
      if (store.config.networkConsent && app.isPackaged && process.platform === 'win32' && updates.hasFeed) updates.check().catch(() => {});
      if (store.config.discoveryAutoScanEnabled === true) setTimeout(() => {
        if (!win || win.isDestroyed()) return;
        runAutoDiscovery().catch(error => { try { store.recordError(`Varredura automática: ${error.message}`); } catch {} });
      }, 500);
    });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', e => e.preventDefault());
    monitor = new SkillMonitor(store, sendChange); monitor.start();
    discoveryMonitor = new DiscoveryMonitor(store, state => { if (win && !win.isDestroyed()) win.webContents.send('discovery-monitor-changed', state); });
    if (store.config.discoveryMonitorEnabled === true) discoveryMonitor.start().catch(() => {});
    // Recuperação de transações interrompidas: só aqui, uma vez, antes de qualquer importação ou restauração.
    store.recoverTransactions().catch(e => { try { store.recordError(`Recuperação de transação: ${e.message}`); } catch {} });
    app.on('second-instance', () => { if (win.isMinimized()) win.restore(); win.focus(); });
  });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', () => { monitor?.stop(); installer?.cancel(); discovery?.cancel(); discoveryMonitor?.stop(); });
  handle('scan', (() => store.scan()));
  handle('notices', (() => store.takeNotices()));
  handle('mark-seen', (name => store.markSeen(name)));
  handle('catalog-remove', (name => store.removeFromCatalog(name)));
  handle('copy-text', (text => { if (typeof text !== 'string' || text.length > 20000) throw Error('Comando inválido para copiar.'); clipboard.writeText(text); }));
  handle('details', (name => store.details(name)));
  handle('mode', ((name, mode) => store.mode(name, mode)));
  handle('note', ((name, note) => store.note(name, note)));
  handle('category', ((name, category) => store.category(name, category)));
  handle('add', ((name, description, instructions) => store.add(name, description, instructions)));
  handle('import', (async name => { const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'], title: 'Escolha a pasta da skill' }); if (!r.canceled) await quarantineRoom(() => store.import(name, r.filePaths[0])); return !r.canceled; }));
  handle('skill-update-sources', (() => Object.fromEntries(store.scan().filter(s => s.mode && skillUpdates.source(s.name)).map(s => [s.name, true]))));
  handle('skill-update-check', (name => skillUpdates.check(name)));
  handle('skill-update-run', ((name, overwrite) => skillUpdates.update(name, overwrite)));
  handle('install-parse', (command => parsePastedCommand(command)));
  handle('install-preflight', (input => installer.preflight(input)));
  handle('install-start', (input => installer.start(input, event => {
    if (event.type === 'done' && event.result === 'Sucesso' && !event.mismatch) for (const name of event.detected) {
      // remember() é assíncrona e exige commit; a falha é registrada em vez de virar rejeição não tratada.
      skillUpdates.remember(name, input.url, event.commit).catch(e => { try { store.recordError(`Origem de ${name}: ${e.message}`); } catch {} });
    }
    if (win && !win.isDestroyed()) win.webContents.send('install-event', event);
  })));
  handle('install-cancel', (() => installer.cancel()));
  handle('install-history', (() => installer.history()));
  handle('install-consent', (() => { store.config.installConsent = true; store.save(store.configFile, store.config); }));
  handle('trusted-domains', (domains => { if (!Array.isArray(domains) || domains.some(x => typeof x !== 'string' || !/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(x) || x.length > 253)) throw Error('Domínio confiável inválido.'); store.config.trustedDomains = [...new Set(domains.map(x => x.toLowerCase()))].filter(x => x !== 'github.com'); store.save(store.configFile, store.config); return store.config.trustedDomains; }));
  handle('remove', (name => store.remove(name)));
  handle('profiles', (() => store.profiles()));
  handle('profile-save', (name => store.saveProfile(name)));
  handle('profile-delete', (name => store.deleteProfile(name)));
  handle('profile-preview', (name => store.previewProfile(name)));
  handle('profile-manual-commands', (name => store.previewManualCommands(name)));
  handle('profile-apply', (name => store.applyProfile(name)));
  handle('history', (() => store.history()));
  // Quota da quarentena cheia: oferece a limpeza confirmada dos artefatos recusados e repete uma vez.
  const quarantineRoom = operation => withQuarantineRoom(operation, async () => (await reviewRetention({ kinds: ['quarantine'], keepRefused: 0, reason: 'A quarentena atingiu o limite. Para continuar, é preciso liberar espaço.' })).deleted > 0);
  handle('restore', (id => quarantineRoom(() => store.restore(id))));
  // Retenção: candidatos calculados no processo principal; exclusão só após confirmação em diálogo nativo.
  async function reviewRetention(options = {}) {
    const preview = await store.retentionPreview(options);
    const count = preview.candidates.length;
    if (!count) return { candidates: 0, deleted: 0 };
    const kinds = { backup: 'backups', rollback: 'versões anteriores', log: 'registros', quarantine: 'artefatos da quarentena' };
    const summary = Object.entries(preview.candidates.reduce((acc, c) => ({ ...acc, [c.kind]: (acc[c.kind] || 0) + 1 }), {})).map(([k, n]) => `${n} ${kinds[k]}`).join(', ');
    const listed = preview.candidates.slice(0, 12).map(c => `• ${c.label}`);
    if (count > 12) listed.push(`… e mais ${count - 12}`);
    const policy = options.keepRefused === 0 ? 'Todos os artefatos recusados ou concluídos da quarentena podem ser excluídos; o artefato em análise e o de transação pendente são preservados.' : `Política: ${preview.keepPerSkill} backups mais recentes por skill, ${preview.keepRefused} artefatos recusados mais recentes na quarentena e registros dos últimos ${preview.logDays} dias.`;
    const detail = [...(options.reason ? [options.reason, ''] : []), policy, `${summary}.`, '', ...listed, '', 'Esta ação não pode ser desfeita.'].join('\n');
    const { response } = await dialog.showMessageBox(win, { type: 'warning', title: 'Revisar backups antigos', message: `Excluir ${count} itens fora da política de retenção (${(preview.bytes / 1048576).toFixed(1)} MB)?`, detail, buttons: ['Cancelar', `Excluir ${count} itens`], defaultId: 0, cancelId: 0, noLink: true });
    if (response !== 1) return { candidates: count, deleted: 0 };
    return { candidates: count, ...(await store.retentionDelete(preview)) };
  }
  handle('retention-review', (() => reviewRetention()));
  handle('config', (() => ({ ...store.config, exists: (() => { try { store.root(); return true; } catch { return false; } })() })));
  handle('about', (() => {
    const version = app.isPackaged ? app.getVersion() : require('../package.json').version;
    const buildFile = path.join(__dirname, '..', 'dados', 'build.json');
    const build = fs.existsSync(buildFile) ? JSON.parse(fs.readFileSync(buildFile, 'utf8')) : null;
    const builtAt = build?.version === version ? build.builtAt : null;
    const changelog = fs.readFileSync(path.join(__dirname, '..', 'NOVIDADES.md'), 'utf8');
    const section = changelog.split(new RegExp(`^## ${version.replace(/\./g, '\\.')}[^\n]*\n`, 'm'))[1]?.split(/^## /m)[0]?.trim() || 'Nenhuma novidade registrada.';
    const skills = store.scan();
    return { version, builtAt, dataPath: app.getPath('userData'), skillsPath: store.config.skillsPath, skillCount: skills.filter(s => s.mode).length, recentErrors: store.recentErrors(), news: section };
  }));
  handle('choose-path', (async () => { const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'], title: 'Escolha a pasta de skills' }); if (!r.canceled) { store.setPath(r.filePaths[0]); monitor.stop(); monitor.start(); } return !r.canceled; }));
  handle('autostart', (value => { app.setLoginItemSettings({ openAtLogin: !!value }); store.config.autoStart = !!value; store.save(store.configFile, store.config); }));
  handle('network-consent', (value => { if (typeof value !== 'boolean') throw Error('Valor inválido.'); store.config.networkConsent = value; store.save(store.configFile, store.config); }));
  handle('update-state', (() => updates.snapshot()));
  handle('update-check', (() => { if (!store.config.networkConsent) throw Error('Ative o acesso à rede nas configurações.'); return updates.check(); }));
  handle('update-download', (() => updates.download()));
  handle('update-install', (() => updates.install()));
  // Descoberta: cache de hashes em descoberta-cache.json (sem conteúdo); projetos autorizados ficam em config.discoveryProjects.
  const discoveryCache = () => path.join(app.getPath('userData'), 'descoberta-cache.json');
  const discoveryInventory = () => path.join(app.getPath('userData'), 'descoberta-inventario.json');
  const discoveryHistory = () => path.join(app.getPath('userData'), 'descoberta-historico.json');
  const discoveryCheckpoint = () => path.join(app.getPath('userData'), 'descoberta-checkpoint.json');
  const readDiscoveryFile = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } };
  const persistDiscoveryHistory = entry => {
    appendHistory(discoveryHistory(), entry);
  };
  const discoveryEngine = () => (discovery ||= new DiscoveryEngine({ cache: (() => { try { return JSON.parse(fs.readFileSync(discoveryCache(), 'utf8')); } catch { return null; } })(), onProgress: progress => { if (win && !win.isDestroyed()) win.webContents.send('discovery-progress', progress); } }));
  let lastDiscoveryItems = new Map();
  // completeStop: 'pause' | 'cancel' pedido pelo usuário, inclusive no intervalo entre lotes.
  let completeRunning = false, completeStop = null;
  const busyGuard = () => { if (completeRunning) throw Error('Descoberta já em andamento.'); };
  const completeState = async () => {
    const roots = await discoveryEngine().driveRoots({ skipped: [] });
    const projects = [];
    for (const project of (store.config.discoveryProjects || []).slice(0, DISCOVERY_LIMITS.projects)) {
      try { projects.push(await validateProject(project)); } catch { /* permissão ou caminho mudou */ }
    }
    return loadCheckpoint(discoveryCheckpoint(), roots, projects);
  };
  const runCompleteBatch = async resume => {
    const engine = discoveryEngine();
    if (engine.controller) throw Error('Descoberta já em andamento.');
    const state = await completeState();
    if (completeStop === 'cancel') return { cancelled: true, partial: true, items: [], skipped: [], stats: {} };
    if (resume && !state) throw Error('Nenhuma varredura completa retomável encontrada.');
    if (!resume && state) throw Error('Há uma varredura completa pausada. Retome ou cancele antes de iniciar outra.');
    if (!resume) {
      const answer = await dialog.showMessageBox(win, { type: 'warning', buttons: ['Cancelar', 'Iniciar varredura'], defaultId: 0, cancelId: 0, message: 'Varrer todos os discos acessíveis?', detail: 'A leitura será feita em lotes de até 2.000 arquivos. Resultados podem continuar parciais por permissões e limites de segurança.' });
      if (answer.response !== 1) return null;
    }
    const projects = [];
    for (const project of (store.config.discoveryProjects || []).slice(0, DISCOVERY_LIMITS.projects)) {
      try { projects.push(await validateProject(project)); } catch { /* revogado ou inacessível */ }
    }
    const running = engine.completeBatch({ state, projects, tools: state?.tools || ['claude-code', 'codex', 'cursor', 'gemini-cli', 'opencode', 'vscode'] });
    if (completeStop === 'pause') engine.pause();
    const result = await running;
    if (result.cancelled || completeStop === 'cancel') { clearCheckpoint(discoveryCheckpoint()); return { ...result, cancelled: true, checkpoint: null }; }
    store.save(discoveryCache(), engine.cache, { backup: false });
    for (const item of result.items) {
      const correction = store.config.discoveryOverrides?.[item.id];
      if (!correction) continue;
      try { validateChannel('discovery-classify', [item.id, correction]); }
      catch { continue; }
      Object.assign(item, correction, { manual: true, description: { ...item.description, purpose: correction.purpose, whenToUse: correction.whenToUse, category: correction.category, source: 'manual' } });
    }
    lastDiscoveryItems = new Map(result.items.map(item => [item.id, item]));
    // O inventário final é gravado antes de apagar o checkpoint: uma queda entre os dois não perde a varredura.
    if (result.checkpoint) saveCheckpoint(discoveryCheckpoint(), result.checkpoint);
    else { saveInventory(discoveryInventory(), result, 'complete', store.config.discoveryProjects || []); clearCheckpoint(discoveryCheckpoint()); }
    return result;
  };
  const runComplete = async resume => {
    busyGuard();
    completeRunning = true; completeStop = null;
    try {
      const sent = new Set();
      let result = await runBatches(runCompleteBatch, {
        resume, stopped: () => completeStop,
        // Só os recursos novos cruzam o IPC a cada lote; o resultado final leva a lista inteira.
        onBatch: (batch, number) => {
          const fresh = batch.items.filter(item => !sent.has(item.id));
          for (const item of fresh) sent.add(item.id);
          if (win && !win.isDestroyed()) win.webContents.send('discovery-progress', { batch: number, snapshot: fresh, stats: batch.stats });
        }
      });
      if (!result) return null;
      if (completeStop === 'cancel') result = { ...result, cancelled: true, checkpoint: null };
      persistDiscoveryHistory({ at: result.scannedAt || new Date().toISOString(), mode: 'complete', cancelled: !!result.cancelled, partial: !!result.partial, files: result.stats?.files || 0, cached: result.stats?.cached || 0, items: (result.items || []).filter(item => item.type !== 'tool').length, skipped: result.skipped?.length || 0, paused: !!result.checkpoint, directories: result.stats?.directories || 0, durationMs: result.stats?.elapsedMs || 0, batches: result.batches || 0 });
      const { checkpoint, ...publicResult } = result;
      return { ...publicResult, resumable: !!checkpoint };
    } finally { completeRunning = false; }
  };
  const runAutoDiscovery = async () => {
    if (completeRunning || await completeState()) return;
    const engine = discoveryEngine();
    const roots = [];
    for (const root of (store.config.discoveryRoots || []).slice(0, DISCOVERY_LIMITS.projects)) {
      try { roots.push(await validateProject(root)); } catch { /* pasta removida ou inacessível */ }
    }
    // Sem await entre esta checagem e o scan: a completa pode ter começado durante as esperas acima.
    if (completeRunning) return;
    const result = await engine.scan({ mode: 'fast', tools: ['claude-code', 'codex', 'cursor', 'gemini-cli', 'opencode', 'vscode'], scopes: ['global', 'project'], projects: store.config.discoveryProjects || [], roots });
    if (!result.cancelled) {
      store.save(discoveryCache(), engine.cache, { backup: false });
      lastDiscoveryItems = new Map(result.items.map(item => [item.id, item]));
      for (const item of result.items) {
        const correction = store.config.discoveryOverrides?.[item.id];
        if (correction && item.type !== 'tool') Object.assign(item, correction, { manual: true, description: { ...item.description, purpose: correction.purpose, whenToUse: correction.whenToUse, category: correction.category, source: 'manual' } });
      }
      saveInventory(discoveryInventory(), result, 'fast', store.config.discoveryProjects || []);
    }
    persistDiscoveryHistory({ at: result.scannedAt || new Date().toISOString(), mode: 'fast', cancelled: !!result.cancelled, partial: !!result.partial, files: result.stats?.files || 0, cached: result.stats?.cached || 0, items: (result.items || []).filter(item => item.type !== 'tool').length, skipped: result.skipped?.length || 0, automatic: true });
  };
  handle('discovery-scan', (async ({ tools, scopes }) => {
    busyGuard();
    const engine = discoveryEngine();
    const result = await engine.scan({ tools, scopes, projects: store.config.discoveryProjects || [] });
    if (!result.cancelled) store.save(discoveryCache(), engine.cache, { backup: false });
    return result;
  }));
  handle('discovery-global-scan', (async ({ mode, tools, scopes }) => {
    if (mode === 'complete') return runComplete(false);
    busyGuard();
    const engine = discoveryEngine();
    const roots = [];
    for (const root of (store.config.discoveryRoots || []).slice(0, DISCOVERY_LIMITS.projects)) {
      try { roots.push(await validateProject(root)); } catch { /* pasta removida ou inacessível */ }
    }
    const result = await engine.scan({ mode, tools, scopes, projects: store.config.discoveryProjects || [], roots });
    if (!result.cancelled) {
      store.save(discoveryCache(), engine.cache, { backup: false });
      lastDiscoveryItems = new Map(result.items.map(item => [item.id, item]));
      for (const item of result.items) {
        const correction = store.config.discoveryOverrides?.[item.id];
        if (correction && item.type !== 'tool') {
          try { validateChannel('discovery-classify', [item.id, correction]); }
          catch { continue; }
          Object.assign(item, correction, { manual: true, description: { ...item.description, purpose: correction.purpose, whenToUse: correction.whenToUse, category: correction.category, source: 'manual' } });
        }
      }
      saveInventory(discoveryInventory(), result, mode, store.config.discoveryProjects || []);
    }
    persistDiscoveryHistory({
      at: result.scannedAt || new Date().toISOString(),
      mode,
      cancelled: !!result.cancelled,
      partial: !!result.partial,
      files: result.stats?.files || 0,
      cached: result.stats?.cached || 0,
      items: (result.items || []).filter(item => item.type !== 'tool').length,
      skipped: result.skipped?.length || 0
    });
    return result;
  }));
  handle('discovery-inventory-load', (() => {
    return loadInventory(discoveryInventory(), store.config.discoveryProjects || []);
  }));
  handle('discovery-history-load', (() => {
    return loadHistory(discoveryHistory());
  }));
  handle('discovery-complete-state', (async () => {
    const state = await completeState();
    // snapshot: o que já foi descoberto aparece na biblioteca após reiniciar, sem tocar no inventário válido.
    return state ? { resumable: true, files: state.totalFiles, items: state.items.length, directories: state.route.directories, skipped: state.skipped.length, snapshot: completeRunning ? [] : state.items } : { resumable: false };
  }));
  handle('discovery-complete-resume', (() => runComplete(true)));
  handle('discovery-complete-pause', (() => { if (completeRunning) completeStop = 'pause'; return discovery?.pause() || completeRunning; }));
  handle('discovery-complete-cancel', (() => { if (completeRunning) completeStop = 'cancel'; const active = discovery?.cancel() || completeRunning; clearCheckpoint(discoveryCheckpoint()); return active; }));
  handle('discovery-auto-scan-state', (() => ({ enabled: store.config.discoveryAutoScanEnabled === true })));
  handle('discovery-auto-scan-set', (enabled => {
    store.config.discoveryAutoScanEnabled = enabled;
    store.save(store.configFile, store.config);
    return { enabled };
  }));
  handle('discovery-root-add', (async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'], title: 'Escolha uma pasta para a varredura personalizada' });
    const list = store.config.discoveryRoots || [];
    if (r.canceled) return list;
    if (list.length >= DISCOVERY_LIMITS.projects) throw Error('Limite de pastas atingido.');
    store.config.discoveryRoots = [...new Set([...list, await validateProject(r.filePaths[0])])];
    store.save(store.configFile, store.config);
    return store.config.discoveryRoots;
  }));
  handle('discovery-root-remove', (dir => {
    store.config.discoveryRoots = (store.config.discoveryRoots || []).filter(x => x !== dir);
    store.save(store.configFile, store.config);
    return store.config.discoveryRoots;
  }));
  handle('discovery-classify', ((id, correction) => {
    if (!lastDiscoveryItems.has(id) || lastDiscoveryItems.get(id).type === 'tool') throw Error('Item não encontrado na última varredura.');
    const overrides = store.config.discoveryOverrides || {};
    if (!Object.hasOwn(overrides, id) && Object.keys(overrides).length >= 1000) throw Error('Limite de correções atingido.');
    store.config.discoveryOverrides = { ...overrides, [id]: correction };
    store.save(store.configFile, store.config);
    return true;
  }));
  handle('discovery-cancel', (() => discovery?.cancel() || false));
  handle('discovery-monitor-state', (() => discoveryMonitor.snapshot()));
  handle('discovery-monitor-set', (async enabled => {
    store.config.discoveryMonitorEnabled = enabled;
    store.save(store.configFile, store.config);
    if (enabled) await discoveryMonitor.start(); else discoveryMonitor.stop();
    return discoveryMonitor.snapshot();
  }));
  handle('discovery-project-add', (async () => {
    const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'], title: 'Autorize a pasta do projeto para descoberta' });
    const list = store.config.discoveryProjects || [];
    if (r.canceled) return list;
    if (list.length >= DISCOVERY_LIMITS.projects) throw Error('Limite de projetos autorizados atingido.');
    store.config.discoveryProjects = [...new Set([...list, await validateProject(r.filePaths[0])])];
    store.save(store.configFile, store.config);
    await discoveryMonitor.projectsChanged();
    return store.config.discoveryProjects;
  }));
  handle('discovery-project-remove', (async dir => {
    store.config.discoveryProjects = (store.config.discoveryProjects || []).filter(x => x !== dir);
    store.save(store.configFile, store.config);
    if (completeRunning) completeStop = 'cancel';
    discovery?.cancel();
    clearCheckpoint(discoveryCheckpoint());
    const persisted = loadInventory(discoveryInventory(), store.config.discoveryProjects || []);
    if (persisted) saveInventory(discoveryInventory(), persisted, persisted.mode || 'fast', store.config.discoveryProjects || []);
    for (const [id, item] of lastDiscoveryItems) if (item.project === dir) lastDiscoveryItems.delete(id);
    await discoveryMonitor.projectsChanged();
    return store.config.discoveryProjects;
  }));
}
