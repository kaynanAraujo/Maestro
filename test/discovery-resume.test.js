const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DiscoveryEngine } = require('../main/discovery');
const { classifyWindowsDrives } = require('../main/windows-drives');
const { loadCheckpoint, saveCheckpoint } = require('../main/discovery-persistence');

test('enumeração do Windows aceita fixos e removíveis, omite rede e desconhecidos', () => {
  const skipped = [];
  assert.deepEqual(classifyWindowsDrives('C:\\|3\r\nD:\\|2\r\nZ:\\|4\r\nX:\\|0\r\nE:\\|5\r\nC:\\|3\r\n', skipped), ['C:\\', 'D:\\']);
  assert.deepEqual(skipped, [{ path: 'Z:\\', reason: 'network-drive' }, { path: 'X:\\', reason: 'unknown-drive' }, { path: 'E:\\', reason: 'unknown-drive' }]);
  assert.throws(() => classifyWindowsDrives('\\\\server\\share|3', []), /inválida/);
  assert.throws(() => classifyWindowsDrives('C:\\|7', []), /inválida/);
  assert.throws(() => classifyWindowsDrives('Z:\\|4', []), /Nenhuma unidade local/);
});

test('falha na enumeração libera o controlador sem publicar inventário', async () => {
  const engine = new DiscoveryEngine({ adapters: [] });
  engine.driveRoots = async () => { throw Error('enumeração indisponível'); };
  await assert.rejects(engine.completeBatch({ tools: [] }), /enumeração indisponível/);
  assert.equal(engine.controller, null);
});

test('varredura completa continua além de 2.000 arquivos sem revisitar o lote anterior', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-resume-'));
  try {
    for (let group = 0; group < 5; group++) {
      const dir = path.join(root, `group-${group}`, 'agents');
      fs.mkdirSync(dir, { recursive: true });
      for (let index = 0; index < 450; index++) fs.writeFileSync(path.join(dir, `agent-${group}-${index}.md`), `---\nname: agent-${group}-${index}\n---\n`);
    }
    const engine = new DiscoveryEngine({ home: root, adapters: [], limits: { files: 2000 } });
    const first = await engine.completeBatch({ roots: [root], tools: [] });
    assert.equal(first.stats.batchFiles, 2000);
    assert.ok(first.checkpoint);
    assert.equal(first.partial, true);
    const checkpointFile = path.join(root, 'checkpoint.json');
    saveCheckpoint(checkpointFile, first.checkpoint);
    const restored = loadCheckpoint(checkpointFile, [root], []);
    assert.ok(restored, 'checkpoint volta do disco após reinício');
    const nextEngine = new DiscoveryEngine({ home: root, adapters: [], limits: { files: 2000 }, cache: engine.cache });
    const second = await nextEngine.completeBatch({ state: restored, tools: [] });
    assert.equal(second.stats.batchFiles, 250);
    assert.equal(second.stats.files, 2250);
    assert.equal(second.items.length, 2250);
    assert.equal(second.checkpoint, null);
    assert.equal(second.partial, false);
    assert.equal(new Set(second.items.map(item => item.id)).size, 2250);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('checkpoint adulterado é recusado e revogação retira itens do projeto', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-resume-auth-'));
  const project = path.join(root, 'project');
  const file = path.join(root, 'checkpoint.json');
  try {
    fs.mkdirSync(path.join(project, 'agents'), { recursive: true });
    fs.writeFileSync(path.join(project, 'agents', 'one.md'), '---\nname: one\n---\n');
    const engine = new DiscoveryEngine({ home: root, adapters: [] });
    engine.pauseRequested = false;
    const result = await engine.completeBatch({ roots: [root], projects: [project], tools: [] });
    const state = { version: 1, route: { queue: [{ dir: root, depth: 0 }], cursor: 0, index: 0, visited: [], directories: 0 }, roots: [root], items: result.items, skipped: [], seen: [], projects: [project], tools: [], totalFiles: 1, totalBytes: 20, totalCached: 0 };
    saveCheckpoint(file, state);
    const revoked = loadCheckpoint(file, [root], []);
    assert.equal(revoked.items.length, 0);
    assert.deepEqual(revoked.excluded, [project]);
    revoked.route.queue[0].dir = os.homedir();
    saveCheckpoint(file, revoked);
    assert.equal(loadCheckpoint(file, [root], []), null, 'fila fora da raiz não é retomada');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('pausa conserva percurso e cancelamento descarta o lote', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-resume-control-'));
  try {
    const dir = path.join(root, 'agents'); fs.mkdirSync(dir);
    for (let i = 0; i < 300; i++) fs.writeFileSync(path.join(dir, `agent-${i}.md`), `---\nname: agent-${i}\n---\n`);
    const pausedEngine = new DiscoveryEngine({ home: root, adapters: [] });
    const pending = pausedEngine.completeBatch({ roots: [root], tools: [] });
    assert.equal(pausedEngine.pause(), true);
    const paused = await pending;
    assert.equal(paused.paused, true);
    assert.ok(paused.checkpoint);
    const finished = await pausedEngine.completeBatch({ state: paused.checkpoint, tools: [] });
    assert.equal(finished.items.length, 300);
    const cancelledEngine = new DiscoveryEngine({ home: root, adapters: [] });
    const stopping = cancelledEngine.completeBatch({ roots: [root], tools: [] });
    assert.equal(cancelledEngine.cancel(), true);
    assert.equal((await stopping).cancelled, true);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
