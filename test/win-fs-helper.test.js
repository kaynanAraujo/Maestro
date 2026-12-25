// Helper nativo do Windows (native/maestro-fs-helper.exe) e o wrapper main/win-fs.js.
// Fixtures sintéticas em diretório temporário; nenhum conteúdo é executado.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { createFsOps, posixOps, windowsPath, NATIVE_DIR } = require('../main/win-fs');
const { state, buildTestHelper, exe: productionExe } = require('../scripts/build-helper');
const { helperHasTestOps } = require('../scripts/verify-package');
const win = process.platform === 'win32';

function base(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-helper-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const d of ['raiz/a/b', 'raiz/destino', 'fora']) fs.mkdirSync(path.join(dir, d), { recursive: true });
  fs.writeFileSync(path.join(dir, 'raiz', 'a', 'b', 'SKILL.md'), 'conteúdo sintético');
  fs.writeFileSync(path.join(dir, 'fora', 'segredo.txt'), 'não pode ser tocado');
  return { dir, root: path.join(dir, 'raiz'), outside: path.join(dir, 'fora') };
}

test('binário do helper corresponde ao fonte e ao hash fixado no manifesto', () => {
  if (!win) { assert.equal(createFsOps({ platform: 'linux' }), posixOps); return; }
  const current = state();
  assert.equal(current.current, true, `helper desatualizado: ${current.reason}; rode node scripts/build-helper.js`);
  const ops = createFsOps();
  assert.equal(ops.blocked, false, ops.reason);
  assert.ok(path.isAbsolute(ops.exe) && ops.exe.startsWith(NATIVE_DIR));
  assert.equal(ops.sha256, current.manifest.sha256);
});

test('helper ausente, adulterado ou com manifesto inválido bloqueia todas as mutações', t => {
  const { dir, root } = base(t);
  const copy = path.join(dir, 'native'); fs.mkdirSync(path.join(copy, 'bin'), { recursive: true });
  if (win) {
    fs.copyFileSync(path.join(NATIVE_DIR, 'fs-helper.json'), path.join(copy, 'fs-helper.json'));
    const exe = fs.readFileSync(path.join(NATIVE_DIR, 'bin', 'maestro-fs-helper.exe')); exe[exe.length - 1] ^= 0xff;
    fs.writeFileSync(path.join(copy, 'bin', 'maestro-fs-helper.exe'), exe);
  }
  const cases = [
    [createFsOps({ platform: 'win32', dir: copy }), win ? /hash/ : /manifesto/],
    [createFsOps({ platform: 'win32', dir: path.join(dir, 'inexistente') }), /manifesto/]
  ];
  fs.writeFileSync(path.join(dir, 'fs-helper.json'), JSON.stringify({ version: 1, file: '../../outro.exe', sha256: 'a'.repeat(64) }));
  cases.push([createFsOps({ platform: 'win32', dir }), /manifesto do helper inválido/]);
  for (const [ops, reason] of cases) {
    assert.equal(ops.blocked, true);
    assert.match(ops.reason, reason);
    assert.throws(() => ops.move(root, path.join(root, 'a'), root, path.join(root, 'z')), /Mutação bloqueada no Windows/);
    assert.throws(() => ops.remove(root, path.join(root, 'a')), /Mutação bloqueada no Windows/);
  }
  assert.ok(fs.existsSync(path.join(root, 'a', 'b', 'SKILL.md')), 'nada foi movido nem excluído');
});

test('argumentos são validados antes de executar o helper', () => {
  for (const bad of ['relativo\\x', 'C:/barra', 'C:\\a\\..\\b', 'C:\\a\\', '\\\\servidor\\share', '\\\\?\\C:\\x', 'C:\\a:fluxo', 'C:\\a\u0001', 'C:\\a*', 42, null, 'x'.repeat(4001)]) {
    assert.throws(() => windowsPath(bad), /Caminho/, String(bad).slice(0, 30));
  }
  assert.equal(windowsPath('C:\\a\\b'), 'C:\\a\\b');
});

