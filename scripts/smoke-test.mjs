import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const electronBin = require('electron');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const env = { ...process.env, QM_SMOKE_TEST: '1' };
delete env.ELECTRON_RUN_AS_NODE;

const child = spawn(electronBin, [path.join(root, 'scripts/smoke-main.cjs'), '--no-sandbox'], {
  cwd: root,
  env,
  stdio: 'inherit',
});

child.on('exit', (code) => {
  process.exit(code ?? 1);
});
