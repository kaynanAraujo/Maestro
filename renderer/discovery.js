// Visão geral, Biblioteca e Central de Descoberta. Usa só os canais discovery-*, config e installHistory.
// Todo metadado vem de arquivos de terceiros: é renderizado com textContent (via node), nunca como HTML.
(() => {
  const TOOLS = [['claude-code', 'Claude Code'], ['codex', 'Codex'], ['cursor', 'Cursor'], ['gemini-cli', 'Gemini CLI'], ['opencode', 'OpenCode'], ['vscode', 'VS Code / Copilot']];
  const TYPES = [['skill', 'Skills', 'Skill'], ['agent', 'Agentes', 'Agente'], ['mcp', 'MCPs', 'MCP'], ['plugin', 'Plugins', 'Plugin'], ['command', 'Comandos', 'Comando'], ['config', 'Configurações', 'Configuração']];
  const MODES = { fast: 'Rápida', incremental: 'Incremental', custom: 'Personalizada', complete: 'Completa' };
  const COMPAT = { proven: 'Comprovada', probable: 'Provável', unknown: 'Desconhecida' };
  const STATUS = { installed: 'Instalado', active: 'Ativo', stored: 'Armazenado', duplicate: 'Duplicata', incompatible: 'Incompatível' };
  const CONFIDENCE = { high: 'Alta', medium: 'Média', low: 'Baixa' };
  const SOURCE = { metadata: 'metadados do arquivo', inferred: 'inferida pelo tipo e nome', manual: 'correção manual' };
  const REASONS = { link: 'Link ou junction recusado', hardlink: 'Hardlink recusado', 'too-large': 'Arquivo acima do limite', 'too-many-entries': 'Pasta com itens demais', 'directory-limit': 'Limite de pastas atingido', 'invalid-json': 'JSON inválido ou com comentários', missing: 'Pasta não encontrada', 'unsafe-project': 'Pasta de projeto recusada', changed: 'Arquivo mudou durante a leitura', 'not-file': 'Não é arquivo', limit: 'Limite total de leitura atingido', EPERM: 'Sem permissão', EACCES: 'Sem permissão', EBUSY: 'Arquivo em uso' };
  const PAGE = 150; // shortcut: paginação em vez de virtualização por altura; mantém o DOM limitado até 10.000 itens.
  const toolName = id => TOOLS.find(t => t[0] === id)?.[1] || (id === 'unknown' ? 'Não identificada' : id);
  const typeName = id => TYPES.find(t => t[0] === id)?.[2] || id;
  const base = p => String(p).split(/[\\/]/).filter(Boolean).pop() || String(p);
  const plural = (n, one, many) => `${n.toLocaleString('pt-BR')} ${n === 1 ? one : many}`;
  const when = iso => iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—';
  let result = null, projects = [], roots = [], scanning = false, toolFilter = '', projectRevision = 0, mode = 'fast', shown = PAGE;
  let sharedKeys = new Set(), sessionHistory = [], newItems = [], monitorState = null, installs = [];

  const inventory = () => (result?.items || []).filter(i => i.type !== 'tool');
  const key = i => `${i.type}:${String(i.name).toLocaleLowerCase('pt-BR')}`;
  const toolIdent = tool => tool === 'claude-code' ? 'claude' : tool === 'codex' ? 'codex' : 'other';
  // Identidade visual: recurso presente em mais de uma ferramenta é compartilhado (azul neutro do Maestro).
  const ident = i => sharedKeys.has(key(i)) ? 'shared' : toolIdent(i.tool);
  function indexShared() {
    const tools = new Map();
    for (const i of inventory()) { const k = key(i); if (!tools.has(k)) tools.set(k, new Set()); tools.get(k).add(i.tool); }
    sharedKeys = new Set([...tools].filter(([, set]) => set.size > 1).map(([k]) => k));
  }
  const status = (text, error = false) => { const box = $('discStatus'); box.textContent = text; box.classList.toggle('error', error); };
  function option(select, value, text) { const o = node('option', text); o.value = value; select.append(o); }
  function chip(text, id) { const c = node('span', text, 'chip'); if (id) c.setAttribute('data-ident', id); return c; }

  function renderMonitor(state) {
    monitorState = state;
    $('discMonitorEnabled').checked = state.enabled;
    const labels = { off: 'Desativado', scanning: 'Verificando fontes…', ready: `Ativo · ${state.watchers} pastas observadas`, incomplete: 'Varredura incompleta; baseline preservada. Verifique os caminhos ignorados na varredura manual.' };
    $('discMonitorStatus').textContent = labels[state.status] || 'Indisponível';
    const history = $('discMonitorHistory'); history.replaceChildren();
    $('discMonitorTitle').textContent = `Histórico de mudanças (${state.history.length})`;
    for (const change of state.history) {
      const verb = { added: 'Adicionado', modified: 'Modificado', removed: 'Removido' }[change.type] || 'Mudança';
      const li = node('li'); li.append(node('strong', `${verb}: ${change.item.name}`), node('span', `${toolName(change.item.tool)} · ${change.item.path} · ${when(change.at)}`, 'disc-path'));
      history.append(li);
    }
    if (!state.history.length) history.append(node('li', 'Nenhuma mudança registrada.', 'disc-muted'));
    renderOverview();
  }

  function renderTools() {
    const box = $('discTools'); box.replaceChildren();
    for (const [id, name] of TOOLS) {
      const count = inventory().filter(i => i.tool === id).length;
      const b = node('button', undefined, 'disc-tool'); b.type = 'button'; b.setAttribute('aria-pressed', String(toolFilter === id)); b.setAttribute('data-ident', toolIdent(id));
      b.append(node('span', name, 'disc-tool-name'), node('span', result ? (count ? plural(count, 'item', 'itens') : 'Nada encontrado') : 'Não varrido', 'disc-tool-count'));
      if (result && !count) b.classList.add('empty');
      b.onclick = () => { toolFilter = toolFilter === id ? '' : id; $('discTool').value = toolFilter; shown = PAGE; render(); };
      box.append(b);
    }
  }
  function renderCounts() {
    const box = $('discCounts'); box.replaceChildren();
    for (const [id, name] of TYPES) { const d = node('div'); d.append(node('dt', name), node('dd', result ? inventory().filter(i => i.type === id).length.toLocaleString('pt-BR') : '–')); box.append(d); }
  }
  function renderProjects() {
    const list = $('discProjects'); list.replaceChildren();
    for (const dir of projects) {
      const li = node('li'), info = node('div'); info.append(node('strong', base(dir)), node('small', dir));
      const rm = node('button', 'Remover'); rm.setAttribute('aria-label', `Remover autorização de ${dir}`);
      rm.onclick = () => action(async () => { if (!confirm(`Remover a autorização de ${dir}?`)) return; projects = await call('discoveryProjectRemove', dir); projectRevision++; result = null; newItems = []; if (!$('detail').classList.contains('hidden')) closeDetails(); render(); status('Autorização removida. Varra de novo para atualizar o inventário.'); });
      li.append(info, rm); list.append(li);
    }
    if (!projects.length) list.append(node('li', 'Nenhum projeto autorizado. A varredura cobre só as pastas globais.', 'disc-muted'));
    const sel = $('discProject'), keep = sel.value; sel.replaceChildren(); option(sel, '', 'Todos os projetos');
    for (const dir of new Set([...projects, ...inventory().map(i => i.project).filter(Boolean)])) option(sel, dir, base(dir));
    sel.value = [...sel.options].some(o => o.value === keep) ? keep : '';
  }
  function renderRoots() {
    const list = $('discRoots'); list.replaceChildren();
    for (const dir of roots) {
      const li = node('li'); const remove = node('button', 'Remover'); remove.setAttribute('aria-label', `Remover pasta ${dir}`);
      remove.onclick = () => action(async () => { roots = await call('discoveryRootRemove', dir); renderRoots(); });
      li.append(node('span', dir, 'disc-path'), remove); list.append(li);
    }
    if (!roots.length) list.append(node('li', 'Nenhuma pasta personalizada. A varredura personalizada precisa de pelo menos uma.', 'disc-muted'));
  }
  function renderCategories() {
    const sel = $('discCategory'), keep = sel.value; sel.replaceChildren(); option(sel, '', 'Todas as categorias');
    for (const c of [...new Set(inventory().map(i => i.description?.category).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'))) option(sel, c, c);
    sel.value = [...sel.options].some(o => o.value === keep) ? keep : '';
  }
  function filtered() {
    const q = $('discSearch').value.trim().toLocaleLowerCase('pt-BR'), tool = $('discTool').value, type = $('discType').value, scope = $('discScope').value, project = $('discProject').value;
    const category = $('discCategory').value, origin = $('discOrigin').value, state = $('discStatusFilter').value;
    return inventory().filter(i => (!tool || i.tool === tool) && (!type || i.type === type) && (!scope || i.scope === scope) && (!project || i.project === project)
      && (!category || i.description?.category === category) && (!origin || (i.origin || i.tool) === origin) && (!state || i.status === state)
      && (!q || `${i.name} ${i.path} ${i.description?.purpose || ''}`.toLocaleLowerCase('pt-BR').includes(q)));
  }
  function renderRows() {
    const rows = $('discRows'), items = filtered(), empty = $('discEmpty'); rows.replaceChildren();
    for (const i of items.slice(0, shown)) {
      const tr = node('tr'); tr.tabIndex = 0; tr.setAttribute('data-ident', ident(i)); tr.setAttribute('aria-label', `${i.name}, ${typeName(i.type)} de ${toolName(i.tool)}. Abrir detalhes`);
      const name = node('td', undefined, 'disc-name'); name.append(node('span', i.name, 'disc-title'));
      if (i.duplicateOf) name.append(node('span', 'Duplicata', 'disc-tag'));
      if (i.manual) name.append(node('span', 'Corrigido', 'disc-tag manual'));
      if (i.description?.purpose) name.append(node('span', i.description.purpose, 'disc-purpose'));
      const tool = node('td'); tool.append(chip(toolName(i.tool), toolIdent(i.tool)));
      tr.append(name, node('td', typeName(i.type)), tool, node('td', i.description?.category || '—', 'col-extra'), node('td', STATUS[i.status] || '—', 'col-extra'), node('td', i.scope === 'global' ? 'Global' : `Projeto ${base(i.project)}`), node('td', i.version || '—'));
      tr.onclick = () => details(i, tr); tr.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); details(i, tr); } };
      rows.append(tr);
    }
    const rest = items.length - Math.min(items.length, shown), more = $('discMore');
    more.classList.toggle('hidden', rest <= 0); more.textContent = `Mostrar mais ${Math.min(rest, PAGE)} de ${rest.toLocaleString('pt-BR')} restantes`;
    $('discTable').classList.toggle('hidden', !items.length);
    $('discCaption').textContent = `${items.length} itens no inventário filtrado`;
    $('discShown').textContent = result ? `${plural(items.length, 'recurso', 'recursos')}${items.length !== inventory().length ? ` de ${inventory().length.toLocaleString('pt-BR')}` : ''}` : '';
    empty.textContent = !result ? (scanning ? 'Varredura em andamento…' : 'Nenhuma varredura nesta sessão. Varra na Descoberta para montar a biblioteca.') : !inventory().length ? 'A varredura não encontrou componentes nas pastas conhecidas. Autorize um projeto para incluir as configurações dele.' : !items.length ? 'Nenhum item corresponde aos filtros. Limpe a busca ou escolha outra ferramenta.' : '';
  }
  function renderPartial() {
    const skipped = result?.skipped?.length || 0, text = result?.partial ? `Inventário parcial: ${plural(skipped, 'caminho não foi lido', 'caminhos não foram lidos')}. Os totais podem estar incompletos; os motivos estão na Descoberta.` : '';
    for (const id of ['discPartial', 'libPartial', 'ovPartial']) { $(id).textContent = text; $(id).classList.toggle('hidden', !text); }
  }
  function renderSkipped() {
    const box = $('discSkippedBox'), list = $('discSkipped'), skipped = result?.skipped || []; list.replaceChildren();
    box.classList.toggle('hidden', !skipped.length);
    $('discSkippedTitle').textContent = plural(skipped.length, 'caminho inacessível ou ignorado', 'caminhos inacessíveis ou ignorados');
    for (const s of skipped.slice(0, 500)) { const li = node('li'); li.append(node('span', REASONS[s.reason] || `Erro (${s.reason})`, 'disc-reason'), node('span', s.path, 'disc-path')); list.append(li); }
  }
  function renderSession() {
    const list = $('discHistory'), done = sessionHistory.filter(h => !h.cancelled).length; list.replaceChildren();
    for (const h of sessionHistory) {
      const li = node('li'); li.setAttribute('data-state', h.cancelled ? 'cancelled' : h.partial ? 'partial' : 'complete');
      li.append(node('strong', `${MODES[h.mode]}, ${h.cancelled ? 'cancelada' : h.partial ? 'parcial' : 'concluída'}`), node('span', `${new Date(h.at).toLocaleTimeString('pt-BR')} · ${h.cancelled ? 'inventário anterior mantido' : `${plural(h.items, 'item', 'itens')}, ${plural(h.files, 'arquivo lido', 'arquivos lidos')}, ${h.cached} do cache${h.partial ? `, ${h.skipped} ignorados` : ''}`}`, 'disc-muted'));
      list.append(li);
    }
    if (!sessionHistory.length) list.append(node('li', 'Nenhuma varredura nesta sessão.', 'disc-muted'));
    const fresh = $('discNew'); fresh.replaceChildren();
    $('discNewTitle').textContent = done > 1 ? `Novos desde a varredura anterior (${newItems.length})` : 'Novos recursos';
    for (const i of newItems.slice(0, 50)) {
      const li = node('li'); li.tabIndex = 0; li.setAttribute('role', 'button'); li.setAttribute('data-ident', ident(i)); li.append(node('strong', i.name), node('span', `${typeName(i.type)} · ${toolName(i.tool)}`, 'disc-muted'));
      li.onclick = () => details(i, li); li.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); details(i, li); } }; fresh.append(li);
    }
    if (!newItems.length) fresh.append(node('li', done > 1 ? 'Nada novo em relação à varredura anterior.' : 'A primeira varredura da sessão serve de base; as próximas mostram o que surgiu.', 'disc-muted'));
  }

  function renderOverview() {
    const all = inventory(), have = !!result;
    const skills = typeof window.maestroSkills === 'function' ? window.maestroSkills() : [];
    const numbers = [['ovSkills', all.filter(i => i.type === 'skill').length], ['ovAgents', all.filter(i => i.type === 'agent').length], ['ovClaude', all.filter(i => i.tool === 'claude-code').length], ['ovCodex', all.filter(i => i.tool === 'codex').length], ['ovShared', all.filter(i => ident(i) === 'shared').length]];
    for (const [id, n] of numbers) $(id).textContent = have ? n.toLocaleString('pt-BR') : '—';
    $('ovTotal').textContent = have ? all.length.toLocaleString('pt-BR') : '—';
    $('ovManaged').textContent = `${plural(skills.filter(s => s.mode).length, 'skill gerenciada', 'skills gerenciadas')} pelo Maestro na pasta do Claude Code`;
    const bar = $('ovBar'), legend = $('ovLegend'); bar.replaceChildren(); legend.replaceChildren();
    for (const [id, label] of [['claude', 'Só Claude Code'], ['codex', 'Só Codex'], ['shared', 'Compartilhados'], ['other', 'Outras ferramentas']]) {
      const n = all.filter(i => ident(i) === id).length; if (!n) continue;
      const seg = node('span', undefined, 'ov-seg'); seg.setAttribute('data-ident', id); seg.style.flexGrow = String(n); bar.append(seg);
      const li = node('li'); li.setAttribute('data-ident', id); li.append(node('span', label), node('strong', n.toLocaleString('pt-BR'))); legend.append(li);
    }
    bar.classList.toggle('empty', !have || !all.length);
    $('ovBarLabel').textContent = have ? `Recursos por ferramenta. Compartilhado: mesmo tipo e nome em mais de uma ferramenta.` : 'Nenhuma varredura nesta sessão. Os números aparecem após a primeira varredura.';
    const last = sessionHistory.find(h => !h.cancelled);
    $('ovScanState').textContent = scanning ? 'Varredura em andamento…' : last ? `${MODES[last.mode]} ${last.partial ? 'parcial' : 'concluída'} às ${new Date(last.at).toLocaleTimeString('pt-BR')}` : 'Nenhuma varredura nesta sessão';
    $('ovScanDetail').textContent = last ? `${plural(last.files, 'arquivo lido', 'arquivos lidos')}, ${last.cached} do cache, ${plural(last.skipped, 'caminho ignorado', 'caminhos ignorados')}.` : 'A varredura lê só manifestos e documentos candidatos, sem executar nada.';
    $('ovMonitor').textContent = monitorState ? `Monitoramento local ${monitorState.enabled ? 'ativo' : 'desativado'}` : '';
    const alerts = $('ovAlerts'); alerts.replaceChildren();
    const add = (level, text) => { const li = node('li', text); li.setAttribute('data-level', level); alerts.append(li); };
    for (const s of skills.filter(s => s.ignored || s.error)) add('high', s.error || `${s.name}: skill com erro de leitura.`);
    if (result?.partial) add('medium', `Varredura parcial: ${plural(result.skipped.length, 'caminho não lido', 'caminhos não lidos')}.`);
    const dup = all.filter(i => i.duplicateOf).length, incompatible = all.filter(i => i.status === 'incompatible').length, low = all.filter(i => i.confidence === 'low').length;
    if (incompatible) add('medium', `${plural(incompatible, 'recurso marcado', 'recursos marcados')} como incompatível.`);
    if (dup) add('low', `${plural(dup, 'cópia duplicada', 'cópias duplicadas')} em outros locais.`);
    if (low) add('low', `${plural(low, 'recurso', 'recursos')} com classificação de baixa confiança.`);
    add('info', 'Importação, instalação e atualização de Skills bloqueadas até haver scanner aprovado.');
    const recent = $('ovRecent'); recent.replaceChildren();
    const changes = (monitorState?.history || []).slice(0, 4).map(c => ({ name: c.item.name, tool: c.item.tool, text: `${{ added: 'Adicionado', modified: 'Modificado', removed: 'Removido' }[c.type] || 'Mudança'} em ${when(c.at)}` }));
    const items = [...newItems.slice(0, 6 - changes.length).map(i => ({ name: i.name, tool: i.tool, text: `novo nesta sessão, ${typeName(i.type)}` })), ...changes];
    for (const r of items) { const li = node('li'); li.setAttribute('data-ident', toolIdent(r.tool)); li.append(node('strong', r.name), node('span', `${toolName(r.tool)} · ${r.text}`, 'disc-muted')); recent.append(li); }
    if (!items.length) recent.append(node('li', 'Nenhuma descoberta recente. Varra de novo ou ative o monitoramento local para registrar mudanças.', 'disc-muted'));
    const inst = $('ovInstalls'); inst.replaceChildren();
    for (const r of installs.slice(0, 4)) { const li = node('li'); li.setAttribute('data-ident', 'claude'); li.append(node('strong', r.skill || 'Repositório completo'), node('span', `${r.result || '—'}${r.date ? ` · ${when(r.date)}` : ''}`, 'disc-muted')); inst.append(li); }
    if (!installs.length) inst.append(node('li', 'Nenhuma instalação registrada.', 'disc-muted'));
  }
  window.renderOverview = renderOverview;

  function render() { indexShared(); renderTools(); renderCounts(); renderProjects(); renderCategories(); renderRows(); renderPartial(); renderSkipped(); renderSession(); renderOverview(); }

  function details(i, trigger) {
    const body = $('detailBody'), all = inventory(); body.replaceChildren();
    $('detail').setAttribute('data-ident', ident(i));
    const twins = [all.find(x => x.id === i.duplicateOf), ...all.filter(x => x.duplicateOf && x.duplicateOf === (i.duplicateOf || i.id) && x.id !== i.id)].filter(x => x && x.id !== i.id);
    const head = node('div', undefined, 'detail-head'); head.append(chip(typeName(i.type)), chip(toolName(i.tool), toolIdent(i.tool)));
    if (sharedKeys.has(key(i))) head.append(chip('Compartilhado', 'shared'));
    body.append(head, node('h1', i.name));
    const d = i.description;
    if (d) body.append(node('p', d.purpose || '—', 'detail-lede'), node('h2', 'Quando utilizar'), node('p', d.whenToUse || '—'));
    body.append(node('p', 'Item encontrado no disco. Isto não indica que seja seguro, verificado ou aprovado.', 'disc-note'));
    const dl = node('dl', undefined, 'disc-facts');
    const facts = [['Ferramenta', toolName(i.tool)], ['Escopo', i.scope === 'global' ? 'Global (pasta do usuário)' : `Projeto: ${i.project}`], ['Caminho', i.path], ['Versão', i.version || 'Não declarada']];
    if (d) {
      const installation = { 'deteccao-no-disco': 'Recurso detectado no disco', indeterminada: 'Instalação efetiva indeterminada', backup: 'Backup detectado', cache: 'Cache detectado' }[i.installation] || 'Instalação efetiva indeterminada';
      facts.push(['Origem', toolName(i.origin)], ['Compatibilidade', `${COMPAT[i.compatibility] || '—'}. Indica formato reconhecido, não instalação efetiva.`], ['Instalação efetiva', installation], ['Estado no disco', STATUS[i.status] || '—'], ['Confiança', CONFIDENCE[i.confidence] || '—'], ['Categoria', d.category || '—'], ['Descrição', SOURCE[d.source] || '—'], ['Modificado', when(i.modifiedAt)]);
    }
    facts.push(['SHA-256', i.sha256], ['Tamanho', i.size == null ? '—' : `${i.size.toLocaleString('pt-BR')} bytes`]);
    for (const [k, v] of facts) dl.append(node('dt', k), node('dd', v || '—'));
    body.append(dl);
    if (d) {
      const edit = node('button', 'Corrigir classificação e descrição');
      edit.onclick = () => {
        const form = node('div', undefined, 'disc-form');
        const fields = [
          ['type', 'Tipo', TYPES.filter(x => x[0] !== 'config').map(x => [x[0], x[2]])],
          ['origin', 'Origem', [...TOOLS, ['unknown', 'Não identificada']]],
          ['compatibility', 'Compatibilidade', Object.entries(COMPAT)],
          ['status', 'Estado no disco', Object.entries(STATUS)]
        ];
        const controls = {};
        for (const [k, title, values] of fields) { const label = node('label', `${title} `), select = node('select'); for (const [value, text] of values) option(select, value, text); select.value = i[k] || values[0][0]; label.append(select); form.append(label); controls[k] = select; }
        for (const [k, title, value] of [['purpose', 'Finalidade', d.purpose], ['whenToUse', 'Quando utilizar', d.whenToUse], ['category', 'Categoria', d.category]]) { const label = node('label', `${title} `), input = node('input'); input.value = value || ''; input.maxLength = k === 'category' ? 120 : 500; label.append(input); form.append(label); controls[k] = input; }
        const save = node('button', 'Salvar correção', 'primary');
        save.onclick = () => action(async () => {
          const correction = Object.fromEntries(Object.entries(controls).map(([k, input]) => [k, input.value]));
          await call('discoveryClassify', i.id, correction);
          Object.assign(i, correction, { manual: true, description: { ...d, purpose: correction.purpose, whenToUse: correction.whenToUse, category: correction.category, source: 'manual' } });
          render(); details(i, trigger); status('Correção salva.');
        });
        form.append(save); edit.replaceWith(form); controls.type.focus?.();
      };
      body.append(edit);
    }
    body.append(node('h2', 'Duplicatas'));
    if (twins.length) { const ul = node('ul', undefined, 'disc-twins'); for (const t of twins) { const li = node('li'); li.append(node('strong', `${toolName(t.tool)} · ${t.scope === 'global' ? 'Global' : base(t.project)}`), node('span', t.path, 'disc-path')); ul.append(li); } body.append(node('p', 'Correspondência por conteúdo ou identidade em outros locais:'), ul); }
    else body.append(node('p', 'Nenhuma cópia idêntica encontrada.'));
    if (i.type === 'mcp' || i.type === 'plugin') body.append(node('p', 'Comandos, argumentos e variáveis de ambiente não são exibidos.', 'disc-muted'));
    showDetails(trigger);
  }

  function busy(on) {
    scanning = on; $('discScan').disabled = on; $('discCancel').classList.toggle('hidden', !on); $('discProgress').classList.toggle('hidden', !on); $('discLive').classList.toggle('hidden', !on);
    $('discovery').setAttribute('aria-busy', String(on)); renderOverview();
  }
  async function scan(chosen = mode) {
    if (scanning) return;
    const revision = projectRevision, previous = result;
    if (chosen === 'complete' && !confirm('Iniciar varredura completa de todos os discos acessíveis? Pode levar alguns minutos e não garante inventário exaustivo.')) return;
    if (chosen === 'custom' && !roots.length) { status('Adicione uma pasta personalizada antes de usar a varredura personalizada.', true); return; }
    busy(true); status(`Varredura ${MODES[chosen].toLocaleLowerCase('pt-BR')} em andamento…`);
    for (const id of ['liveDirs', 'liveFiles', 'liveCached', 'liveItems']) $(id).textContent = '0';
    $('liveCurrent').textContent = ''; renderRows();
    try {
      const r = await call('discoveryGlobalScan', { mode: chosen, tools: TOOLS.map(t => t[0]), scopes: ['global', 'project'] });
      if (revision !== projectRevision) status('Projetos autorizados mudaram durante a varredura. Varra de novo.');
      else {
        sessionHistory = [{ at: r.scannedAt || new Date().toISOString(), mode: chosen, cancelled: !!r.cancelled, partial: !!r.partial, files: r.stats?.files || 0, cached: r.stats?.cached || 0, items: (r.items || []).filter(i => i.type !== 'tool').length, skipped: r.skipped?.length || 0 }, ...sessionHistory].slice(0, 20);
        if (r.cancelled) status('Varredura cancelada. O inventário anterior foi mantido; o resultado parcial foi descartado.');
        else {
          result = r; shown = PAGE;
          const before = new Set((previous?.items || []).map(i => i.id));
          newItems = previous ? inventory().filter(i => !before.has(i.id)) : [];
          status(`Varredura ${r.partial ? 'parcial' : 'concluída'} às ${new Date(r.scannedAt).toLocaleTimeString('pt-BR')}: ${plural(r.stats.files, 'arquivo lido', 'arquivos lidos')}, ${r.stats.cached} do cache${r.partial ? `, ${r.skipped.length} caminhos ignorados` : ''}.`);
        }
      }
    } catch (e) { status(`A varredura falhou: ${e.message} Tente de novo; se persistir, remova projetos muito grandes.`, true); }
    finally { busy(false); render(); }
  }
  window.maestroScan = scan;

  async function load() {
    const config = await call('config'); projects = config.discoveryProjects || []; roots = config.discoveryRoots || [];
    installs = await call('installHistory').catch(() => []);
    const persisted = await call('discoveryInventoryLoad').catch(() => null);
    if (persisted && !scanning) {
      result = persisted;
      shown = PAGE;
      indexShared();
    }
    const history = await call('discoveryHistoryLoad').catch(() => []);
    sessionHistory = history.slice(0, 20).map(entry => ({ at: entry.at, mode: entry.mode, cancelled: entry.cancelled, partial: entry.partial, files: entry.files, cached: entry.cached, items: entry.items, skipped: entry.skipped }));
    const auto = await call('discoveryAutoScanState').catch(() => ({ enabled: false }));
    $('discAutoScanEnabled').checked = !!auto.enabled;
    renderRoots(); renderMonitor(await call('discoveryMonitorState')); render();
  }

  for (const [id, , label] of TYPES) option($('discType'), id, label);
  for (const [id, name] of TOOLS) { option($('discTool'), id, name); option($('discOrigin'), id, name); }
  option($('discOrigin'), 'unknown', 'Não identificada');
  for (const [id, label] of Object.entries(STATUS)) option($('discStatusFilter'), id, label);
  for (const m of Object.keys(MODES)) $(`discMode-${m}`).onchange = () => { mode = m; };
  $('discScan').onclick = () => scan();
  $('discCancel').onclick = () => action(async () => { if (await call('discoveryCancel')) status('Cancelando…'); });
  $('discAddProject').onclick = () => action(async () => { const before = projects.length; projects = await call('discoveryProjectAdd'); if (projects.length > before) { projectRevision++; status('Projeto autorizado. Varra de novo para incluí-lo.'); } renderProjects(); });
  $('discAddRoot').onclick = () => action(async () => { roots = await call('discoveryRootAdd'); renderRoots(); });
  $('discMonitorEnabled').onchange = () => action(async () => { try { renderMonitor(await call('discoveryMonitorSet', $('discMonitorEnabled').checked)); } catch (e) { renderMonitor(await call('discoveryMonitorState')); throw e; } });
  $('discAutoScanEnabled').onchange = () => action(async () => {
    const state = await call('discoveryAutoScanSet', $('discAutoScanEnabled').checked);
    $('discAutoScanEnabled').checked = !!state.enabled;
  });
  $('discMore').onclick = () => { shown += PAGE; renderRows(); };
  $('discDensity').onchange = () => $('discTable').classList.toggle('detailed', $('discDensity').checked);
  window.maestro.onDiscoveryMonitor(renderMonitor);
  window.maestro.onDiscoveryProgress?.(p => {
    if (!scanning) return;
    for (const [id, v] of [['liveDirs', p.directories], ['liveFiles', p.files], ['liveCached', p.cached], ['liveItems', p.items]]) $(id).textContent = Number(v || 0).toLocaleString('pt-BR');
    $('liveCurrent').textContent = p.current || '';
    status(`Varrendo: ${p.directories} pastas, ${p.files} arquivos lidos, ${p.cached} em cache, ${p.items} itens.`);
  });
  const refilter = () => { shown = PAGE; renderRows(); };
  $('discSearch').oninput = refilter;
  for (const id of ['discType', 'discScope', 'discProject', 'discCategory', 'discOrigin', 'discStatusFilter']) $(id).onchange = refilter;
  $('discTool').onchange = () => { toolFilter = $('discTool').value; shown = PAGE; renderTools(); renderRows(); };
  for (const view of ['overview', 'library', 'discovery']) document.querySelector(`nav button[data-view="${view}"]`).addEventListener('click', () => action(load));
  action(load);
})();