test('mover: troca por handle e recusa junction, hardlink, destino existente, fora da raiz e caminho não canônico', t => {
  const { root, outside } = base(t), ops = createFsOps();
  ops.move(root, path.join(root, 'a', 'b'), root, path.join(root, 'destino', 'b'));
  assert.ok(fs.existsSync(path.join(root, 'destino', 'b', 'SKILL.md')));
  fs.symlinkSync(outside, path.join(root, 'link'), 'junction');
  assert.throws(() => ops.move(root, path.join(root, 'link'), root, path.join(root, 'z')), /source-is-reparse-point/);
  assert.throws(() => ops.move(root, path.join(root, 'link', 'segredo.txt'), root, path.join(root, 'z')), win ? /reparse-point-in-path/ : /./);
  assert.throws(() => ops.move(root, path.join(root, 'destino', 'b'), root, path.join(root, 'link', 'b')), win ? /reparse-point-in-path/ : /./);
  fs.linkSync(path.join(outside, 'segredo.txt'), path.join(root, 'hard.txt'));
  assert.throws(() => ops.move(root, path.join(root, 'hard.txt'), root, path.join(root, 'z.txt')), /source-is-hardlink/);
  fs.mkdirSync(path.join(root, 'ocupado'));
  assert.throws(() => ops.move(root, path.join(root, 'destino', 'b'), root, path.join(root, 'ocupado')), /destination-exists/);
  assert.throws(() => ops.move(root, path.join(outside, 'segredo.txt'), root, path.join(root, 'z')), /outside-root|fora da raiz/);
  if (win) {
    assert.throws(() => ops.run(['move', root, `${root}\\a\\..\\destino`, root, `${root}\\z`]), /non-canonical-path/);
    assert.throws(() => ops.run(['move', root, `${root}\\destino`, root, `${root}\\z:ads`]), /invalid-path/);
    assert.throws(() => ops.run(['inexistente']), /unknown-operation/);
    assert.throws(() => ops.run(['move', root]), /invalid-arguments/);
  }
  assert.ok(fs.existsSync(path.join(outside, 'segredo.txt')));
  assert.ok(fs.existsSync(path.join(root, 'destino', 'b', 'SKILL.md')), 'origem intacta após recusas');
});

test('excluir: remove links sem seguir e preserva o alvo externo', t => {
  const { root, outside } = base(t), ops = createFsOps();
  fs.symlinkSync(outside, path.join(root, 'a', 'b', 'atalho'), 'junction');
  const result = ops.remove(root, path.join(root, 'a'));
  assert.equal(fs.existsSync(path.join(root, 'a')), false);
  assert.ok(fs.existsSync(path.join(outside, 'segredo.txt')), 'alvo da junction intacto');
  if (win) { assert.equal(result.linksRemoved, 1); assert.equal(result.deleted, 4); }
  assert.throws(() => ops.remove(root, root), /outside-root|fora da raiz/);
});

test('cadeia travada: ancestrais não podem ser renomeados enquanto o helper opera', async t => {
  if (!win) return; // a trava por handle é específica do helper do Windows
  // 'hold' só existe no build de teste, compilado aqui fora de native/ (nunca empacotado).
  const { dir, root } = base(t), testExe = buildTestHelper(path.join(dir, 'test-helper', 'maestro-fs-helper-test.exe'));
  const child = spawn(testExe, ['hold', root, path.join(root, 'a', 'b'), '3000'], { shell: false, windowsHide: true, env: { SystemRoot: process.env.SystemRoot } });
  await new Promise((resolve, reject) => { child.stdout.on('data', d => { if (/"held":true/.test(String(d))) resolve(); }); child.on('exit', () => reject(Error('helper saiu antes de travar'))); });
  const attempts = [['a', 'a2'], ['a\\b', 'a\\b2']].map(([from, to]) => { try { fs.renameSync(path.join(root, from), path.join(root, to)); return 'renomeado'; } catch (e) { return e.code; } });
  await new Promise(resolve => child.on('exit', resolve));
  assert.deepEqual(attempts.map(x => ['EBUSY', 'EPERM', 'EACCES'].includes(x)), [true, true], `tentativas: ${attempts}`);
  fs.renameSync(path.join(root, 'a'), path.join(root, 'a2')); // após liberar, a operação volta a ser possível
});

test('operação de teste hold existe só no build de teste, nunca no binário de produção', t => {
  if (!win) return; // o helper nativo só é compilado no Windows
  const { dir, root } = base(t), env = { SystemRoot: process.env.SystemRoot };
  const run = (exe, args) => { const r = spawnSync(exe, args, { shell: false, windowsHide: true, env, encoding: 'utf8', timeout: 10000 }); return { status: r.status, out: JSON.parse(r.stdout) }; };
  // Produção (native/bin, o binário empacotado): hold é operação desconhecida e nada é travado.
  const prod = run(productionExe, ['hold', root, path.join(root, 'a'), '1']);
  assert.equal(prod.status, 1); assert.equal(prod.out.error, 'unknown-operation');
  assert.deepEqual(run(productionExe, ['version']).out, { ok: true, version: 1 });
  assert.equal(helperHasTestOps(fs.readFileSync(productionExe)), false, 'binário de produção sem marcadores de teste');
  // Build de teste: aceita hold (duração inválida é recusada pela própria operação) e se identifica.
  const testExe = buildTestHelper(path.join(dir, 'test-helper', 'h.exe'));
  assert.equal(run(testExe, ['hold', root, path.join(root, 'a'), '0']).out.error, 'invalid-duration');
  assert.equal(run(testExe, ['version']).out.testOps, true);
  assert.equal(helperHasTestOps(fs.readFileSync(testExe)), true);
  // O build de teste nunca pode ser gravado em native/ (origem do que é empacotado).
  assert.throws(() => buildTestHelper(path.join(NATIVE_DIR, 'bin', 'maestro-fs-helper.exe')), /dentro de native/);
  assert.throws(() => buildTestHelper(path.join(NATIVE_DIR, 'teste.exe')), /dentro de native/);
});
