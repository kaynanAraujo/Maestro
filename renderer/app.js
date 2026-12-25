const $ = id => document.getElementById(id);
let skills = [], selected = null, importMode = false, toastTimer;
const api = window.maestro;
const uiCommands = window.commandUi;
async function call(name, ...args) { const result = await api[name](...args); if (!result.ok) throw Error(result.error); return result.value; }
function showToast(message, undoId) { const box = $('toast'); box.replaceChildren(document.createTextNode(message + (undoId ? ' Backup disponível no Histórico; restauração bloqueada até haver scanner aprovado.' : ''))); box.classList.add('visible'); clearTimeout(toastTimer); toastTimer = setTimeout(() => box.classList.remove('visible'), 7000); }
async function action(fn) { try { await fn(); } catch (e) { showToast('Erro: ' + e.message); } }
function node(tag, text, className) { const el = document.createElement(tag); if (text !== undefined) el.textContent = text; if (className) el.className = className; return el; }
function copyButton(command) { const button = node('button', 'Copiar'); button.onclick = () => action(() => uiCommands.copyCommand(command, api.copyText, showToast)); return button; }
function commandBlock(skill, withExample = false) {
  const info = uiCommands.presentation(skill), block = node('div', undefined, skill.mode === 'Só manual' ? 'command-block' : 'command-hint');
  if (info.command) { block.append(node('code', info.command), copyButton(info.command)); if (withExample) block.append(node('p', info.example)); }
  else block.append(node('span', info.message));
  return block;
}
function showNotices(notices, startup = false) {
  const fresh = notices.filter(n => n.type === 'new');
  const other = notices.filter(n => n.type !== 'new');
  if (fresh.length) showToast(startup ? `${fresh.length} skills novas desde a última vez` : fresh.length === 1 ? fresh[0].message : `${fresh.length} skills novas detectadas`);
  else if (other.length) showToast(other[0].message);
}
async function refreshSkills(startup = false, incoming = []) { skills = await call('scan'); const notices = [...incoming, ...await call('notices')]; renderSkills(); window.renderOverview?.(); showNotices(notices, startup); if (!$('guide').classList.contains('hidden')) renderGuide(); }
window.maestroSkills = () => skills;
let updateSources = {}, updateChecks = {};
function updateStatus(message) { $('skillUpdateStatus').textContent = message; }
async function checkSkillUpdates() {
  updateSources = await call('skillUpdateSources'); updateChecks = {}; renderSkills();
  for (const name of Object.keys(updateSources)) {
    try { updateChecks[name] = await call('skillUpdateCheck', name); }
    catch (e) { updateChecks[name] = { error: e.message }; }
    renderSkills();
  }
}
async function updateSkill(name) {
  updateStatus('Atualizando ' + name + '…');
  try {
    let result = await call('skillUpdateRun', name, false);
    if (result.needsConfirmation) {
      const warning = result.reason === 'local-changes'
        ? `A skill ${name} foi modificada desde a instalação. Atualizar substituirá essas alterações. Um backup será mantido. Continuar?`
        : `O Maestro não registrou a versão original de ${name} quando ela foi instalada. Não é possível saber se há alterações locais. Atualizar substituirá os arquivos atuais; um backup será mantido. Continuar?`;
      if (!confirm(warning)) { updateStatus('Atualização de ' + name + ' cancelada.'); return; }
      result = await call('skillUpdateRun', name, true);
    }
    updateStatus(result.updated ? name + ' atualizada. Backup disponível no Histórico.' : name + ' já está atualizada.');
    await refreshSkills();
    if (updateSources[name]) updateChecks[name] = { available: false };
  } catch (e) { updateStatus('Erro ao atualizar ' + name + ': ' + e.message + ' A versão atual foi mantida.'); }
}
function renderSkills() {
  const alerts = $('alerts'); alerts.replaceChildren(); for (const warning of skills.filter(s => s.ignored)) alerts.append(node('p', warning.error, 'alert'));
  window.renderLibrary?.();
}
function modeControl(s, onChange) {
  const control = node('div', undefined, 'mode-control');
  const select = node('select'); select.setAttribute('aria-label', `Modo da skill ${s.name}`);
  for (const mode of ['Automática', 'Só manual', 'Desligada']) { const option = node('option', mode); option.value = mode; select.append(option); }
  select.value = s.mode; control.dataset.mode = s.mode;
  select.onchange = () => action(async () => { const result = await call('mode', s.name, select.value); await refreshSkills(); showToast(result?.warning || 'Modo alterado com sucesso.', result?.backupId); onChange(); });
  control.append(node('span', '', 'status-dot'), select);
  return control;
}
async function openDetails(name) { await refreshSkills(); window.openResource?.(name); }
// Controles exclusivos das skills do Claude Code gerenciadas pelo Maestro, dentro do painel lateral.
async function managedPanel(skill) {
  const box = node('div'), name = skill.name, reopen = () => window.openResource?.(name);
  box.append(node('h2', 'Gerenciar no Claude Code'));
  if (skill.missing) {
    const remove = node('button', 'Remover do catálogo'); remove.onclick = () => action(async () => { if (!confirm(`Remover ${name} do catálogo?`)) return; await call('catalogRemove', name); closeDetails(); await refreshSkills(); showToast('Entrada removida do catálogo.'); });
    box.append(node('p', 'A pasta desta skill não está mais no local configurado. A anotação continua no catálogo.'), remove); return box;
  }
  const selected = await call('details', name);
  box.append(modeControl(selected, reopen), commandBlock(selected, true));
  if (selected.plugin) box.append(node('p', 'Skill de plugin: o modo Só manual pode ser ignorado.', 'disc-muted'));
  const categoryLabel = node('label', 'Categoria'), categorySelect = node('select'); for (const value of ['Mobile','Web','Design','Banco de Dados','Segurança','Automação','Testes','IA','Outros']) { const option = node('option', value); option.value = value; categorySelect.append(option); } categorySelect.value = selected.note?.categoria || 'Outros'; categorySelect.onchange = () => action(async () => { await call('category', name, categorySelect.value); await refreshSkills(); showToast('Categoria salva.'); }); categoryLabel.append(categorySelect); box.append(categoryLabel);
  const serve = node('textarea'); serve.rows = 3; serve.value = selected.note?.paraQueServe || ''; const when = node('textarea'); when.rows = 3; when.value = selected.note?.quandoUsar || '';
  const a = node('label', 'Para que serve'), b = node('label', 'Quando usar'); a.append(serve); b.append(when);
  const save = node('button', 'Salvar anotação', 'primary'); save.onclick = () => action(async () => { await call('note', name, { paraQueServe: serve.value, quandoUsar: when.value }); await refreshSkills(); showToast('Anotação salva.'); reopen(); });
  const files = node('details', undefined, 'disc-original'), list = node('ul'); for (const file of selected.files) list.append(node('li', file)); files.append(node('summary', 'Arquivos e SKILL.md'), list, node('pre', selected.content));
  const remove = node('button', 'Mover para removidas'); remove.onclick = () => action(async () => { if (!confirm(`Mover ${name} para _removidas?`)) return; await call('remove', name); closeDetails(); await refreshSkills(); showToast('Skill movida para _removidas.'); });
  box.append(a, b, save, files, remove);
  return box;
}
window.managedPanel = managedPanel;
let detailReturnFocus;
function showDetails(trigger) { detailReturnFocus = trigger; $('detail').classList.remove('hidden'); $('shade').classList.remove('hidden'); document.querySelector('header').inert = true; document.querySelector('main').inert = true; $('closeDetail').focus(); }
function closeDetails() { $('detail').classList.add('hidden'); $('shade').classList.add('hidden'); document.querySelector('header').inert = false; document.querySelector('main').inert = false; const target = detailReturnFocus?.isConnected && !detailReturnFocus.closest('.hidden') ? detailReturnFocus : document.querySelector('nav button.selected'); detailReturnFocus = null; target?.focus(); }
$('detail').onkeydown = e => { if (e.key === 'Escape') { e.preventDefault(); closeDetails(); } else if (e.key === 'Tab') { const focusable = [...$('detail').querySelectorAll('button:not([disabled]), input, select, textarea, summary')]; const first = focusable[0], last = focusable.at(-1); if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); } else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); } } };
function renderGuide() { const list = $('guideList'); list.replaceChildren(); const manual = skills.filter(s => s.mode === 'Só manual'); for (const s of manual) { const row = node('article', undefined, 'row'), info = node('div'); info.append(node('strong', s.name), node('p', s.command)); if (s.plugin) info.append(node('small', 'Skill de plugin: pode ignorar o modo Só manual.')); row.append(info, copyButton(s.command)); list.append(row); } if (!manual.length) list.append(node('p', 'Nenhuma skill está em modo Só manual.')); $('copyAll').disabled = !manual.length; }
async function showProfiles() { const list = $('profileList'); list.replaceChildren(); const profiles = await call('profiles'); for (const name of Object.keys(profiles)) { const row = node('article', undefined, 'row'), info = node('div'), buttons = node('div', undefined, 'buttons'); info.append(node('h2', name),node('small', `${Object.keys(profiles[name]).length} skills`)); const apply = node('button','Pré-visualizar e aplicar'); apply.onclick = () => action(async () => { const changes = await call('profilePreview',name); const manual = await call('profileManualCommands',name); const message = changes.length ? changes.map(c => `${c.name}: ${c.from} → ${c.to}`).join('\n') : 'Nenhuma mudança necessária.'; const commands = manual.length ? manual.map(s => s.command).join('\n') : 'Nenhum comando manual.'; if (!confirm(`Perfil ${name}\n\nMudanças:\n${message}\n\nComandos manuais disponíveis depois de aplicar:\n${commands}\n\nAplicar?`)) return; await call('profileApply',name); await refreshSkills(); showToast('Perfil aplicado.'); }); const del = node('button','Excluir'); del.onclick = () => action(async () => { if (!confirm(`Excluir o perfil ${name}?`)) return; await call('profileDelete',name); await showProfiles(); showToast('Perfil excluído.'); }); buttons.append(apply,del); row.append(info,buttons); list.append(row); } if (!list.children.length) list.append(node('p','Nenhum perfil salvo.')); }
async function showHistory() { const list = $('historyList'); list.replaceChildren(node('p', 'Restauração de backups bloqueada até haver scanner aprovado.', 'disc-muted'));
  const scans = (await call('discoveryHistoryLoad')).slice(0, 10);
  if (scans.length) list.append(node('h2', 'Varreduras'));
  for (const s of scans) { const row = node('article', undefined, 'row'), info = node('div'); info.append(node('strong', `Varredura ${{ fast: 'rápida', incremental: 'incremental', custom: 'personalizada', complete: 'completa' }[s.mode] || ''}${s.cancelled ? ' cancelada' : s.paused ? ' pausada' : s.partial ? ' parcial' : ' concluída'}`), node('p', `${s.items} itens · ${s.files} arquivos lidos · ${s.cached} do cache · ${s.skipped} omitidos${s.batches ? ` · ${s.batches} lotes` : ''}${s.durationMs ? ` · ${Math.round(s.durationMs / 1000)} s` : ''}`), node('small', new Date(s.at).toLocaleString('pt-BR'))); row.append(info); list.append(row); }
  list.append(node('h2', 'Alterações'));
  const before = list.children.length; for (const item of await call('history')) { const row = node('article',undefined,'row'), info = node('div'); info.append(node('strong',item.skill || 'Maestro'),node('p',item.action),node('small',new Date(item.date).toLocaleString('pt-BR'))); row.append(info); if (item.backupId) { const restore = node('button','Restaurar backup'); restore.disabled = true; restore.title = 'Bloqueado até haver scanner aprovado.'; row.append(restore); } list.append(row); } if (list.children.length === before) list.append(node('p','Nenhuma alteração registrada.')); }
