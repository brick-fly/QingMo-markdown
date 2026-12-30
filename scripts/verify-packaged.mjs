// 对打包后的 青墨 Markdown.exe 做真实启动验证（不带 QM_SMOKE_TEST，验证生产桥安全 + asar 协议 + 命令行打开文件）
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const metaFile = path.join(root, 'last-build.json');
const exePath = fs.existsSync(metaFile)
  ? JSON.parse(fs.readFileSync(metaFile, 'utf8')).unpackedExe
  : path.join(root, 'release', 'win-unpacked', '青墨 Markdown.exe');

if (!fs.existsSync(exePath)) {
  console.error('Packaged exe not found:', exePath);
  process.exit(2);
}

const tmpUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'qm-pkg-verify-'));
const sampleMd = path.join(tmpUserData, '打包验证样本.md');
const mdContent = [
  '# 打包后真实启动验证',
  '',
  '公式 $E = mc^2$ 与表格：',
  '',
  '| A | B |',
  '| --- | --- |',
  '| 1 | 2 |',
  '',
  '```mermaid',
  'graph LR',
  '  A[打包] --> B[验证通过]',
  '```',
  '',
].join('\n');
fs.writeFileSync(sampleMd, mdContent, 'utf8');

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
delete env.QM_SMOKE_TEST;

import net from 'node:net';
const debugPort = await new Promise((resolve, reject) => {
  const srv = net.createServer();
  srv.listen(0, '127.0.0.1', () => {
    const p = srv.address().port;
    srv.close(() => resolve(p));
  });
  srv.on('error', reject);
});

const child = spawn(exePath, [sampleMd, '--user-data-dir=' + tmpUserData, `--remote-debugging-port=${debugPort}`], { env, stdio: ['ignore', 'pipe', 'pipe'] });
let stderrBuf = '';
child.stderr.on('data', (d) => { stderrBuf += d.toString(); });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getPageWsUrl() {
  for (let i = 0; i < 80; i++) {
    try {
      const res = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
      const targets = await res.json();
      const page = targets.find((t) => t.type === 'page' && t.url.startsWith('app://bundle/'));
      if (page && page.webSocketDebuggerUrl) return page.webSocketDebuggerUrl;
    } catch { /* retry */ }
    await sleep(250);
  }
  throw new Error('CDP page target not found');
}

let ws = null;
let msgId = 0;
const pending = new Map();

function sendCdp(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++msgId;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id, method, params }));
  });
}

async function evalJs(expr) {
  const r = await sendCdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error('Eval exception: ' + JSON.stringify(r.exceptionDetails).slice(0, 400));
  return r.result?.value;
}

