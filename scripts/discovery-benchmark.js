// Cenários isolados e reproduzíveis; não toca projetos reais.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const assert = require('node:assert/strict');
const { DiscoveryEngine } = require('../main/discovery');

async function run() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'maestro-p15-'));
  try {
    const rows = [];
    for (const count of [100, 500, 2000]) {
      const home = path.join(root, String(count));
      const base = path.join(home, '.bench'); fs.mkdirSync(base, { recursive: true });
      const dirs = Array.from({ length: Math.ceil(count / 500) }, (_, i) => `d${i}`);
      for (const dir of dirs) fs.mkdirSync(path.join(base, dir));
      for (let i = 0; i < count; i++) fs.writeFileSync(path.join(base, `d${Math.floor(i / 500)}`, `agent-${i}.md`), `---\nname: Agent ${i}\n---\n`);
      const adapter = { id: 'bench', tool: 'Benchmark', global: () => [{ base, dirs: dirs.map(dir => [dir, 'agent', { ext: '.md' }]) }], project: () => [] };
      const engine = new DiscoveryEngine({ home, adapters: [adapter] });
      for (const pass of ['cold', 'warm']) {
        const start = performance.now(), cpu = process.cpuUsage(), rss = process.memoryUsage().rss;
        let beats = 0, maxLagMs = 0, expected = performance.now() + 20;
        const pulse = setInterval(() => { const now = performance.now(); beats++; maxLagMs = Math.max(maxLagMs, now - expected); expected = now + 20; }, 20);
        let result;
        try { result = await engine.scan({ tools: ['bench'], scopes: ['global'] }); }
        finally { clearInterval(pulse); }
        assert.equal(result.cancelled, false);
        assert.equal(result.skipped.length, 0);
        assert.equal(result.items.length, count + 1);
        assert.equal(result.stats.files, pass === 'cold' ? count : 0);
        assert.equal(result.stats.cached, pass === 'warm' ? count : 0);
        const used = process.cpuUsage(cpu);
        rows.push({ count, pass, ms: Math.round(performance.now() - start), cpuMs: Math.round((used.user + used.system) / 1000), rssMiB: Math.round(process.memoryUsage().rss / 1048576), rssDeltaMiB: Math.round((process.memoryUsage().rss - rss) / 1048576), eventLoopBeats: beats, maxLagMs: Math.round(maxLagMs), files: result.stats.files, cached: result.stats.cached, items: result.items.length, skipped: result.skipped.length, timingsMs: result.stats.timingsMs });
      }
    }
    const tree = path.join(root, 'v2-tree');
    for (let i = 0; i < 500; i++) {
      const dir = path.join(tree, `group-${Math.floor(i / 100)}`, `skill-${i}`);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'SKILL.md'), `---\nname: Skill ${i}\n---\n`);
    }
    const globalEngine = new DiscoveryEngine({ home: tree, adapters: [] });
    for (const pass of ['cold', 'warm']) {
      const start = performance.now(), cpu = process.cpuUsage(), rss = process.memoryUsage().rss;
      const result = await globalEngine.scan({ mode: 'custom', roots: [tree] });
      assert.equal(result.cancelled, false); assert.equal(result.partial, false);
      assert.equal(result.items.length, 500);
      const used = process.cpuUsage(cpu);
      rows.push({ count: 500, pass: `v2-${pass}`, ms: Math.round(performance.now() - start), cpuMs: Math.round((used.user + used.system) / 1000), rssMiB: Math.round(process.memoryUsage().rss / 1048576), rssDeltaMiB: Math.round((process.memoryUsage().rss - rss) / 1048576), files: result.stats.files, cached: result.stats.cached, items: result.items.length, skipped: result.skipped.length, timingsMs: result.stats.timingsMs });
    }
    const large = path.join(root, 'complete-4100');
    for (let group = 0; group < 10; group++) {
      const dir = path.join(large, `group-${group}`, 'agents'); fs.mkdirSync(dir, { recursive: true });
      for (let index = 0; index < 410; index++) fs.writeFileSync(path.join(dir, `agent-${group}-${index}.md`), `---\nname: agent-${group}-${index}\n---\n`);
    }
    const complete = new DiscoveryEngine({ home: large, adapters: [] });
    for (const pass of ['cold', 'warm']) {
      const start = performance.now(), cpu = process.cpuUsage(), rss = process.memoryUsage().rss;
      let state = null, result, batches = 0;
      do { result = await complete.completeBatch({ state, roots: [large], tools: [] }); state = result.checkpoint; batches++; } while (state);
      assert.equal(result.items.length, 4100); assert.equal(result.partial, false);
      assert.equal(result.stats.files, pass === 'cold' ? 4100 : 0);
      const used = process.cpuUsage(cpu);
      rows.push({ count: 4100, pass: `complete-${pass}`, batches, ms: Math.round(performance.now() - start), cpuMs: Math.round((used.user + used.system) / 1000), rssMiB: Math.round(process.memoryUsage().rss / 1048576), rssDeltaMiB: Math.round((process.memoryUsage().rss - rss) / 1048576), files: result.stats.files, cached: result.stats.cached, items: result.items.length, skipped: result.skipped.length });
    }
    console.log(JSON.stringify(rows, null, 2));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}
run().catch(e => { console.error(e); process.exitCode = 1; });
