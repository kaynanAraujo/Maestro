// Pendência P0-1: junctions/reparse points e hardlinks em cópia, movimentação e promoção.
// Fixtures sintéticas em diretório temporário. Junctions não exigem privilégio no Windows;
// em POSIX o tipo 'junction' é ignorado e um symlink de diretório é criado.
// Estes testes cobrem detecção estática; não provam ausência de TOCTOU (ver SECURITY-P0.md).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store } = require('../main/store');
const { ArtifactInventory, QuarantineManager, ArtifactTransaction } = require('../main/security');
const seed = path.join(__dirname, '..', 'dados', 'catalogo.json');
const skillText = '---\nname: demo\ndescription: Teste\n---\nnão executado';

function setup(t) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-winfs-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const active = path.join(base, 'skills'); fs.mkdirSync(active);
  const outside = path.join(base, 'fora'); fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'segredo.txt'), 'dado fora da área permitida');
  const source = path.join(base, 'origem'); fs.mkdirSync(source);
  fs.writeFileSync(path.join(source, 'SKILL.md'), skillText);
  const store = new Store(path.join(base, 'data'), seed); store.setPath(active);
  return { base, active, outside, source, store };
}

test('inventário recusa junction interna, raiz junction e hardlink', async t => {
  const { base, source, outside } = setup(t);
  fs.symlinkSync(outside, path.join(source, 'atalho'), 'junction');
  await assert.rejects(new ArtifactInventory().inspect(source), /Link, reparse point/);
  fs.rmSync(path.join(source, 'atalho'));
  const rootLink = path.join(base, 'raiz-link'); fs.symlinkSync(source, rootLink, 'junction');
  await assert.rejects(new ArtifactInventory().inspect(rootLink), /diretório seguro/);
  fs.linkSync(path.join(outside, 'segredo.txt'), path.join(source, 'hard.txt'));
  await assert.rejects(new ArtifactInventory().inspect(source), /Link, reparse point/);
});

test('cópia para quarentena falha fechada com junction ou hardlink (não ignora em silêncio)', async t => {
  const { base, source, outside } = setup(t);
  const quarantine = new QuarantineManager(path.join(base, 'q'));
  fs.symlinkSync(outside, path.join(source, 'atalho'), 'junction');
  await assert.rejects(quarantine.stage(source, 'demo'), /recusada/);
  fs.rmSync(path.join(source, 'atalho'));
  fs.linkSync(path.join(outside, 'segredo.txt'), path.join(source, 'hard.txt'));
  await assert.rejects(quarantine.stage(source, 'demo'), /recusada/);
  for (const dir of fs.readdirSync(quarantine.root)) assert.equal(fs.existsSync(path.join(quarantine.root, dir, 'demo', 'atalho')), false);
  assert.ok(fs.existsSync(path.join(outside, 'segredo.txt')), 'alvo externo preservado');
});

test('importação com junction é recusada sem tocar a pasta ativa', async t => {
  const { source, outside, store, active } = setup(t);
  fs.symlinkSync(outside, path.join(source, 'atalho'), 'junction');
  await assert.rejects(store.import('demo', source), /Link, reparse point/);
  assert.deepEqual(fs.readdirSync(active), []);
  assert.equal(fs.existsSync(path.join(store.dataDir, 'quarantine')), false, 'nada copiado antes da inspeção');
});

test('skill que é junction para fora da raiz não é movida nem lida', t => {
  const { active, outside, store } = setup(t);
  fs.writeFileSync(path.join(outside, 'SKILL.md'), skillText);
  fs.symlinkSync(outside, path.join(active, 'evil'), 'junction');
  assert.throws(() => store.folder('evil'), /fora da pasta/);
  assert.throws(() => store.remove('evil'), /fora da pasta/);
  assert.equal(store.scan().some(s => s.name === 'evil' && s.mode), false, 'junction nunca é listada como skill válida');
  assert.ok(fs.existsSync(path.join(active, 'evil')) && fs.existsSync(path.join(outside, 'SKILL.md')), 'nada movido');
});

test('remoção (movimentação) recusa skill com junction interna e preserva a pasta', t => {
  const { active, outside, store } = setup(t);
  const folder = path.join(active, 'demo'); fs.mkdirSync(folder);
  fs.writeFileSync(path.join(folder, 'SKILL.md'), skillText);
  fs.symlinkSync(outside, path.join(folder, 'atalho'), 'junction');
  assert.throws(() => store.remove('demo'), /link ou arquivo inseguro/);
  assert.ok(fs.existsSync(path.join(folder, 'SKILL.md')));
  assert.ok(fs.existsSync(path.join(outside, 'segredo.txt')));
});

test('promoção recusa staging com junction em ancestral', async t => {
  const { base, active } = setup(t);
  const root = path.join(base, 'q'), real = path.join(root, 'artifact-1', 'demo');
  fs.mkdirSync(real, { recursive: true }); fs.writeFileSync(path.join(real, 'SKILL.md'), skillText);
  const sha256 = (await new ArtifactInventory().inspect(real)).sha256;
  fs.symlinkSync(path.join(root, 'artifact-1'), path.join(root, 'artifact-2'), 'junction');
  const targetRoot = fs.realpathSync(active);
  const tx = new ArtifactTransaction(root, { targetRoot });
  const verdict = { status: 'approved', findings: [], sha256 };
  await assert.rejects(tx.promote(path.join(root, 'artifact-2', 'demo'), path.join(targetRoot, 'demo'), { verdict, expectedSha256: sha256 }), /link ou reparse point/);
  await assert.rejects(tx.promote(path.join(root, 'artifact-2'), path.join(targetRoot, 'demo'), { verdict, expectedSha256: sha256 }), /seguro/);
  assert.deepEqual(fs.readdirSync(active), []);
  assert.ok(fs.existsSync(real));
});
