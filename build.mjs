import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const dist = path.join(root, 'dist');

// 所有产物均为确定性覆盖写入，无需先整目录删除（避免外部文件保护钩子拦截构建）
fs.mkdirSync(path.join(dist, 'vendor', 'fonts'), { recursive: true });
fs.mkdirSync(path.join(dist, 'mermaid'), { recursive: true });

// 1. Bundle renderer (marked + DOMPurify + KaTeX + highlight.js + our clean-room UI)
await esbuild.build({
  entryPoints: [path.join(root, 'src/renderer/app.js')],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  legalComments: 'none',
  outfile: path.join(dist, 'renderer.js'),
  logLevel: 'info',
});

// 2. Bundle Mermaid into a single local ES module (all diagram chunks inlined, zero runtime network)
await esbuild.build({
  stdin: {
    contents: "import mermaid from 'mermaid'; export default mermaid;",
    resolveDir: root,
    loader: 'js',
  },
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  splitting: false,
  legalComments: 'none',
  outfile: path.join(dist, 'mermaid', 'mermaid.esm.js'),
  logLevel: 'info',
});

// Verify the mermaid bundle has no external bare/URL imports left
const mermaidCode = fs.readFileSync(path.join(dist, 'mermaid', 'mermaid.esm.js'), 'utf8');
const externalImports = [...mermaidCode.matchAll(/(?:import|export)\s*[^'"]*from\s*["']([^"']+)["']/g)]
  .map((m) => m[1])
  .filter((s) => !s.startsWith('data:'));
if (externalImports.length) {
  throw new Error('Mermaid bundle still has external imports: ' + externalImports.join(', '));
}

// 3. Copy static HTML/CSS and local vendor assets
fs.copyFileSync(path.join(root, 'src/renderer/index.html'), path.join(dist, 'index.html'));
fs.copyFileSync(path.join(root, 'src/renderer/styles.css'), path.join(dist, 'styles.css'));
fs.copyFileSync(path.join(root, 'assets/icon.png'), path.join(dist, 'icon.png'));
fs.copyFileSync(
  path.join(root, 'node_modules/katex/dist/katex.min.css'),
  path.join(dist, 'vendor/katex.min.css'),
);
fs.copyFileSync(
  path.join(root, 'node_modules/highlight.js/styles/github.min.css'),
  path.join(dist, 'vendor/hljs-github.min.css'),
);
fs.copyFileSync(
  path.join(root, 'node_modules/highlight.js/styles/github-dark.min.css'),
  path.join(dist, 'vendor/hljs-github-dark.min.css'),
);

// Only woff2 fonts are needed by modern Chromium (Electron); keeps package lean and complete.
const fontsDir = path.join(root, 'node_modules/katex/dist/fonts');
for (const f of fs.readdirSync(fontsDir)) {
  if (f.endsWith('.woff2')) {
    fs.copyFileSync(path.join(fontsDir, f), path.join(dist, 'vendor/fonts', f));
  }
}

// 4. Collect third-party open-source LICENSE texts (compliance requirement)
const depLicenses = [];
for (const pkg of ['marked', 'dompurify', 'katex', 'highlight.js', 'mermaid']) {
  const pkgDir = path.join(root, 'node_modules', pkg);
  const pj = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8'));
  const licFile = ['LICENSE', 'LICENSE.md', 'LICENSE.txt', 'license'].find((name) =>
    fs.existsSync(path.join(pkgDir, name)),
  );
  const text = licFile ? fs.readFileSync(path.join(pkgDir, licFile), 'utf8') : `License: ${pj.license}`;
  depLicenses.push(`================================================================\n${pkg}@${pj.version} (License: ${pj.license})\n================================================================\n${text.trim()}\n`);
}
const licensesText = 'Third-party open-source licenses used by 青墨 Markdown\n\n' + depLicenses.join('\n\n');
// 同步写入 dist（随包合规副本）与仓库根目录（GitHub 在线查看链接指向的文件）
fs.writeFileSync(path.join(dist, 'THIRD_PARTY_LICENSES.txt'), licensesText, 'utf8');
fs.writeFileSync(path.join(root, 'THIRD_PARTY_LICENSES.txt'), licensesText, 'utf8');

const sizeMB = (p) => (fs.statSync(p).size / 1024 / 1024).toFixed(2) + ' MB';
console.log('\nBuild complete ->', dist);
console.log('  renderer.js       :', sizeMB(path.join(dist, 'renderer.js')));
console.log('  mermaid.esm.js    :', sizeMB(path.join(dist, 'mermaid/mermaid.esm.js')));
console.log('  katex fonts (woff2):', fs.readdirSync(path.join(dist, 'vendor/fonts')).length, 'files');
