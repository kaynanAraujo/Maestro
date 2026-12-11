// Pendência P0-3: schema estrito por canal. Cada canal recebe entradas inválidas geradas a partir de uma amostra válida.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { validateChannel, SCHEMAS } = require('../main/ipc-schema');
const root = path.join(__dirname, '..');

const VALID = {
  'scan': [], 'notices': [], 'mark-seen': ['demo'], 'catalog-remove': ['demo'], 'copy-text': ['linha 1\nlinha 2'],
  'details': ['demo'], 'mode': ['demo', 'Só manual'], 'note': ['demo', { paraQueServe: 'a', quandoUsar: 'b' }],
  'category': ['demo', 'Web'], 'add': ['demo', 'descrição', 'instruções\ncom linhas'], 'import': ['demo'],
  'skill-update-sources': [], 'skill-update-check': ['demo'], 'skill-update-run': ['demo', false],
  'install-parse': ['npx skills add https://github.com/a/b'], 'install-preflight': [{ url: 'https://github.com/a/b', skill: '' }],
  'install-start': [{ url: 'https://github.com/a/b', skill: 'demo' }], 'install-cancel': [], 'install-history': [], 'install-consent': [],
  'trusted-domains': [['git.exemplo.com']], 'remove': ['demo'], 'profiles': [], 'profile-save': ['Padrão'], 'profile-delete': ['Padrão'],
  'profile-preview': ['Padrão'], 'profile-manual-commands': ['Padrão'], 'profile-apply': ['Padrão'], 'history': [], 'retention-review': [],
  'restore': ['2026-01-01T00-00-00-000Z-abc123'], 'config': [], 'about': [], 'choose-path': [], 'autostart': [true],
  'network-consent': [false], 'update-state': [], 'update-check': [], 'update-download': [], 'update-install': [],
  'discovery-scan': [{ tools: ['claude-code', 'codex', 'cursor', 'gemini-cli', 'opencode', 'vscode'], scopes: ['global'] }],
  'discovery-global-scan': [{ mode: 'fast', tools: ['codex'], scopes: ['global'] }], 'discovery-root-add': [], 'discovery-root-remove': ['D:\\projeto'],
  'discovery-classify': ['a'.repeat(32), { type: 'skill', origin: 'codex', compatibility: 'proven', status: 'installed', purpose: 'uso', whenToUse: 'quando', category: 'Geral' }],
  'discovery-cancel': [], 'discovery-project-add': [], 'discovery-project-remove': ['D:\\projeto'], 'discovery-monitor-state': [], 'discovery-monitor-set': [true],
  'discovery-inventory-load': [], 'discovery-history-load': [], 'discovery-auto-scan-state': [], 'discovery-auto-scan-set': [true],
  'discovery-complete-state': [], 'discovery-complete-resume': [], 'discovery-complete-pause': [], 'discovery-complete-cancel': []
};
const consent = { networkConsent: true };
const wrongTypes = sample => {
  if (typeof sample === 'string') return [42, true, null, {}, [], undefined];
  if (typeof sample === 'boolean') return ['true', 1, 0, null, {}, undefined];
  if (Array.isArray(sample)) return ['x', {}, null, [42], [null]];
  const keys = Object.keys(sample);
  return ['x', null, [], { ...sample, extra: 'x' }, { ...sample, __proto__: { injected: 1 } }, Object.fromEntries(keys.slice(1).map(k => [k, sample[k]])), ...keys.map(k => ({ ...sample, [k]: 42 }))];
};

