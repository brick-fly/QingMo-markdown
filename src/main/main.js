// 青墨 Markdown —— Electron 主进程
// 设计要点：
//  1. 使用自定义 app:// 协议加载本地页面与静态资源（支持 ES Module、fetch，避免 file:// 的 CORS 限制）
//  2. app://img/?p=... 安全地提供本地图片预览（仅允许常见图片扩展名）
//  3. 真实磁盘文件读写（原子写入）、图片落盘 assets/、自包含 HTML 导出、隐藏窗口 printToPDF 导出 PDF
const { app, BrowserWindow, Menu, ipcMain, dialog, shell, protocol, net } = require('electron');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { pathToFileURL } = require('url');

const APP_ROOT = path.resolve(__dirname, '..', '..', 'dist');
const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.bmp', '.ico', '.avif']);
const ALLOWED_SETTING_KEYS = new Set(['theme', 'wordWrap', 'syncScroll', 'fontSize', 'viewMode']);

const MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.avif': 'image/avif',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
  },
]);

// ---------- 持久化设置与最近文件 ----------
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
const recoveryFile = () => path.join(app.getPath('userData'), 'recovery-draft.json');
let settings = {
  recentFiles: [],
  theme: 'light',
  wordWrap: true,
  syncScroll: true,
  fontSize: 14.5,
  lastDir: '',
};
let settingsWriteTimer = null;

function loadSettings() {
  try {
    if (fs.existsSync(settingsFile())) {
      settings = { ...settings, ...JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) };
    }
  } catch { /* 配置损坏时使用默认值 */ }
  if (!Array.isArray(settings.recentFiles)) settings.recentFiles = [];
}

function persistSettings() {
  clearTimeout(settingsWriteTimer);
  settingsWriteTimer = setTimeout(() => {
    try {
      const tmp = settingsFile() + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(settings, null, 2), 'utf8');
      fs.renameSync(tmp, settingsFile());
    } catch (err) {
      console.error('persistSettings failed:', err);
    }
  }, 200);
}

function touchRecent(filePath) {
  if (!filePath) return;
  settings.recentFiles = [filePath, ...settings.recentFiles.filter((p) => p !== filePath)].slice(0, 20);
  settings.lastDir = path.dirname(filePath);
  persistSettings();
  rebuildMenu();
}

// ---------- 命令行文件参数 ----------
function findMarkdownArg(argv) {
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (!a || a.startsWith('-')) continue;
    try {
      if (/\.(md|markdown|txt)$/i.test(a) && fs.existsSync(a) && fs.statSync(a).isFile()) {
        return path.resolve(a);
      }
    } catch { /* ignore */ }
  }
  return null;
}

let initialFilePath = null;
let mainWindow = null;
let mainWindowDirty = false;
let allowWindowClose = false;
let appReadyDone = false;

// 原子写入（临时文件 + 重命名），避免中途崩溃截断用户原文件
function writeFileAtomicSync(target, content) {
  const dir = path.dirname(target);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `.${path.basename(target)}.${process.pid}.${Date.now()}.qm-tmp`);
  fs.writeFileSync(tmp, content, 'utf8');
  try {
    fs.renameSync(tmp, target);
  } catch (err) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ }
    throw err;
  }
}

function readTextFileSync(filePath) {
  let text = fs.readFileSync(filePath, 'utf8');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1); // 去 BOM
  return text;
}

function safeBasename(name) {
  return String(name || 'image.png').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim() || 'image.png';
}

function storeImageBuffer(buf, ext, originalName, docDir) {
  const targetDir = docDir && fs.existsSync(docDir)
    ? path.join(docDir, 'assets')
    : path.join(app.getPath('userData'), 'images');
  fs.mkdirSync(targetDir, { recursive: true });
  const isInsideDoc = !!(docDir && path.resolve(targetDir) === path.resolve(docDir, 'assets'));

  let filename;
  if (originalName) {
    const base = safeBasename(originalName);
    filename = base;
    let n = 1;
    while (fs.existsSync(path.join(targetDir, filename))) {
      const existing = fs.readFileSync(path.join(targetDir, filename));
      if (existing.equals(buf)) break;
      const extName = path.extname(base);
      const stem = path.basename(base, extName);
      filename = `${stem}-${++n}${extName}`;
    }
  } else {
    const hash = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 10);
    filename = `paste-${hash}.${ext}`;
  }

  const absPath = path.join(targetDir, filename);
  if (!fs.existsSync(absPath)) fs.writeFileSync(absPath, buf);
  const relPath = isInsideDoc ? `assets/${filename}` : absPath.replace(/\\/g, '/');
  return { ok: true, relPath, absPath, isInsideDoc };
}