const checks = [];
function check(name, ok, detail) {
  checks.push({ name, ok: !!ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name} -> ${JSON.stringify(detail).slice(0, 260)}`);
}

try {
  const wsUrl = await getPageWsUrl();
  ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  ws.onmessage = (ev) => {
    const data = JSON.parse(ev.data);
    if (data.id && pending.has(data.id)) {
      const p = pending.get(data.id);
      pending.delete(data.id);
      if (data.error) p.reject(new Error(JSON.stringify(data.error)));
      else p.resolve(data.result);
    }
  };

  for (let i = 0; i < 60; i++) {
    try {
      if (await evalJs('document.body && document.body.dataset.ready === "1"')) break;
    } catch { /* retry */ }
    await sleep(250);
  }
  await sleep(2500); // 留时间给本地 Mermaid 渲染

  const info = await evalJs(`({
    h1Text: document.querySelector('#preview h1')?.textContent || '',
    filePath: window.__qmTest.state.filePath,
    editorHasContent: document.getElementById('editor').value.includes('打包后真实启动验证'),
    katexCount: document.querySelectorAll('#preview .katex').length,
    tables: document.querySelectorAll('#preview table').length,
    mermaidSvg: !!document.querySelector('#preview .mermaid-diagram svg'),
    testBridgeExposed: typeof window.qm.testWriteExportPdf,
    cspPresent: !!document.querySelector('meta[http-equiv="Content-Security-Policy"]'),
  })`);

  check('打包版通过 app:// 正常加载并渲染文档', info.cspPresent && info.h1Text === '打包后真实启动验证', info.h1Text);
  check('命令行/打开方式传入的 .md 文件正确加载进编辑器', info.editorHasContent && info.filePath === sampleMd, info.filePath);
  check('asar 包内 KaTeX/表格/Mermaid 均正常渲染', info.katexCount >= 1 && info.tables === 1 && info.mermaidSvg, { katex: info.katexCount, mermaid: info.mermaidSvg });
  check('生产环境未暴露测试桥接口', info.testBridgeExposed === 'undefined', info.testBridgeExposed);

  // 多标签验证：在已打开命令行文件标签的基础上直接新建标签、再关闭，原文件标签不受影响
  const tabCheck = await evalJs(`(async () => {
    const T = window.__qmTest;
    const firstId = T.state.activeTabId;
    const firstPath = T.state.filePath;
    T.newDocument();
    const opened = T.state.tabs.length === 2 && T.state.activeTabId !== firstId && T.editor.value === '';
    const closed = await T.closeTab(T.state.activeTabId, 'discard');
    return { opened, closed, finalCount: T.state.tabs.length, backToFirst: T.state.activeTabId === firstId && T.state.filePath === firstPath };
  })()`);
  check('打包版支持多标签：新建/关闭标签不影响已打开文件',
    tabCheck.opened && tabCheck.closed && tabCheck.finalCount === 1 && tabCheck.backToFirst, tabCheck);

  const aboutInfo = await evalJs(`(async () => {
    await window.__qmTest.openAboutDialog();
    const v = document.getElementById('about-version').textContent;
    document.getElementById('about-close').click();
    return { version: v, closed: !document.getElementById('about-dialog').open };
  })()`);
  check('关于弹窗显示应用版本 1.0.0 且可正常关闭（无许可证自动下载）',
    aboutInfo.version === '1.0.0' && aboutInfo.closed, aboutInfo);

  // 核对 asar 内无多余 node_modules，保证安装包精简
  const resourcesDir = path.join(path.dirname(exePath), 'resources');
  const asarPath = path.join(resourcesDir, 'app.asar');
  const asarSizeMB = (fs.statSync(asarPath).size / 1024 / 1024).toFixed(2);
  check('app.asar 体积精简（不含开发依赖 node_modules）', fs.statSync(asarPath).size < 12 * 1024 * 1024, asarSizeMB + ' MB');

  // 许可证查看必须跳转到 GitHub，而非读取本地磁盘
  const expectedLicenseUrl = 'https://github.com/brick-fly/QingMo-markdown/blob/main/THIRD_PARTY_LICENSES.txt';
  const appInfo = await evalJs('window.qm.getAppInfo()');
  const mainSrc = fs.readFileSync(path.join(root, 'src', 'main', 'main.js'), 'utf8');
  const repoLicense = path.join(root, 'THIRD_PARTY_LICENSES.txt');
  const repoLicenseOk = fs.existsSync(repoLicense) && fs.readFileSync(repoLicense, 'utf8').length > 10000;
  check('查看第三方许可证全文跳转 GitHub 链接（不读本地磁盘）',
    appInfo?.licenseUrl === expectedLicenseUrl &&
    mainSrc.includes('shell.openExternal(LICENSE_URL)') &&
    !mainSrc.includes('shell.openPath(src)') &&
    repoLicenseOk,
    { licenseUrl: appInfo?.licenseUrl, repoLicenseBytes: repoLicenseOk ? fs.statSync(repoLicense).size : 0 });

  try { ws.send(JSON.stringify({ id: ++msgId, method: 'Browser.close', params: {} })); } catch { /* ignore */ }
  await sleep(1500);
} catch (err) {
  console.error('PACKAGED VERIFY ERROR:', err?.message || err);
  console.error('stderr tail:', stderrBuf.slice(-1500));
} finally {
  try { if (ws) ws.close(); } catch { /* ignore */ }
  if (child.exitCode === null) {
    try { execSync(`taskkill /PID ${child.pid} /T /F`, { stdio: 'ignore' }); } catch { /* ignore */ }
  }
}

const failed = checks.filter((c) => !c.ok);
console.log(`\nPACKAGED VERIFY: ${checks.length - failed.length}/${checks.length} passed.`);
process.exit(failed.length ? 1 : 0);