test('main, preload e schemas expõem exatamente os mesmos canais', () => {
  const main = [...fs.readFileSync(path.join(root, 'main', 'index.js'), 'utf8').matchAll(/handle\('([a-z-]+)'/g)].map(m => m[1]).sort();
  const preloadSrc = fs.readFileSync(path.join(root, 'preload', 'index.js'), 'utf8');
  const preload = [...JSON.parse(preloadSrc.match(/const methods = (\[[^\]]*\])/)[1].replace(/'/g, '"')), 'copy-text'].sort();
  assert.deepEqual(main, preload);
  assert.deepEqual(Object.keys(SCHEMAS).sort(), preload);
  assert.deepEqual(Object.keys(VALID).sort(), preload, 'todo canal tem amostra válida neste teste');
  assert.doesNotMatch(fs.readFileSync(path.join(root, 'main', 'index.js'), 'utf8'), /ipcMain\.handle\('/, 'nenhum handler sem schema');
});

test('cada canal aceita a amostra válida e recusa aridade e tipos inválidos', () => {
  for (const [channel, args] of Object.entries(VALID)) {
    assert.doesNotThrow(() => validateChannel(channel, args, consent), channel);
    assert.throws(() => validateChannel(channel, [...args, 'extra'], consent), /IPC/, `${channel}: argumento extra`);
    if (args.length) assert.throws(() => validateChannel(channel, args.slice(0, -1), consent), /IPC/, `${channel}: argumento faltante`);
    args.forEach((sample, i) => {
      for (const bad of wrongTypes(sample)) {
        const next = [...args]; next[i] = bad;
        assert.throws(() => validateChannel(channel, next, consent), /IPC/, `${channel}[${i}] = ${JSON.stringify(bad)}`);
      }
    });
  }
});

test('limites, padrões e valores enumerados por canal', () => {
  const bad = {
    'mark-seen': [['../fora'], ['a\\b'], ['CON'], ['demo.'], ['x'.repeat(121)], ['a:b'], ['']],
    'copy-text': [['x'.repeat(20001)], ['\u0007']],
    'mode': [['demo', 'Root']], 'category': [['demo', 'Inexistente']],
    'note': [['demo', { paraQueServe: 'x'.repeat(4001), quandoUsar: '' }]],
    'add': [['demo', 'linha\nquebrada', ''], ['demo', 'x'.repeat(2001), '']],
    'install-parse': [['x'.repeat(4097)]],
    'install-preflight': [[{ url: 'x'.repeat(2049), skill: '' }], [{ url: 'https://github.com/a/b', skill: 'x'.repeat(121) }]],
    'trusted-domains': [[Array(51).fill('a.com')], [['sem-ponto']], [['a.com/caminho']]],
    'profile-save': [['   '], ['x'.repeat(121)]],
    'restore': [['../../etc'], ['2026-01-01'], ['x'.repeat(65)]]
  };
  for (const [channel, cases] of Object.entries(bad)) for (const args of cases) assert.throws(() => validateChannel(channel, args, consent), /IPC/, `${channel} ${JSON.stringify(args).slice(0, 60)}`);
});

test('canais de rede exigem consentimento; canais desconhecidos são recusados', () => {
  const network = Object.entries(SCHEMAS).filter(([, s]) => s.requires?.includes('networkConsent')).map(([c]) => c).sort();
  assert.deepEqual(network, ['install-preflight', 'install-start', 'skill-update-check', 'skill-update-run', 'update-check', 'update-download', 'update-install']);
  for (const channel of network) {
    assert.throws(() => validateChannel(channel, VALID[channel], {}), /Permissão/);
    assert.throws(() => validateChannel(channel, VALID[channel], { networkConsent: 'true' }), /Permissão/);
  }
  for (const channel of ['inexistente', '__proto__', 'constructor', 'toString', '']) assert.throws(() => validateChannel(channel, [], consent), /não permitido/);
});

test('sandbox, contextIsolation, nodeIntegration e CSP permanecem', () => {
  const main = fs.readFileSync(path.join(root, 'main', 'index.js'), 'utf8');
  for (const flag of ['contextIsolation: true', 'nodeIntegration: false', 'sandbox: true', 'webSecurity: true']) assert.ok(main.includes(flag), flag);
  assert.match(main, /setWindowOpenHandler\(\(\) => \(\{ action: 'deny' \}\)\)/);
  assert.match(main, /will-navigate', e => e\.preventDefault\(\)/);
  const html = fs.readFileSync(path.join(root, 'renderer', 'index.html'), 'utf8');
  assert.match(html, /Content-Security-Policy" content="default-src 'none'; script-src 'self';[^"]*connect-src 'none'/);
  assert.doesNotMatch(html, /unsafe-inline|unsafe-eval/);
});

test('UI de descoberta trata metadados como texto e só usa canais existentes', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'discovery.js'), 'utf8');
  assert.doesNotMatch(src, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
  const used = [...src.matchAll(/call\('(\w+)'/g)].map(m => m[1].replace(/[A-Z]/g, c => '-' + c.toLowerCase()));
  for (const name of used) assert.ok(SCHEMAS[name], name);
});