// ---------- 自定义协议处理 ----------
function setupProtocolHandler() {
  protocol.handle('app', async (request) => {
    try {
      const u = new URL(request.url);
      if (u.hostname === 'img') {
        const p = u.searchParams.get('p') || '';
        const ext = path.extname(p).toLowerCase();
        if (!IMAGE_EXTS.has(ext)) return new Response('Forbidden', { status: 403 });
        const data = await fs.promises.readFile(p);
        return new Response(new Uint8Array(data), {
          status: 200,
          headers: {
            'Content-Type': MIME_MAP[ext] || 'application/octet-stream',
            'Cache-Control': 'no-cache',
            'Access-Control-Allow-Origin': '*',
          },
        });
      }

      // 应用静态资源：仅允许 APP_ROOT 内部路径
      let rel = decodeURIComponent(u.pathname).replace(/^\/+/, '') || 'index.html';
      const full = path.resolve(APP_ROOT, rel);
      if (full !== APP_ROOT && !full.startsWith(APP_ROOT + path.sep)) {
        return new Response('Forbidden', { status: 403 });
      }
      const data = await fs.promises.readFile(full);
      const ext = path.extname(full).toLowerCase();
      return new Response(new Uint8Array(data), {
        status: 200,
        headers: {
          'Content-Type': MIME_MAP[ext] || 'application/octet-stream',
          'Cache-Control': 'no-cache',
        },
      });
    } catch (err) {
      return new Response('Not Found: ' + (err?.message || ''), { status: 404 });
    }
  });
}

// ---------- 自包含导出 CSS（内联全部 KaTeX woff2 字体） ----------
let cachedExportCssBase = null;

function getExportCssBase() {
  if (cachedExportCssBase) return cachedExportCssBase;
  const baseCss = fs.readFileSync(path.join(APP_ROOT, 'styles.css'), 'utf8');
  const hljsCss = fs.readFileSync(path.join(APP_ROOT, 'vendor/hljs-github.min.css'), 'utf8');
  let katexCss = fs.readFileSync(path.join(APP_ROOT, 'vendor/katex.min.css'), 'utf8');
  const fontsDir = path.join(APP_ROOT, 'vendor', 'fonts');
  let replaced = 0;

  katexCss = katexCss.replace(/src:url\(fonts\/([^)]+\.woff2)\)[^}]*/g, (fullMatch, fileName) => {
    const fp = path.join(fontsDir, fileName);
    if (!fs.existsSync(fp)) return fullMatch;
    replaced++;
    const b64 = fs.readFileSync(fp).toString('base64');
    return `src:url(data:font/woff2;base64,${b64}) format("woff2")`;
  });
  console.log(`[export] Inlined ${replaced} KaTeX woff2 fonts`);

  const overrides = `
html, body { height: auto !important; overflow: visible !important; }
body { margin: 0 !important; background: #faf9f6 !important; color: #2b2e2b !important; }
.export-body { padding: 32px 24px 56px !important; }
.export-body .markdown-body { max-width: 840px !important; background: transparent !important; }
.code-copy { display: none !important; }
.mermaid-diagram svg { max-width: 100% !important; }
`;
  cachedExportCssBase = baseCss + '\n' + hljsCss + '\n' + katexCss + '\n' + overrides;
  return cachedExportCssBase;
}

async function buildPrintHtml(fullHtml) {
  // 注入精确 @page 边距规则，配合 printToPDF marginType: 'none' 获得一致的 A4 版式
  const pageCss = `@page { size: A4; margin: 14mm 15mm; } body { background: #ffffff !important; } .export-body { padding: 0 !important; }`;
  return fullHtml.replace('</style>', pageCss + '\n</style>');
}

function defaultSaveDir() {
  if (settings.lastDir && fs.existsSync(settings.lastDir)) return settings.lastDir;
  return app.getPath('documents');
}

// ---------- 窗口与菜单 ----------
function sendMenu(cmd, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('menu-command', cmd, payload);
  }
}

