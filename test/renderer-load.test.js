const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('scripts da interface podem carregar juntos sem declarações repetidas', () => {
  const dir = path.join(__dirname, '..', 'renderer');
  const source = fs.readFileSync(path.join(dir, 'command-ui.js'), 'utf8') + '\n' + fs.readFileSync(path.join(dir, 'app.js'), 'utf8');
  assert.doesNotThrow(() => new vm.Script(source));
});
test('interface informa os bloqueios antes de oferecer importação, instalação, atualização ou restauração', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8');
  assert.match(source, /Importação, instalação, atualização e restauração de Skills bloqueadas até haver scanner aprovado/);
  for (const control of ['updateAllSkills', 'importTab', 'internetTab']) assert.match(source, new RegExp(`\\$\\('${control}'\\)\\.disabled = true`));
  assert.match(source, /restore\.disabled = true/);
  assert.doesNotMatch(source, /button\.textContent = 'DESFAZER'/);
});
