const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { COMPLETE_DEPTH, DISCOVERY_LIMITS } = require('./discovery');
// Inventário e checkpoint com o teto de recursos cabem aqui; acima disso o arquivo é recusado.
const MAX_DISCOVERY_BYTES = 256 * 1024 * 1024;

const INVENTORY_VERSION = 1;
const HISTORY_VERSION = 1;

function readJson(file, fallback, maxBytes = 64 * 1024 * 1024) {
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink > 1 || stat.size > maxBytes) return fallback;
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch { return fallback; }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${crypto.randomUUID()}.tmp`;
  try {
    const fd = fs.openSync(tmp, 'wx');
    try { fs.writeFileSync(fd, JSON.stringify(value), 'utf8'); fs.fsyncSync(fd); }
    finally { fs.closeSync(fd); }
    fs.renameSync(tmp, file);
  } finally { try { fs.rmSync(tmp, { force: true }); } catch {} }
}

function projectKey(value) {
  return process.platform === 'win32' ? String(value).toLowerCase() : String(value);
}

function filterInventoryByProjects(data, authorizedProjects) {
  if (!data || data.version !== INVENTORY_VERSION || !Array.isArray(data.items)) return null;
  const authorized = new Set((authorizedProjects || []).map(projectKey));
  const items = data.items.filter(item => item.scope !== 'project' || (typeof item.project === 'string' && authorized.has(projectKey(item.project))));
  return { ...data, items };
}

function loadInventory(file, authorizedProjects) {
  return filterInventoryByProjects(readJson(file, null, MAX_DISCOVERY_BYTES), authorizedProjects);
}

function saveInventory(file, result, mode, authorizedProjects) {
  if (result.cancelled) return false;
  const authorized = new Set((authorizedProjects || []).map(projectKey));
  const items = (result.items || []).filter(item => item.scope !== 'project' || (typeof item.project === 'string' && authorized.has(projectKey(item.project))));
  writeJson(file, { version: INVENTORY_VERSION, mode, ...result, items });
  return true;
}

function loadHistory(file) {
  const data = readJson(file, { version: HISTORY_VERSION, entries: [] }, 4 * 1024 * 1024);
  return data?.version === HISTORY_VERSION && Array.isArray(data.entries) ? data.entries : [];
}

function appendHistory(file, entry) {
  const entries = loadHistory(file);
  const retained = [];
  let bytes = 32;
  for (const item of [entry, ...entries]) {
    const size = Buffer.byteLength(JSON.stringify(item)) + 1;
    if (size > 4 * 1024 * 1024 - 32) continue;
    if (retained.length >= 10000 || bytes + size > 4 * 1024 * 1024) break;
    retained.push(item); bytes += size;
  }
  writeJson(file, { version: HISTORY_VERSION, entries: retained });
}

const within = (file, root) => projectKey(file) === projectKey(root) || projectKey(file).startsWith(projectKey(root).endsWith(path.sep) ? projectKey(root) : projectKey(root) + path.sep);

function loadCheckpoint(file, allowedRoots, authorizedProjects) {
  let data;
  data = readJson(file, null, MAX_DISCOVERY_BYTES);
  if (data?.version !== 1 || !data.route || !Array.isArray(data.roots) || !Array.isArray(data.route.queue) || !Array.isArray(data.route.visited) || !Array.isArray(data.items) || !Array.isArray(data.skipped) || !Array.isArray(data.seen)) return null;
  if (data.roots.length > 26 || data.route.queue.length > 100000 || data.route.visited.length > 100000 || data.items.length > DISCOVERY_LIMITS.items || data.skipped.length > 100000 || data.seen.length > 2 * DISCOVERY_LIMITS.items) return null;
  if (!Number.isSafeInteger(data.route.cursor) || data.route.cursor < 0 || data.route.cursor > data.route.queue.length || !Number.isSafeInteger(data.route.index) || data.route.index < 0 || data.route.index > DISCOVERY_LIMITS.entries) return null;
  if (data.adaptersPending !== undefined && typeof data.adaptersPending !== 'boolean') return null;
  if (![data.totalFiles, data.totalBytes, data.totalCached, data.route.directories].every(value => Number.isSafeInteger(value) && value >= 0 && value <= 1000000000)) return null;
  if (!data.roots.every(root => typeof root === 'string' && path.isAbsolute(root) && allowedRoots.some(allowed => projectKey(root) === projectKey(allowed)))) return null;
  if (!data.route.queue.every(entry => entry && typeof entry.dir === 'string' && path.isAbsolute(entry.dir) && entry.dir.length <= 1024 && Number.isSafeInteger(entry.depth) && entry.depth >= 0 && entry.depth <= COMPLETE_DEPTH && data.roots.some(root => within(path.resolve(entry.dir), root)))) return null;
  if (!data.route.visited.every(dir => typeof dir === 'string' && path.isAbsolute(dir) && data.roots.some(root => within(path.resolve(dir), root)))) return null;
  if (!data.seen.every(file => typeof file === 'string' && path.isAbsolute(file) && data.roots.some(root => within(path.resolve(file), root)))) return null;
  if (!data.items.every(item => item && typeof item === 'object' && typeof item.id === 'string' && typeof item.type === 'string' && typeof item.tool === 'string' && (item.path == null || (typeof item.path === 'string' && path.isAbsolute(item.path) && data.roots.some(root => within(path.resolve(item.path), root)))))) return null;
  if (!data.skipped.every(item => item && typeof item.path === 'string' && item.path.length <= 1024 && typeof item.reason === 'string' && item.reason.length <= 100)) return null;
  if (!Array.isArray(data.projects) || data.projects.length > 50 || !data.projects.every(project => typeof project === 'string' && path.isAbsolute(project))) return null;
  if (!Array.isArray(data.tools) || data.tools.length > 6 || !data.tools.every(tool => ['claude-code', 'codex', 'cursor', 'gemini-cli', 'opencode', 'vscode'].includes(tool))) return null;
  if (data.excluded && (!Array.isArray(data.excluded) || data.excluded.length > 50 || !data.excluded.every(project => typeof project === 'string' && path.isAbsolute(project)))) return null;
  if (data.omitted && !Object.values(data.omitted).every(value => Number.isSafeInteger(value) && value >= 0)) return null;
  const authorized = new Set((authorizedProjects || []).map(projectKey));
  const revoked = (data.projects || []).filter(project => !authorized.has(projectKey(project)));
  data.projects = (data.projects || []).filter(project => authorized.has(projectKey(project)));
  data.excluded = [...new Set([...(data.excluded || []), ...revoked])];
  data.items = data.items.filter(item => !item.project || !revoked.some(project => within(item.path, project)));
  data.seen = data.seen.filter(file => !revoked.some(project => within(file, project)));
  data.skipped = data.skipped.filter(item => !revoked.some(project => within(item.path, project)));
  return data;
}

function saveCheckpoint(file, state) { writeJson(file, state); }
function clearCheckpoint(file) { fs.rmSync(file, { force: true }); }

module.exports = { INVENTORY_VERSION, HISTORY_VERSION, loadInventory, saveInventory, loadHistory, appendHistory, filterInventoryByProjects, loadCheckpoint, saveCheckpoint, clearCheckpoint };