function buildRecentSubmenu() {
  if (!settings.recentFiles.length) return [{ label: '（无）', enabled: false }];
  const items = settings.recentFiles.slice(0, 10).map((fp) => ({
    label: path.basename(fp),
    sublabel: path.dirname(fp),
    click: () => sendMenu('open-path', fp),
  }));
  items.push({ type: 'separator' }, { label: '清空最近打开', click: () => { settings.recentFiles = []; persistSettings(); rebuildMenu(); } });
  return items;
}

function rebuildMenu() {
  if (!app.isReady()) return;
  const template = [
    {
      label: '文件',
      submenu: [
        { label: '新建标签页', accelerator: 'CmdOrCtrl+N', click: () => sendMenu('new') },
        { label: '打开…（可多选）', accelerator: 'CmdOrCtrl+O', click: () => sendMenu('open') },
        { label: '最近打开', submenu: buildRecentSubmenu() },
        { type: 'separator' },
        { label: '保存', accelerator: 'CmdOrCtrl+S', click: () => sendMenu('save') },
        { label: '另存为…', accelerator: 'Shift+CmdOrCtrl+S', click: () => sendMenu('save-as') },
        { label: '全部保存（已落盘文件）', click: () => sendMenu('save-all') },
        { type: 'separator' },
        { label: '导出 HTML', accelerator: 'CmdOrCtrl+E', click: () => sendMenu('export-html') },
        { label: '导出 PDF', accelerator: 'Shift+CmdOrCtrl+P', click: () => sendMenu('export-pdf') },
        { type: 'separator' },
        { label: '关闭当前标签页', accelerator: 'CmdOrCtrl+W', click: () => sendMenu('close-tab') },
        { label: '关闭窗口', accelerator: 'CmdOrCtrl+Shift+W', click: () => mainWindow?.close() },
      ],
    },
    {
      label: '编辑',
      submenu: [
        { role: 'undo', label: '撤销' },
        { role: 'redo', label: '重做' },
        { type: 'separator' },
        { role: 'cut', label: '剪切' },
        { role: 'copy', label: '复制' },
        { role: 'paste', label: '粘贴' },
        { role: 'selectAll', label: '全选' },
      ],
    },
    {
      label: '视图',
      submenu: [
        { label: '编辑器', accelerator: 'Ctrl+Alt+1', click: () => sendMenu('view-mode', 'edit') },
        { label: '编辑器/预览', accelerator: 'Ctrl+Alt+2', click: () => sendMenu('view-mode', 'split') },
        { label: '预览', accelerator: 'Ctrl+Alt+3', click: () => sendMenu('view-mode', 'preview') },
        { type: 'separator' },
        { label: '大纲侧边栏', accelerator: 'CmdOrCtrl+Shift+O', click: () => sendMenu('outline') },
        { label: '切换浅色/深色主题', accelerator: 'Shift+CmdOrCtrl+L', click: () => sendMenu('theme') },
        { type: 'separator' },
        { role: 'toggleDevTools', label: '开发者工具', accelerator: 'F12' },
      ],
    },
    {
      label: '帮助',
      submenu: [
        { label: '语法与快捷键速查', accelerator: 'F1', click: () => sendMenu('help') },
        { label: '关于青墨 Markdown', click: () => sendMenu('about') },
        { type: 'separator' },
        {
          // 仅在用户主动点击时，用系统默认文本查看器打开随包许可证文件，不导出任何副本
          // 打包后 asar 内是虚拟路径，shell.openPath 无法打开；extraResources 将其释放为真实文件
          label: '查看第三方许可证全文',
          click: async () => {
            const candidates = [];
            if (app.isPackaged) candidates.push(path.join(process.resourcesPath, 'THIRD_PARTY_LICENSES.txt'));
            candidates.push(path.join(APP_ROOT, 'THIRD_PARTY_LICENSES.txt'));
            const src = candidates.find((p) => fs.existsSync(p));
            if (!src) {
              dialog.showErrorBox('打开失败', '未找到随包许可证文件 THIRD_PARTY_LICENSES.txt');
              return;
            }
            const errMsg = await shell.openPath(src);
            if (errMsg) dialog.showErrorBox('打开失败', errMsg);
          },
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 820,
    minHeight: 560,
    title: '青墨 Markdown',
    icon: path.join(APP_ROOT, 'icon.png'),
    backgroundColor: '#efeee9',
    show: false,
    autoHideMenuBar: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      webSecurity: true,
      spellcheck: false,
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('app://bundle/')) {
      e.preventDefault();
      if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    }
  });

  mainWindow.on('close', (e) => {
    if (allowWindowClose) return;
    if (!mainWindowDirty) {
      allowWindowClose = true;
      return;
    }
    // 多标签下由渲染层逐个处理脏标签（保存/不保存/取消），取消则中止整个关窗流程
    e.preventDefault();
    sendMenu('close-window-request');
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  mainWindow.loadURL('app://bundle/index.html');
}

// ---------- IPC 注册 ----------
function registerIpc() {
  ipcMain.handle('app:info', () => {
    let version = app.getVersion();
    try {
      version = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'package.json'), 'utf8')).version || version;
    } catch { /* 使用 app.getVersion() 兜底 */ }
    return {
      version,
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node,
    };
  });
  ipcMain.handle('settings:get', () => ({ ...settings }));
  ipcMain.handle('settings:set', (_e, key, value) => {
    if (!ALLOWED_SETTING_KEYS.has(key)) return false;
    settings[key] = value;
    persistSettings();
    return true;
  });

  ipcMain.handle('file:openDialog', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
      title: '打开 Markdown 文件（可多选，在新标签页中打开）',
      defaultPath: defaultSaveDir(),
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'Markdown 文档', extensions: ['md', 'markdown', 'txt'] },
        { name: '所有文件', extensions: ['*'] },
      ],
    });
    if (canceled || !filePaths.length) return { canceled: true };
    const files = [];
    for (const fp of filePaths) {
      try {
        files.push({ filePath: path.resolve(fp), content: readTextFileSync(fp) });
        touchRecent(fp);
      } catch (err) {
        files.push({ filePath: fp, error: err.message });
      }
    }
    const first = files[0] || {};
    return { canceled: false, files, filePath: first.filePath, content: first.content };
  });

  ipcMain.handle('file:read', async (_e, filePath) => {
    try {
      const resolved = path.resolve(String(filePath));
      if (!fs.statSync(resolved).isFile()) return { ok: false, error: '目标不是文件' };
      const content = readTextFileSync(resolved);
      touchRecent(resolved);
      return { ok: true, filePath: resolved, content };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('file:save', async (_e, { filePath, content }) => {
    try {
      const resolved = path.resolve(String(filePath));
      writeFileAtomicSync(resolved, String(content));
      touchRecent(resolved);
      return { ok: true, filePath: resolved };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('file:saveAs', async (_e, { defaultName, content }) => {
    const safeName = safeBasename(defaultName || '未命名.md');
    const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
      title: '另存为 Markdown',
      defaultPath: path.join(defaultSaveDir(), safeName.toLowerCase().endsWith('.md') ? safeName : safeName + '.md'),
      filters: [
        { name: 'Markdown 文档', extensions: ['md'] },
        { name: '文本文件', extensions: ['txt'] },
      ],
    });
    if (canceled || !filePath) return { canceled: true };
    try {
      writeFileAtomicSync(filePath, String(content));
      touchRecent(filePath);
      return { canceled: false, filePath };
    } catch (err) {
      return { canceled: true, error: err.message };
    }
  });

  ipcMain.handle('recent:touch', (_e, fp) => { touchRecent(fp); return true; });
  ipcMain.handle('recent:list', () => settings.recentFiles);
  ipcMain.handle('recent:remove', (_e, fp) => {
    settings.recentFiles = settings.recentFiles.filter((p) => p !== fp);
    persistSettings();
    rebuildMenu();
    return settings.recentFiles;
  });
  ipcMain.handle('recent:clear', () => {
    settings.recentFiles = [];
    persistSettings();
    rebuildMenu();
    return [];
  });

  ipcMain.handle('image:save', async (_e, { base64, ext, docDir }) => {
    try {
      const cleanExt = String(ext || 'png').toLowerCase().replace(/[^a-z0-9]/g, '') || 'png';
      const buf = Buffer.from(String(base64 || ''), 'base64');
      if (!buf.length || buf.length > 50 * 1024 * 1024) return { ok: false, error: '图片为空或超过 50MB 限制' };
      return storeImageBuffer(buf, cleanExt, null, docDir);
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('image:pick', async (_e, { docDir }) => {
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
      title: '选择图片',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: '图片文件', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'ico'] }],
    });
    if (canceled || !filePaths.length) return { canceled: true };
    try {
      const files = filePaths.map((fp) => {
        const buf = fs.readFileSync(fp);
        const r = storeImageBuffer(buf, path.extname(fp).slice(1).toLowerCase(), path.basename(fp), docDir);
        return { ...r, alt: path.basename(r.relPath).replace(/\.[^.]+$/, '') };
      });
      return { canceled: false, files };
    } catch (err) {
      return { canceled: true, error: err.message };
    }
  });

  ipcMain.handle('image:importPaths', async (_e, { paths, docDir }) => {
    const files = [];
    for (const fp of paths || []) {
      try {
        const buf = fs.readFileSync(fp);
        const r = storeImageBuffer(buf, path.extname(fp).slice(1).toLowerCase(), path.basename(fp), docDir);
        files.push({ ...r, alt: path.basename(r.relPath).replace(/\.[^.]+$/, '') });
      } catch { /* 跳过无法读取的文件 */ }
    }
    return { files };
  });

  ipcMain.handle('export:css', (_e, forPrint) => {
    const base = getExportCssBase();
    return forPrint ? base + '\n@media print { body { background: #fff !important; } }\n' : base;
  });

  ipcMain.handle('export:inlineImages', async (_e, items) => {
    const out = {};
    for (const item of items || []) {
      try {
        if (item.isLocal && item.path) {
          const data = await fs.promises.readFile(item.path);
          const ext = path.extname(item.path).toLowerCase();
          out[item.index] = `data:${MIME_MAP[ext] || 'application/octet-stream'};base64,${data.toString('base64')}`;
        } else if (item.src && /^https?:\/\//i.test(item.src)) {
          const res = await net.fetch(item.src, { signal: AbortSignal.timeout(15000) });
          if (res.ok) {
            const ct = res.headers.get('content-type') || 'image/png';
            const buf = Buffer.from(await res.arrayBuffer());
            out[item.index] = `data:${ct.split(';')[0]};base64,${buf.toString('base64')}`;
          }
        }
      } catch { /* 单张图片失败时保留原引用 */ }
    }
    return out;
  });

  ipcMain.handle('export:html', async (_e, { defaultName, html }) => {
    const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
      title: '导出为 HTML',
      defaultPath: path.join(defaultSaveDir(), safeBasename(defaultName || 'document.html')),
      filters: [{ name: 'HTML 网页', extensions: ['html'] }],
    });
    if (canceled || !filePath) return { canceled: true };
    try {
      writeFileAtomicSync(filePath, String(html));
      return { canceled: false, filePath };
    } catch (err) {
      return { canceled: true, error: err.message };
    }
  });

  ipcMain.handle('export:pdf', async (_e, { defaultName, html }) => {
    const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
      title: '导出为 PDF',
      defaultPath: path.join(defaultSaveDir(), safeBasename(defaultName || 'document.pdf')),
      filters: [{ name: 'PDF 文档', extensions: ['pdf'] }],
    });
    if (canceled || !filePath) return { canceled: true };

    const tempHtml = path.join(os.tmpdir(), `qm-print-${process.pid}-${Date.now()}.html`);
    let pdfWin = null;
    try {
      fs.writeFileSync(tempHtml, await buildPrintHtml(html), 'utf8');
      pdfWin = new BrowserWindow({
        show: false,
        width: 900,
        height: 1200,
        webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true },
      });
      await pdfWin.loadFile(tempHtml);
      await pdfWin.webContents.executeJavaScript(
        'document.fonts ? document.fonts.ready.then(() => true) : true',
      );
      const pdfData = await pdfWin.webContents.printToPDF({
        printBackground: true,
        pageSize: 'A4',
        margins: { marginType: 'none' },
      });
      fs.writeFileSync(filePath, pdfData);
      return { canceled: false, filePath };
    } catch (err) {
      return { canceled: true, error: err.message };
    } finally {
      if (pdfWin && !pdfWin.isDestroyed()) pdfWin.destroy();
      try { fs.rmSync(tempHtml, { force: true }); } catch { /* ignore */ }
    }
  });

  ipcMain.handle('shell:openExternal', async (_e, url) => {
    if (typeof url === 'string' && /^(https?:\/\/|mailto:)/i.test(url)) {
      await shell.openExternal(url);
      return true;
    }
    return false;
  });
  ipcMain.handle('shell:showItem', (_e, fp) => { shell.showItemInFolder(fp); return true; });

  ipcMain.handle('dialog:confirmUnsaved', async (_e, name) => {
    if (!mainWindow) return 'discard';
    const { response } = await dialog.showMessageBox(mainWindow, {
      type: 'warning',
      title: '未保存的更改',
      message: `“${name || '未命名文档'}”有未保存的更改`,
      detail: '是否先保存这些更改？',
      buttons: ['保存', '不保存', '取消'],
      defaultId: 0,
      cancelId: 2,
      noLink: true,
    });
    return response === 0 ? 'save' : response === 1 ? 'discard' : 'cancel';
  });

  ipcMain.handle('dialog:confirmRecovery', async (_e, ts) => {
    if (!mainWindow) return true;
    const timeStr = ts ? new Date(ts).toLocaleString() : '上次退出前';
    const { response } = await dialog.showMessageBox(mainWindow, {
      type: 'question',
      title: '恢复未保存草稿',
      message: '检测到上次未保存的标签页草稿，是否恢复？',
      detail: `草稿最后编辑时间：${timeStr}（所有未保存标签页将作为独立标签页恢复）`,
      buttons: ['恢复草稿', '丢弃'],
      defaultId: 0,
      cancelId: 1,
      noLink: true,
    });
    return response === 0;
  });

  ipcMain.on('recovery:save', (_e, data) => {
    try {
      writeFileAtomicSync(recoveryFile(), JSON.stringify(data));
    } catch { /* ignore */ }
  });
  ipcMain.handle('recovery:get', () => {
    try {
      if (fs.existsSync(recoveryFile())) return JSON.parse(fs.readFileSync(recoveryFile(), 'utf8'));
    } catch { /* ignore */ }
    return null;
  });
  ipcMain.on('recovery:clear', () => {
    try { fs.rmSync(recoveryFile(), { force: true }); } catch { /* ignore */ }
  });

  ipcMain.handle('app:initialFile', () => initialFilePath);

  ipcMain.on('win:setDirty', (_e, { dirty, title, anyDirty }) => {
    mainWindowDirty = typeof anyDirty === 'boolean' ? anyDirty : !!dirty;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setTitle(`${dirty ? '● ' : ''}${title || '未命名'} - 青墨 Markdown`);
    }
  });
  ipcMain.on('win:forceClose', () => {
    allowWindowClose = true;
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close();
  });

  // 无对话框辅助导出（供自动化测试直接落盘验证）
  ipcMain.handle('test:writeExportPdf', async (_e, { targetPath, html }) => {
    const tempHtml = path.join(os.tmpdir(), `qm-test-print-${Date.now()}.html`);
    let pdfWin = null;
    try {
      fs.writeFileSync(tempHtml, await buildPrintHtml(html), 'utf8');
      pdfWin = new BrowserWindow({
        show: false,
        width: 900,
        height: 1200,
        webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true },
      });
      await pdfWin.loadFile(tempHtml);
      await pdfWin.webContents.executeJavaScript('document.fonts ? document.fonts.ready.then(() => true) : true');
      const pdfData = await pdfWin.webContents.printToPDF({ printBackground: true, pageSize: 'A4', margins: { marginType: 'none' } });
      fs.writeFileSync(targetPath, pdfData);
      return { ok: true, bytes: pdfData.length, pdfBase64Head: pdfData.subarray(0, 8).toString('ascii') };
    } catch (err) {
      return { ok: false, error: err.message };
    } finally {
      if (pdfWin && !pdfWin.isDestroyed()) pdfWin.destroy();
      try { fs.rmSync(tempHtml, { force: true }); } catch { /* ignore */ }
    }
  });
}

// ---------- 应用生命周期 ----------
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
    const fp = findMarkdownArg(argv);
    if (fp && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('open-path', fp);
    }
  });

  // 禁用 Electron 默认的 file:// 限制之外的任何远程加载由 will-navigate 与 openExternal 接管
  app.whenReady().then(() => {
    loadSettings();
    setupProtocolHandler();
    registerIpc();
    rebuildMenu();

    initialFilePath = findMarkdownArg(process.argv);
    createMainWindow();
    appReadyDone = true;

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
    });
  });

  app.on('window-all-closed', () => {
    app.quit();
  });
}
