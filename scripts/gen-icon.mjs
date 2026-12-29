import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const electronBin = require('electron');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;

const c = spawn(electronBin, [path.join(root, 'scripts/gen-icon.cjs'), '--no-sandbox'], { cwd: root, env, stdio: 'inherit' });
c.on('exit', (code) => process.exit(code ?? 0));