let aboutInfo;
function diagnostics(info) { return `Maestro ${info.version}\nBuild: ${info.builtAt || 'não informado'}\nPasta de skills: ${info.skillsPath}\nPasta de dados: ${info.dataPath}\nSkills lidas: ${info.skillCount}\nErros recentes:\n${info.recentErrors.length ? info.recentErrors.map(e => `${e.date}: ${e.message}`).join('\n') : 'Nenhum'}`; }
async function showSettings() { const [config, about] = await Promise.all([call('config'), call('about')]); aboutInfo = about; $('skillsPath').textContent = config.skillsPath; $('pathStatus').textContent = config.exists ? '✓ Pasta encontrada' : '⚠ Pasta não encontrada'; $('autostart').checked = config.autoStart; $('networkConsent').checked = !!config.networkConsent; $('trustedDomains').value = (config.trustedDomains || []).join(', '); $('aboutVersion').textContent = about.version; $('footerVersion').textContent = `· v${about.version}`; $('buildDate').textContent = about.builtAt ? new Date(about.builtAt).toLocaleString('pt-BR') : 'Não informada'; $('dataPath').textContent = about.dataPath; $('releaseNews').textContent = about.news; }
let lastUpdatePhase;
function renderUpdate(state) {
  $('updateVersion').textContent = state.version;
  $('updateChecked').textContent = state.checkedAt ? new Date(state.checkedAt).toLocaleString('pt-BR') : 'Ainda não verificado';
  const status = { idle: 'Pronto para verificar.', manual: 'Atualizações do aplicativo: baixe o próximo instalador em github.com/kaynanAraujo/Maestro/releases.', checking: 'Verificando atualizações…', current: 'O MAESTRO está atualizado.', available: `Versão ${state.availableVersion} disponível.`, downloading: `Baixando versão ${state.availableVersion}: ${state.percent}%`, ready: `Versão ${state.availableVersion} pronta para instalar.`, error: `Falha na verificação: ${state.error}` };
  $('updateStatus').textContent = status[state.phase] || '';
  $('updateNotes').textContent = state.notes || '';
  $('updateNotes').classList.toggle('hidden', !state.notes || !['available', 'downloading', 'ready'].includes(state.phase));
  $('updateProgress').classList.toggle('hidden', state.phase !== 'downloading');
  $('updateProgress').value = state.percent;
  $('updateCheck').disabled = ['checking', 'downloading', 'manual'].includes(state.phase);
  $('updateDownload').classList.toggle('hidden', state.phase !== 'available');
  $('updateInstall').classList.toggle('hidden', state.phase !== 'ready');
  if (state.phase === 'available' && lastUpdatePhase !== 'available') showToast(`MAESTRO ${state.availableVersion} disponível. ${state.notes || ''}`.slice(0, 300));
  lastUpdatePhase = state.phase;
}
api.onUpdateState(renderUpdate);
action(async () => renderUpdate(await call('updateState')));
$('updateCheck').onclick = () => action(() => call('updateCheck'));
$('updateDownload').onclick = () => action(() => call('updateDownload'));
$('updateInstall').onclick = () => action(() => call('updateInstall'));
document.querySelectorAll('nav button').forEach(button => button.onclick = () => action(async () => { document.querySelectorAll('nav button').forEach(b => b.classList.toggle('selected',b === button)); document.querySelectorAll('.view').forEach(v => v.classList.toggle('hidden',v.id !== button.dataset.view)); if (button.dataset.view === 'guide') renderGuide(); if (button.dataset.view === 'profiles') await showProfiles(); if (button.dataset.view === 'history') await showHistory(); if (button.dataset.view === 'settings') await showSettings(); }));
const go = view => document.querySelector(`nav button[data-view="${view}"]`).click();
$('ovOpenLibrary').onclick = () => go('library'); $('ovOpenDiscovery').onclick = () => go('discovery'); $('libOpenScan').onclick = () => go('discovery');
$('ovScan').onclick = () => { go('discovery'); window.maestroScan?.('fast'); };
$('copyAll').onclick =() => action(() => uiCommands.copyCommand(skills.filter(s => s.mode === 'Só manual').map(s => s.command).join('\n'), api.copyText, showToast));
$('updateAllSkills').onclick = () => action(async () => { updateStatus('Verificando atualizações…'); await checkSkillUpdates(); const names = Object.keys(updateChecks).filter(name => updateChecks[name].available); if (!names.length) { const errors = Object.entries(updateChecks).filter(([, check]) => check.error); updateStatus(errors.length ? 'Não foi possível verificar ' + errors.map(([name]) => name).join(', ') + ': ' + errors[0][1].error : 'Nenhuma atualização disponível.'); return; } for (const name of names) await updateSkill(name); });
const skillBlock = 'Importação, instalação, atualização e restauração de Skills bloqueadas até haver scanner aprovado.';
$('updateAllSkills').disabled = true; $('updateAllSkills').title = skillBlock; updateStatus(skillBlock);
$('importTab').disabled = true; $('internetTab').disabled = true;
$('importTab').title = skillBlock; $('internetTab').title = skillBlock;
const blockNotice = node('p', skillBlock, 'install-warning');
$('addDialog').insertBefore(blockNotice, $('addDialog').querySelector('.tabs'));
$('refresh').onclick = () => action(async () => { await refreshSkills(); showToast('Lista atualizada.'); }); $('closeDetail').onclick = closeDetails; $('shade').onclick = closeDetails;
let addMode = 'create', installPlan = null, installRunning = false, installRequested = null;
function setAddMode(mode) { addMode = mode; installPlan = null; $('localFields').classList.toggle('hidden',mode === 'internet'); $('internetFields').classList.toggle('hidden',mode !== 'internet'); $('createFields').classList.toggle('hidden',mode !== 'create'); $('importHint').classList.toggle('hidden',mode !== 'import'); for (const [id, tab] of [['createTab','create'],['importTab','import'],['internetTab','internet']]) $(id).classList.toggle('active',mode === tab); $('confirmAdd').textContent = mode === 'internet' ? 'Ver comando' : 'Adicionar'; $('installPreview').classList.add('hidden'); }
async function renderRecentInstalls() { const list = $('recentInstalls'); list.replaceChildren(); for (const item of (await call('installHistory')).slice(0, 6)) { const row = node('div', undefined, 'recent-row'); const info = node('div'); info.append(node('strong', item.skill || 'Repositório completo'), node('small', `${item.url} · ${item.result}`)); const again = node('button', 'Instalar de novo / atualizar'); again.onclick = () => action(async () => { $('installLink').value = item.url; $('installSkill').value = item.skill; installPlan = null; await prepareInstall(); }); row.append(info,again); list.append(row); } if (!list.children.length) list.append(node('p','Nenhuma instalação recente.')); }
async function openAddDialog() { $('newName').value = ''; $('newDescription').value = ''; $('newInstructions').value = ''; $('pastedCommand').value = ''; $('installLink').value = ''; $('installSkill').value = ''; $('installLog').textContent = ''; $('installProgress').classList.add('hidden'); setAddMode('create'); const config = await call('config'); $('consentRow').classList.toggle('hidden',!!config.installConsent); $('installTrust').checked = false; await renderRecentInstalls(); $('addDialog').showModal(); }
function closeAddDialog() { if (installRunning) action(() => call('installCancel')); $('addDialog').close(); }
async function prepareInstall() { const input = { url: $('installLink').value.trim(), skill: $('installSkill').value.trim() }; installPlan = await call('installPreflight',input); installRequested = input; $('installCommand').textContent = installPlan.command; $('installPathWarning').textContent = (installPlan.mismatch ? `A instalação global ficará em ${installPlan.globalRoot}, diferente da pasta configurada no Maestro.` : `A skill será instalada em ${installPlan.globalRoot}.`) + (input.skill ? '' : ' Sem nome de skill, a CLI pode instalar várias skills do repositório.'); $('installPreview').classList.remove('hidden'); $('confirmAdd').textContent = 'Instalar'; }
$('addOpen').onclick = () => action(openAddDialog); $('createTab').onclick = () => setAddMode('create'); $('importTab').onclick = () => setAddMode('import'); $('internetTab').onclick = () => setAddMode('internet');
$('cancelAdd').onclick = closeAddDialog; $('closeAdd').onclick = closeAddDialog;
for (const id of ['installLink','installSkill']) $(id).oninput = () => { installPlan = null; $('installPreview').classList.add('hidden'); $('confirmAdd').textContent = 'Ver comando'; };
$('pastedCommand').onchange = () => action(async () => { if (!$('pastedCommand').value.trim()) return; const parsed = await call('installParse',$('pastedCommand').value); $('installLink').value = parsed.url; $('installSkill').value = parsed.skill; installPlan = null; $('installPreview').classList.add('hidden'); $('confirmAdd').textContent = 'Ver comando'; showToast('Comando preenchido. Confira os campos.'); });
$('pastedCommand').onpaste = () => setTimeout(() => $('pastedCommand').dispatchEvent(new Event('change')), 0);
$('confirmAdd').onclick = () => action(async () => {
  if (addMode !== 'internet') { const name = $('newName').value.trim(); if (!name) throw Error('Informe o nome da pasta.'); const done = addMode === 'import' ? await call('import',name) : await call('add',name,$('newDescription').value,$('newInstructions').value); if (done === false) return; closeAddDialog(); await refreshSkills(); showToast('Skill adicionada.'); return; }
  if (installRunning) return;
  if (!installPlan || installRequested.url !== $('installLink').value.trim() || installRequested.skill !== $('installSkill').value.trim()) { await prepareInstall(); return; }
  const config = await call('config');
  if (!config.installConsent) { if (!$('installTrust').checked) throw Error('Confirme o aviso sobre skills de terceiros antes de instalar.'); await call('installConsent'); $('consentRow').classList.add('hidden'); }
  installRunning = true; $('installProgress').classList.remove('hidden'); $('installStatus').textContent = 'Instalando...'; $('installStatus').classList.add('installing'); $('installLog').textContent = ''; $('confirmAdd').disabled = true;
  try { await call('installStart',installRequested); } catch (e) { installRunning = false; $('confirmAdd').disabled = false; throw e; }
});
api.onInstallEvent(event => action(async () => { if (event.type === 'log') { $('installLog').textContent += event.text; $('installLog').scrollTop = $('installLog').scrollHeight; } if (event.type === 'done') { installRunning = false; $('confirmAdd').disabled = false; $('installStatus').classList.remove('installing'); $('installStatus').textContent = event.result === 'Sucesso' ? 'Instalação concluída' : `Instalação: ${event.result}`; $('installStatus').setAttribute('data-result', event.result === 'Sucesso' ? 'ok' : 'fail'); await renderRecentInstalls(); await refreshSkills(); if (event.result === 'Sucesso') { if (event.mismatch) showToast(`Instalou em ${event.globalRoot}, fora da pasta configurada.`); else { showToast('Skill instalada com sucesso.'); const name = event.detected[0] || installRequested?.skill; if (name && skills.some(s => s.name === name && s.mode)) { closeAddDialog(); go('library'); await openDetails(name); } } } else showToast(event.result === 'Tempo esgotado' ? 'A instalação excedeu o tempo limite. Confira o log.' : `Instalação não concluída: ${event.error || event.result}. Confira o log.`); } }));
$('cancelInstall').onclick = () => action(async () => { await call('installCancel'); $('installStatus').textContent = 'Cancelando instalação...'; });
$('copyInstallLog').onclick = () => action(async () => { await api.copyText($('installLog').textContent); showToast('Log copiado!'); });
$('saveProfile').onclick = () => action(async () => { const name = prompt('Nome do novo perfil:'); if (!name) return; await call('profileSave',name.trim()); await showProfiles(); showToast('Perfil salvo.'); });
$('choosePath').onclick = () => action(async () => { const changed = await call('choosePath'); if (changed) { await showSettings(); await refreshSkills(); showToast('Pasta de skills atualizada.'); } });
$('autostart').onchange = () => action(async () => { await call('autostart',$('autostart').checked); showToast('Preferência salva.'); });
$('networkConsent').onchange = () => action(async () => { await call('networkConsent', $('networkConsent').checked); showToast('Preferência de rede salva.'); });
$('reviewRetention').onclick = () => action(async () => { const r = await call('retentionReview'); showToast(!r.candidates ? 'Nada a revisar: a política de retenção já é atendida.' : r.deleted ? `${r.deleted} itens antigos excluídos.` : 'Nenhum item foi excluído.'); });
$('saveDomains').onclick = () => action(async () => { const domains = $('trustedDomains').value.split(',').map(x => x.trim()).filter(Boolean); await call('trustedDomains',domains); showToast('Domínios confiáveis salvos.'); });
$('copyDiagnostics').onclick = () => action(async () => { if (!aboutInfo) await showSettings(); await api.copyText(diagnostics(aboutInfo)); showToast('Informações de diagnóstico copiadas!'); });
api.onChanged(notices => action(() => refreshSkills(false, notices))); action(async () => { await refreshSkills(true); const about = await call('about'); $('footerVersion').textContent = `· v${about.version}`; });
