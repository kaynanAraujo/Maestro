// Validação IPC em duas camadas: estrutura genérica e schema estrito por canal (aridade, tipos, limites, permissões).
const { validName } = require('./security');
const { CATEGORIES } = require('./catalog');

function validateArgs(args) {
  if (!Array.isArray(args) || args.length > 4) throw Error('Argumentos IPC inválidos.');
  let count = 0;
  const walk = (value, depth) => {
    if (++count > 1000 || depth > 8) throw Error('Estrutura IPC excessiva.');
    if (typeof value === 'string') { if (value.length > 20000 || value.includes('\0')) throw Error('Texto IPC inválido.'); return; }
    if (value === null || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) return;
    if (Array.isArray(value)) { if (value.length > 100) throw Error('Lista IPC excessiva.'); return value.forEach(v => walk(v, depth + 1)); }
    if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) throw Error('Tipo IPC inválido.');
    const keys = Object.keys(value); if (keys.length > 100) throw Error('Objeto IPC excessivo.');
    for (const key of keys) { if (['__proto__', 'constructor', 'prototype'].includes(key)) throw Error('Chave IPC inválida.'); walk(value[key], depth + 1); }
  };
  args.forEach(value => walk(value, 0));
}

const control = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const fail = () => { throw Error('Argumento IPC fora do schema.'); };
const T = {
  name: v => { if (!validName(v)) fail(); },
  text: (max, { empty = true, multiline = false } = {}) => v => { if (typeof v !== 'string' || v.length > max || (!empty && !v.trim()) || control.test(v) || (!multiline && /[\r\n]/.test(v))) fail(); },
  bool: v => { if (typeof v !== 'boolean') fail(); },
  oneOf: values => v => { if (!values.includes(v)) fail(); },
  pattern: (re, max) => v => { if (typeof v !== 'string' || v.length > max || !re.test(v)) fail(); },
  list: (item, max) => v => { if (!Array.isArray(v) || v.length > max) fail(); v.forEach(item); },
  // Objeto estrito: exatamente as chaves declaradas, sem extras nem faltantes.
  object: shape => v => {
    if (!v || typeof v !== 'object' || Array.isArray(v) || Object.getPrototypeOf(v) !== Object.prototype) fail();
    const keys = Object.keys(v), expected = Object.keys(shape);
    if (keys.length !== expected.length || keys.some(k => !Object.hasOwn(shape, k))) fail();
    for (const k of expected) shape[k](v[k]);
  }
};
const profile = T.text(120, { empty: false });
const installInput = T.object({ url: T.text(2048), skill: T.text(120) });
const NETWORK = 'networkConsent';

// Cada canal exposto no preload precisa constar aqui; canal ausente é recusado.
const SCHEMAS = Object.freeze({
  'scan': { args: [] },
  'notices': { args: [] },
  'mark-seen': { args: [T.name] },
  'catalog-remove': { args: [T.name] },
  'copy-text': { args: [T.text(20000, { multiline: true })] },
  'details': { args: [T.name] },
  'mode': { args: [T.name, T.oneOf(['Automática', 'Só manual', 'Desligada'])] },
  'note': { args: [T.name, T.object({ paraQueServe: T.text(4000, { multiline: true }), quandoUsar: T.text(4000, { multiline: true }) })] },
  'category': { args: [T.name, T.oneOf(CATEGORIES)] },
  'add': { args: [T.name, T.text(2000), T.text(20000, { multiline: true })] },
  'import': { args: [T.name] },
  'skill-update-sources': { args: [] },
  'skill-update-check': { args: [T.name], requires: [NETWORK] },
  'skill-update-run': { args: [T.name, T.bool], requires: [NETWORK] },
  'install-parse': { args: [T.text(4096, { multiline: true })] },
  'install-preflight': { args: [installInput], requires: [NETWORK] },
  'install-start': { args: [installInput], requires: [NETWORK] },
  'install-cancel': { args: [] },
  'install-history': { args: [] },
  'install-consent': { args: [] },
  'trusted-domains': { args: [T.list(T.pattern(/^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i, 253), 50)] },
  'remove': { args: [T.name] },
  'profiles': { args: [] },
  'profile-save': { args: [profile] },
  'profile-delete': { args: [profile] },
  'profile-preview': { args: [profile] },
  'profile-manual-commands': { args: [profile] },
  'profile-apply': { args: [profile] },
  'history': { args: [] },
  'retention-review': { args: [] },
  'restore': { args: [T.pattern(/^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-[a-z0-9]{1,8}$/, 64)] },
  'config': { args: [] },
  'about': { args: [] },
  'choose-path': { args: [] },
  'autostart': { args: [T.bool] },
  'network-consent': { args: [T.bool] },
  'update-state': { args: [] },
  'update-check': { args: [], requires: [NETWORK] },
  'update-download': { args: [], requires: [NETWORK] },
  'update-install': { args: [], requires: [NETWORK] },
  // Descoberta (P1.1): somente leitura, sem rede. Projetos só entram por diálogo nativo; o renderer não envia caminhos para varrer.
  'discovery-scan': { args: [T.object({ tools: T.list(T.oneOf(['claude-code', 'codex', 'cursor', 'gemini-cli', 'opencode', 'vscode']), 6), scopes: T.list(T.oneOf(['global', 'project']), 2) })] },
  'discovery-global-scan': { args: [T.object({ mode: T.oneOf(['fast', 'incremental', 'complete', 'custom']), tools: T.list(T.oneOf(['claude-code', 'codex', 'cursor', 'gemini-cli', 'opencode', 'vscode']), 6), scopes: T.list(T.oneOf(['global', 'project']), 2) })] },
  'discovery-root-add': { args: [] },
  'discovery-root-remove': { args: [T.text(1024, { empty: false })] },
  'discovery-classify': { args: [T.pattern(/^[a-f0-9]{32}$/, 32), T.object({ type: T.oneOf(['skill', 'agent', 'mcp', 'plugin', 'command']), origin: T.oneOf(['claude-code', 'codex', 'cursor', 'gemini-cli', 'opencode', 'vscode', 'unknown']), compatibility: T.oneOf(['proven', 'probable', 'unknown']), status: T.oneOf(['installed', 'active', 'stored', 'duplicate', 'incompatible']), purpose: T.text(500), whenToUse: T.text(500), category: T.text(120) })] },
  'discovery-cancel': { args: [] },
  'discovery-project-add': { args: [] },
  'discovery-project-remove': { args: [T.text(1024, { empty: false })] },
  'discovery-monitor-state': { args: [] },
  'discovery-monitor-set': { args: [T.bool] },
  'discovery-inventory-load': { args: [] },
  'discovery-history-load': { args: [] },
  'discovery-auto-scan-state': { args: [] },
  'discovery-auto-scan-set': { args: [T.bool] },
  'discovery-complete-state': { args: [] },
  'discovery-complete-resume': { args: [] },
  'discovery-complete-pause': { args: [] },
  'discovery-complete-cancel': { args: [] }
});

function validateChannel(channel, args, context = {}) {
  validateArgs(args);
  const schema = Object.hasOwn(SCHEMAS, channel) ? SCHEMAS[channel] : null;
  if (!schema) throw Error('Canal IPC não permitido.');
  if (args.length !== schema.args.length) throw Error('Quantidade de argumentos IPC inválida.');
  schema.args.forEach((check, i) => check(args[i]));
  for (const permission of schema.requires || []) if (context[permission] !== true) throw Error('Permissão necessária não concedida: ative o acesso à rede nas configurações.');
}
module.exports = { validateArgs, validateChannel, SCHEMAS };
