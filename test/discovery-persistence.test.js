const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadInventory, saveInventory, loadHistory, appendHistory, filterInventoryByProjects } = require('../main/discovery-persistence');

test('inventário persistido remove projeto revogado e rejeita versão inválida', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-persistence-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, 'inventory.json');
  const result = { cancelled: false, partial: false, items: [
    { id: 'global', scope: 'global', type: 'skill', name: 'global' },
    { id: 'kept', scope: 'project', project: 'C:\\projects\\kept', type: 'skill', name: 'kept' },
    { id: 'removed', scope: 'project', project: 'C:\\projects\\removed', type: 'skill', name: 'removed' }
  ], skipped: [], stats: { files: 3 } };
  assert.equal(saveInventory(file, result, 'fast', ['C:\\projects\\kept']), true);
  const loaded = loadInventory(file, ['C:\\projects\\kept']);
  assert.deepEqual(loaded.items.map(item => item.id), ['global', 'kept']);
  assert.equal(loadInventory(file, []).items.some(item => item.project === 'C:\\projects\\kept'), false);
  fs.writeFileSync(file, JSON.stringify({ version: 999, items: [] }));
  assert.equal(loadInventory(file, ['C:\\projects\\kept']), null);
  assert.equal(filterInventoryByProjects({ version: 1, items: result.items }, ['C:\\projects\\kept']).items.length, 2);
});

test('histórico persiste reinício, limita entradas e mantém cancelamento/parcial', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-history-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, 'history.json');
  appendHistory(file, { at: '2026-12-10T00:00:00Z', mode: 'fast', cancelled: false, partial: true, skipped: 2 });
  appendHistory(file, { at: '2026-12-10T00:01:00Z', mode: 'fast', cancelled: true, partial: true, skipped: 0 });
  const entries = loadHistory(file);
  assert.equal(entries.length, 2);
  assert.equal(entries[0].cancelled, true);
  assert.equal(entries[1].partial, true);
  appendHistory(file, { at: '2026-12-10T00:02:00Z', detail: 'x'.repeat(4 * 1024 * 1024) });
  assert.equal(loadHistory(file).length, 2, 'entrada acima do limite não apaga histórico válido');
  const linked = path.join(root, 'linked.json');
  fs.linkSync(file, linked);
  assert.deepEqual(loadHistory(linked), [], 'hardlink não é aceito como arquivo de estado');
  fs.rmSync(linked);
  fs.writeFileSync(file, '{broken');
  assert.deepEqual(loadHistory(file), []);
});
