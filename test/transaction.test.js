// Pendência P0-2: transações de promoção com fixtures sintéticas. No Windows a lógica só roda com a flag
// explícita de teste; a produção continua bloqueada (ver teste "Windows bloqueia por padrão").
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { ArtifactTransaction, ArtifactInventory, TX_PHASES } = require('../main/security');
const SECURITY = path.join(__dirname, '..', 'main', 'security.js');
// Operações padrão: no Windows, o helper nativo verificado; em POSIX, fs com lstat.
const testOpts = {};
const { blockedOps, createFsOps } = require('../main/win-fs');

async function fixture(t, { withActive = true } = {}) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-tx-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const root = path.join(base, 'quarantine'), targetRoot = path.join(base, 'skills');
  fs.mkdirSync(root); fs.mkdirSync(targetRoot);
  const active = path.join(targetRoot, 'demo');
  if (withActive) { fs.mkdirSync(active); fs.writeFileSync(path.join(active, 'SKILL.md'), '---\nname: demo\ndescription: Original\n---\noriginal'); }
  const staged = path.join(root, 'artifact-1', 'demo'); fs.mkdirSync(staged, { recursive: true });
  fs.writeFileSync(path.join(staged, 'SKILL.md'), '---\nname: demo\ndescription: Nova\n---\nnova');
  const sha256 = (await new ArtifactInventory().inspect(staged)).sha256;
  return { base, root, targetRoot, active, staged, sha256, verdict: { status: 'approved', findings: [], sha256 } };
}
const content = dir => fs.readFileSync(path.join(dir, 'SKILL.md'), 'utf8');
function assertClean(root) {
  assert.equal(fs.existsSync(path.join(root, 'transaction.json')), false, 'journal removido');
  assert.equal(fs.existsSync(path.join(root, 'transaction.lock')), false, 'lock liberado');
}

test('Windows sem helper verificado bloqueia promoção e recuperação', async t => {
  const f = await fixture(t);
  const tx = new ArtifactTransaction(f.root, { targetRoot: f.targetRoot, platform: 'win32', ops: blockedOps('helper ausente (teste)') });
  await assert.rejects(tx.promote(f.staged, f.active, { verdict: f.verdict, expectedSha256: f.sha256 }), /bloqueada.*handle nativo/);
  await assert.rejects(tx.recover(), /bloqueada.*handle nativo/);
  // Helper com manifesto ausente: createFsOps falha fechada no Windows.
  const missing = createFsOps({ platform: 'win32', dir: path.join(f.base, 'sem-helper') });
  assert.equal(missing.blocked, true);
  await assert.rejects(new ArtifactTransaction(f.root, { targetRoot: f.targetRoot, platform: 'win32', ops: missing }).promote(f.staged, f.active, { verdict: f.verdict, expectedSha256: f.sha256 }), /bloqueada/);
  assert.match(content(f.active), /original/);
  assert.ok(fs.existsSync(f.staged));
});

test('promoção aprovada troca o artefato e retém a versão anterior', async t => {
  const f = await fixture(t);
  const result = await new ArtifactTransaction(f.root, { targetRoot: f.targetRoot, ...testOpts }).promote(f.staged, f.active, { verdict: f.verdict, expectedSha256: f.sha256 });
  assert.match(content(f.active), /nova/);
  assert.match(content(result.rollback), /original/, 'versão anterior retida, não excluída');
  assert.equal(fs.existsSync(f.staged), false);
  assertClean(f.root);
});

test('veredito ausente, não aprovado ou sem vínculo de hash bloqueia antes de qualquer mudança', async t => {
  const f = await fixture(t);
  const tx = new ArtifactTransaction(f.root, { targetRoot: f.targetRoot, ...testOpts });
  for (const verdict of [undefined, { status: 'pending', findings: [] }, { status: 'inconclusive', findings: [] }, { status: 'rejected', findings: ['x'] }, { status: 'approved', findings: ['achado'], sha256: f.sha256 }, { status: 'approved', findings: [], sha256: 'f'.repeat(64) }, { status: 'approved', findings: [] }]) {
    await assert.rejects(tx.promote(f.staged, f.active, { verdict, expectedSha256: f.sha256 }), /bloqueada/);
  }
  assert.match(content(f.active), /original/);
  assert.ok(fs.existsSync(f.staged));
  assertClean(f.root);
});

