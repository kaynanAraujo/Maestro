// P1.3 — Central de Descoberta. Usa só os canais discovery-* e config. Todo metadado vem de arquivos de terceiros:
// é renderizado com textContent (via node), nunca como HTML.
(() => {
  const TOOLS = [['claude-code', 'Claude Code'], ['codex', 'Codex'], ['cursor', 'Cursor'], ['gemini-cli', 'Gemini CLI'], ['opencode', 'OpenCode'], ['vscode', 'VS Code']];
  const TYPES = [['skill', 'Skills', 'Skill'], ['agent', 'Agentes', 'Agente'], ['mcp', 'MCPs', 'MCP'], ['plugin', 'Plugins', 'Plugin'], ['command', 'Comandos', 'Comando'], ['config', 'Configurações', 'Configuração']];
  const REASONS = { link: 'Link ou junction recusado', hardlink: 'Hardlink recusado', 'too-large': 'Arquivo acima do limite', 'too-many-entries': 'Pasta com itens demais', 'invalid-json': 'JSON inválido ou com comentários', missing: 'Pasta não encontrada', 'unsafe-project': 'Pasta de projeto recusada', changed: 'Arquivo mudou durante a leitura', 'not-file': 'Não é arquivo', limit: 'Limite total de leitura atingido', EPERM: 'Sem permissão', EACCES: 'Sem permissão', EBUSY: 'Arquivo em uso' };
  const toolName = id => TOOLS.find(t => t[0] === id)?.[1] || id;
  const typeName = id => TYPES.find(t => t[0] === id)?.[2] || id;
  const base = p => String(p).split(/[\\/]/).filter(Boolean).pop() || String(p);
  let result = null, projects = [], scanning = false, toolFilter = '', projectRevision = 0;
  function renderMonitor(state) {
    $('discMonitorEnabled').checked = state.enabled;
    const labels = { off: 'Desativado', scanning: 'Verificando fontes…', ready: `Ativo · ${state.watchers} pastas observadas`, incomplete: 'Varredura incompleta; baseline preservada. Verifique os caminhos ignorados na varredura manual.' };
    $('discMonitorStatus').textContent = labels[state.status] || 'Indisponível';
    const history = $('discMonitorHistory'); history.replaceChildren();
    $('discMonitorTitle').textContent = `Histórico de mudanças (${state.history.length})`;
    for (const change of state.history) {
      const action = { added: 'Adicionado', modified: 'Modificado', removed: 'Removido' }[change.type] || 'Mudança';
      const li = node('li'); li.append(node('strong', `${action}: ${change.item.name}`), node('span', `${toolName(change.item.tool)} · ${change.item.path} · ${new Date(change.at).toLocaleString('pt-BR')}`, 'disc-path'));
      history.append(li);
    }
    if (!state.history.length) history.append(node('li', 'Nenhuma mudança registrada.', 'disc-muted'));
  }

  const status = (text, error = false) => { const box = $('discStatus'); box.textContent = text; box.classList.toggle('error', error); };
  const inventory = () => (result?.items || []).filter(i => i.type !== 'tool');
  function option(select, value, text) { const o = node('option', text); o.value = value; select.append(o); }

  function renderTools() {
    const box = $('discTools'); box.replaceChildren();
    for (const [id, name] of TOOLS) {
      const count = inventory().filter(i => i.tool === id).length;
      const b = node('button', undefined, 'disc-tool'); b.type = 'button'; b.setAttribute('aria-pressed', String(toolFilter === id));
      b.append(node('span', name, 'disc-tool-name'), node('span', result ? (count ? `${count} ${count === 1 ? 'item' : 'itens'}` : 'Nada encontrado') : 'Não varrido', 'disc-tool-count'));
      if (result && !count) b.classList.add('empty');
      b.onclick = () => { toolFilter = toolFilter === id ? '' : id; $('discTool').value = toolFilter; render(); };
      box.append(b);
    }
  }
  function renderCounts() {
    const box = $('discCounts'); box.replaceChildren();
    for (const [id, plural] of TYPES) { const d = node('div'); d.append(node('dt', plural), node('dd', result ? String(inventory().filter(i => i.type === id).length) : '–')); box.append(d); }
  }
  function renderProjects() {
    const list = $('discProjects'); list.replaceChildren();
    for (const dir of projects) {
      const li = node('li'), info = node('div'); info.append(node('strong', base(dir)), node('small', dir));
      const rm = node('button', 'Remover'); rm.setAttribute('aria-label', `Remover autorização de ${dir}`);
      rm.onclick = () => action(async () => { if (!confirm(`Remover a autorização de ${dir}?`)) return; projects = await call('discoveryProjectRemove', dir); projectRevision++; result = null; if (!$('detail').classList.contains('hidden')) closeDetails(); render(); status('Autorização removida. Varra de novo para atualizar o inventário.'); });
      li.append(info, rm); list.append(li);
    }
    if (!projects.length) list.append(node('li', 'Nenhum projeto autorizado. A varredura cobre só as pastas globais.', 'disc-muted'));
    const sel = $('discProject'), keep = sel.value; sel.replaceChildren(); option(sel, '', 'Todos os projetos');
    for (const dir of new Set([...projects, ...inventory().map(i => i.project).filter(Boolean)])) option(sel, dir, base(dir));
    sel.value = [...sel.options].some(o => o.value === keep) ? keep : '';
  }
  function filtered() {
    const q = $('discSearch').value.trim().toLocaleLowerCase('pt-BR'), tool = $('discTool').value, type = $('discType').value, scope = $('discScope').value, project = $('discProject').value;
    return inventory().filter(i => (!tool || i.tool === tool) && (!type || i.type === type) && (!scope || i.scope === scope) && (!project || i.project === project) && (!q || `${i.name} ${i.path}`.toLocaleLowerCase('pt-BR').includes(q)));
  }
  function renderRows() {
    const rows = $('discRows'), items = filtered(), empty = $('discEmpty'); rows.replaceChildren();
    for (const i of items) {
      const tr = node('tr'); tr.tabIndex = 0; tr.setAttribute('aria-label', `${i.name}, ${typeName(i.type)} de ${toolName(i.tool)}. Abrir detalhes`);
      const name = node('td', undefined, 'disc-name'); name.append(node('span', i.name)); if (i.duplicateOf) name.append(node('span', 'Duplicata', 'disc-tag'));
      tr.append(name, node('td', typeName(i.type)), node('td', toolName(i.tool)), node('td', i.scope === 'global' ? 'Global' : `Projeto ${base(i.project)}`), node('td', i.version || '—'));
      tr.onclick = () => details(i, tr); tr.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); details(i, tr); } };
      rows.append(tr);
    }
    $('discTable').classList.toggle('hidden', !items.length);
    $('discCaption').textContent = `${items.length} itens no inventário filtrado`;
    empty.textContent = !result ? (scanning ? '' : 'Nenhuma varredura nesta sessão. Clique em Varrer agora para montar o inventário.') : !inventory().length ? 'A varredura não encontrou componentes nas pastas conhecidas. Autorize um projeto para incluir as configurações dele.' : !items.length ? 'Nenhum item corresponde aos filtros. Limpe a busca ou escolha outra ferramenta.' : '';
  }
  function renderSkipped() {
    const box = $('discSkippedBox'), list = $('discSkipped'), skipped = result?.skipped || []; list.replaceChildren();
    box.classList.toggle('hidden', !skipped.length);
    $('discSkippedTitle').textContent = `${skipped.length} ${skipped.length === 1 ? 'caminho ignorado' : 'caminhos ignorados'} por segurança ou erro`;
    for (const s of skipped.slice(0, 500)) { const li = node('li'); li.append(node('span', REASONS[s.reason] || `Erro (${s.reason})`, 'disc-reason'), node('span', s.path, 'disc-path')); list.append(li); }
  }
  function render() { renderTools(); renderCounts(); renderProjects(); renderRows(); renderSkipped(); }

  function details(i, trigger) {
    const body = $('detailBody'), all = inventory(); body.replaceChildren();
    const twins = [all.find(x => x.id === i.duplicateOf), ...all.filter(x => x.duplicateOf && x.duplicateOf === (i.duplicateOf || i.id) && x.id !== i.id)].filter(x => x && x.id !== i.id);
    body.append(node('h1', i.name), node('span', `${typeName(i.type)} · ${toolName(i.tool)}`, 'badge'), node('p', 'Item encontrado no disco. Isto não indica que seja seguro, verificado ou aprovado.', 'disc-note'));
    const dl = node('dl', undefined, 'disc-facts');
    for (const [k, v] of [['Origem', i.scope === 'global' ? 'Global (pasta do usuário)' : `Projeto: ${i.project}`], ['Caminho', i.path], ['Versão', i.version || 'Não declarada'], ['SHA-256', i.sha256], ['Tamanho', i.size == null ? '—' : `${i.size.toLocaleString('pt-BR')} bytes`]]) dl.append(node('dt', k), node('dd', v || '—'));
    body.append(dl, node('h2', 'Duplicatas'));
    if (twins.length) { const ul = node('ul', undefined, 'disc-twins'); for (const t of twins) { const li = node('li'); li.append(node('strong', `${toolName(t.tool)} · ${t.scope === 'global' ? 'Global' : base(t.project)}`), node('span', t.path, 'disc-path')); ul.append(li); } body.append(node('p', 'Mesmo tipo, nome e SHA-256 em outros locais:'), ul); }
    else body.append(node('p', 'Nenhuma cópia idêntica encontrada.'));
    if (i.type === 'mcp' || i.type === 'plugin') body.append(node('p', 'Somente o nome foi extraído do arquivo de configuração. Comandos, argumentos e variáveis não são lidos para exibição.', 'disc-muted'));
    showDetails(trigger);
  }

  function busy(on) { scanning = on; $('discScan').disabled = on; $('discCancel').classList.toggle('hidden', !on); $('discProgress').classList.toggle('hidden', !on); $('discovery').setAttribute('aria-busy', String(on)); }
  async function scan() {
    if (scanning) return;
    const revision = projectRevision;
    busy(true); status('Varrendo pastas conhecidas…'); renderRows();
    try {
      const r = await call('discoveryScan', { tools: TOOLS.map(t => t[0]), scopes: ['global', 'project'] });
      if (revision !== projectRevision) status('Projetos autorizados mudaram durante a varredura. Varra de novo.');
      else if (r.cancelled) status('Varredura cancelada. O inventário anterior foi mantido.');
      else { result = r; status(`Varredura concluída às ${new Date(r.scannedAt).toLocaleTimeString('pt-BR')}: ${r.stats.files} arquivos lidos, ${r.stats.cached} do cache.`); }
    } catch (e) { status(`A varredura falhou: ${e.message} Tente de novo; se persistir, remova projetos muito grandes.`, true); }
    finally { busy(false); render(); }
  }

  for (const [id, , label] of TYPES) option($('discType'), id, label);
  for (const [id, name] of TOOLS) option($('discTool'), id, name);
  $('discScan').onclick = scan;
  $('discCancel').onclick = () => action(async () => { if (await call('discoveryCancel')) status('Cancelando…'); });
  $('discAddProject').onclick = () => action(async () => { const before = projects.length; projects = await call('discoveryProjectAdd'); if (projects.length > before) { projectRevision++; status('Projeto autorizado. Varra de novo para incluí-lo.'); } renderProjects(); });
  $('discMonitorEnabled').onchange = () => action(async () => { try { renderMonitor(await call('discoveryMonitorSet', $('discMonitorEnabled').checked)); } catch (e) { renderMonitor(await call('discoveryMonitorState')); throw e; } });
  window.maestro.onDiscoveryMonitor(renderMonitor);
  $('discSearch').oninput = renderRows;
  for (const id of ['discType', 'discScope', 'discProject']) $(id).onchange = renderRows;
  $('discTool').onchange = () => { toolFilter = $('discTool').value; renderTools(); renderRows(); };
  document.querySelector('nav button[data-view="discovery"]').addEventListener('click', () => action(async () => { projects = (await call('config')).discoveryProjects || []; renderMonitor(await call('discoveryMonitorState')); render(); }));
})();
