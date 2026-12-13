const { spawnSync } = require('node:child_process');

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const run = spawnSync(require('electron'), ['.'], { env, stdio: 'inherit' });
if (run.error) throw run.error;
process.exitCode = run.status ?? 1;
