const fs = require('node:fs');
const path = require('node:path');

const INVENTORY_VERSION = 1;
const HISTORY_VERSION = 1;

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8');
  fs.renameSync(tmp, file);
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
  return filterInventoryByProjects(readJson(file, null), authorizedProjects);
}

function saveInventory(file, result, mode, authorizedProjects) {
  if (result.cancelled) return false;
  const authorized = new Set((authorizedProjects || []).map(projectKey));
  const items = (result.items || []).filter(item => item.scope !== 'project' || (typeof item.project === 'string' && authorized.has(projectKey(item.project))));
  writeJson(file, { version: INVENTORY_VERSION, mode, ...result, items });
  return true;
}

function loadHistory(file) {
  const data = readJson(file, { version: HISTORY_VERSION, entries: [] });
  return data?.version === HISTORY_VERSION && Array.isArray(data.entries) ? data.entries : [];
}

function appendHistory(file, entry) {
  const entries = loadHistory(file);
  writeJson(file, { version: HISTORY_VERSION, entries: [entry, ...entries].slice(0, 10000) });
}

module.exports = { INVENTORY_VERSION, HISTORY_VERSION, loadInventory, saveInventory, loadHistory, appendHistory, filterInventoryByProjects };
