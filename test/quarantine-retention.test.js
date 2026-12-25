// Quarentena: artefatos de importações/restaurações recusadas têm política de limpeza com confirmação explícita.
// Fixtures sintéticas; scanners sintéticos; nenhum conteúdo é executado.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store } = require('../main/store');
const { QuarantineManager, withQuarantineRoom, LIMITS } = require('../main/security');
const seed = path.join(__dirname, '..', 'dados', 'catalogo.json');
const rejected = { scan: async () => ({ status: 'rejected', findings: ['achado sintético'] }) };
const approved = { scan: async (_a, inv) => ({ status: 'approved', findings: [], sha256: inv.sha256 }) };

function setup(t, limits) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-qret-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const skills = path.join(base, 'skills'), source = path.join(base, 'origem'); fs.mkdirSync(skills); fs.mkdirSync(source);
  fs.writeFileSync(path.join(source, 'SKILL.md'), '---\nname: demo\ndescription: Teste\n---\nnão executado');
  const store = new Store(path.join(base, 'data'), seed, { limits }); store.setPath(skills);
  return { base, skills, source, store, quarantine: new QuarantineManager(store.dataDir, store.limits) };
}
const artifactDirs = q => fs.readdirSync(q.root).filter(n => n.startsWith('artifact-'));

test('200 importações recusadas: nada é apagado sozinho; a 201ª pede limpeza confirmada e o fluxo continua', async t => {
  const { skills, source, store, quarantine } = setup(t);
  assert.equal(LIMITS.quarantineCount, 200);
  for (let i = 0; i < 200; i++) await assert.rejects(store.import('demo', source, { scanner: rejected }), /bloqueada/);
  assert.equal(artifactDirs(quarantine).length, 200);
  const states = await quarantine.artifacts();
  assert.ok(states.every(a => a.state === 'refused' && a.operation === 'import' && a.skill === 'demo' && !a.inFlight), 'todos marcados como recusados');
  assert.deepEqual(fs.readdirSync(skills), [], 'nada ativado');

  // 201ª tentativa: quota atingida, com código próprio; ainda nada apagado.
  const blocked = await store.import('demo', source, { scanner: approved }).catch(e => e);
  assert.equal(blocked.code, 'QUARANTINE_QUOTA');
  assert.equal(artifactDirs(quarantine).length, 200);

  // Botão "Revisar backups antigos": mantém os 20 recusados mais recentes; a prévia não exclui.
  const preview = await store.retentionPreview();
  const quarantined = preview.candidates.filter(c => c.kind === 'quarantine');
  assert.equal(quarantined.length, 180);
  const newest = states.sort((a, b) => b.at - a.at).slice(0, 20).map(a => a.path);
  assert.ok(quarantined.every(c => !newest.includes(c.path)), 'os 20 mais recentes não são candidatos');
  assert.equal(artifactDirs(quarantine).length, 200, 'a prévia não exclui');

  // Fluxo com quota cheia: sem confirmação, nada muda e a operação falha como antes.
  await assert.rejects(withQuarantineRoom(() => store.import('demo', source, { scanner: approved }), async () => false), { code: 'QUARANTINE_QUOTA' });
  assert.equal(artifactDirs(quarantine).length, 200);
  assert.deepEqual(fs.readdirSync(skills), []);

  // Com confirmação (exclusão via retentionDelete, como no diálogo), a operação é repetida e conclui.
  let confirmations = 0;
  const confirmCleanup = async () => { confirmations++; return (await store.retentionDelete(preview)).deleted > 0; };
  assert.equal(await withQuarantineRoom(() => store.import('demo', source, { scanner: approved }), confirmCleanup), true);
  assert.equal(confirmations, 1);
  assert.ok(fs.existsSync(path.join(skills, 'demo', 'SKILL.md')), 'importação aprovada concluída após a limpeza confirmada');
  const left = await quarantine.artifacts();
  assert.equal(left.filter(a => a.state === 'refused').length, 20, 'os 20 recusados mais recentes foram preservados');
  assert.equal(left.filter(a => a.state === 'concluded').length, 1, 'a promoção deixa só a pasta vazia, que não conta na quota');
});