test('staging alterado após a análise é recusado antes de substituir', async t => {
  const f = await fixture(t);
  fs.appendFileSync(path.join(f.staged, 'SKILL.md'), '\nalterado depois da análise');
  await assert.rejects(new ArtifactTransaction(f.root, { targetRoot: f.targetRoot, ...testOpts }).promote(f.staged, f.active, { verdict: f.verdict, expectedSha256: f.sha256 }), /mudou/);
  assert.match(content(f.active), /original/);
  assertClean(f.root);
});

test('divergência após promover reverte para a versão anterior', async t => {
  const f = await fixture(t); let calls = 0;
  const inventory = { inspect: async dir => (++calls === 1 ? new ArtifactInventory().inspect(dir) : { sha256: 'e'.repeat(64) }) };
  await assert.rejects(new ArtifactTransaction(f.root, { targetRoot: f.targetRoot, inventory, ...testOpts }).promote(f.staged, f.active, { verdict: f.verdict, expectedSha256: f.sha256 }), /diverge/);
  assert.match(content(f.active), /original/);
  assert.match(content(f.staged), /nova/);
  assertClean(f.root);
});

test('falha em cada fase faz rollback em processo', async t => {
  for (const phase of TX_PHASES) for (const withActive of [true, false]) {
    if (phase === 'old-moved' && !withActive) continue; // sem versão ativa não há fase old-moved
    const f = await fixture(t, { withActive });
    const onPhase = p => { if (p === phase) throw Error(`falha simulada em ${p}`); };
    await assert.rejects(new ArtifactTransaction(f.root, { targetRoot: f.targetRoot, onPhase, ...testOpts }).promote(f.staged, f.active, { verdict: f.verdict, expectedSha256: f.sha256 }), /falha simulada/);
    if (withActive) assert.match(content(f.active), /original/, `fase ${phase}`); else assert.equal(fs.existsSync(f.active), false, `fase ${phase}`);
    assert.match(content(f.staged), /nova/, `staging preservado em ${phase}`);
    assertClean(f.root);
  }
});

test('interrupção abrupta do processo em cada fase é recuperada', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-tx-crash-')), script = path.join(dir, 'crash.js');
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(script, `const { ArtifactTransaction } = require(${JSON.stringify(SECURITY)});
const [root, targetRoot, staged, target, sha, phase] = process.argv.slice(2);
const tx = new ArtifactTransaction(root, { targetRoot, onPhase: p => { if (p === phase) process.exit(86); } });
tx.promote(staged, target, { verdict: { status: 'approved', findings: [], sha256: sha }, expectedSha256: sha }).then(() => process.exit(0), e => { console.error(e.message); process.exit(1); });`);
  for (const phase of TX_PHASES) for (const withActive of [true, false]) {
    if (phase === 'old-moved' && !withActive) continue; // sem versão ativa não há fase old-moved
    const f = await fixture(t, { withActive });
    const run = spawnSync(process.execPath, [script, f.root, f.targetRoot, f.staged, f.active, f.sha256, phase], { encoding: 'utf8' });
    assert.equal(run.status, 86, `processo interrompido em ${phase}: ${run.stderr}`);
    assert.ok(fs.existsSync(path.join(f.root, 'transaction.json')), 'journal durável presente após interrupção');
    const tx = new ArtifactTransaction(f.root, { targetRoot: f.targetRoot, ...testOpts });
    await assert.rejects(tx.promote(f.staged, f.active, { verdict: f.verdict, expectedSha256: f.sha256 }), /Outra transação|pendente/);
    const outcome = await tx.recover();
    if (phase === 'verified') {
      assert.equal(outcome, 'committed');
      assert.match(content(f.active), /nova/);
      if (withActive) assert.equal(fs.readdirSync(path.join(f.root, 'rollback')).length, 1, 'versão anterior retida');
    } else {
      assert.equal(outcome, 'rolled-back', `fase ${phase}`);
      if (withActive) assert.match(content(f.active), /original/, `fase ${phase}`); else assert.equal(fs.existsSync(f.active), false);
      assert.match(content(f.staged), /nova/);
    }
    assertClean(f.root);
    assert.equal(await tx.recover(), 'clean');
  }
});

test('journal corrompido ou apontando para fora da raiz bloqueia a recuperação', async t => {
  const f = await fixture(t);
  const tx = new ArtifactTransaction(f.root, { targetRoot: f.targetRoot, ...testOpts });
  fs.writeFileSync(tx.journal, '{"body":"{}","sha256":"00"}');
  await assert.rejects(tx.recover(), /corrompido/);
  fs.writeFileSync(tx.journal, '{truncado');
  await assert.rejects(tx.recover(), /corrompido/);
  const base = { version: 1, id: 'a'.repeat(16), phase: 'promoted', staged: f.staged, active: f.active, backup: path.join(f.root, 'rollback', 'demo-x'), expectedSha256: f.sha256, hadActive: true };
  for (const bad of [{ staged: path.join(f.base, 'fora') }, { backup: path.join(f.targetRoot, 'demo-x') }, { active: path.join(f.base, 'outro', 'demo') }, { active: path.join(f.targetRoot, 'CON') }]) {
    await tx.writeJournal({ ...base, ...bad });
    await assert.rejects(tx.recover(), /fora da raiz/);
  }
  assert.match(content(f.active), /original/);
  assert.ok(fs.existsSync(tx.journal), 'journal inválido é preservado para análise');
});

