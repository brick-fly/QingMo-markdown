import path from 'node:path';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

delete process.env.ELECTRON_RUN_AS_NODE;
// 未配置代码签名证书时禁用自动搜索，避免 electron-builder 去 GitHub 下载 winCodeSign
process.env.CSC_IDENTITY_AUTO_DISCOVERY = 'false';

const { build, Platform, Arch } = require('electron-builder');

const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const electronDistAbs = path.resolve(root, pkg.build.electronDist);

// 每次写入全新的构建目录，避免清空旧目录时触发回收站或外部句柄占用冲突
const stamp = Date.now();
const outDir = path.join(root, '.pack-out', `pkg-${stamp}`);

console.log('Using local Electron dist:', electronDistAbs);
console.log('electron-builder version:', require('electron-builder/package.json').version);
console.log('Fresh build output dir:', outDir);

build({
  projectDir: root,
  targets: Platform.WINDOWS.createTarget(['nsis', 'zip'], Arch.x64),
  config: {
    ...pkg.build,
    electronDist: electronDistAbs,
    directories: { output: outDir },
    publish: null,
  },
})
  .then((files) => {
    // 复制安装包与便携 ZIP 到固定交付目录（直接覆盖文件内容，不删目录）
    const deliverDir = path.join(root, 'deliverables');
    fs.mkdirSync(deliverDir, { recursive: true });

    const installer = files.find((f) => f.endsWith('.exe') && !f.includes('__uninstaller'));
    const zip = files.find((f) => f.endsWith('.zip'));
    const finalInstaller = path.join(deliverDir, path.basename(installer));
    const finalZip = path.join(deliverDir, path.basename(zip));
    fs.copyFileSync(installer, finalInstaller);
    fs.copyFileSync(zip, finalZip);

    const unpackedExe = path.join(outDir, 'win-unpacked', `${pkg.build.productName || pkg.build.appId}.exe`);
    fs.writeFileSync(
      path.join(root, 'last-build.json'),
      JSON.stringify({ outDir, unpackedExe, installer: finalInstaller, zip: finalZip, buildDirExe: installer }, null, 2),
      'utf8',
    );

    console.log('\nPackage succeeded.');
    console.log('  NSIS installer :', finalInstaller);
    console.log('  Portable zip   :', finalZip);
    console.log('  Unpacked exe   :', unpackedExe);
  })
  .catch((err) => {
    console.error('Package failed:', err);
    process.exit(1);
  });
