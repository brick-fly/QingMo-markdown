// 青墨 Markdown —— 预加载桥（contextBridge 白名单 API）
const { contextBridge, ipcRenderer, webUtils } = require('electron');
const path = require('path');

function resolveDocPath(docDir, rawSrc) {
  if (!rawSrc) return '';
  let s = String(rawSrc).trim();
  if (s.startsWith('<') && s.includes('>')) s = s.slice(1, s.indexOf('>'));
  try { s = decodeURIComponent(s); } catch { /* 非转义字符，保持原样 */ }
  if (/^(https?:|data:|blob:|app:)/i.test(s)) return '';
  const winPath = path.win32;
  if (/^[a-zA-Z]:[\\/]/.test(s)) return winPath.normalize(s);
  if (s.startsWith('/') || s.startsWith('\\')) {
    if (docDir && /^[a-zA-Z]:/.test(docDir)) return winPath.resolve(docDir.slice(0, 3) + '\\', '.' + s.replace(/\//g, '\\'));
    return s;
  }
  return winPath.resolve(docDir || '', s);
}

contextBridge.exposeInMainWorld('qm', {
  ...(process.env.QM_SMOKE_TEST === '1'
    ? {
        testWriteExportPdf: (payload) => ipcRenderer.invoke('test:writeExportPdf', payload),
      }
    : {}),
  getAppInfo: () => ipcRenderer.invoke('app:info'),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSetting: (key, value) => ipcRenderer.invoke('settings:set', key, value),

  openFileDialog: () => ipcRenderer.invoke('file:openDialog'),
  readFile: (filePath) => ipcRenderer.invoke('file:read', filePath),
  saveFile: (payload) => ipcRenderer.invoke('file:save', payload),
  saveFileAs: (payload) => ipcRenderer.invoke('file:saveAs', payload),

  touchRecent: (fp) => ipcRenderer.invoke('recent:touch', fp),
  getRecentFiles: () => ipcRenderer.invoke('recent:list'),
  removeRecentFile: (fp) => ipcRenderer.invoke('recent:remove', fp),
  clearRecentFiles: () => ipcRenderer.invoke('recent:clear'),

  saveImage: (payload) => ipcRenderer.invoke('image:save', payload),
  pickImage: (payload) => ipcRenderer.invoke('image:pick', payload),
  importImagePaths: (payload) => ipcRenderer.invoke('image:importPaths', payload),

  resolvePath: (docDir, rawSrc) => resolveDocPath(docDir, rawSrc),
  imageUrl: (absPath) => 'app://img/?p=' + encodeURIComponent(absPath),

  getExportCss: (forPrint) => ipcRenderer.invoke('export:css', forPrint),
  inlineImages: (items) => ipcRenderer.invoke('export:inlineImages', items),
  saveExportHtml: (payload) => ipcRenderer.invoke('export:html', payload),
  saveExportPdf: (payload) => ipcRenderer.invoke('export:pdf', payload),

  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),
  showItemInFolder: (fp) => ipcRenderer.invoke('shell:showItem', fp),

  confirmUnsaved: (name) => ipcRenderer.invoke('dialog:confirmUnsaved', name),
  askRestoreRecovery: (ts) => ipcRenderer.invoke('dialog:confirmRecovery', ts),

  saveRecovery: (data) => ipcRenderer.send('recovery:save', data),
  getRecovery: () => ipcRenderer.invoke('recovery:get'),
  clearRecovery: () => ipcRenderer.send('recovery:clear'),

  getInitialFile: () => ipcRenderer.invoke('app:initialFile'),
  setDirty: (dirty, title, anyDirty) => ipcRenderer.send('win:setDirty', { dirty, title, anyDirty }),
  forceClose: () => ipcRenderer.send('win:forceClose'),

  onMenuCommand: (cb) => {
    ipcRenderer.on('menu-command', (_e, cmd, payload) => cb(cmd, payload));
  },
  onOpenPathFromOs: (cb) => {
    ipcRenderer.on('open-path', (_e, fp) => cb(fp));
  },
  getPathForFile: (file) => {
    try { return webUtils.getPathForFile(file); } catch { return ''; }
  },
});