test('caminhos manipulados são recusados', async t => {
  const f = await fixture(t);
  const tx = new ArtifactTransaction(f.root, { targetRoot: f.targetRoot, ...testOpts });
  const go = (staged, target) => tx.promote(staged, target, { verdict: f.verdict, expectedSha256: f.sha256 });
  await assert.rejects(go(path.join(f.root, '..', 'skills', 'demo'), f.active), /Staging fora/);
  await assert.rejects(go(f.root, f.active), /Staging fora/);
  await assert.rejects(go(path.join(f.root, 'rollback', 'x'), f.active), /Staging fora/);
  await assert.rejects(go(tx.journal, f.active), /Staging fora/);
  for (const target of [path.join(f.targetRoot, '..', 'demo'), path.join(f.targetRoot, 'a', 'demo'), path.join(f.targetRoot, 'CON'), path.join(f.targetRoot, 'demo.'), f.targetRoot]) await assert.rejects(go(f.staged, target), /Destino fora/);
  assert.throws(() => new ArtifactTransaction(f.root, {}), /absoluta/);
  assert.match(content(f.active), /original/);
});

test('recuperação nunca remove o lock de uma promoção em andamento (mesmo processo ou outro processo vivo)', async t => {
  const f = await fixture(t); let release;
  const gate = new Promise(r => { release = r; });
  const txA = new ArtifactTransaction(f.root, { targetRoot: f.targetRoot, onPhase: p => (p === 'old-moved' ? gate : null) });
  const running = txA.promote(f.staged, f.active, { verdict: f.verdict, expectedSha256: f.sha256 });
  while (!fs.existsSync(path.join(f.root, 'rollback')) || !(await txA.pending())) await new Promise(r => setTimeout(r, 10));
  await new Promise(r => setTimeout(r, 50));
  await assert.rejects(new ArtifactTransaction(f.root, { targetRoot: f.targetRoot }).recover(), /em andamento/);
  assert.ok(fs.existsSync(path.join(f.root, 'transaction.lock')), 'lock da promoção ativa preservado');
  release(); await running;
  assert.match(content(f.active), /nova/);
  assertClean(f.root);
  // Lock de outro processo vivo (o processo pai deste teste) também é respeitado; lock de processo morto é recuperável.
  fs.writeFileSync(path.join(f.root, 'transaction.lock'), JSON.stringify({ pid: process.ppid, token: 'x' }));
  await assert.rejects(new ArtifactTransaction(f.root, { targetRoot: f.targetRoot }).recover(), /outro processo/);
  fs.writeFileSync(path.join(f.root, 'transaction.lock'), JSON.stringify({ pid: 2147483646, token: 'x' }));
  assert.equal(await new ArtifactTransaction(f.root, { targetRoot: f.targetRoot }).recover(), 'clean');
  assertClean(f.root);
});

test('importação não executa recuperação; transação pendente bloqueia até a recuperação na inicialização', async t => {
  const { Store } = require('../main/store');
  const f = await fixture(t);
  const store = new Store(path.join(f.base, 'data'), path.join(__dirname, '..', 'dados', 'catalogo.json')); store.setPath(f.targetRoot);
  const q = path.join(store.dataDir, 'quarantine'); fs.mkdirSync(q, { recursive: true });
  fs.writeFileSync(path.join(q, 'transaction.lock'), JSON.stringify({ pid: process.ppid, token: 'x' }));
  const source = path.join(f.base, 'origem'); fs.mkdirSync(source); fs.writeFileSync(path.join(source, 'SKILL.md'), '---\nname: nova\ndescription: x\n---\n');
  const approved = { scan: async (_a, inv) => ({ status: 'approved', findings: [], sha256: inv.sha256 }) };
  await assert.rejects(store.import('nova', source, { scanner: approved }), /transação pendente/);
  assert.ok(fs.existsSync(path.join(q, 'transaction.lock')), 'importação não removeu o lock');
  await assert.rejects(store.recoverTransactions(), /outro processo/);
});
