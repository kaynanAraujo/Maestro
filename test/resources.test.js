// Pendência P0-5: quota global em bytes para backups e retenção limitada de logs, sem exclusão automática.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store } = require('../main/store');
const { AuditLogger } = require('../main/security');
const seed = path.join(__dirname, '..', 'dados', 'catalogo.json');
function tmp(t) { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-res-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; }

test('quota global de backups em bytes recusa a operação e não apaga backups existentes', t => {
  const base = tmp(t), skills = path.join(base, 'skills'); fs.mkdirSync(skills);
  const store = new Store(path.join(base, 'data'), seed, { limits: { backupTotal: 64 * 1024 } });
  store.setPath(skills);
  const backups = path.join(store.dataDir, '_backups');
  const old = path.join(backups, '2020-01-01T00-00-00-000Z-antigo'); fs.mkdirSync(old, { recursive: true });
  fs.writeFileSync(path.join(old, 'dados.bin'), Buffer.alloc(64 * 1024));
  const before = fs.readdirSync(backups).sort(), config = fs.readFileSync(store.configFile, 'utf8');
  store.config.autoStart = true;
  assert.throws(() => store.save(store.configFile, store.config), /Quota global de backups/);
  assert.deepEqual(fs.readdirSync(backups).sort(), before, 'nenhum backup criado nem apagado');
  assert.equal(fs.readFileSync(path.join(old, 'dados.bin')).length, 64 * 1024);
  assert.equal(fs.readFileSync(store.configFile, 'utf8'), config, 'dado ativo não sobrescrito sem backup');
});

test('quota global vale também para backups de pastas de skills', t => {
  const base = tmp(t), skills = path.join(base, 'skills'); fs.mkdirSync(skills);
  const store = new Store(path.join(base, 'data'), seed, { limits: { backupTotal: 64 * 1024 } });
  store.setPath(skills);
  store.add('demo', 'Demo', 'x');
  fs.writeFileSync(path.join(skills, 'demo', 'grande.bin'), Buffer.alloc(80 * 1024));
  assert.throws(() => store.remove('demo'), /Quota global de backups/);
  assert.ok(fs.existsSync(path.join(skills, 'demo', 'SKILL.md')), 'skill não removida sem backup');
});

test('área de backups com link é recusada na medição', t => {
  const base = tmp(t), skills = path.join(base, 'skills'), outside = path.join(base, 'fora'); fs.mkdirSync(skills); fs.mkdirSync(outside);
  const store = new Store(path.join(base, 'data'), seed); store.setPath(skills);
  fs.mkdirSync(path.join(store.dataDir, '_backups'), { recursive: true });
  fs.symlinkSync(outside, path.join(store.dataDir, '_backups', 'link'), 'junction');
  store.config.autoStart = true;
  assert.throws(() => store.save(store.configFile, store.config), /link ou arquivo inseguro/);
});

test('logs de auditoria: rotação limitada bloqueia sem política de exclusão', async t => {
  const dir = tmp(t), logger = new AuditLogger(dir, { maxBytes: 16384, maxRotated: 2 });
  const unrelated = path.join(dir, 'outro.log'); fs.writeFileSync(unrelated, 'preservar');
  let error;
  for (let i = 0; i < 200 && !error; i++) await logger.record('evento ' + 'x'.repeat(500)).catch(e => { error = e; });
  assert.match(error?.message || '', /Quota de logs/);
  assert.equal((await logger.rotated()).length, 2, 'nenhum rotacionado apagado');
  assert.ok(fs.existsSync(unrelated));
  assert.ok(fs.statSync(logger.file).size <= 16384);
});

test('logs de auditoria: exclusão só com política explícita e só de rotacionados do próprio logger', async t => {
  const dir = tmp(t), logger = new AuditLogger(dir, { maxBytes: 16384, maxRotated: 2, deleteOldest: true });
  const unrelated = path.join(dir, 'security-audit.jsonl.manual.old'); fs.writeFileSync(unrelated, 'preservar');
  for (let i = 0; i < 200; i++) await logger.record('evento token=supersecretpassword ' + 'x'.repeat(500));
  const rotated = await logger.rotated();
  assert.equal(rotated.length, 2);
  assert.ok(fs.existsSync(unrelated), 'arquivo fora do padrão nunca é apagado');
  for (const file of [logger.file, ...rotated]) assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /supersecretpassword/);
});

test('política de retenção inválida é recusada', () => {
  for (const opts of [{ maxBytes: 10 }, { maxRotated: 0 }, { maxRotated: 1.5 }, { maxBytes: '1e9' }]) assert.throws(() => new AuditLogger(os.tmpdir(), opts), /retenção/);
});

test('erros registrados (ex.: chamadas inválidas da interface) não criam backup nem consomem quota', t => {
  const base = tmp(t), skills = path.join(base, 'skills'); fs.mkdirSync(skills);
  const store = new Store(path.join(base, 'data'), seed, { limits: { backupCount: 50 } }); store.setPath(skills);
  const backups = path.join(store.dataDir, '_backups'), before = fs.existsSync(backups) ? fs.readdirSync(backups).length : 0;
  for (let i = 0; i < 200; i++) store.recordError('Argumento IPC fora do schema.');
  assert.equal(fs.existsSync(backups) ? fs.readdirSync(backups).length : 0, before, 'nenhum backup criado por erros');
  store.config.autoStart = true;
  assert.doesNotThrow(() => store.save(store.configFile, store.config), 'gravação legítima continua possível');
  assert.equal(JSON.parse(fs.readFileSync(store.errorsFile, 'utf8')).length, 20, 'registro de erros continua limitado');
});

