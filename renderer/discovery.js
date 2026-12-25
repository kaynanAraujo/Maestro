// Visão geral, biblioteca unificada e central de descoberta.
// Todo metadado vem de arquivos de terceiros: é renderizado com textContent (via node), nunca como HTML.
(() => {
  const TOOLS = [['claude-code', 'Claude Code', 'claude'], ['codex', 'Codex', 'codex'], ['vscode', 'Copilot / VS Code', 'copilot'], ['cursor', 'Cursor', 'cursor'], ['gemini-cli', 'Gemini CLI', 'gemini'], ['opencode', 'OpenCode', 'opencode']];
  const TYPES = [['skill', 'Skills', 'Skill'], ['agent', 'Agentes e subagentes', 'Agente'], ['mcp', 'MCPs', 'MCP'], ['plugin', 'Plugins', 'Plugin'], ['command', 'Comandos', 'Comando'], ['config', 'Configurações', 'Configuração']];
  const MODES = { fast: 'Rápida', incremental: 'Incremental', custom: 'Personalizada', complete: 'Completa' };
  const COMPAT = { proven: 'Comprovada', probable: 'Provável', unknown: 'Desconhecida' };
  const STATUS = { installed: 'Instalado', active: 'Ativo', stored: 'Armazenado', duplicate: 'Duplicata', incompatible: 'Incompatível' };
  const STATES = { installed: 'Instalado', active: 'Ativo', found: 'Descoberto', stored: 'Armazenado', duplicate: 'Duplicata', incompatible: 'Incompatível', missing: 'Ausente' };
  const CONFIDENCE = { high: 'Alta', medium: 'Média', low: 'Baixa' };
  const SOURCE = { metadata: 'metadados do arquivo', inferred: 'inferida pelo tipo e nome', manual: 'correção manual' };
  const REASONS = { link: 'Link ou junction', hardlink: 'Hardlink', 'too-large': 'Arquivo acima do limite', 'too-many-entries': 'Pasta com itens demais', 'directory-limit': 'Limite de pastas', 'depth-limit': 'Limite de profundidade', policy: 'Sistema, dependências, build ou cache', 'item-limit': 'Limite de recursos', 'revoked-project': 'Projeto revogado', 'invalid-json': 'JSON inválido', missing: 'Pasta não encontrada', 'unsafe-project': 'Pasta de projeto recusada', changed: 'Arquivo mudou na leitura', 'not-file': 'Não é arquivo', 'not-directory': 'Não é pasta', 'network-drive': 'Unidade de rede', 'unknown-drive': 'Tipo de unidade desconhecido', limit: 'Limite de leitura', EPERM: 'Sem permissão', EACCES: 'Sem permissão', EBUSY: 'Arquivo em uso' };
  // Grupos do relatório. Motivo fora das listas é falha real.
  const GROUPS = [['intentional', 'Exclusões intencionais', ['policy', 'network-drive', 'unknown-drive', 'revoked-project']], ['denied', 'Sem permissão', ['EACCES', 'EPERM']], ['links', 'Links', ['link', 'hardlink', 'unsafe-project', 'not-file', 'not-directory']], ['limits', 'Limites', ['limit', 'item-limit', 'too-large', 'too-many-entries', 'directory-limit', 'depth-limit']], ['errors', 'Erros', []]];
  const PAGE = 60; // shortcut: paginação + content-visibility em vez de virtualização; o DOM só recebe o que foi pedido.
  const REPORT_PAGE = 50;
  const toolName = id => TOOLS.find(t => t[0] === id)?.[1] || (id === 'unknown' ? 'Origem não identificada' : id);
  const toolIdent = id => TOOLS.find(t => t[0] === id)?.[2] || 'other';
  const typeName = id => TYPES.find(t => t[0] === id)?.[2] || id;
  const groupOf = reason => GROUPS.find(g => g[2].includes(reason))?.[0] || 'errors';
  const base = p => String(p).split(/[\\/]/).filter(Boolean).pop() || String(p);
  const num = n => Number(n || 0).toLocaleString('pt-BR');
  const plural = (n, one, many) => `${num(n)} ${n === 1 ? one : many}`;
  const when = iso => iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—';
  const duration = ms => { const s = Math.round(ms / 1000); return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`; };
  const lower = text => String(text).toLocaleLowerCase('pt-BR');

  let result = null, projects = [], roots = [], skillsPath = '', scanning = false, toolFilter = '', projectRevision = 0, mode = 'fast', shown = PAGE, completeResumable = false, activeMode = null;
  let merged = null, sharedKeys = new Set(), sessionHistory = [], newItems = [], monitorState = null, scanStarted = 0, scanClock = null, reportShown = REPORT_PAGE, lastSample = null, driveList = [];

  // Une o inventário global às skills que o Maestro gerencia na pasta do Claude Code.
  function merge() {
    const items = (result?.items || []).filter(i => i.type !== 'tool');
    const skills = typeof window.maestroSkills === 'function' ? window.maestroSkills().filter(s => !s.ignored) : [];
    if (!skills.length) return items;
    const root = lower(skillsPath).replace(/[\\/]+$/, ''), byPath = new Map();
    for (const i of items) if (i.path) byPath.set(lower(i.path).replace(/\//g, '\\'), i);
    const out = new Map(items.map(i => [i.id, i]));
    for (const s of skills) {
      const found = root ? byPath.get(`${root}\\${lower(s.name)}\\skill.md`) : null;
      const note = { purpose: s.note?.paraQueServe || s.description || '', whenToUse: s.note?.quandoUsar || '', category: s.note?.categoria || 'Outros' };
      if (found) out.set(found.id, { ...found, managed: s, description: { ...found.description, ...note } });
      else out.set(`managed:${s.name}`, { id: `managed:${s.name}`, tool: 'claude-code', type: 'skill', scope: 'global', project: null, name: s.name, path: root ? `${skillsPath}\\${s.name}` : '', sha256: null, size: null, version: null, origin: 'claude-code', compatibility: 'proven', confidence: 'high', status: 'installed', installation: 'deteccao-no-disco', managed: s, description: { ...note, original: s.description || null, source: 'metadata' } });
    }
    return [...out.values()];
  }
  const inventory = () => (merged ||= merge());
  // Contagens e listagem padrão: só o que existe no disco e não é arquivo de configuração.
  const present = () => inventory().filter(i => i.type !== 'config' && !i.managed?.missing);
  // Cópia idêntica não vira outro recurso quando o original está na mesma lista.
  const collapse = list => { const ids = new Set(list.map(i => i.id)); return list.filter(i => !i.duplicateOf || !ids.has(i.duplicateOf)); };
  const counted = () => collapse(present());
  let copies = new Map();
  // Compartilhado exige tipo, nome e hash idênticos em ferramentas distintas.
  const key = i => `${i.type}:${lower(i.name)}:${i.sha256 || i.id}`;
  const isShared = i => sharedKeys.has(key(i));
  const ident = i => isShared(i) ? 'shared' : toolIdent(i.tool);
  function indexShared() {
    copies = new Map();
    for (const i of inventory()) if (i.duplicateOf) copies.set(i.duplicateOf, (copies.get(i.duplicateOf) || 0) + 1);
    const tools = new Map();
    for (const i of inventory()) { const k = key(i); if (!tools.has(k)) tools.set(k, new Set()); tools.get(k).add(i.tool); }
    sharedKeys = new Set([...tools].filter(([, set]) => set.size > 1).map(([k]) => k));
  }
  // "Instalado" só para caminhos declarados pela ferramenta; achado na caminhada pelo disco é "Descoberto".
  function stateOf(i) {
    if (i.managed?.missing) return 'missing';
    if (i.duplicateOf) return 'duplicate';
    if (i.status === 'active' || i.status === 'incompatible') return i.status;
    if (i.installation === 'registro') return 'installed';
    if (['cache', 'backup', 'catalogo', 'temporario', 'lixeira'].includes(i.installation)) return 'stored';
    return i.tool === 'unknown' || i.tree ? 'found' : 'installed';
  }
  const tone = value => $('scanPanel').setAttribute('data-tone', value);
  const status = (text, error = false) => { const box = $('discStatus'); box.textContent = text; box.classList.toggle('error', error); $('libScanText').textContent = text; if (error) tone('red'); };
  function option(select, value, text) { const o = node('option', text); o.value = value; select.append(o); }
  const activate = (el, fn) => { el.onclick = fn; el.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(); } }; };
  function clickable(el, label) { el.tabIndex = 0; el.setAttribute('role', 'button'); if (label) el.setAttribute('aria-label', label); return el; }

  function renderMonitor(state) {
    monitorState = state;
    $('discMonitorEnabled').checked = state.enabled;
    const labels = { off: 'Desativado', scanning: 'Verificando fontes…', ready: `Ativo · ${state.watchers} pastas observadas`, incomplete: 'Varredura incompleta; baseline preservada.' };
    $('discMonitorStatus').textContent = labels[state.status] || 'Indisponível';
    const history = $('discMonitorHistory'); history.replaceChildren();
    $('discMonitorTitle').textContent = `Histórico de mudanças (${state.history.length})`;
    for (const change of state.history.slice(0, 50)) {
      const verb = { added: 'Adicionado', modified: 'Modificado', removed: 'Removido' }[change.type] || 'Mudança';
      const li = node('li'); li.append(node('strong', `${verb}: ${change.item.name}`), node('span', `${toolName(change.item.tool)} · ${change.item.path} · ${when(change.at)}`, 'disc-path'));
      history.append(li);
    }
    if (!state.history.length) history.append(node('li', 'Nenhuma mudança registrada.', 'disc-muted'));
    renderOverview();
  }

  function renderTools() {
    const box = $('discTools'); box.replaceChildren();
    const all = present();
    for (const [id, name, identity] of [['', 'Todas', 'maestro'], ...TOOLS]) {
      const count = collapse(id ? all.filter(i => i.tool === id) : all).length;
      if (id && !count && toolFilter !== id) continue;
      const b = node('button', undefined, 'tool-chip'); b.type = 'button'; b.setAttribute('aria-pressed', String(toolFilter === id)); b.setAttribute('data-ident', identity);
      b.append(node('span', name), node('small', num(count)));
      b.onclick = () => { toolFilter = toolFilter === id ? '' : id; shown = PAGE; renderTools(); renderCards(true); };
      box.append(b);
    }
  }
  function renderProjects() {
    const list = $('discProjects'); list.replaceChildren();
    for (const dir of projects) {
      const li = node('li'), info = node('div'); info.append(node('strong', base(dir)), node('small', dir));
      const rm = node('button', 'Remover'); rm.setAttribute('aria-label', `Remover autorização de ${dir}`);
      rm.onclick = () => action(async () => { if (!confirm(`Remover a autorização de ${dir}?`)) return; projects = await call('discoveryProjectRemove', dir); projectRevision++; result = null; newItems = []; if (!$('detail').classList.contains('hidden')) closeDetails(); render(); status('Autorização removida. Varra de novo para atualizar o inventário.'); });
      li.append(info, rm); list.append(li);
    }
    if (!projects.length) list.append(node('li', 'Nenhum projeto autorizado.', 'disc-muted'));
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
    if (!roots.length) list.append(node('li', 'Nenhuma pasta personalizada.', 'disc-muted'));
  }
  function renderCategories() {
    const sel = $('discCategory'), keep = sel.value; sel.replaceChildren(); option(sel, '', 'Categoria');
    for (const c of [...new Set(inventory().map(i => i.description?.category).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'pt-BR'))) option(sel, c, c);
    sel.value = [...sel.options].some(o => o.value === keep) ? keep : '';
  }
  // Texto de busca e chave de ordenação são montados uma vez por item; render() descarta quando os dados mudam.
  let searchText = new WeakMap();
  const collate = new Intl.Collator('pt-BR').compare;
  function filtered() {
    const words = lower($('discSearch').value).split(/\s+/).filter(Boolean), type = $('discType').value, scope = $('discScope').value, project = $('discProject').value;
    const category = $('discCategory').value, origin = $('discOrigin').value, state = $('discStatusFilter').value, skillMode = $('discSkillMode').value;
    // Todas as palavras precisam aparecer, em qualquer campo.
    const matches = i => { if (!words.length) return true; let text = searchText.get(i); if (text === undefined) searchText.set(i, text = lower([i.name, i.path, toolName(i.tool), typeName(i.type), i.description?.purpose, i.description?.original, i.description?.category, i.description?.whenToUse].filter(Boolean).join(' '))); return words.every(w => text.includes(w)); };
    const items = inventory().filter(i => (!toolFilter || i.tool === toolFilter) && (type ? i.type === type : i.type !== 'config') && (state === 'missing' || !i.managed?.missing) && (!scope || i.scope === scope) && (!project || i.project === project) && (!$('discSharedOnly').checked || isShared(i))
      && (!category || i.description?.category === category) && (!origin || (i.origin || i.tool) === origin) && (!state || stateOf(i) === state) && (!skillMode || i.managed?.mode === skillMode) && matches(i));
    const visible = state === 'duplicate' ? items : collapse(items);
    const sort = $('discSort').value;
    const byName = (a, b) => collate(a.name, b.name);
    // Sem ordenação escolhida e com busca, quem casa no nome vem primeiro.
    const inName = new Set(words.length ? visible.filter(i => { const name = lower(i.name); return words.every(w => name.includes(w)); }) : []);
    const rank = i => inName.has(i) ? 0 : 1;
    visible.sort((a, b) => sort === 'modified' ? (b.modifiedAt || '').localeCompare(a.modifiedAt || '') || byName(a, b)
      : sort === 'tool' ? toolName(a.tool).localeCompare(toolName(b.tool), 'pt-BR') || byName(a, b)
        : sort === 'name-desc' ? byName(b, a) : rank(a) - rank(b) || byName(a, b));
    return visible;
  }
  function card(i) {
    const state = stateOf(i), el = clickable(node('article', undefined, 'res'), `${i.name}, ${typeName(i.type)} de ${toolName(i.tool)}, ${STATES[state]}. Abrir detalhes`);
    el.setAttribute('data-ident', toolIdent(i.tool)); el.setAttribute('data-type', i.type);
    const head = node('div', undefined, 'res-head'), title = node('div', undefined, 'res-title');
    const category = i.description?.category;
    // Inventários antigos gravavam o próprio tipo como categoria.
    title.append(node('h3', i.name), node('p', [toolName(i.tool), typeName(i.type), ['Outros', 'Integração MCP', typeName(i.type)].includes(category) ? '' : category].filter(Boolean).join(' · '), 'res-meta'));
    head.append(node('span', '', 'res-icon'), title);
    const foot = node('div', undefined, 'res-foot'), chip = node('span', STATES[state], 'res-state'); chip.setAttribute('data-state', state); foot.append(chip);
    if (isShared(i)) foot.append(node('span', 'Compartilhado', 'res-flag'));
    if (copies.get(i.id)) foot.append(node('span', `+${plural(copies.get(i.id), 'cópia', 'cópias')}`, 'res-flag'));
    if (i.managed?.isNew) foot.append(node('span', 'Nova', 'res-flag'));
    if (i.managed?.mode && i.managed.mode !== 'Automática') foot.append(node('span', i.managed.mode, 'res-flag'));
    // Só o que executa código ganha o indicador; repetir em todo card seria ruído.
    if (i.type === 'mcp' || i.type === 'plugin') { const shield = node('span', 'Não avaliado', 'res-shield'); shield.title = 'Segurança não avaliada pelo Maestro Shield'; foot.append(shield); }
    el.append(head, node('p', i.description?.purpose || 'Sem descrição.', 'res-desc'), foot);
    activate(el, () => details(i, el));
    return el;
  }
  function renderCards(animate = false) {
    const grid = $('discRows'), items = filtered(), empty = $('discEmpty'); grid.replaceChildren();
    grid.classList.toggle('enter', animate);
    for (const i of items.slice(0, shown)) grid.append(card(i));
    const rest = items.length - Math.min(items.length, shown), more = $('discMore');
    more.classList.toggle('hidden', rest <= 0); more.textContent = `Mostrar mais ${Math.min(rest, PAGE)} de ${num(rest)}`;
    const all = counted(), states = all.map(stateOf), count = s => states.filter(x => x === s).length, duplicates = present().filter(i => i.duplicateOf).length;
    $('discShown').textContent = all.length ? `${plural(items.length, 'recurso', 'recursos')} · ${plural(count('installed') + count('active'), 'instalado', 'instalados')}, ${plural(count('found'), 'descoberto', 'descobertos')}, ${plural(count('stored'), 'armazenado', 'armazenados')}, ${plural(duplicates, 'cópia idêntica recolhida', 'cópias idênticas recolhidas')}` : '';
    empty.textContent = items.length ? '' : scanning ? 'Varredura em andamento…' : !all.length ? (result ? 'Nenhum componente encontrado. Autorize um projeto ou escaneie o computador.' : 'Nada varrido ainda. Use "Escanear todo o computador".') : 'Nenhum recurso corresponde aos filtros.';
  }
  const skippedEntries = () => result?.skipped || [];
  function skippedTotals() {
    const totals = {};
    for (const s of skippedEntries()) totals[s.reason] = (totals[s.reason] || 0) + 1;
    for (const [reason, n] of Object.entries(result?.omitted || {})) totals[reason] = (totals[reason] || 0) + n;
    return totals;
  }
  const missedCount = () => Object.entries(skippedTotals()).filter(([r]) => groupOf(r) !== 'intentional').reduce((sum, [, n]) => sum + n, 0);
  // Cobertura incompleta: qualquer omissão não intencional ou fila por terminar.
  const incomplete = () => !!result?.resumable || missedCount() > 0;
  function renderPartial() {
    const text = result && incomplete() ? `Cobertura parcial: ${result.resumable ? 'há lotes pendentes' : plural(missedCount(), 'caminho não lido', 'caminhos não lidos')}. Relatório na Descoberta.` : '';
    for (const id of ['discPartial', 'libPartial', 'ovPartial']) { $(id).textContent = text; $(id).classList.toggle('hidden', !text); }
  }
  function renderSkipped() {
    const box = $('discSkippedBox'), list = $('discSkipped'), totals = skippedTotals(), total = Object.values(totals).reduce((a, b) => a + b, 0);
    list.replaceChildren(); box.classList.toggle('hidden', !total);
    $('discSkippedTitle').textContent = `Relatório de omissões (${num(total)})`;
    const summary = $('skipSummary'); summary.replaceChildren();
    for (const [id, label] of GROUPS) {
      const n = Object.entries(totals).filter(([r]) => groupOf(r) === id).reduce((sum, [, v]) => sum + v, 0);
      if (!n) continue;
      const li = node('li', `${label}: ${num(n)}`); li.setAttribute('data-group', id); summary.append(li);
    }
    const duplicates = inventory().filter(i => i.duplicateOf).length;
    if (duplicates) { const li = node('li', `Duplicatas (mantidas): ${num(duplicates)}`); li.setAttribute('data-group', 'intentional'); summary.append(li); }
    const q = lower($('skipSearch').value.trim()), group = $('skipGroup').value;
    const found = skippedEntries().filter(s => (!group || groupOf(s.reason) === group) && (!q || lower(`${s.path} ${REASONS[s.reason] || s.reason}`).includes(q)));
    for (const s of found.slice(0, reportShown)) { const li = node('li'); li.setAttribute('data-group', groupOf(s.reason)); li.append(node('span', REASONS[s.reason] || `Erro (${s.reason})`, 'disc-reason'), node('span', s.path, 'disc-path')); list.append(li); }
    const rest = found.length - Math.min(found.length, reportShown);
    $('skipMore').classList.toggle('hidden', rest <= 0); $('skipMore').textContent = `Mostrar mais (${num(rest)})`;
  }
  function renderSession() {
    const list = $('discHistory'), done = sessionHistory.filter(h => !h.cancelled).length; list.replaceChildren();
    for (const h of sessionHistory.slice(0, 8)) {
      const li = node('li'); li.setAttribute('data-state', h.cancelled ? 'cancelled' : h.partial ? 'partial' : 'complete');
      li.append(node('strong', `${MODES[h.mode] || 'Varredura'}, ${h.cancelled ? 'cancelada' : h.paused ? 'pausada' : h.partial ? 'parcial' : 'concluída'}`), node('span', `${when(h.at)}${h.automatic ? ' · automática' : ''}${h.cancelled ? ' · inventário anterior mantido' : ` · ${plural(h.items, 'item', 'itens')}, ${plural(h.files, 'arquivo lido', 'arquivos lidos')}${h.durationMs ? `, ${duration(h.durationMs)}` : ''}`}`, 'disc-muted'));
      list.append(li);
    }
    if (!sessionHistory.length) list.append(node('li', 'Nenhuma varredura registrada.', 'disc-muted'));
    const fresh = $('discNew'); fresh.replaceChildren();
    $('discNewTitle').textContent = done > 1 ? `Novos desde a anterior (${newItems.length})` : 'Novos recursos';
    for (const i of newItems.slice(0, 20)) {
      const li = clickable(node('li')); li.setAttribute('data-ident', toolIdent(i.tool)); li.append(node('strong', i.name), node('span', `${typeName(i.type)} · ${toolName(i.tool)}`, 'disc-muted'));
      activate(li, () => details(i, li)); fresh.append(li);
    }
    if (!newItems.length) fresh.append(node('li', done > 1 ? 'Nada novo.' : 'Aparecem a partir da segunda varredura.', 'disc-muted'));
  }

  function renderOverview() {
    const all = counted(), have = !!result || all.length > 0;
    const count = fn => all.filter(fn).length;
    const numbers = [['ovTotal', all.length], ['ovSkills', count(i => i.type === 'skill')], ['ovAgents', count(i => i.type === 'agent')], ['ovMcps', count(i => i.type === 'mcp')], ['ovPlugins', count(i => i.type === 'plugin')], ['ovInstalled', count(i => ['installed', 'active'].includes(stateOf(i)))], ['ovShared', count(isShared)], ['ovTools', new Set(all.map(i => i.tool).filter(t => t && t !== 'unknown')).size]];
    for (const [id, n] of numbers) $(id).textContent = have ? num(n) : '—';
    const bar = $('ovBar'), legend = $('ovLegend'); bar.replaceChildren(); legend.replaceChildren();
    for (const [identity, label] of [...TOOLS.map(t => [t[2], t[1]]), ['shared', 'Compartilhados'], ['other', 'Não identificada']]) {
      const n = count(i => ident(i) === identity); if (!n) continue;
      const seg = node('span', undefined, 'ov-seg'); seg.setAttribute('data-ident', identity); seg.style.flexGrow = String(n); bar.append(seg);
      const li = node('li'); li.setAttribute('data-ident', identity); li.append(node('span', label), node('strong', num(n))); legend.append(li);
    }
    bar.classList.toggle('empty', !all.length);
    const last = sessionHistory.find(h => !h.cancelled);
    $('ovScanState').textContent = scanning ? 'Varredura em andamento…' : last ? `${MODES[last.mode]} ${last.partial ? 'parcial' : 'concluída'} em ${when(last.at)}` : 'Nenhuma varredura registrada';
    $('ovScanDetail').textContent = last ? `${plural(last.files, 'arquivo lido', 'arquivos lidos')}, ${num(last.cached)} do cache` : '';
    $('ovMonitor').textContent = monitorState ? `Monitoramento local ${monitorState.enabled ? 'ativo' : 'desativado'}` : '';
    const alerts = $('ovAlerts'); alerts.replaceChildren();
    const add = (level, text) => { const li = node('li', text); li.setAttribute('data-level', level); alerts.append(li); };
    const skills = typeof window.maestroSkills === 'function' ? window.maestroSkills() : [];
    for (const s of skills.filter(s => s.ignored || s.error)) add('high', s.error || `${s.name}: skill com erro de leitura.`);
    const dup = present().filter(i => i.duplicateOf).length, incompatible = count(i => i.status === 'incompatible'), missing = inventory().filter(i => i.managed?.missing).length;
    if (result && incomplete()) add('medium', 'Última varredura com cobertura parcial.');
    if (incompatible) add('medium', plural(incompatible, 'recurso incompatível', 'recursos incompatíveis'));
    if (missing) add('medium', plural(missing, 'skill ausente do disco', 'skills ausentes do disco'));
    if (dup) add('low', plural(dup, 'cópia duplicada', 'cópias duplicadas'));
    add('info', 'Instalação de Skills bloqueada até haver scanner aprovado.');
    const recent = $('ovRecent'); recent.replaceChildren();
    const candidates = (newItems.length ? newItems : all.filter(i => i.modifiedAt).sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt))).slice(0, 5);
    $('ovRecentTitle').textContent = newItems.length ? 'Últimas descobertas' : 'Atualizados recentemente';
    for (const i of candidates) { const li = clickable(node('li')); li.setAttribute('data-ident', toolIdent(i.tool)); li.append(node('strong', i.name), node('span', `${typeName(i.type)} · ${toolName(i.tool)}`, 'disc-muted')); activate(li, () => details(i, li)); recent.append(li); }
    if (!candidates.length) recent.append(node('li', 'Nada ainda.', 'disc-muted'));
  }
  window.renderOverview = () => { merged = null; renderOverview(); };

  function render() { merged = null; searchText = new WeakMap(); indexShared(); renderTools(); renderProjects(); renderCategories(); renderCards(); renderPartial(); renderSkipped(); renderSession(); renderOverview(); }
  window.renderLibrary = render;

  function details(i, trigger) {
    const body = $('detailBody'), all = inventory(); body.replaceChildren();
    $('detail').setAttribute('data-ident', toolIdent(i.tool));
    const head = node('div', undefined, 'detail-head'), state = stateOf(i), chip = node('span', STATES[state], 'res-state'); chip.setAttribute('data-state', state);
    head.append(node('span', `${typeName(i.type)} · ${toolName(i.tool)}`, 'res-meta'), chip);
    if (isShared(i)) head.append(node('span', 'Compartilhado', 'res-flag'));
    const d = i.description;
    body.append(head, node('h1', i.name));
    if (d) {
      body.append(node('p', d.original || d.purpose || '—', 'detail-lede'));
      if (d.original && d.purpose && !d.original.startsWith(d.purpose)) body.append(node('h2', 'Finalidade'), node('p', d.purpose));
      body.append(node('h2', 'Quando utilizar'), node('p', d.whenToUse || '—'));
    }
    const dl = node('dl', undefined, 'disc-facts');
    const installation = { 'deteccao-no-disco': 'Detectado no disco', indeterminada: 'Indeterminada', backup: 'Backup', cache: 'Cache', registro: 'Instalado, segundo o registro do Claude Code', catalogo: 'Catálogo de marketplace (disponível, não instalado)', temporario: 'Pasta temporária', lixeira: 'Lixeira' }[i.installation] || 'Indeterminada';
    const facts = [['Localização', i.path], ['Escopo', i.scope === 'global' ? 'Global (pasta do usuário)' : `Projeto: ${i.project}`], ['Versão', i.version || 'Não declarada']];
    if (d) facts.push(['Compatibilidade', `${COMPAT[i.compatibility] || '—'}. Indica formato reconhecido, não instalação efetiva.`], ['Instalação', installation], ['Confiança', CONFIDENCE[i.confidence] || '—'], ['Categoria', d.category || '—'], ['Segurança', 'Não avaliada pelo Maestro Shield. Encontrado não significa aprovado.']);
    for (const [k, v] of facts) dl.append(node('dt', k), node('dd', v || '—'));
    body.append(dl);
    const copy = node('div', undefined, 'detail-actions');
    for (const [label, value] of [['Copiar nome', i.name], ['Copiar caminho', i.path], ['Copiar SHA-256', i.sha256]]) if (value) {
      const button = node('button', label);
      button.onclick = () => action(async () => { await window.maestro.copyText(value); showToast(`${label.replace('Copiar', '').trim()} copiado.`); });
      copy.append(button);
    }
    body.append(copy);
    // Controles do Claude Code só para skills que o Maestro de fato gerencia.
    if (i.managed && window.managedPanel) { const box = node('section', undefined, 'detail-managed'); body.append(box); action(async () => box.append(await window.managedPanel(i.managed))); }
    const tech = node('details', undefined, 'disc-original'); tech.append(node('summary', 'Detalhes técnicos'), node('p', `Origem: ${toolName(i.origin || i.tool)} · Descrição: ${SOURCE[d?.source] || '—'} · Idioma: ${d?.language || 'não declarado'}`), node('p', `Modificado: ${when(i.modifiedAt)} · Tamanho: ${i.size == null ? '—' : `${num(i.size)} bytes`}`), node('p', `SHA-256: ${i.sha256 || '—'}`, 'disc-path'));
    body.append(tech);
    if (d && !String(i.id).startsWith('managed:')) {
      const edit = node('button', 'Corrigir classificação');
      edit.onclick = () => {
        const form = node('div', undefined, 'disc-form');
        const fields = [
          ['type', 'Tipo', TYPES.filter(x => x[0] !== 'config').map(x => [x[0], x[2]])],
          ['origin', 'Origem', [...TOOLS.map(t => [t[0], t[1]]), ['unknown', 'Não identificada']]],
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
          const original = (result?.items || []).find(x => x.id === i.id) || i;
          Object.assign(original, correction, { manual: true, description: { ...original.description, purpose: correction.purpose, whenToUse: correction.whenToUse, category: correction.category, source: 'manual' } });
          render(); details(original, trigger); showToast('Correção salva.');
        });
        form.append(save); edit.replaceWith(form); controls.type.focus?.();
      };
      body.append(edit);
    }
    const twins = [all.find(x => x.id === i.duplicateOf), ...all.filter(x => x.duplicateOf && x.duplicateOf === (i.duplicateOf || i.id) && x.id !== i.id)].filter(x => x && x.id !== i.id);
    if (twins.length) { const ul = node('ul', undefined, 'disc-twins'); for (const t of twins.slice(0, 20)) { const li = node('li'); li.append(node('strong', `${toolName(t.tool)} · ${t.scope === 'global' ? 'Global' : base(t.project)}`), node('span', t.path, 'disc-path')); ul.append(li); } body.append(node('h2', 'Cópias idênticas'), ul); }
    if (i.type === 'mcp' || i.type === 'plugin') body.append(node('p', 'Comandos, argumentos e variáveis de ambiente não são exibidos.', 'disc-muted'));
    showDetails(trigger);
  }
  window.openResource = name => { const i = inventory().find(x => x.managed?.name === name); if (i) details(i, document.activeElement); else if (!$('detail').classList.contains('hidden')) closeDetails(); };

  function drives(current) {
    const box = $('liveDrives'); box.replaceChildren();
    for (const drive of driveList) { const li = node('li', drive); if (current && lower(current).startsWith(lower(drive))) li.setAttribute('aria-current', 'true'); box.append(li); }
  }
  function progress(p) {
    if (!scanning) return;
    if (p.snapshot) {
      // A biblioteca cresce a cada lote sem perder o que já era conhecido nem duplicar por id.
      const ids = new Set(p.snapshot.map(i => i.id));
      result = { ...result, items: [...p.snapshot, ...(result?.items || []).filter(i => !ids.has(i.id))] };
      $('liveBatch').textContent = num(p.batch + 1);
      render();
      return;
    }
    for (const [id, v] of [['liveDirs', p.directories], ['liveFiles', p.files], ['liveItems', p.items]]) $(id).textContent = num(v);
    if (p.drives) driveList = p.drives;
    drives(p.current);
    if (p.current) $('liveCurrent').textContent = p.current;
    if (p.queued) {
      const pending = Math.max(0, p.queued - p.visited), percent = Math.min(100, Math.floor(p.visited / p.queued * 100));
      $('livePending').textContent = num(pending);
      $('livePercent').textContent = `≈ ${percent}% da fila conhecida`;
      $('discProgress').setAttribute('aria-valuenow', String(percent));
      $('liveBar').style.transform = `scaleX(${percent / 100})`;
      // Só estima quando a fila praticamente parou de crescer; antes disso seria chute.
      const stable = lastSample && p.queued - lastSample.queued < p.queued * 0.02 && percent >= 50;
      $('liveEta').textContent = stable ? `≈ ${duration((Date.now() - scanStarted) / Math.max(1, p.visited) * pending)}` : '—';
      lastSample = p;
    }
    status(`Varrendo: ${num(p.directories)} pastas, ${num(p.files)} arquivos lidos, ${num(p.items)} itens.`);
  }

  function busy(on) {
    scanning = on;
    for (const id of ['discScan', 'discScanAll', 'libScanAll', 'ovScan']) $(id).disabled = on;
    $('discCancel').classList.toggle('hidden', !on);
    $('libScan').classList.toggle('hidden', !on);
    $('discPause').classList.toggle('hidden', !on || activeMode !== 'complete');
    $('discResume').classList.toggle('hidden', on || !completeResumable);
    $('discDiscard').classList.toggle('hidden', on || !completeResumable);
    $('scanPanel').setAttribute('aria-busy', String(on));
    if (scanClock) clearInterval(scanClock);
    scanClock = null;
    if (on) {
      scanStarted = Date.now(); lastSample = null; driveList = [];
      $('scanPanel').classList.remove('hidden'); tone('blue');
      for (const id of ['liveDirs', 'liveFiles', 'liveItems', 'livePending']) $(id).textContent = '0';
      $('liveBatch').textContent = '1'; $('liveDuration').textContent = '0 s'; $('liveEta').textContent = '—'; $('livePercent').textContent = ''; $('liveCurrent').textContent = '';
      $('liveBar').style.transform = 'scaleX(0)'; drives();
      scanClock = typeof setInterval === 'function' ? setInterval(() => { $('liveDuration').textContent = duration(Date.now() - scanStarted); }, 1000) : null;
    }
    renderOverview();
  }
  async function scan(chosen = mode) {
    if (scanning) return;
    const resuming = chosen === 'resume';
    if (resuming) chosen = 'complete';
    const revision = projectRevision, previous = result;
    if (chosen === 'complete' && !resuming && completeResumable) { status('Há uma varredura completa pausada. Retome ou descarte antes de iniciar outra.', true); return; }
    if (chosen === 'custom' && !roots.length) { status('Adicione uma pasta personalizada antes.', true); return; }
    activeMode = chosen;
    busy(true); status(`Varredura ${lower(MODES[chosen])} em andamento…`);
    try {
      const r = resuming ? await call('discoveryCompleteResume') : await call('discoveryGlobalScan', { mode: chosen, tools: TOOLS.map(t => t[0]), scopes: ['global', 'project'] });
      if (!r) { status('Varredura completa não iniciada.'); tone('grey'); return; }
      if (chosen === 'complete') completeResumable = !!r.resumable;
      if (revision !== projectRevision) { status('Projetos autorizados mudaram durante a varredura. Varra de novo.'); tone('yellow'); return; }
      sessionHistory = [{ at: r.scannedAt || new Date().toISOString(), mode: chosen, cancelled: !!r.cancelled, paused: !!r.resumable, partial: !!r.partial, files: r.stats?.files || 0, cached: r.stats?.cached || 0, items: (r.items || []).filter(i => i.type !== 'tool').length, skipped: r.skipped?.length || 0, durationMs: r.stats?.elapsedMs || Date.now() - scanStarted }, ...sessionHistory].slice(0, 20);
      if (r.cancelled) { result = previous; status('Varredura cancelada. O inventário anterior foi mantido; o resultado parcial foi descartado.'); tone('grey'); return; }
      result = r; merged = null; shown = PAGE;
      const before = new Set((previous?.items || []).map(i => i.id));
      newItems = previous ? inventory().filter(i => !before.has(i.id) && !i.managed) : [];
      const short = incomplete();
      tone(short ? 'yellow' : 'green');
      if (r.stats?.directories) $('liveDirs').textContent = num(r.stats.directories);
      $('liveFiles').textContent = num(r.stats?.files); $('liveItems').textContent = num((r.items || []).filter(i => i.type !== 'tool').length);
      $('livePending').textContent = num(r.stats?.remainingDirectories); $('liveDuration').textContent = duration(r.stats?.elapsedMs || Date.now() - scanStarted); $('liveEta').textContent = '—';
      // Uma varredura cortada por limite ou permissão não pode parecer 100%.
      if (!short) { $('liveBar').style.transform = 'scaleX(1)'; $('discProgress').setAttribute('aria-valuenow', '100'); }
      if (!r.resumable) $('livePercent').textContent = short ? 'Encerrada com cobertura parcial' : 'Concluída no escopo autorizado';
      status(`Varredura ${r.resumable ? 'pausada, pronta para retomar' : short ? 'parcial' : 'concluída'} às ${new Date(r.scannedAt).toLocaleTimeString('pt-BR')}: ${plural(r.stats?.files || 0, 'arquivo lido', 'arquivos lidos')}, ${num(r.stats?.cached)} do cache.`);
    } catch (e) { result = previous; status(`A varredura falhou: ${e.message}`, true); }
    finally { busy(false); activeMode = null; render(); }
  }
  window.maestroScan = scan;

  async function load() {
    const config = await call('config'); projects = config.discoveryProjects || []; roots = config.discoveryRoots || []; skillsPath = config.skillsPath || '';
    const persisted = await call('discoveryInventoryLoad').catch(() => null);
    // Um resultado pausado em memória é mais novo que o inventário em disco.
    if (persisted && !scanning && !result?.resumable) { result = persisted; shown = PAGE; }
    const history = await call('discoveryHistoryLoad').catch(() => []);
    sessionHistory = history.slice(0, 20);
    const auto = await call('discoveryAutoScanState').catch(() => ({ enabled: false }));
    $('discAutoScanEnabled').checked = !!auto.enabled;
    const complete = await call('discoveryCompleteState').catch(() => ({ resumable: false }));
    completeResumable = !!complete.resumable;
    if (completeResumable && !scanning) status(`Varredura completa retomável: ${plural(complete.files, 'arquivo lido', 'arquivos lidos')}, ${plural(complete.directories, 'pasta visitada', 'pastas visitadas')}.`);
    $('discResume').classList.toggle('hidden', !completeResumable);
    $('discDiscard').classList.toggle('hidden', !completeResumable);
    if (complete.snapshot?.length && !scanning && !result?.resumable) {
      const ids = new Set(complete.snapshot.map(i => i.id));
      result = { skipped: [], ...result, resumable: true, items: [...complete.snapshot, ...(result?.items || []).filter(i => !ids.has(i.id))] };
    }
    renderRoots(); renderMonitor(await call('discoveryMonitorState')); render();
  }

  for (const [id, label] of TYPES) option($('discType'), id, label);
  for (const [id, name] of TOOLS) option($('discOrigin'), id, name);
  option($('discOrigin'), 'unknown', 'Não identificada');
  for (const [id, label] of Object.entries(STATES)) option($('discStatusFilter'), id, label);
  for (const [id, label] of GROUPS) option($('skipGroup'), id, label);
  for (const m of Object.keys(MODES)) $(`discMode-${m}`).onchange = () => { mode = m; };
  $('discScan').onclick = () => scan();
  $('discScanAll').onclick = () => scan('complete');
  $('libScanAll').onclick = () => scan('complete');
  $('discResume').onclick = () => scan('resume');
  $('discPause').onclick = () => action(async () => { if (await call('discoveryCompletePause')) status('Pausando após o arquivo atual…'); });
  $('discDiscard').onclick = () => action(async () => { if (!confirm('Descartar o progresso da varredura completa? O inventário anterior será mantido.')) return; await call('discoveryCompleteCancel'); completeResumable = false; newItems = []; result = await call('discoveryInventoryLoad').catch(() => null); busy(false); render(); status('Progresso descartado. O inventário anterior foi mantido.'); });
  $('discCancel').onclick = () => action(async () => { if (await call(activeMode === 'complete' ? 'discoveryCompleteCancel' : 'discoveryCancel')) status('Cancelando…'); });
  $('discAddProject').onclick = () => action(async () => { const before = projects.length; projects = await call('discoveryProjectAdd'); if (projects.length > before) { projectRevision++; status('Projeto autorizado. Varra de novo para incluí-lo.'); } renderProjects(); });
  $('discAddRoot').onclick = () => action(async () => { roots = await call('discoveryRootAdd'); renderRoots(); });
  $('discMonitorEnabled').onchange = () => action(async () => { try { renderMonitor(await call('discoveryMonitorSet', $('discMonitorEnabled').checked)); } catch (e) { renderMonitor(await call('discoveryMonitorState')); throw e; } });
  $('discAutoScanEnabled').onchange = () => action(async () => {
    const state = await call('discoveryAutoScanSet', $('discAutoScanEnabled').checked);
    $('discAutoScanEnabled').checked = !!state.enabled;
  });
  $('discMore').onclick = () => { shown += PAGE; renderCards(); };
  $('discDensity').onchange = () => $('discRows').classList.toggle('list', $('discDensity').checked);
  window.maestro.onDiscoveryMonitor(renderMonitor);
  window.maestro.onDiscoveryProgress?.(progress);
  const refilter = () => { shown = PAGE; renderCards(true); };
  $('discSharedOnly').onchange = refilter;
  $('discSearch').oninput = () => { shown = PAGE; renderCards(); };
  for (const id of ['discType', 'discScope', 'discProject', 'discCategory', 'discOrigin', 'discStatusFilter', 'discSort', 'discSkillMode']) $(id).onchange = refilter;
  const report = () => { reportShown = REPORT_PAGE; renderSkipped(); };
  $('skipSearch').oninput = report; $('skipGroup').onchange = report;
  $('skipMore').onclick = () => { reportShown += REPORT_PAGE; renderSkipped(); };
  for (const tile of document.querySelectorAll?.('[data-filter]') || []) {
    activate(tile, () => {
      $('discType').value = tile.getAttribute('data-filter'); $('discStatusFilter').value = tile.getAttribute('data-state') || '';
      $('discSharedOnly').checked = tile.getAttribute('data-shared') === 'true'; toolFilter = ''; $('discSearch').value = ''; shown = PAGE;
      document.querySelector('nav button[data-view="library"]').click(); render();
    });
  }
  for (const view of ['overview', 'library', 'discovery']) document.querySelector(`nav button[data-view="${view}"]`).addEventListener('click', () => action(load));
  action(load);
})();
