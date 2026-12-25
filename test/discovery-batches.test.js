const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DiscoveryEngine, runBatches, SKIPPED_CAP } = require('../main/discovery');
const { loadCheckpoint, saveCheckpoint } = require('../main/discovery-persistence');

function fixture(t, count) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-batches-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (let i = 0; i < count; i++) {
    const dir = path.join(root, 'qualquer', 'lugar', `skill-${i}`);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'SKILL.md'), `---\nname: skill-${i}\n---\n`);
  }
  return root;
}
const run = (engine, root, options) => {
  let state = null;
  return runBatches(async () => { const r = await engine.completeBatch({ state, roots: [root] }); state = r.checkpoint && JSON.parse(JSON.stringify(r.checkpoint)); return r; }, options);
};

test('lotes continuam sozinhos até esgotar a fila, fora das pastas padrão e sem duplicar', async t => {
  const root = fixture(t, 7), seen = [];
  const result = await run(new DiscoveryEngine({ home: root, adapters: [], limits: { files: 2 } }), root, { onBatch: r => seen.push(r.items.length) });
  assert.equal(result.checkpoint, null);
  assert.equal(result.batches, 4);
  assert.deepEqual(seen, [2, 4, 6, 7], 'a biblioteca pode crescer a cada lote');
  assert.equal(new Set(result.items.map(i => i.id)).size, 7);
  assert.ok(result.items.every(i => i.tree === true), 'achado na caminhada não é declarado pela ferramenta');
});

test('pausa interrompe entre lotes e a retomada termina a fila', async t => {
  const root = fixture(t, 5), engine = new DiscoveryEngine({ home: root, adapters: [], limits: { files: 2 } });
  let state = null, stop = false;
  const next = async () => { const r = await engine.completeBatch({ state, roots: [root] }); state = r.checkpoint; return r; };
  const paused = await runBatches(next, { stopped: () => stop, onBatch: () => { stop = true; } });
  assert.equal(paused.batches, 1); assert.ok(paused.checkpoint);
  stop = false;
  const done = await runBatches(next, { resume: true, stopped: () => stop });
  assert.equal(done.checkpoint, null); assert.equal(done.items.length, 5);
});

test('lote sem avanço e cancelamento não viram laço infinito', async () => {
  const stuck = { checkpoint: { route: { cursor: 1, index: 0 }, totalFiles: 3, items: [] } };
  let calls = 0;
  await runBatches(async () => { calls++; return stuck; });
  assert.equal(calls, 2);
  assert.equal((await runBatches(async () => ({ cancelled: true }))).cancelled, true);
});

test('omissões além do teto do checkpoint viram contagem por motivo', async t => {
  const root = fixture(t, 3), engine = new DiscoveryEngine({ home: root, adapters: [], limits: { files: 1 } });
  const first = await engine.completeBatch({ roots: [root] });
  const state = first.checkpoint;
  state.skipped = Array.from({ length: SKIPPED_CAP + 5 }, () => ({ path: root, reason: 'policy' }));
  const second = await engine.completeBatch({ state, roots: [root] });
  assert.equal(second.skipped.length, SKIPPED_CAP);
  assert.equal(second.omitted.policy, 5);
  assert.equal(second.checkpoint.omitted.policy, 5);
});

test('completa alcança recursos a 14 níveis e o checkpoint continua válido', async t => {
  const root = fixture(t, 0), deep = path.join(root, ...Array.from({ length: 13 }, (_, i) => `n${i}`), 'skill-funda');
  fs.mkdirSync(deep, { recursive: true });
  fs.writeFileSync(path.join(deep, 'SKILL.md'), '---\nname: funda\n---\n');
  fs.writeFileSync(path.join(root, 'n0', 'SKILL.md'), '---\nname: rasa\n---\n');
  const engine = new DiscoveryEngine({ home: root, adapters: [], limits: { files: 1 } }), file = path.join(root, 'checkpoint.json');
  let resume = false;
  const result = await runBatches(async () => {
    const state = resume ? loadCheckpoint(file, [root], []) : null;
    assert.equal(!resume || !!state, true, 'checkpoint recusado');
    const r = await engine.completeBatch({ state, roots: [root] });
    if (r.checkpoint) saveCheckpoint(file, r.checkpoint);
    resume = true; return r;
  });
  assert.deepEqual(result.items.map(i => i.name).sort(), ['funda', 'rasa']);
});