test('rejeições de IPC (origem/schema/permissão) retornam antes de gravar erros ou backups', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'main', 'index.js'), 'utf8');
  const wrap = src.slice(src.indexOf('const wrap = (channel, fn)'), src.indexOf('const handle = (channel, fn)'));
  const rejection = wrap.slice(wrap.indexOf('validateChannel('), wrap.indexOf('try { return { ok: true'));
  assert.match(rejection, /catch \(e\) \{ noteRejection\(channel, e\); return \{ ok: false/);
  assert.doesNotMatch(rejection, /recordError|save\(/);
  assert.match(src, /if \(\+\+rejectionCount <= 10\)/, 'auditoria de rejeições limitada por minuto');
});

test('quarentena e cópias de rollback têm quota; nada é apagado ao atingi-la', async t => {
  const { QuarantineManager, LIMITS } = require('../main/security');
  const base = tmp(t), source = path.join(base, 'origem'); fs.mkdirSync(source);
  fs.writeFileSync(path.join(source, 'SKILL.md'), '---\nname: demo\ndescription: Teste\n---\n');
  const q = new QuarantineManager(path.join(base, 'data'), { ...LIMITS, quarantineTotal: 64 * 1024, quarantineCount: 3 });
  await q.stage(source, 'demo', { incomingBytes: 100 });
  fs.mkdirSync(path.join(q.root, 'rollback', 'demo-0123456789abcdef'), { recursive: true });
  fs.writeFileSync(path.join(q.root, 'rollback', 'demo-0123456789abcdef', 'grande.bin'), Buffer.alloc(60 * 1024));
  await assert.rejects(q.stage(source, 'demo', { incomingBytes: 8 * 1024 }), /Quota da quarentena/);
  await q.stage(source, 'demo', { incomingBytes: 100 });
  await assert.rejects(q.stage(source, 'demo', { incomingBytes: 1 }), /Quota da quarentena/, 'limite de quantidade (inclui rollback)');
  assert.equal(fs.readdirSync(q.root).filter(n => n.startsWith('artifact-')).length, 2, 'nenhum artefato apagado');
  assert.ok(fs.existsSync(path.join(q.root, 'rollback', 'demo-0123456789abcdef', 'grande.bin')));
  await assert.rejects(q.stage(source, 'demo', { incomingBytes: -1 }), /inválido/);
});

test('retenção: 20 backups mais recentes por skill e logs de 30 dias; prévia não exclui; exclusão só do confirmado', async t => {
  const base = tmp(t), skills = path.join(base, 'skills'); fs.mkdirSync(skills);
  const store = new Store(path.join(base, 'data'), seed); store.setPath(skills);
  const backups = path.join(store.dataDir, '_backups');
  const make = (id, skill, date) => { const d = path.join(backups, id); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, 'SKILL.md'), 'x'); fs.writeFileSync(path.join(d, 'meta.json'), JSON.stringify({ id, skill, date })); };
  for (let i = 0; i < 25; i++) make(`2020-01-01T00-00-${String(i).padStart(2, '0')}-000Z-demo${i}`, 'demo', new Date(Date.UTC(2020, 0, 1, 0, 0, i)).toISOString());
  for (let i = 0; i < 3; i++) make(`2020-01-02T00-00-0${i}-000Z-outra${i}`, 'outra', new Date(Date.UTC(2020, 0, 2, 0, 0, i)).toISOString());
  fs.mkdirSync(path.join(backups, 'sem-meta')); // sem metadados confiáveis: nunca candidato
  const oldLog = path.join(store.dataDir, `security-audit.jsonl.${Date.now() - 31 * 86400000}-0000abcd.old`), newLog = path.join(store.dataDir, `security-audit.jsonl.${Date.now() - 86400000}-0000abce.old`);
  fs.writeFileSync(oldLog, 'antigo'); fs.writeFileSync(newLog, 'recente');
  const total = fs.readdirSync(backups).length;
  const preview = await store.retentionPreview();
  const demo = preview.candidates.filter(c => c.kind === 'backup').map(c => path.basename(c.path)).sort();
  assert.deepEqual(demo, [0, 1, 2, 3, 4].map(i => `2020-01-01T00-00-0${i}-000Z-demo${i}`), 'só os 5 mais antigos de demo');
  assert.deepEqual(preview.candidates.filter(c => c.kind === 'log').map(c => c.path), [oldLog]);
  assert.equal(fs.readdirSync(backups).length, total, 'a prévia não exclui nada');
  // Confirmação parcial: só o que foi confirmado e ainda é candidato é excluído.
  const forged = { candidates: [preview.candidates[0], { path: path.join(backups, '2020-01-02T00-00-00-000Z-outra0') }, { path: path.join(base, 'fora') }] };
  assert.deepEqual(await store.retentionDelete(forged), { deleted: 1 });
  assert.equal(fs.readdirSync(backups).length, total - 1);
  assert.ok(fs.existsSync(path.join(backups, '2020-01-02T00-00-00-000Z-outra0')), 'item fora da política não é excluído mesmo se pedido');
  assert.ok(fs.existsSync(path.join(backups, 'sem-meta')) && fs.existsSync(newLog) && fs.existsSync(oldLog));
});