test('quota cheia pede limpeza de todos os recusados (keepRefused 0), mas nunca do artefato em análise ou de transação pendente', async t => {
  const { source, store, quarantine } = setup(t, { quarantineCount: 3 });
  for (let i = 0; i < 3; i++) await assert.rejects(store.import('demo', source, { scanner: rejected }), /bloqueada/);
  // Artefato referenciado por transação pendente e artefato em análise são protegidos.
  const pending = fs.mkdtempSync(path.join(quarantine.root, 'artifact-')); fs.mkdirSync(path.join(pending, 'demo')); fs.writeFileSync(path.join(pending, 'demo', 'SKILL.md'), 'x');
  const tx = store.transaction(quarantine);
  await tx.writeJournal({ version: 1, id: 'a'.repeat(16), phase: 'prepared', staged: path.join(pending, 'demo'), active: path.join(store.root(), 'demo'), backup: path.join(quarantine.root, 'rollback', 'demo-x'), expectedSha256: 'b'.repeat(64), hadActive: false });
  const all = await store.retentionPreview({ kinds: ['quarantine'], keepRefused: 0 });
  assert.equal(all.candidates.length, 3);
  assert.ok(all.candidates.every(c => c.path !== pending), 'transação pendente protegida');
  // Journal ilegível: nenhum candidato da quarentena (falha fechada).
  fs.writeFileSync(tx.journal, '{corrompido');
  assert.equal((await store.retentionPreview({ kinds: ['quarantine'], keepRefused: 0 })).candidates.length, 0);
  fs.rmSync(tx.journal);
  // Em análise: o artefato recém-copiado não aparece até ser liberado.
  const staged = await new QuarantineManager(store.dataDir, { ...store.limits, quarantineCount: 100 }).stage(source, 'demo');
  const during = await store.retentionPreview({ kinds: ['quarantine'], keepRefused: 0 });
  assert.ok(during.candidates.every(c => c.path !== path.dirname(staged)), 'artefato em análise protegido');
  quarantine.release(staged);
  assert.ok((await store.retentionPreview({ kinds: ['quarantine'], keepRefused: 0 })).candidates.some(c => c.path === path.dirname(staged)), 'após liberar, sem status, vira candidato');
});

test('restauração recusada também é marcada e entra na mesma política', async t => {
  const { skills, store, quarantine } = setup(t);
  store.add('demo', 'Demo', 'corpo');
  const change = store.mode('demo', 'Só manual');
  await assert.rejects(store.restore(change.backupId), /Análise incompleta/);
  const [artifact] = await quarantine.artifacts();
  assert.equal(artifact.state, 'refused'); assert.equal(artifact.operation, 'restore'); assert.equal(artifact.skill, 'demo');
  assert.match(fs.readFileSync(path.join(skills, 'demo', 'SKILL.md'), 'utf8'), /disable-model-invocation: true/, 'nada restaurado');
});

test('artefatos existentes sem status (anteriores a esta política) só saem com confirmação, e por último', async t => {
  const { store, quarantine } = setup(t);
  fs.mkdirSync(quarantine.root, { recursive: true });
  const legacy = fs.mkdtempSync(path.join(quarantine.root, 'artifact-')); fs.mkdirSync(path.join(legacy, 'antiga')); fs.writeFileSync(path.join(legacy, 'antiga', 'SKILL.md'), 'x');
  const odd = path.join(quarantine.root, 'nao-e-artefato'); fs.mkdirSync(odd);
  // Dentro do limite de 20, nada é candidato; com keepRefused 0, o legado aparece; o diretório fora do padrão nunca.
  assert.equal((await store.retentionPreview({ kinds: ['quarantine'] })).candidates.length, 0);
  const all = await store.retentionPreview({ kinds: ['quarantine'], keepRefused: 0 });
  assert.deepEqual(all.candidates.map(c => c.path), [legacy]);
  assert.match(all.candidates[0].label, /sem status/);
  assert.ok(fs.existsSync(legacy) && fs.existsSync(odd), 'a prévia não exclui');
  assert.deepEqual(await store.retentionDelete(all), { deleted: 1 });
  assert.ok(!fs.existsSync(legacy) && fs.existsSync(odd));
});
