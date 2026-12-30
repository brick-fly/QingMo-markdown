// 青墨 Markdown —— 前端主控制器（干净重写，无第三方站点代码）
import { renderMarkdown, renderMermaidDiagrams, extractOutline } from './markdown.js';

// 无标签时的首页：Markdown 常用操作命令速查
const HOME_MD = `# Markdown 常用操作命令

当前没有打开的文档。点击左侧竖栏的 **新建**，或将 \`.md\` 文件拖入窗口。

## 一、文字格式

| 效果 | 写法 |
| --- | --- |
| 标题 | \`# 一级\` \`## 二级\` \`### 三级\` \`#### 四级\` |
| 粗体 / 斜体 / 删除线 | \`**粗体**\` \`*斜体*\` \`~~删除线~~\` |
| 高亮 | \`==高亮文字==\` |
| 行内代码 | 用一对反引号包住代码，如 \`\`const a = 1\`\` |
| 链接 / 图片 | \`[文字](https://...)\` \`![说明](图片路径)\` |

## 二、列表、任务与引用

\`\`\`markdown
- 无序列表
- 另一项
  1. 有序子列表

- [ ] 待办任务
- [x] 已完成

> 多行引用：每一行以 > 开头

> [!TIP]
> 提示框：首行写 [!NOTE] / [!TIP] / [!WARNING] / [!DANGER]
\`\`\`

## 三、表格、分割线与目录

\`\`\`markdown
| 列一 | 列二 | 列三 |
| :--- | :---: | ---: |
| 左对齐 | 居中 | 右对齐 |

---

[TOC]
\`\`\`

## 四、代码块、数学公式与 Mermaid 图表

\`\`\`\`markdown
\`\`\`python
print("Hello, Markdown!")
\`\`\`

行内公式：$E = mc^2$

块级公式：
$$
\\int_a^b f(x)\\,dx = F(b) - F(a)
$$

\`\`\`mermaid
graph TD
    A[开始] --> B[写作] --> C[保存]
\`\`\`
\`\`\`\`

## 五、脚注

\`\`\`markdown
正文引用[^1]。

[^1]: 脚注内容写在这里。
\`\`\`

## 六、常用快捷键

| 操作 | 快捷键 |
| --- | --- |
| 新建标签 / 关闭标签 | \`Ctrl + N\` / \`Ctrl + W\` |
| 打开 / 保存 / 另存为 | \`Ctrl + O\` / \`Ctrl + S\` / \`Ctrl + Shift + S\` |
| 粗体 / 斜体 / 删除线 | \`Ctrl + B\` / \`Ctrl + I\` / \`Ctrl + D\` |
| 查找 / 替换 | \`Ctrl + F\` / \`Ctrl + H\` |
| 导出 HTML / PDF | \`Ctrl + E\` / \`Ctrl + Shift + P\` |
| 浅色 / 深色主题 | \`Ctrl + Shift + L\` |
| 编辑器 / 双栏 / 预览 | \`Ctrl + Alt + 1 / 2 / 3\` |
| 字号增大 / 减小 / 恢复 | \`Ctrl + =\` / \`Ctrl + -\` / \`Ctrl + 0\` |
`;

const state = {
  // 多标签列表；每个标签独立保存 filePath/content/savedContent/dirty/光标/滚动位置
  tabs: [],
  activeTabId: null,
  untitledSeq: 0,
  // 以下四个字段镜像“当前活动标签”，供状态栏、导出等现有逻辑直接读取
  filePath: null,
  savedContent: '',
  dirty: false,
  theme: 'light',
  viewMode: 'split',
  syncScroll: true,
  wordWrap: true,
  fontSize: 14.5,
  settings: {},
  scrollSyncing: false,
  mermaidRun: 0,
  lastSavedAt: null,
};

// DOM 引用
const $ = (id) => document.getElementById(id);
const editor = $('editor');
const preview = $('preview');
const previewPane = $('preview-pane');
const editorPane = $('editor-pane');
const divider = $('divider');
const saveDot = $('save-dot');
const saveStatus = $('save-status');
const docPathEl = $('doc-path');
const wordCountEl = $('word-count');
const cursorPosEl = $('cursor-pos');
const menuRoot = $('menu-root');
const toastEl = $('toast');

let toastTimer = null;
function showToast(message, isError = false) {
  toastEl.textContent = message;
  toastEl.classList.toggle('error', isError);
  toastEl.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.add('hidden'), isError ? 4200 : 2400);
}

function activeTab() {
  return state.tabs.find((t) => t.id === state.activeTabId) || null;
}

function tabTitleText(tab) {
  if (tab.filePath) return tab.filePath.split(/[\\/]/).pop();
  return tab.untitledLabel || '未命名';
}

function docTitleFor(tab) {
  if (!tab) return '未命名文档';
  if (tab.filePath) return tab.filePath.split(/[\\/]/).pop();
  const text = tab.id === state.activeTabId ? editor.value : tab.content;
  const m = text.match(/^#\s+(.+)$/m);
  return m ? m[1].trim().slice(0, 30) : (tab.untitledLabel || '未命名');
}

function docTitle() {
  return docTitleFor(activeTab());
}

function docDir() {
  if (!state.filePath) return state.settings.lastDir || '';
  return state.filePath.replace(/[\\/][^\\/]+$/, '');
}

function anyTabDirty() {
  return state.tabs.some((t) => (t.id === state.activeTabId ? editor.value !== state.savedContent : t.dirty));
}

function updateStatusUI() {
  saveDot.classList.toggle('dirty', state.dirty);
  if (state.dirty) {
    saveStatus.textContent = '未保存更改';
  } else if (state.lastSavedAt) {
    const t = new Date(state.lastSavedAt);
    saveStatus.textContent = `已保存 ${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
  } else {
    saveStatus.textContent = '就绪';
  }
  docPathEl.textContent = state.tabs.length ? (state.filePath || '未命名文档（尚未保存到磁盘）') : '无打开的文档';
  docPathEl.title = state.filePath || '';
  const winTitle = state.tabs.length ? (docTitle() + (state.filePath ? '' : '.md')) : '青墨 Markdown';
  window.qm.setDirty(state.dirty, winTitle, anyTabDirty());
}

function updateCounts() {
  const text = editor.value;
  // 中文按单字计数，英文按单词计数
  const cjk = (text.match(/[一-鿿]/g) || []).length;
  const nonCjk = text.replace(/[一-鿿]/g, ' ');
  const words = (nonCjk.match(/[A-Za-z0-9_'-]+/g) || []).length;
  wordCountEl.textContent = `${(cjk + words).toLocaleString()} 字`;
  const pos = editor.selectionStart;
  const before = text.slice(0, pos);
  const line = (before.match(/\n/g) || []).length + 1;
  const col = pos - before.lastIndexOf('\n');
  cursorPosEl.textContent = `行 ${line}，列 ${col}`;
}

// ---------- 编辑器行号 ----------
let lineNumRaf = null;
let lineMirrorEl = null;
let lastActiveLineIdx = -1;

function scheduleLineNumbers() {
  if (lineNumRaf) return;
  lineNumRaf = requestAnimationFrame(() => {
    lineNumRaf = null;
    updateLineNumbers();
  });
}

function syncGutterScroll() {
  const inner = $('line-gutter-inner');
  if (inner) inner.style.transform = `translateY(${-editor.scrollTop}px)`;
}

function updateActiveLineHighlight() {
  const inner = $('line-gutter-inner');
  if (!inner || !inner.children.length) return;
  const idx = editor.value.slice(0, editor.selectionStart || 0).split('\n').length - 1;
  if (idx === lastActiveLineIdx) return;
  if (lastActiveLineIdx >= 0 && inner.children[lastActiveLineIdx]) {
    inner.children[lastActiveLineIdx].classList.remove('active-line');
  }
  if (inner.children[idx]) inner.children[idx].classList.add('active-line');
  lastActiveLineIdx = idx;
}

function updateLineNumbers() {
  const inner = $('line-gutter-inner');
  if (!inner) return;
  if (state.viewMode === 'preview' || editor.clientWidth === 0) return;

  const cs = getComputedStyle(editor);
  if (!lineMirrorEl) {
    lineMirrorEl = document.createElement('div');
    lineMirrorEl.setAttribute('aria-hidden', 'true');
    lineMirrorEl.style.cssText = 'position:fixed;left:-99999px;top:0;visibility:hidden;pointer-events:none;box-sizing:content-box;padding:0;border:0;margin:0;';
    document.body.appendChild(lineMirrorEl);
  }
  const contentW = Math.max(40, editor.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0));
  lineMirrorEl.style.width = contentW + 'px';
  lineMirrorEl.style.fontFamily = cs.fontFamily;
  lineMirrorEl.style.fontSize = cs.fontSize;
  lineMirrorEl.style.fontWeight = cs.fontWeight;
  lineMirrorEl.style.lineHeight = cs.lineHeight;
  lineMirrorEl.style.letterSpacing = cs.letterSpacing;
  lineMirrorEl.style.tabSize = cs.tabSize || '2';
  lineMirrorEl.style.whiteSpace = editor.wrap === 'off' ? 'pre' : 'pre-wrap';
  lineMirrorEl.style.overflowWrap = cs.overflowWrap || 'break-word';
  lineMirrorEl.style.wordBreak = cs.wordBreak || 'normal';

  const lines = editor.value.split('\n');
  const frag = document.createDocumentFragment();
  for (const line of lines) {
    const d = document.createElement('div');
    d.style.cssText = 'margin:0;padding:0;border:0;';
    d.textContent = line || ' ';
    frag.appendChild(d);
  }
  lineMirrorEl.replaceChildren(frag);
  const lineH = parseFloat(cs.lineHeight) || 25;
  const heights = [];
  for (let i = 0; i < lineMirrorEl.children.length; i++) {
    heights.push(lineMirrorEl.children[i].getBoundingClientRect().height);
  }
  lineMirrorEl.textContent = '';

  let html = '';
  for (let i = 0; i < heights.length; i++) {
    html += `<div class="line-gutter-row" style="height:${heights[i]}px;line-height:${lineH}px">${i + 1}</div>`;
  }
  inner.style.paddingTop = cs.paddingTop || '26px';
  inner.innerHTML = html;
  syncGutterScroll();
  lastActiveLineIdx = -1;
  updateActiveLineHighlight();
}

function markDirtyAndSchedule() {
  state.dirty = editor.value !== state.savedContent;
  const t = activeTab();
  if (t) {
    t.content = editor.value;
    t.dirty = state.dirty;
    t.selStart = editor.selectionStart;
    t.selEnd = editor.selectionEnd;
  }
  updateTabBarItemDom(t);
  updateStatusUI();
  updateCounts();
  scheduleLineNumbers();
  schedulePreview();
  scheduleRecoverySave();
}

// ---------- 预览渲染 ----------
let renderTimer = null;
let scrollLockTimer = null;
function holdScrollSync(ms = 90) {
  state.scrollSyncing = true;
  clearTimeout(scrollLockTimer);
  scrollLockTimer = setTimeout(() => { state.scrollSyncing = false; }, ms);
}
function schedulePreview() {
  clearTimeout(renderTimer);
  renderTimer = setTimeout(renderPreviewNow, 90);
}

function renderPreviewNow() {
  const html = renderMarkdown(editor.value);
  preview.innerHTML = html;

  // 任务列表复选框允许交互
  preview.querySelectorAll('li > input[type="checkbox"]').forEach((cb, idx) => {
    cb.disabled = false;
    cb.dataset.taskIndex = String(idx);
  });

  // 本地相对路径图片映射到 app://img 协议
  const dir = docDir();
  preview.querySelectorAll('img').forEach((img) => {
    const raw = img.getAttribute('src') || '';
    if (!raw || /^(https?:|data:|blob:|app:)/i.test(raw)) return;
    const abs = window.qm.resolvePath(dir, raw);
    if (abs) {
      img.dataset.absPath = abs;
      img.src = window.qm.imageUrl(abs);
      img.onerror = () => { img.classList.add('img-missing'); };
    }
  });

  // 同步大纲
  renderOutlineSidebar();

  // 异步渲染 Mermaid
  const runId = ++state.mermaidRun;
  renderMermaidDiagrams(preview, state.theme === 'dark').then((count) => {
    if (runId !== state.mermaidRun || count > 0) updateScrollSyncOnResize();
  }).catch((err) => console.error('Mermaid error:', err));
}

function updateScrollSyncOnResize() { /* 预留：后续可按块级位置增强滚动同步 */ }

function renderOutlineSidebar() {
  const list = $('outline-list');
  list.innerHTML = '';
  const items = extractOutline(editor.value);
  if (!items.length) {
    const empty = document.createElement('div');
    empty.className = 'menu-empty';
    empty.textContent = '暂无标题';
    list.appendChild(empty);
    return;
  }
  const minDepth = Math.min(...items.map((i) => i.depth));
  items.forEach((h) => {
    const btn = document.createElement('button');
    btn.className = 'outline-item';
    btn.textContent = h.text;
    btn.title = h.text;
    btn.style.paddingLeft = `${10 + (h.depth - minDepth) * 14}px`;
    btn.addEventListener('click', () => {
      const target = document.getElementById(h.slug);
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      // 同步定位编辑器中的对应标题行（纯预览模式下编辑器隐藏则不抢占焦点）
      if (state.viewMode === 'preview') return;
      const lines = editor.value.split('\n');
      const needle = `${'#'.repeat(h.depth)} `;
      const lineIdx = lines.findIndex((l) => l.startsWith(needle) && l.includes(h.text.slice(0, 16)));
      if (lineIdx >= 0) {
        let offset = 0;
        for (let i = 0; i < lineIdx; i++) offset += lines[i].length + 1;
        editor.focus();
        editor.setSelectionRange(offset, offset + lines[lineIdx].length);
      }
    });
    list.appendChild(btn);
  });
}

// ---------- 文本编辑辅助（保留原生撤销栈） ----------
function insertTextAt(start, end, text, selectStartOffset, selectEndOffset) {
  editor.focus();
  editor.setSelectionRange(start, end);
  let ok = false;
  try {
    ok = document.execCommand('insertText', false, text);
  } catch { ok = false; }
  if (!ok) editor.setRangeText(text, start, end, 'end');
  if (selectStartOffset !== undefined) {
    const base = start;
    editor.setSelectionRange(base + selectStartOffset, base + (selectEndOffset ?? selectStartOffset));
  }
  markDirtyAndSchedule();
}

function wrapSelection(before, after, placeholder) {
  const s = editor.selectionStart;
  const e = editor.selectionEnd;
  const selected = editor.value.slice(s, e) || placeholder;
  // 若已包裹则解包
  const v = editor.value;
  if (v.slice(s - before.length, s) === before && v.slice(e, e + after.length) === after) {
    insertTextAt(s - before.length, e + after.length, selected, before.length, before.length + selected.length);
    return;
  }
  insertTextAt(s, e, before + selected + after, before.length, before.length + selected.length);
}

function transformSelectedLines(fn) {
  const v = editor.value;
  const s = editor.selectionStart;
  const e = editor.selectionEnd;
  const start = v.lastIndexOf('\n', Math.max(0, s - 1)) + 1;
  let end = v.indexOf('\n', e);
  if (end === -1) end = v.length;
  const block = v.slice(start, end);
  const transformed = block.split('\n').map(fn).join('\n');
  insertTextAt(start, end, transformed, 0, transformed.length);
}

function insertBlock(text, cursorOffsetInside) {
  const s = editor.selectionStart;
  const v = editor.value;
  const needLeadingNL = s > 0 && v[s - 1] !== '\n';
  const prefix = needLeadingNL ? '\n\n' : s >= 2 && v.slice(s - 2, s) !== '\n\n' ? '\n' : '';
  const full = prefix + text + '\n\n';
  const cursorPos = s + prefix.length + (cursorOffsetInside ?? text.length);
  insertTextAt(s, s, full, cursorPos - s, cursorPos - s);
}

function setHeading(level) {
  transformSelectedLines((line) => {
    const clean = line.replace(/^#{1,6}\s+/, '');
    return level === 0 ? clean : `${'#'.repeat(level)} ${clean}`;
  });
}

function toggleLinePrefix(regex, makePrefix) {
  const lines = editor.value.slice(getLineStart(), getLineEnd()).split('\n');
  const allMatch = lines.every((l) => regex.test(l) || l.trim() === '');
  transformSelectedLines((l) => {
    if (allMatch) return l.replace(regex, '');
    return l.trim() === '' ? l : makePrefix + l.replace(regex, '');
  });
}

function getLineStart() {
  return editor.value.lastIndexOf('\n', Math.max(0, editor.selectionStart - 1)) + 1;
}
function getLineEnd() {
  const e = editor.value.indexOf('\n', editor.selectionEnd);
  return e === -1 ? editor.value.length : e;
}

function insertTableTemplate() {
  const t = ['| 列 1 | 列 2 | 列 3 |', '| --- | --- | --- |', '| 内容 | 内容 | 内容 |', '| 内容 | 内容 | 内容 |'].join('\n');
  insertBlock(t, 2);
}

function insertMathInline() {
  wrapSelection('$', '$', 'E = mc^2');
}
function insertMathBlock() {
  const t = '$$\n公式内容\n$$';
  insertBlock(t, t.indexOf('公式内容'));
}

function insertMermaidTemplate(kind) {
  const templates = {
    flow: ['graph TD', '    A[开始] --> B{条件判断}', '    B -->|是| C[执行分支 A]', '    B -->|否| D[执行分支 B]'].join('\n'),
    seq: ['sequenceDiagram', '    participant 用户', '    participant 应用', '    用户->>应用: 发起请求', '    应用-->>用户: 返回结果'].join('\n'),
  };
  insertBlock('```mermaid\n' + templates[kind] + '\n```', 3 + templates[kind].length);
}

// ---------- 图片处理 ----------
function dataUrlToBase64(dataUrl) {
  const idx = dataUrl.indexOf('base64,');
  return idx >= 0 ? dataUrl.slice(idx + 7) : '';
}

async function handleImageDataUrl(dataUrl, mimeType) {
  const res = await window.qm.saveImage({
    base64: dataUrlToBase64(dataUrl),
    ext: (mimeType.split('/')[1] || 'png').replace('jpeg', 'jpg'),
    docDir: docDir(),
  });
  if (!res.ok) {
    showToast('图片保存失败：' + (res.error || '未知错误'), true);
    return;
  }
  const alt = '本地图片';
  const insert = `![${alt}](${res.relPath.replace(/\\/g, '/')})`;
  insertTextAt(editor.selectionStart, editor.selectionEnd, insert);
  showToast(res.isInsideDoc ? '图片已存入 assets/' : '图片已保存到本地缓存目录（保存文档后会放在文档旁）');
}

async function pickAndInsertImage() {
  const res = await window.qm.pickImage({ docDir: docDir() });
  if (res.canceled || !res.files) return;
  for (const f of res.files) {
    const pos = editor.selectionEnd;
    insertTextAt(pos, pos, `${pos > 0 && editor.value[pos - 1] !== '\n' ? '\n' : ''}![${f.alt}](${f.relPath.replace(/\\/g, '/')})\n`);
  }
  showToast('已插入本地图片');
}

// ---------- 标签页与文件操作（多标签并存，新建/打开绝不强制保存当前文档） ----------
let tabSeq = 0;
let closeFlowRunning = false;
let recoveryBootDone = false;
let recoveryTimer = null;

function normPath(fp) {
  return fp ? String(fp).replace(/\//g, '\\').toLowerCase() : '';
}

function findTabByPath(fp) {
  const target = normPath(fp);
  if (!target) return null;
  return state.tabs.find((t) => t.filePath && normPath(t.filePath) === target) || null;
}

function nextUntitledLabel() {
  // 按当前未命名标签实际占用的最大序号续编，关闭后不会出现「未命名 4 → 5」的无意义递增
  let max = 0;
  for (const t of state.tabs) {
    if (t.filePath) continue;
    const m = (t.untitledLabel || '未命名').match(/^未命名(?: (\d+))?$/);
    if (m) max = Math.max(max, m[1] ? Number(m[1]) : 1);
  }
  state.untitledSeq = max + 1;
  return state.untitledSeq === 1 ? '未命名' : `未命名 ${state.untitledSeq}`;
}

function stashActiveTab() {
  const t = activeTab();
  if (!t) return;
  t.content = editor.value;
  t.savedContent = state.savedContent;
  t.dirty = state.dirty;
  t.lastSavedAt = state.lastSavedAt;
  t.selStart = editor.selectionStart;
  t.selEnd = editor.selectionEnd;
  t.editorScrollTop = editor.scrollTop;
  t.previewScrollTop = previewPane.scrollTop;
}

function applyTabToView(tab, { resetScroll = false } = {}) {
  clearTimeout(renderTimer);
  state.activeTabId = tab.id;
  state.filePath = tab.filePath;
  state.savedContent = tab.savedContent;
  state.dirty = tab.dirty;
  state.lastSavedAt = tab.lastSavedAt;
  editor.value = tab.content;
  const len = tab.content.length;
  const s = Math.min(Math.max(0, tab.selStart || 0), len);
  const e = Math.min(Math.max(s, tab.selEnd ?? s), len);
  editor.setSelectionRange(s, e);
  updateStatusUI();
  updateCounts();
  renderPreviewNow();
  renderTabBar();

  const restoreTop = resetScroll ? 0 : (tab.editorScrollTop || 0);
  const restorePv = resetScroll ? 0 : (tab.previewScrollTop || 0);
  // 同时恢复编辑器与预览滚动，挂起比例同步（计时器锁续期，避免旧 scroll 事件回写）
  holdScrollSync(120);
  editor.scrollTop = restoreTop;
  previewPane.scrollTop = restorePv;
  requestAnimationFrame(() => {
    holdScrollSync(120);
    editor.scrollTop = restoreTop;
    previewPane.scrollTop = restorePv;
  });
  scheduleLineNumbers();
}

function renderTabBar() {
  const list = $('tab-list');
  if (!list) return;
  // 没有标签时连标签栏整行一起隐藏，不留空白行
  $('tabbar').classList.toggle('hidden', state.tabs.length === 0);
  const frag = document.createDocumentFragment();
  for (const tab of state.tabs) {
    const el = document.createElement('div');
    el.className = 'tab-item' + (tab.id === state.activeTabId ? ' active' : '') + (tab.dirty ? ' tab-dirty' : '');
    el.dataset.tabId = tab.id;
    el.setAttribute('role', 'tab');
    el.setAttribute('aria-selected', tab.id === state.activeTabId ? 'true' : 'false');
    el.title = tab.filePath ? `${tab.filePath}\n（中键点击可关闭）` : `${tabTitleText(tab)}（尚未保存到磁盘）\n（中键点击可关闭）`;

    const dot = document.createElement('span');
    dot.className = 'tab-dot';
    dot.title = '有未保存的更改';
    const title = document.createElement('span');
    title.className = 'tab-title';
    title.textContent = tabTitleText(tab);
    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'tab-close';
    close.title = '关闭此标签页 (Ctrl+W)';
    close.textContent = '×';
    close.addEventListener('click', (e) => {
      e.stopPropagation();
      closeTab(tab.id);
    });

    el.append(dot, title, close);
    el.addEventListener('click', () => { activateTab(tab.id); });
    el.addEventListener('mousedown', (e) => {
      if (e.button === 1) { e.preventDefault(); e.stopPropagation(); closeTab(tab.id); }
    });
    el.addEventListener('auxclick', (e) => {
      if (e.button === 1) { e.preventDefault(); closeTab(tab.id); }
    });
    frag.appendChild(el);
  }
  list.replaceChildren(frag);
  const activeEl = list.querySelector('.tab-item.active');
  if (activeEl) activeEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  syncHomeVisibility();
}

// 没有标签时显示首页（Markdown 常用操作命令），隐藏编辑器/预览工作区
function syncHomeVisibility() {
  const empty = state.tabs.length === 0;
  $('home-view').classList.toggle('hidden', !empty);
  $('workspace').classList.toggle('hidden', empty);
  if (empty) {
    state.activeTabId = null;
    state.filePath = null;
    state.savedContent = '';
    state.dirty = false;
    state.lastSavedAt = null;
    editor.value = '';
    $('home-content').innerHTML = renderMarkdown(HOME_MD);
    updateStatusUI();
    updateCounts();
    scheduleLineNumbers();
  }
}

function updateTabBarItemDom(tab) {
  if (!tab) return;
  const list = $('tab-list');
  if (!list) return;
  for (const el of list.children) {
    if (el.dataset.tabId !== tab.id) continue;
    el.classList.toggle('tab-dirty', !!tab.dirty);
    const t = el.querySelector('.tab-title');
    if (t && t.textContent !== tabTitleText(tab)) t.textContent = tabTitleText(tab);
  }
}

function activateTab(tabId, { focusEditor = false } = {}) {
  if (tabId === state.activeTabId) {
    renderTabBar();
    if (focusEditor) editor.focus({ preventScroll: true });
    return activeTab();
  }
  stashActiveTab();
  const tab = state.tabs.find((t) => t.id === tabId);
  if (!tab) return null;
  applyTabToView(tab);
  if (focusEditor) editor.focus({ preventScroll: true });
  return tab;
}

function createTab({ filePath = null, content = '', savedContent = content, dirty = false, activate = true, untitledLabel = null } = {}) {
  if (activate) stashActiveTab();
  const tab = {
    id: `tab-${++tabSeq}`,
    filePath,
    content,
    savedContent,
    dirty: !!dirty,
    lastSavedAt: null,
    untitledLabel: filePath ? null : (untitledLabel || nextUntitledLabel()),
    selStart: 0,
    selEnd: 0,
    editorScrollTop: 0,
    previewScrollTop: 0,
  };
  state.tabs.push(tab);
  if (activate) applyTabToView(tab);
  else { renderTabBar(); updateStatusUI(); }
  scheduleRecoverySave();
  return tab;
}

// 供测试或内部直接装载内容：已存在同路径标签则更新它并激活
function loadDocument(filePath, content) {
  const existing = filePath ? findTabByPath(filePath) : null;
  if (existing) {
    existing.content = content;
    existing.savedContent = content;
    existing.dirty = false;
    existing.selStart = 0;
    existing.selEnd = 0;
    existing.editorScrollTop = 0;
    existing.previewScrollTop = 0;
    stashActiveTab();
    applyTabToView(existing, { resetScroll: true });
  } else {
    createTab({ filePath: filePath || null, content, savedContent: content, dirty: false });
  }
  if (filePath) window.qm.touchRecent(filePath);
}

async function openViaDialog() {
  const res = await window.qm.openFileDialog();
  if (!res || res.canceled) return;
  const files = Array.isArray(res.files) && res.files.length
    ? res.files
    : (res.filePath ? [{ filePath: res.filePath, content: res.content }] : []);
  let lastTab = null;
  for (const f of files) {
    if (f.error || !f.filePath) {
      showToast('无法打开文件：' + (f.error || '未知错误'), true);
      continue;
    }
    const existing = findTabByPath(f.filePath);
    if (existing) {
      lastTab = activateTab(existing.id);
    } else {
      lastTab = createTab({ filePath: f.filePath, content: f.content || '', savedContent: f.content || '', dirty: false });
      window.qm.touchRecent(f.filePath);
    }
  }
  if (lastTab) { activateTab(lastTab.id); editor.focus(); }
}

async function openFilePath(filePath) {
  if (!filePath) return null;
  // 已打开的文件直接切到对应标签，不覆盖其未保存修改
  const existing = findTabByPath(filePath);
  if (existing) {
    activateTab(existing.id, { focusEditor: true });
    return { ok: true, alreadyOpen: true, tabId: existing.id };
  }
  const res = await window.qm.readFile(filePath);
  if (!res.ok) {
    showToast('无法打开文件：' + (res.error || filePath), true);
    return null;
  }
  const fp = res.filePath || filePath;
  const tab = createTab({ filePath: fp, content: res.content, savedContent: res.content, dirty: false });
  window.qm.touchRecent(fp);
  return { ok: true, alreadyOpen: false, tabId: tab.id };
}

async function saveTabToDisk(tab, { as = false, defaultNameOverride, silent = false } = {}) {
  if (!tab) return false;
  const isActive = tab.id === state.activeTabId;
  if (isActive) stashActiveTab();
  const content = tab.content;

  if (!as && tab.filePath) {
    const res = await window.qm.saveFile({ filePath: tab.filePath, content });
    if (!res.ok) {
      showToast('保存失败：' + (res.error || '写入被拒绝'), true);
      return false;
    }
    tab.savedContent = content;
    tab.dirty = false;
    tab.lastSavedAt = Date.now();
    if (isActive) {
      state.savedContent = content;
      state.dirty = false;
      state.lastSavedAt = tab.lastSavedAt;
    }
    updateTabBarItemDom(tab);
    renderTabBar();
    updateStatusUI();
    window.qm.touchRecent(tab.filePath);
    scheduleRecoverySave();
    if (!silent) showToast('已保存到 ' + tabTitleText(tab));
    return true;
  }

  const base = defaultNameOverride || (tab.filePath ? tabTitleText(tab) : `${docTitleFor(tab)}.md`);
  const res = await window.qm.saveFileAs({ defaultName: base, content });
  if (res.canceled || !res.filePath) {
    if (res.error) showToast('保存失败：' + res.error, true);
    return false;
  }
  // 若目标路径已在另一个干净标签中打开，关闭那个旧标签避免同文件双开
  const other = findTabByPath(res.filePath);
  if (other && other.id !== tab.id && !other.dirty) {
    state.tabs = state.tabs.filter((x) => x.id !== other.id);
  }
  tab.filePath = res.filePath;
  tab.untitledLabel = null;
  tab.savedContent = content;
  tab.content = content;
  tab.dirty = false;
  tab.lastSavedAt = Date.now();
  if (isActive) {
    state.filePath = tab.filePath;
    state.savedContent = content;
    state.dirty = false;
    state.lastSavedAt = tab.lastSavedAt;
  }
  renderTabBar();
  updateStatusUI();
  window.qm.touchRecent(res.filePath);
  scheduleRecoverySave();
  if (!silent) showToast('已保存为 ' + res.filePath);
  return true;
}

async function saveCurrent() {
  return saveTabToDisk(activeTab());
}

async function saveAsCurrent(defaultNameOverride) {
  return saveTabToDisk(activeTab(), { as: true, defaultNameOverride });
}

async function saveAll() {
  stashActiveTab();
  let count = 0;
  for (const tab of state.tabs.slice()) {
    if (tab.filePath && tab.dirty) {
      if (await saveTabToDisk(tab, { silent: true })) count++;
    }
  }
  showToast(count ? `已全部保存（${count} 个文件）` : '没有需要保存的已落盘文件');
  return count;
}

// 新建：无论当前标签是否修改过，都直接新建一个空白标签页
function newDocument() {
  const tab = createTab({ filePath: null, content: '', savedContent: '', dirty: false });
  editor.focus();
  return tab;
}

// 关闭单个标签：干净标签直接关；脏标签只针对这一个标签询问 保存/不保存/取消
async function closeTab(tabId, choiceOverride) {
  const id = tabId || state.activeTabId;
  if (!state.tabs.some((t) => t.id === id)) return false;
  if (id === state.activeTabId) stashActiveTab();
  const tab = state.tabs.find((t) => t.id === id);

  if (tab.dirty || tab.content !== tab.savedContent) {
    const choice = choiceOverride || await window.qm.confirmUnsaved(docTitleFor(tab) + (tab.filePath ? '' : '.md'));
    if (choice === 'cancel') return false;
    if (choice === 'save') {
      const ok = await saveTabToDisk(tab);
      if (!ok) return false;
    }
  }

  const curIdx = state.tabs.findIndex((t) => t.id === tab.id);
  if (curIdx === -1) return false;
  const wasActive = state.activeTabId === tab.id;
  state.tabs.splice(curIdx, 1);

  if (!state.tabs.length) {
    // 关闭最后一个标签：真正清空标签栏，显示常用命令首页（不自动补标签、不递增未命名序号）
    state.untitledSeq = 0;
    renderTabBar();
  } else if (wasActive) {
    state.activeTabId = null;
    applyTabToView(state.tabs[Math.min(curIdx, state.tabs.length - 1)]);
  } else {
    renderTabBar();
    updateStatusUI();
  }
  scheduleRecoverySave();
  return true;
}

function switchTabBy(delta) {
  if (state.tabs.length < 2) return;
  const idx = state.tabs.findIndex((t) => t.id === state.activeTabId);
  const next = (Math.max(0, idx) + delta + state.tabs.length) % state.tabs.length;
  activateTab(state.tabs[next].id, { focusEditor: true });
}

// 关闭整个窗口：逐个确认每个脏标签；任一“取消”或另存为取消即中止关窗
async function handleCloseWindowRequest(options = {}) {
  if (closeFlowRunning) return false;
  closeFlowRunning = true;
  try {
    stashActiveTab();
    const confirmFn = options.confirm || ((name) => window.qm.confirmUnsaved(name));
    const onClose = options.onClose || (() => {
      window.qm.clearRecovery();
      clearTimeout(recoveryTimer);
      window.qm.forceClose();
    });
    const dirtyIds = state.tabs.filter((t) => t.dirty || t.content !== t.savedContent).map((t) => t.id);
    for (const id of dirtyIds) {
      const tab = state.tabs.find((t) => t.id === id);
      if (!tab || (!tab.dirty && tab.content === tab.savedContent)) continue;
      const choice = await confirmFn(docTitleFor(tab) + (tab.filePath ? '' : '.md'));
      if (choice === 'cancel') return false;
      if (choice === 'save') {
        const ok = await saveTabToDisk(tab);
        if (!ok) return false;
      }
    }
    onClose();
    return true;
  } finally {
    closeFlowRunning = false;
  }
}

// 多标签崩溃/异常关闭恢复草稿（v2 格式同时记录所有未保存标签，兼容旧单文档格式）
function writeRecoveryNow() {
  if (!recoveryBootDone) return;
  stashActiveTab();
  const items = state.tabs
    .filter((t) => t.dirty || t.content !== t.savedContent)
    .map((t) => ({
      filePath: t.filePath,
      content: t.content,
      savedContent: t.savedContent,
      untitledLabel: t.untitledLabel,
    }));
  if (items.length) {
    window.qm.saveRecovery({ version: 2, savedAt: Date.now(), items });
  } else {
    window.qm.clearRecovery();
  }
}

function scheduleRecoverySave() {
  if (!recoveryBootDone) return;
  clearTimeout(recoveryTimer);
  recoveryTimer = setTimeout(writeRecoveryNow, 1200);
}

// ---------- 导出 ----------
async function buildStandaloneHtml(forPrint) {
  const clone = preview.cloneNode(true);
  clone.querySelectorAll('.code-copy').forEach((b) => b.remove());
  clone.querySelectorAll('.mermaid-placeholder, .mermaid-status').forEach((b) => b.remove());

  // 把本地图片（及远程图片）转成 base64 data URI，保证导出的 HTML 单文件自包含
  const imgs = Array.from(clone.querySelectorAll('img'));
  const items = imgs.map((img, i) => {
    const abs = img.dataset.absPath;
    if (abs) return { index: i, path: abs, isLocal: true };
    const src = img.getAttribute('src') || '';
    return { index: i, src, isLocal: false };
  });
  if (items.length) {
    const resolved = await window.qm.inlineImages(items);
    items.forEach((it, idx) => {
      const dataUri = resolved[it.index];
      if (dataUri) imgs[idx].src = dataUri;
      imgs[idx].removeAttribute('data-abs-path');
    });
  }
  imgs.forEach((img) => img.removeAttribute('data-abs-path'));

  const css = await window.qm.getExportCss(forPrint);
  const title = escapeHtmlForExport(docTitle().replace(/\.(md|markdown|txt)$/i, ''));
  return `<!DOCTYPE html>\n<html lang="zh-CN">\n<head>\n<meta charset="UTF-8">\n<title>${title}</title>\n<style>\n${css}\n</style>\n</head>\n<body class="export-body">\n<article class="markdown-body">\n${clone.innerHTML}\n</article>\n</body>\n</html>`;
}

function escapeHtmlForExport(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

async function exportHtml() {
  try {
    showToast('正在生成 HTML…');
    const html = await buildStandaloneHtml(false);
    const res = await window.qm.saveExportHtml({ defaultName: `${docTitle().replace(/\.(md|markdown)$/i, '')}.html`, html });
    if (!res.canceled && res.filePath) showToast('已导出 HTML：' + res.filePath);
  } catch (err) {
    showToast('导出 HTML 失败：' + (err?.message || err), true);
  }
}

async function exportPdf() {
  try {
    showToast('正在生成 PDF，请稍候…');
    const html = await buildStandaloneHtml(true);
    const res = await window.qm.saveExportPdf({ defaultName: `${docTitle().replace(/\.(md|markdown)$/i, '')}.pdf`, html });
    if (!res.canceled && res.filePath) showToast('已导出 PDF：' + res.filePath);
    else if (res.error) showToast('导出 PDF 失败：' + res.error, true);
  } catch (err) {
    showToast('导出 PDF 失败：' + (err?.message || err), true);
  }
}

// ---------- 菜单组件 ----------
let activeMenuEl = null;
let activeMenuBtn = null;

function closeMenu() {
  activeMenuEl?.remove();
  activeMenuEl = null;
  if (activeMenuBtn) activeMenuBtn.classList.remove('active');
  activeMenuBtn = null;
}

document.addEventListener('mousedown', (e) => {
  if (activeMenuEl && !activeMenuEl.contains(e.target) && e.target !== activeMenuBtn && !activeMenuBtn?.contains(e.target)) {
    closeMenu();
  }
});

function openDropdown(btn, items) {
  if (activeMenuBtn === btn) {
    closeMenu();
    return;
  }
  closeMenu();
  activeMenuBtn = btn;
  btn.classList.add('active');

  const el = document.createElement('div');
  el.className = 'menu-pop';
  for (const item of items) {
    if (item.sep) {
      const sep = document.createElement('div');
      sep.className = 'menu-sep';
      el.appendChild(sep);
      continue;
    }
    if (item.custom) {
      el.appendChild(item.custom());
      continue;
    }
    const b = document.createElement('button');
    b.className = 'menu-item';
    b.innerHTML = `<span>${item.label}</span>${item.sub ? `<span class="item-sub">${item.sub}</span>` : ''}`;
    b.addEventListener('click', () => {
      closeMenu();
      item.action?.();
    });
    el.appendChild(b);
  }

  document.body.appendChild(el);
  const rect = btn.getBoundingClientRect();
  const er = el.getBoundingClientRect();
  let left, top;
  if (btn.classList.contains('side-btn')) {
    // 纵向工具栏的下拉菜单从按钮右侧展开，并限制在视口内
    left = rect.right + 6;
    if (left + er.width > window.innerWidth - 8) left = Math.max(6, rect.left - er.width - 6);
    top = Math.min(rect.top, window.innerHeight - er.height - 8);
  } else {
    left = rect.left;
    if (left + er.width > window.innerWidth - 8) left = window.innerWidth - er.width - 8;
    top = rect.bottom + 5;
  }
  el.style.left = `${Math.max(6, left)}px`;
  el.style.top = `${Math.max(6, top)}px`;
  activeMenuEl = el;
}

async function openRecentMenu(btn) {
  const recent = await window.qm.getRecentFiles();
  closeMenu();
  const items = [];
  if (!recent.length) {
    items.push({ custom: () => Object.assign(document.createElement('div'), { className: 'menu-empty', textContent: '暂无最近打开的文件' }) });
  } else {
    for (const fp of recent.slice(0, 12)) {
      items.push({
        custom: () => {
          const wrap = document.createElement('div');
          wrap.style.position = 'relative';
          const b = document.createElement('button');
          b.className = 'menu-item recent-item';
          const name = fp.split(/[\\/]/).pop();
          const dirPart = fp.slice(0, fp.length - name.length);
          b.innerHTML = `<span class="recent-name"></span><span class="recent-path"></span>`;
          b.querySelector('.recent-name').textContent = name;
          b.querySelector('.recent-path').textContent = dirPart;
          b.style.width = '100%';
          b.addEventListener('click', () => { closeMenu(); openFilePath(fp); });
          const del = document.createElement('button');
          del.className = 'recent-remove';
          del.textContent = '×';
          del.title = '从列表移除';
          del.addEventListener('click', async (ev) => {
            ev.stopPropagation();
            await window.qm.removeRecentFile(fp);
            openRecentMenu(btn);
          });
          wrap.appendChild(b);
          wrap.appendChild(del);
          return wrap;
        },
      });
    }
    items.push({ sep: true }, { label: '清空最近列表', action: async () => { await window.qm.clearRecentFiles(); } });
  }
  openDropdown(btn, items);
}

// ---------- 工具栏图标与按钮 ----------
function svg(inner, size = 15) {
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;
}
const ICONS = {
  folder: svg('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>'),
  save: svg('<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><path d="M17 21v-8H7v8M7 3v5h8"/>'),
  filePlus: svg('<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M12 18v-6M9 15h6"/>'),
  clock: svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
  bold: svg('<path d="M7 5h6a4 4 0 0 1 0 8H7zM7 13h7a4 4 0 0 1 0 8H7z"/>'),
  italic: svg('<path d="M19 4h-9M14 20H5M15 4 9 20"/>'),
  strike: svg('<path d="M17 6.5A4 4 0 0 0 7 7.5c0 2 1.8 2.8 5 3.5s5 1.5 5 3.8A4 4 0 0 1 7 17"/><path d="M4 12h16"/>'),
  mark: svg('<path d="m9 11-6 6v3h9l3-3"/><path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 2"/>'),
  code: svg('<path d="m16 18 6-6-6-6M8 6l-6 6 6 6"/>'),
  link: svg('<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7L12.2 19"/>'),
  image: svg('<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/>'),
  ul: svg('<line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><circle cx="3.5" cy="6" r="1"/><circle cx="3.5" cy="12" r="1"/><circle cx="3.5" cy="18" r="1"/>'),
  ol: svg('<line x1="10" y1="6" x2="21" y2="6"/><line x1="10" y1="12" x2="21" y2="12"/><line x1="10" y1="18" x2="21" y2="18"/><path d="M4 6h1v4M4 10h2M6 18H4c0-1 2-2 2-3s-1-1.5-2-1"/>'),
  task: svg('<rect x="3" y="4" width="6" height="6" rx="1"/><path d="m4.5 7 1.5 1.5L8 6"/><line x1="12" y1="7" x2="21" y2="7"/><rect x="3" y="14" width="6" height="6" rx="1"/><line x1="12" y1="17" x2="21" y2="17"/>'),
  quote: svg('<path d="M3 21c3 0 7-1 7-8V5c0-1.2-.8-2-2-2H4c-1.2 0-2 .8-2 2v6c0 1.2.8 2 2 2h3c0 4-1 6-4 7z"/><path d="M14 21c3 0 7-1 7-8V5c0-1.2-.8-2-2-2h-4c-1.2 0-2 .8-2 2v6c0 1.2.8 2 2 2h3c0 4-1 6-4 7z"/>'),
  codeBlock: svg('<rect x="3" y="3" width="18" height="18" rx="2"/><path d="m9 8-4 4 4 4M15 8l4 4-4 4"/>'),
  table: svg('<rect x="3" y="4" width="18" height="16" rx="2"/><line x1="3" y1="10" x2="21" y2="10"/><line x1="12" y1="4" x2="12" y2="20"/>'),
  export: svg('<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5M12 15V3"/>'),
  outline: svg('<line x1="4" y1="6" x2="20" y2="6"/><line x1="8" y1="12" x2="20" y2="12"/><line x1="4" y1="18" x2="14" y2="18"/>'),
  sun: svg('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M6.3 17.7l-1.4 1.4M19.1 4.9l-1.4 1.4"/>'),
  moon: svg('<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>'),
  help: svg('<circle cx="12" cy="12" r="9"/><path d="M9.2 9a2.8 2.8 0 0 1 5.5.7c0 1.8-2.7 2.3-2.7 3.8M12 17h.01"/>'),
  diagram: svg('<rect x="3" y="3" width="6" height="6" rx="1"/><rect x="15" y="15" width="6" height="6" rx="1"/><rect x="15" y="3" width="6" height="6" rx="1"/><path d="M9 6h6M18 9v6"/>'),
  brush: svg('<path d="m9.06 11.9 8.07-8.06a2.85 2.85 0 1 1 4.03 4.03l-8.06 8.08"/><path d="M7.07 14.94c-1.66 0-3 1.35-3 3.02 0 1.33-2.5 1.52-2 2.02 1.08 1.1 2.49 2.02 4 2.02 2.2 0 4-1.8 4-4.04a3.01 3.01 0 0 0-3-3.02z"/>'),
  hr: svg('<line x1="4" y1="12" x2="20" y2="12"/>'),
  lineBreak: svg('<polyline points="9 10 4 15 9 20"/><path d="M20 4v7a4 4 0 0 1-4 4H4"/>'),
  alignLeft: svg('<line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="14" y2="12"/><line x1="3" y1="18" x2="18" y2="18"/>'),
  alignCenter: svg('<line x1="3" y1="6" x2="21" y2="6"/><line x1="6" y1="12" x2="18" y2="12"/><line x1="4" y1="18" x2="20" y2="18"/>'),
  alignRight: svg('<line x1="3" y1="6" x2="21" y2="6"/><line x1="10" y1="12" x2="21" y2="12"/><line x1="6" y1="18" x2="21" y2="18"/>'),
  centerBlock: svg('<line x1="3" y1="5" x2="21" y2="5"/><rect x="7" y="9" width="10" height="10" rx="1"/>'),
  details: svg('<polygon points="7 4 20 12 7 20 7 4"/>'),
  palette: svg('<path d="M12 3a9 9 0 1 0 0 18c.83 0 1.5-.67 1.5-1.5 0-.39-.15-.74-.39-1.01-.23-.26-.38-.61-.38-.99 0-.83.67-1.5 1.5-1.5H16c2.76 0 5-2.24 5-5 0-4.42-4.03-8-9-8z"/><circle cx="7.5" cy="10.5" r="1"/><circle cx="10.5" cy="7.5" r="1"/><circle cx="15.5" cy="7.5" r="1"/>'),
  mermaid: svg('<rect x="3" y="4" width="7" height="6" rx="1"/><rect x="14" y="14" width="7" height="6" rx="1"/><path d="M10 7h3a2 2 0 0 1 2 2v5"/>'),
  plantuml: svg('<rect x="9" y="3" width="6" height="5" rx="1"/><rect x="2" y="16" width="6" height="5" rx="1"/><rect x="16" y="16" width="6" height="5" rx="1"/><path d="M12 8v4M5 16v-4h14v4"/>'),
  plus: svg('<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>'),
};

function makeBtn(parent, opts) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = opts.side ? 'side-btn' : 'tb-btn';
  b.title = opts.title || '';
  b.innerHTML = `${opts.icon || ''}<span>${opts.label || ''}</span>${opts.caret ? '<span class="caret">▾</span>' : ''}`;
  if (opts.onClick) b.addEventListener('click', () => opts.onClick(b));
  parent.appendChild(b);
  return b;
}

function applyViewMode(mode, { persist = true } = {}) {
  if (!['edit', 'split', 'preview'].includes(mode)) mode = 'split';
  state.viewMode = mode;
  $('workspace').dataset.viewMode = mode;
  document.querySelectorAll('.view-mode-btn').forEach((b) => {
    const active = b.dataset.viewMode === mode;
    b.classList.toggle('active', active);
    b.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
  if ($('opt-sync')) $('opt-sync').disabled = mode !== 'split';
  if (persist) window.qm.setSetting('viewMode', mode);
  // 进入含预览的模式时重新渲染一次，确保隐藏期间输入的 Mermaid 按可见宽度布局
  if (mode !== 'edit' && state.tabs.length) renderPreviewNow();
  scheduleLineNumbers();
}

async function openAboutDialog() {
  try {
    const info = await window.qm.getAppInfo();
    $('about-version').textContent = info.version || '1.0.0';
    $('about-runtime').textContent = `运行时：Electron ${info.electron} · Chromium ${info.chrome} · Node ${info.node}`;
  } catch {
    $('about-runtime').textContent = '';
  }
  const dlg = $('about-dialog');
  if (!dlg.open) dlg.showModal();
}

// ---------- 扩展工具栏动作 ----------
function insertHardBreak() {
  const s = editor.selectionStart;
  const e = editor.selectionEnd;
  insertTextAt(s, e, '  \n', 3, 3);
}

function insertCurrentTime() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const s = editor.selectionStart;
  const e = editor.selectionEnd;
  insertTextAt(s, e, stamp, stamp.length, stamp.length);
}

// Office / Windows 风格色板：主题色 + 10 列 × 6 档深浅色阶 + 标准色 + 系统原生颜色对话框
const COLOR_THEME_ROW = [
  '#ffffff', '#000000', '#1f3864', '#2f5597', '#c00000', '#548235', '#7030a0', '#00b0f0', '#ed7d31', '#ffc000',
];
const COLOR_STANDARD_ROW = [
  '#c00000', '#ff0000', '#ffc000', '#ffff00', '#92d050', '#00b050', '#00b0f0', '#0070c0', '#002060', '#7030a0',
];
const COLOR_TINT_BASES = [
  [0, 0], [210, 10], [42, 30], [210, 65], [200, 65],
  [0, 60], [105, 48], [270, 40], [180, 55], [28, 85],
];
const COLOR_TINT_LEVELS = [0.92, 0.80, 0.64, 0.46, 0.32, 0.20];
function hslToHex(h, s, l) {
  const S = s / 100, L = l / 100;
  const k = (n) => (n + h / 30) % 12;
  const a = S * Math.min(L, 1 - L);
  const c = (n) => Math.round(255 * (L - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))));
  return '#' + [c(0), c(8), c(4)].map((v) => v.toString(16).padStart(2, '0')).join('');
}
const COLOR_TINT_GRID = COLOR_TINT_LEVELS.flatMap((l) =>
  COLOR_TINT_BASES.map(([h, s]) => hslToHex(h, s, Math.round(l * 100))),
);

function applyFontColor(hex) {
  closeMenu();
  wrapSelection(`<font color="${hex}">`, '</font>', '彩色文字');
}

function openColorMenu(btn) {
  openDropdown(btn, [{
    custom: () => {
      const panel = document.createElement('div');
      panel.className = 'color-panel';
      const frag = document.createDocumentFragment();

      const addSwatches = (className, colors) => {
        const row = document.createElement('div');
        row.className = className;
        for (const hex of colors) {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'color-swatch';
          b.style.background = hex;
          b.title = hex;
          b.dataset.color = hex;
          row.appendChild(b);
        }
        frag.appendChild(row);
      };
      const addDivider = () => {
        const d = document.createElement('div');
        d.className = 'color-panel-divider';
        frag.appendChild(d);
      };

      addSwatches('color-panel-theme', COLOR_THEME_ROW);
      addDivider();
      addSwatches('color-panel-tints', COLOR_TINT_GRID);
      addDivider();
      const stdTitle = document.createElement('div');
      stdTitle.className = 'color-panel-title';
      stdTitle.textContent = '标准色';
      frag.appendChild(stdTitle);
      addSwatches('color-panel-standard', COLOR_STANDARD_ROW);
      addDivider();

      // 「其他颜色(M)…」触发隐藏的 <input type="color">，Windows 下直接弹出系统原生「颜色」对话框（标准/自定义色盘）
      const more = document.createElement('button');
      more.type = 'button';
      more.className = 'color-more-btn';
      more.innerHTML = '<span class="color-wheel" aria-hidden="true"></span><span>其他颜色(M)…</span>';
      const nativePicker = document.createElement('input');
      nativePicker.type = 'color';
      nativePicker.className = 'color-native-picker';
      nativePicker.value = '#000000';
      nativePicker.title = '系统颜色选择器';
      more.addEventListener('click', () => nativePicker.click());
      nativePicker.addEventListener('change', () => applyFontColor(nativePicker.value));
      frag.append(more, nativePicker);
      panel.appendChild(frag);

      // 事件委托：整个色板仅绑定一个 click 监听
      panel.addEventListener('click', (e) => {
        const sw = e.target.closest('.color-swatch');
        if (sw) applyFontColor(sw.dataset.color);
      });
      return panel;
    },
  }]);
}

// 参照 Unicode Emoji 16.0 的九大分类（旗帜在 Windows 下部分不显示，仅收录通用旗帜）
// 使用系统原生 Unicode 字形，离线自包含，无需任何图片资源或外链
const EMOJI_CATEGORIES = [
  {
    id: 'smileys', name: '笑脸与情感', icon: '😀', keywords: '笑 表情 开心 难过 生气 哭 爱 心 脸 smile face emotion heart',
    items: [
      '😀','😃','😄','😁','😆','😅','🤣','😂','🙂','🙃','🫠','😉','😊','😇','🥰','😍',
      '🤩','😘','😗','😚','😙','😋','😛','😜','🤪','😝','🤑','🤗','🤭','🫢','🫣','🤫',
      '🤔','🫡','🤐','🤨','😐','😑','😶','😏','😒','🙄','😬','🫥','😮‍💨','🤥','😌','😔',
      '😪','🤤','😴','😷','🤒','🤕','🤢','🤮','🤧','🥵','🥶','🥴','😵','🤯','🤠','🥳',
      '😎','🤓','🧐','😕','😟','🙁','😮','😯','😲','😳','🥺','😦','😧','😨','😰','😥',
      '😢','😭','😱','😖','😣','😞','😓','😩','😫','🥱','😤','😡','😠','🤬','😈','👿',
      '💀','☠️','💩','🤡','👹','👺','👻','👽','👾','🤖','😺','😸','😹','😻','😼','😽',
      '🙀','😿','😾','🙈','🙉','🙊','💋','💌','💘','💝','💖','💗','💓','💞','💕','❣️',
      '💔','❤️‍🔥','❤️‍🩹','❤️','🧡','💛','💚','💙','💜','🖤','🤍','🤎','💯','💢','💥','💫',
      '💦','💨','🕳️','💭','💤','🗯️',
    ],
  },
  {
    id: 'people', name: '手势与人物', icon: '👋', keywords: '手 手势 人 竖大拇指 拍手 鼓掌 握 拳头 指 眼睛 脑 hand people thumbs',
    items: [
      '👋','🤚','🖐️','✋','🖖','👌','🤌','🤏','✌️','🤞','🫰','🤟','🤘','🤙','👈','👉',
      '👆','👇','☝️','👍','👎','✊','👊','🤛','🤜','👏','🙌','🫶','👐','🤲','🤝','🙏',
      '✍️','💅','🤳','💪','🦾','🦵','🦶','👂','🦻','👃','🧠','🫀','🫁','🦷','🦴','👀',
      '👁️','👅','👄','👶','🧒','👦','👧','🧑','👨','👩','🧓','👴','👵','🙍','🙎','🙅',
      '🙆','💁','🙋','🧏','🙇','🤦','🤷','👮','🕵️','💂','👷','🤴','👸','👳','👲','🧕',
      '👨‍🚀','👩‍🚀','👨‍🔬','👩‍🔬','👨‍💻','👩‍💻','👨‍🎤','👩‍🎤','🧑‍🎓','🧙','🧚','🧛','🧜','🧝','🦸','🦹',
      '🤖','👯','🧑‍🤝‍🧑','👪','💑','💏',
    ],
  },
  {
    id: 'nature', name: '动物与自然', icon: '🐱', keywords: '动物 猫 狗 花 树 植物 自然 天气 太阳 月亮 星 彩虹 animal nature cat dog flower',
    items: [
      '🐵','🐒','🦍','🦧','🐶','🐕','🦮','🐩','🐺','🦊','🦁','🐯','🐅','🐆','🐈','🐈‍⬛',
      '🐱','🐭','🐹','🐰','🦇','🐻','🐻‍❄️','🐨','🐼','🥔','🐽','🐗','🐴','🦄','🐝','🐛',
      '🦋','🐌','🐞','🐜','🪰','🪲','🪳','🕷️','🕸️','🐢','🐍','🦎','🦖','🦕','🐙','🦑',
      '🦐','🦞','🦀','🐡','🐠','🐟','🐬','🐳','🐋','🦈','🐊','🐅','🦭','🐧','🐦','🐤',
      '🐣','🐥','🦆','🦅','🦉','🦇','🐔','🐓','🪿','🕊️','🦜','🦩','🦚','🦢','🦤','🐸',
      '🐲','🐉','🌵','🎄','🌲','🌳','🌴','🌱','🌿','☘️','🍀','🎋','🎍','🪴','🌾','🌻',
      '🌼','🌸','💐','🌷','🌹','🥀','🌺','🌴','🍁','🍂','🍃','🍄','🌰','🌞','🌝','🌛',
      '🌜','🌚','🌕','🌖','🌗','🌘','🌑','🌒','🌓','🌔','🌙','⭐','🌟','✨','⚡','☄️',
      '💥','🔥','🌈','☀️','⛅','☁️','🌧️','⛈️','🌩️','🌨️','❄️','☃️','⛄','🌬️','💧','🌊',
    ],
  },
  {
    id: 'food', name: '食物与饮料', icon: '🍔', keywords: '吃 食物 水果 蔬菜 饮料 咖啡 茶 蛋糕 酒 food drink fruit coffee',
    items: [
      '🍎','🍐','🍊','🍋','🍌','🍉','🍇','🍓','🫐','🍈','🍒','🍑','🥭','🍍','🥥','🥝',
      '🍅','🍆','🥑','🥦','🥬','🥒','🌶️','🫑','🌽','🥕','🧄','🧅','🥔','🍠','🥐','🥯',
      '🍞','🍖','🍗','🥩','🥓','🍔','🍟','🍕','🌭','🥪','🌮','🌯','🥙','🧆','🥚','🍳',
      '🥘','🍲','🥣','🥗','🍿','🧈','🧂','🥫','🍱','🍘','🍙','🍚','🍛','🍜','🍝','🍠',
      '🍢','🍣','🍤','🍥','🥮','🍡','🥟','🥠','🥡','🍦','🍧','🍨','🍩','🍪','🎂','🍰',
      '🧁','🥧','🍫','🍬','🍭','🍮','🍯','☕','🍵','🧃','🥤','🧋','🍶','🍺','🍻','🥂',
      '🍷','🥃','🍸','🍹','🧉','🍾','🥄','🍴','🥢','🔪','🍽️','🧂',
    ],
  },
  {
    id: 'travel', name: '旅行与地点', icon: '✈️', keywords: '旅行 交通 车 飞机 地点 建筑 城市 地图 家 办公室 travel places car plane',
    items: [
      '🗺️','🗾','🧭','🏔️','⛰️','🌋','🗻','🏕️','🏖️','🏜️','🏝️','🏞️','🏟️','🏛️','🏗️','🧱',
      '🏘️','🏚️','🏠','🏡','🏢','🏣','🏤','🏥','🏦','🏨','🏩','🏪','🏫','🏬','🏭','🏯',
      '🏰','💒','🗼','🗽','⛪','🕌','🕍','⛩️','🕋','⛲','⛺','🌁','🌃','🏙️','🌄','🌅',
      '🌆','🌇','🌉','♨️','🎠','🎡','🎢','🚂','🚃','🚄','🚅','🚆','🚇','🚈','🚉','🚊',
      '🚝','🚞','🚋','🚌','🚍','🚎','🚐','🚑','🚒','🚓','🚔','🚕','🚖','🚗','🚘','🚙',
      '🛻','🚚','🚛','🚜','🏍️','🛵','🦽','🦼','🛴','🚲','🛺','🚨','🚔','🚁','🛩️','✈️',
      '🛫','🛬','🛰️','🚀','🛸','⛵','🛶','🚤','🛥️','🛳️','⛴️','🚢','⚓','🪝','🗼','🕰️',
      '⌚','⏰','⏱️','⏲️','🕐','🌍','🌎','🌏','🌐',
    ],
  },
  {
    id: 'activities', name: '活动与娱乐', icon: '🎉', keywords: '庆祝 派对 运动 游戏 音乐 奖牌 生日 礼物 party sport game music gift',
    items: [
      '🎉','🎊','🎈','🎁','🎗️','🎟️','🎫','🎖️','🏆','🏅','🥇','🥈','🥉','⚽','⚾','🥎',
      '🏀','🏐','🏈','🏉','🎾','🥏','🎳','🏏','🏑','🏒','🥍','🏓','🏸','🥊','🥋','🥅',
      '⛳','⛸️','🎣','🤿','🎽','🎿','🛷','🥌','🎯','🪀','🪁','🎱','🔮','🪄','🎮','🕹️',
      '🎰','🎲','🧩','♟️','🎭','🖼️','🎨','🧵','🪡','🧶','🎤','🎧','🎼','🎹','🥁','🎷',
      '🎺','🎸','🪕','🎻','🎬','🎪','🤹','🧑‍🎤','🎨','🪅','🪆',
    ],
  },
  {
    id: 'objects', name: '物品与办公', icon: '💻', keywords: '电脑 手机 书 笔 工具 钱 邮件 锁 灯 办公室 computer book pen tool money',
    items: [
      '👕','👖','👔','👗','👘','🥻','🩴','🥿','👠','👡','👢','👑','👒','🎩','🧢','⛑️',
      '📿','💄','💍','💼','👜','👝','🎒','👓','🕶️','🥽','🥼','🦺','☂️','🪭','🗡️','⚔️',
      '🔫','🪃','🏹','🛡️','🪚','🔧','🪛','🔨','⚒️','🛠️','⛏️','🔩','⚙️','🧰','🧲','🪜',
      '⚗️','🧪','🧫','🧬','🔬','🔭','📡','💉','🩸','💊','🩹','🩺','🚪','🪑','🛏️','🛋️',
      '🚽','🚿','🛁','🧴','🧷','🧹','🧺','🧻','🪣','🧼','🪒','🧽','🧯','🛒','📱','☎️',
      '📞','📟','📠','🔋','🔌','💻','🖥️','🖨️','⌨️','🖱️','🖲️','💽','💾','💿','📀','🧮',
      '🎥','🎞️','📽️','📷','📸','📹','🔍','🔎','🕯️','💡','🔦','🏮','🪔','📔','📕','📗',
      '📘','📙','📚','📖','🔖','🧷','📄','📃','📜','📄','📰','🗞️','📑','🔗','📎','🖇️',
      '📊','📈','📉','🗂️','🗃️','🗄️','🗑️','🔒','🔓','🔏','🔐','🔑','🗝️','🔨','🪓','⛏️',
      '✂️','🖊️','🖋️','✒️','🖌️','🖍️','📝','✏️','📁','📂','💰','💳','💎','⚖️','🧳','⌛',
      '⏳','📅','📆','📇','📋','📌','📍','📎','✉️','📧','📨','📩','📤','📥','📦','📫',
      '📪','📬','📭','📮','🗳️','✏️','📝','💼','📓','📒','📕','📗',
    ],
  },
  {
    id: 'symbols', name: '符号与标记', icon: '✅', keywords: '符号 标记 箭头 勾 叉 警告 数字 数学 心 星 symbol arrow check warning',
    items: [
      '✅','☑️','✔️','❌','❎','⚠️','❗','❓','❔','❕','‼️','⁉️','🔴','🟠','🟡','🟢',
      '🔵','🟣','🟤','⚫','⚪','🟥','🟧','🟨','🟩','🟦','🟪','🟫','⬛','⬜','🔶',
      '🔷','🔸','🔹','🔺','🔻','💠','🔘','🔳','🔲','⬅️','⬆️','⬇️','➡️','↗️','↘️','↙️',
      '↖️','↕️','↔️','🔄','🔃','🔀','🔁','🔂','▶️','⏸️','⏯️','⏹️','⏺️','⏭️','⏮️','⏩',
      '⏪','⏫','⏬','➕','➖','➗','✖️','🟰','∞','💲','💱','💹','©️','®️','™️','㊗️',
      '㊙️','🈺','🈶','🈚','🈯','🈳','🈵','🔞','☢️','☣️','⚜️','♻️','⚧️','✳️','✴️','❇️',
      '※','‼️','⁉️','🔱','⚜️','🕉️','✡️','☸️','☯️','✝️','☪️','🪬','♈','♉','♊','♋',
      '♌','♍','♎','♏','♐','♑','♒','♓','⛎','🔀','0️⃣','1️⃣','2️⃣','3️⃣','4️⃣','5️⃣',
      '6️⃣','7️⃣','8️⃣','9️⃣','🔟','#️⃣','*️⃣','💯','🆗','🆕','🆙','🆒','🆓','🆎','🅰️',
      '🅱️','🅾️','🅿️','🛑','⛔','🚫','🚳','🚭','🚯','🚱','🚷','📵','🔞','☝️',
    ],
  },
  {
    id: 'flags', name: '旗帜', icon: '🏁', keywords: '旗帜 终点 标记 flag',
    items: ['🏁','🚩','🎌','🏴','🏳️','🏳️‍🌈','🏳️‍⚧️','🏴‍☠️','🇨🇳','🇺🇸','🇯🇵','🇬🇧','🇫🇷','🇩🇪','🇰🇷','🇨🇦'],
  },
];

// 常用中文检索词，配合分类关键词支持中英文搜索
const EMOJI_LABELS = {
  '😀': '笑 开心 咧嘴', '😃': '笑 开心 大眼', '😄': '笑 开心', '😁': '笑 露齿', '😂': '笑 哭 泪',
  '🤣': '笑 打滚', '😊': '笑 害羞 温柔', '😍': '爱 花痴', '🥰': '爱 喜欢', '😎': '酷 墨镜',
  '🤔': '思考 想', '😅': '汗 尴尬', '😭': '哭 难过', '😱': '惊 尖叫', '😡': '生气 愤怒',
  '🥳': '庆祝 派对', '🤝': '握手 合作', '👍': '赞 好 大拇指', '👎': '踩 差 大拇指',
  '👏': '鼓掌 拍手', '🙌': '举手 欢呼', '🙏': '谢谢 祈祷 拜托', '💪': '加油 力量 肌肉',
  '👀': '看 眼睛', '🎉': '庆祝 礼花', '🔥': '火 热门', '✨': '闪亮 星光', '⭐': '星 收藏',
  '❤️': '红心 爱', '💯': '满分 100', '💡': '想法 灯泡 灵感', '✅': '完成 对勾 正确',
  '❌': '错误 叉 取消', '⚠️': '警告 注意', '🚀': '火箭 发布 上线', '📌': '图钉 置顶',
  '📝': '记录 笔记 写', '📚': '书 学习', '💻': '电脑 笔记本 代码', '🛠️': '工具 维修',
  '☕': '咖啡 休息', '🍀': '四叶草 幸运', '🐱': '猫', '🐶': '狗', '🌹': '玫瑰 花',
  '🌈': '彩虹', '☀️': '太阳 晴', '🌙': '月亮', '🍎': '苹果', '🍔': '汉堡',
  '🍕': '披萨', '🎂': '生日 蛋糕', '✈️': '飞机 旅行', '🏠': '家 房子', '🏆': '奖杯 冠军',
  '🎁': '礼物', '🎮': '游戏', '🎵': '音乐', '📷': '相机 拍照', '🔒': '锁 安全',
  '🔑': '钥匙', '💰': '钱 金钱', '📧': '邮件', '📅': '日历 日期', '⏰': '闹钟 时间',
  '🏁': '终点 旗帜', '🇨🇳': '中国 国旗',
};

const ALL_EMOJIS = EMOJI_CATEGORIES.flatMap((c) => c.items);
// 预计算去重列表，避免每次打开面板重复构造 Set
const EMOJI_ALL_UNIQUE = [...new Set(ALL_EMOJIS)];
const EMOJI_CATEGORY_ITEMS = Object.fromEntries(EMOJI_CATEGORIES.map((c) => [c.id, [...new Set(c.items)]]));
const EMOJI_PAGE_SIZE = 150;

function insertEmoji(em) {
  const s = editor.selectionStart;
  const e = editor.selectionEnd;
  insertTextAt(s, e, em, em.length, em.length);
}

function openEmojiMenu(btn) {
  openDropdown(btn, [{
    custom: () => {
      const panel = document.createElement('div');
      panel.className = 'emoji-panel';
      const frag = document.createDocumentFragment();

      const search = document.createElement('input');
      search.type = 'search';
      search.className = 'emoji-search';
      search.placeholder = '搜索表情（如：笑、心、火箭、食物）';
      search.spellcheck = false;

      const tabs = document.createElement('div');
      tabs.className = 'emoji-tabs';
      // 默认落在「笑脸与情感」分类，避免首屏一次性渲染全部 1000+ 按钮造成卡顿
      let activeCat = 'smileys';
      const tabButtons = [];
      const addTab = (id, icon, name) => {
        const t = document.createElement('button');
        t.type = 'button';
        t.className = 'emoji-tab' + (id === activeCat ? ' active' : '');
        t.textContent = `${icon} ${name}`;
        t.title = name;
        t.dataset.cat = id;
        t.addEventListener('click', () => {
          activeCat = id;
          shownCount = EMOJI_PAGE_SIZE;
          tabButtons.forEach((b) => b.classList.toggle('active', b === t));
          renderGrid();
        });
        tabButtons.push(t);
        tabs.appendChild(t);
      };
      addTab('all', '✨', '全部');
      for (const c of EMOJI_CATEGORIES) addTab(c.id, c.icon, c.name);

      const grid = document.createElement('div');
      grid.className = 'emoji-grid';
      // 事件委托：整个网格仅一个 click 监听，不为每个表情创建监听器
      grid.addEventListener('click', (e) => {
        const b = e.target.closest('.emoji-item');
        if (!b) return;
        closeMenu();
        insertEmoji(b.dataset.emoji);
      });

      const moreBtn = document.createElement('button');
      moreBtn.type = 'button';
      moreBtn.className = 'emoji-more';
      moreBtn.textContent = '加载更多表情…';
      const foot = document.createElement('div');
      foot.className = 'emoji-foot';
      frag.append(search, tabs, grid, moreBtn, foot);
      panel.appendChild(frag);

      let shownCount = EMOJI_PAGE_SIZE;
      const renderGrid = () => {
        const q = search.value.trim().toLowerCase();
        let list = [];
        if (q) {
          const seen = new Set();
          for (const c of EMOJI_CATEGORIES) {
            const catHit = `${c.name} ${c.keywords}`.toLowerCase().includes(q);
            for (const em of c.items) {
              if (seen.has(em)) continue;
              const hit = catHit || `${em} ${EMOJI_LABELS[em] || ''}`.toLowerCase().includes(q);
              if (hit) { seen.add(em); list.push(em); }
            }
          }
        } else {
          list = activeCat === 'all' ? EMOJI_ALL_UNIQUE : (EMOJI_CATEGORY_ITEMS[activeCat] || []);
        }
        const page = list.slice(0, shownCount);
        const gFrag = document.createDocumentFragment();
        for (const em of page) {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'emoji-item';
          b.textContent = em;
          b.title = EMOJI_LABELS[em] ? `${em} ${EMOJI_LABELS[em]}` : em;
          b.dataset.emoji = em;
          gFrag.appendChild(b);
        }
        grid.replaceChildren(gFrag);
        moreBtn.hidden = page.length >= list.length;
        foot.textContent = `显示 ${page.length} / ${list.length} 个表情（共 ${EMOJI_ALL_UNIQUE.length} 个 · 离线原生字形）`;
      };
      moreBtn.addEventListener('click', () => { shownCount += EMOJI_PAGE_SIZE; renderGrid(); });
      search.addEventListener('input', () => { shownCount = EMOJI_PAGE_SIZE; renderGrid(); });
      renderGrid();
      return panel;
    },
  }]);
}

function buildToolbar() {
  const fileGroup = $('toolbar-file');
  const newBtn = makeBtn(fileGroup, { side: true, icon: ICONS.plus, label: '新建', title: '新建标签页（保留当前文档）Ctrl+N', onClick: newDocument });
  newBtn.classList.add('side-new');
  makeBtn(fileGroup, { side: true, icon: ICONS.folder, label: '打开', title: '打开本地 Markdown 文件到新标签页，可多选 (Ctrl+O)', onClick: openViaDialog });
  makeBtn(fileGroup, { side: true, icon: ICONS.save, label: '保存', title: '保存到磁盘 (Ctrl+S)，另存为 Ctrl+Shift+S', onClick: saveCurrent });
  const recentBtn = makeBtn(fileGroup, { side: true, icon: ICONS.clock, label: '最近', title: '最近打开的文件', onClick: (b) => openRecentMenu(b) });
  void recentBtn;

  const sep = (p) => { const s = document.createElement('span'); s.className = 'tb-sep'; p.appendChild(s); };

  const fmt = $('toolbar-format');
  // 1. H1 - H6 标题
  for (let lvl = 1; lvl <= 6; lvl++) {
    makeBtn(fmt, { label: `H${lvl}`, title: `${lvl} 级标题`, onClick: () => setHeading(lvl) }).classList.add('fmt-text');
  }
  sep(fmt);
  // 2. 加粗、删除线、斜体、引用、高亮
  makeBtn(fmt, { label: 'B', title: '加粗 (Ctrl+B)', onClick: () => wrapSelection('**', '**', '粗体文字') }).classList.add('fmt-glyph', 'glyph-bold');
  makeBtn(fmt, { label: 'S', title: '删除线 (Ctrl+D)', onClick: () => wrapSelection('~~', '~~', '删除线') }).classList.add('fmt-glyph', 'glyph-strike');
  makeBtn(fmt, { label: 'I', title: '斜体 (Ctrl+I)', onClick: () => wrapSelection('*', '*', '斜体文字') }).classList.add('fmt-glyph', 'glyph-italic');
  makeBtn(fmt, { label: '66', title: '引用', onClick: () => toggleLinePrefix(/^>\s?/, '> ') }).classList.add('fmt-glyph', 'glyph-quote');
  makeBtn(fmt, { icon: ICONS.brush, title: '高亮标记 (==文本==)', onClick: () => wrapSelection('==', '==', '高亮') });
  sep(fmt);
  // 3. 有序列表、无序列表、水平线、段落内换行
  makeBtn(fmt, { icon: ICONS.ol, title: '有序列表', onClick: prefixOrdered });
  makeBtn(fmt, { icon: ICONS.ul, title: '无序列表', onClick: () => toggleLinePrefix(/^\s*[-*+]\s+/, '- ') });
  makeBtn(fmt, { icon: ICONS.hr, title: '水平线', onClick: () => insertBlock('---') });
  makeBtn(fmt, { icon: ICONS.lineBreak, title: '段落内换行', onClick: insertHardBreak });
  sep(fmt);
  // 4. 段落居左、段落居中、段落居右、水平居中
  makeBtn(fmt, { icon: ICONS.alignLeft, title: '段落居左', onClick: () => wrapSelection('<p align="left">', '</p>', '段落文字') });
  makeBtn(fmt, { icon: ICONS.alignCenter, title: '段落居中', onClick: () => wrapSelection('<p align="center">', '</p>', '段落文字') });
  makeBtn(fmt, { icon: ICONS.alignRight, title: '段落居右', onClick: () => wrapSelection('<p align="right">', '</p>', '段落文字') });
  makeBtn(fmt, { icon: ICONS.centerBlock, title: '水平居中（块级）', onClick: () => wrapSelection('<div align="center">', '</div>', '居中内容') });
  sep(fmt);
  // 5. 行内代码、代码块、行内公式、整行公式
  makeBtn(fmt, { icon: ICONS.code, title: '行内代码 (Ctrl+`)', onClick: () => wrapSelection('`', '`', 'code') });
  makeBtn(fmt, { icon: ICONS.codeBlock, title: '代码块 (Ctrl+Shift+`)', onClick: () => insertBlock('```javascript\nconsole.log("hello");\n```', 14) });
  makeBtn(fmt, { label: 'ƒ(x)', title: '行内公式 $…$', onClick: insertMathInline }).classList.add('fmt-glyph');
  makeBtn(fmt, { label: 'Σ', title: '整行公式 $$…$$', onClick: insertMathBlock }).classList.add('fmt-glyph');
  sep(fmt);
  // 6. 超链接、锚点连接、任务列表、折叠区域、插入当前时间
  makeBtn(fmt, { icon: ICONS.link, title: '超链接 (Ctrl+K)', onClick: () => wrapSelection('[', '](https://)', '链接文字') });
  makeBtn(fmt, { label: '#', title: '锚点连接', onClick: () => wrapSelection('[', '](#anchor)', '锚点文字') }).classList.add('fmt-glyph');
  makeBtn(fmt, { icon: ICONS.task, title: '任务列表', onClick: () => toggleLinePrefix(/^\s*[-*+]\s+\[[ xX]\]\s+/, '- [ ] ') });
  makeBtn(fmt, { icon: ICONS.details, title: '折叠区域 <details>', onClick: () => insertBlock('<details>\n<summary>点击展开</summary>\n\n在这里填写折叠内容。\n\n</details>', 25) });
  makeBtn(fmt, { icon: ICONS.clock, title: '插入当前时间', onClick: insertCurrentTime });
  sep(fmt);
  // 7. 文字颜色、表情、插入表格、插入图片
  makeBtn(fmt, { icon: ICONS.palette, title: '文字颜色', onClick: (b) => openColorMenu(b) });
  makeBtn(fmt, { label: '😊', title: '插入表情', onClick: (b) => openEmojiMenu(b) }).classList.add('fmt-emoji');
  makeBtn(fmt, { icon: ICONS.table, title: '插入表格', onClick: insertTableTemplate });
  makeBtn(fmt, { icon: ICONS.image, title: '插入图片（选择本地图片）', onClick: pickAndInsertImage });
  sep(fmt);
  // 8. mermaid 绘图、plantUML 绘图
  makeBtn(fmt, { icon: ICONS.mermaid, title: 'Mermaid 绘图', onClick: () => insertMermaidTemplate('flow') });
  makeBtn(fmt, { icon: ICONS.plantuml, title: 'PlantUML 绘图', onClick: () => insertBlock('```plantuml\n@startuml\nAlice -> Bob: Hello\n@enduml\n```', 13) });

  const right = $('toolbar-right');
  const vmGroup = document.createElement('div');
  vmGroup.className = 'view-mode-group';
  vmGroup.setAttribute('role', 'group');
  vmGroup.setAttribute('aria-label', '视图模式');
  for (const item of [
    { mode: 'edit', label: '编辑器', title: '仅编辑器（单栏）Ctrl+Alt+1' },
    { mode: 'split', label: '编辑器/预览', title: '编辑器与预览双栏 Ctrl+Alt+2' },
    { mode: 'preview', label: '预览', title: '仅预览（单栏）Ctrl+Alt+3' },
  ]) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'view-mode-btn' + (item.mode === state.viewMode ? ' active' : '');
    b.dataset.viewMode = item.mode;
    b.textContent = item.label;
    b.title = item.title;
    b.setAttribute('aria-pressed', item.mode === state.viewMode ? 'true' : 'false');
    b.addEventListener('click', () => applyViewMode(item.mode));
    vmGroup.appendChild(b);
  }
  right.appendChild(vmGroup);

  const util = $('toolbar-right-util');
  const outlineBtn = makeBtn(util, { side: true, icon: ICONS.outline, label: '大纲', title: '显示/隐藏大纲侧边栏', onClick: () => {
    $('outline-sidebar').classList.toggle('hidden');
    outlineBtn.classList.toggle('active', !$('outline-sidebar').classList.contains('hidden'));
  } });
  const themeBtn = makeBtn(util, { side: true, icon: state.theme === 'dark' ? ICONS.sun : ICONS.moon, label: '主题', title: '切换浅色/深色主题 (Ctrl+Shift+L)', onClick: (b) => toggleTheme(b) });
  themeBtn.dataset.role = 'theme';
  makeBtn(util, { side: true, icon: ICONS.export, label: '导出', caret: true, title: '导出文件', onClick: (b) => openDropdown(b, [
    { label: '导出为 HTML（单文件自包含）', sub: 'Ctrl+E', action: exportHtml },
    { label: '导出为 PDF（A4）', sub: 'Ctrl+Shift+P', action: exportPdf },
    { sep: true },
    { label: 'Markdown 另存为…', sub: 'Ctrl+Shift+S', action: () => saveAsCurrent() },
  ]) });
}

function prefixOrdered() {
  let idx = 1;
  transformSelectedLines((l) => {
    if (l.trim() === '') return l;
    const clean = l.replace(/^\s*\d+\.\s+/, '');
    return `${idx++}. ${clean}`;
  });
}

// ---------- 主题与偏好 ----------
function applyTheme(theme) {
  state.theme = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = state.theme;
  $('hljs-theme').setAttribute('href', state.theme === 'dark' ? './vendor/hljs-github-dark.min.css' : './vendor/hljs-github.min.css');
  window.qm.setSetting('theme', state.theme);
}

function toggleTheme(btn) {
  const next = state.theme === 'dark' ? 'light' : 'dark';
  applyTheme(next);
  // 重新渲染预览以同步代码主题与 Mermaid 配色
  renderPreviewNow();
  if (btn) {
    btn.innerHTML = `${next === 'dark' ? ICONS.sun : ICONS.moon}<span>主题</span>`;
  }
}

function applyWrap(wrap) {
  state.wordWrap = !!wrap;
  editor.wrap = state.wordWrap ? 'soft' : 'off';
  editor.style.whiteSpace = state.wordWrap ? 'pre-wrap' : 'pre';
  $('opt-wrap').checked = state.wordWrap;
  scheduleLineNumbers();
}

function applyFontSize(px) {
  state.fontSize = Math.max(11, Math.min(24, px));
  editor.style.fontSize = state.fontSize + 'px';
  window.qm.setSetting('fontSize', state.fontSize);
  scheduleLineNumbers();
}

// ---------- 查找与替换 ----------
const findBar = $('find-bar');
const findInput = $('find-input');
const replaceInput = $('replace-input');
let findMatches = [];
let findCursor = -1;

function computeFindMatches() {
  const q = findInput.value;
  findMatches = [];
  if (q) {
    const hay = editor.value.toLowerCase();
    const needle = q.toLowerCase();
    let idx = hay.indexOf(needle);
    while (idx !== -1) {
      findMatches.push([idx, idx + q.length]);
      idx = hay.indexOf(needle, idx + Math.max(1, q.length));
    }
  }
  updateFindCount();
}

function updateFindCount() {
  $('find-count').textContent = findMatches.length ? `${findCursor + 1}/${findMatches.length}` : '0/0';
}

function jumpFind(step) {
  computeFindMatches();
  if (!findMatches.length) return;
  findCursor = findCursor < 0 ? 0 : (findCursor + step + findMatches.length) % findMatches.length;
  const [s, e] = findMatches[findCursor];
  editor.focus();
  editor.setSelectionRange(s, e);
  // 让匹配位置滚动到可视区域中部
  const ratio = s / Math.max(1, editor.value.length);
  editor.scrollTop = ratio * editor.scrollHeight - editor.clientHeight / 2;
  updateFindCount();
}

function openFindBar(withReplace) {
  if (state.viewMode === 'preview') applyViewMode('split');
  findBar.classList.remove('hidden');
  $('replace-row').classList.toggle('hidden', !withReplace);
  findInput.focus();
  findInput.select();
  computeFindMatches();
}

function closeFindBar() {
  findBar.classList.add('hidden');
  editor.focus();
}

// ---------- 事件绑定 ----------
function bindEvents() {
  editor.addEventListener('input', markDirtyAndSchedule);
  editor.addEventListener('keyup', () => { updateCounts(); updateActiveLineHighlight(); });
  editor.addEventListener('click', () => { updateCounts(); updateActiveLineHighlight(); });
  editor.addEventListener('select', () => { updateCounts(); updateActiveLineHighlight(); });
  editor.addEventListener('scroll', syncGutterScroll);
  window.addEventListener('resize', scheduleLineNumbers);

  // Tab 缩进 / Shift+Tab 反缩进（不拦截 Ctrl+Tab 切换标签）
  editor.addEventListener('keydown', (e) => {
    if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      if (editor.selectionStart === editor.selectionEnd && !e.shiftKey) {
        insertTextAt(editor.selectionStart, editor.selectionEnd, '  ');
      } else {
        transformSelectedLines((l) => (e.shiftKey ? l.replace(/^ {1,2}/, '') : '  ' + l));
      }
    }
    if (e.key === 'Escape' && !findBar.classList.contains('hidden')) closeFindBar();
  });

  // 粘贴图片
  editor.addEventListener('paste', async (e) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type && item.type.startsWith('image/')) {
        e.preventDefault();
        const file = item.getAsFile();
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => handleImageDataUrl(String(reader.result), file.type);
        reader.readAsDataURL(file);
        return;
      }
    }
  });

  // 拖放文件到窗口
  window.addEventListener('dragover', (e) => { e.preventDefault(); });
  window.addEventListener('drop', async (e) => {
    e.preventDefault();
    const files = Array.from(e.dataTransfer?.files || []);
    if (!files.length) return;
    const paths = files.map((f) => window.qm.getPathForFile(f)).filter(Boolean);
    const mdFiles = paths.filter((p) => /\.(md|markdown|txt)$/i.test(p));
    if (mdFiles.length) {
      for (const p of mdFiles) await openFilePath(p);
      return;
    }
    // 拖入图片到编辑区
    const imgPaths = paths.filter((p) => /\.(png|jpe?g|gif|webp|svg|bmp|ico)$/i.test(p));
    if (imgPaths.length) {
      const res = await window.qm.importImagePaths({ paths: imgPaths, docDir: docDir() });
      for (const f of res.files || []) {
        insertTextAt(editor.selectionStart, editor.selectionEnd, `![${f.alt}](${f.relPath.replace(/\\/g, '/')})\n`);
      }
    }
  });

  // 预览区交互：链接、代码复制、任务勾选
  preview.addEventListener('click', async (e) => {
    const copyBtn = e.target.closest('button.code-copy');
    if (copyBtn) {
      const code = copyBtn.closest('.code-block')?.querySelector('code');
      if (code) {
        try {
          await navigator.clipboard.writeText(code.innerText);
          copyBtn.textContent = '已复制';
          setTimeout(() => { copyBtn.textContent = '复制'; }, 1400);
        } catch {
          showToast('复制失败', true);
        }
      }
      return;
    }

    if (e.target.matches('input[type="checkbox"][data-task-index]')) {
      const targetIdx = Number(e.target.dataset.taskIndex);
      const re = /^(\s*(?:[-*+]|\d+\.)\s+)\[([ xX])\]/gm;
      let m;
      let idx = 0;
      const v = editor.value;
      while ((m = re.exec(v)) !== null) {
        if (idx === targetIdx) {
          const charPos = m.index + m[1].length + 1;
          const nextChecked = v[charPos].toLowerCase() !== 'x';
          insertTextAt(charPos, charPos + 1, nextChecked ? 'x' : ' ');
          break;
        }
        idx++;
      }
      return;
    }

    const link = e.target.closest('a[href]');
    if (link) {
      const href = link.getAttribute('href') || '';
      if (href.startsWith('#')) {
        e.preventDefault();
        let id = href.slice(1);
        try { id = decodeURIComponent(id); } catch { /* keep raw */ }
        const el = document.getElementById(id);
        if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } else if (/^(https?:|mailto:)/i.test(href)) {
        e.preventDefault();
        window.qm.openExternal(href);
      } else if (!/^(data:|blob:|app:)/i.test(href)) {
        e.preventDefault();
        const abs = window.qm.resolvePath(docDir(), href);
        if (/\.(md|markdown|txt)$/i.test(abs)) openFilePath(abs);
      }
    }
  });

  // 同步滚动（带防循环锁）
  function syncScroll(fromEl, toEl) {
    if (!state.syncScroll || state.scrollSyncing) return;
    const fromMax = fromEl.scrollHeight - fromEl.clientHeight;
    const toMax = toEl.scrollHeight - toEl.clientHeight;
    if (fromMax <= 0 || toMax <= 0) return;
    const ratio = fromEl.scrollTop / fromMax;
    holdScrollSync(90);
    toEl.scrollTop = ratio * toMax;
  }
  editor.addEventListener('scroll', () => syncScroll(editor, previewPane));
  previewPane.addEventListener('scroll', () => syncScroll(previewPane, editor));

  // 分栏拖拽
  let dragging = false;
  divider.addEventListener('mousedown', (e) => {
    dragging = true;
    divider.classList.add('dragging');
    document.body.style.cursor = 'col-resize';
    e.preventDefault();
  });
  window.addEventListener('mousemove', (e) => {
    if (!dragging) return;
    const rect = $('workspace').getBoundingClientRect();
    const sidebarW = $('outline-sidebar').classList.contains('hidden') ? 0 : $('outline-sidebar').offsetWidth;
    const avail = rect.width - sidebarW - divider.offsetWidth;
    const pct = Math.min(0.92, Math.max(0.04, (e.clientX - rect.left - sidebarW) / avail));
    $('editor-pane').style.flex = `0 0 ${(pct * 100).toFixed(2)}%`;
    previewPane.style.flex = '1 1 auto';
    scheduleLineNumbers();
  });
  window.addEventListener('mouseup', () => {
    dragging = false;
    divider.classList.remove('dragging');
    document.body.style.cursor = '';
  });
  divider.addEventListener('dblclick', () => {
    $('editor-pane').style.flex = '';
    previewPane.style.flex = '';
    scheduleLineNumbers();
  });

  // 标签栏右侧 + 与空白处双击新建
  $('tabbar').addEventListener('dblclick', (e) => { if (!e.target.closest('.tab-item')) newDocument(); });
  window.addEventListener('auxclick', (e) => { if (e.button === 1) e.preventDefault(); });

  // 状态栏开关
  $('opt-wrap').addEventListener('change', (e) => { applyWrap(e.target.checked); window.qm.setSetting('wordWrap', state.wordWrap); });
  $('opt-sync').addEventListener('change', (e) => { state.syncScroll = e.target.checked; window.qm.setSetting('syncScroll', state.syncScroll); });

  // 大纲关闭
  $('outline-close').addEventListener('click', () => $('outline-sidebar').classList.add('hidden'));

  // 帮助弹窗
  $('help-close').addEventListener('click', () => $('help-dialog').close());
  $('help-dialog').addEventListener('click', (e) => { if (e.target === $('help-dialog')) $('help-dialog').close(); });

  // 关于弹窗（纯前端弹窗，关闭绝不触发任何文件导出）
  $('about-close').addEventListener('click', () => $('about-dialog').close());
  $('about-ok').addEventListener('click', () => $('about-dialog').close());
  $('about-dialog').addEventListener('click', (e) => { if (e.target === $('about-dialog')) $('about-dialog').close(); });

  // 查找栏按钮
  findInput.addEventListener('input', () => { computeFindMatches(); findCursor = -1; if (findMatches.length) jumpFind(1); });
  findInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); jumpFind(e.shiftKey ? -1 : 1); }
    if (e.key === 'Escape') { e.preventDefault(); closeFindBar(); }
  });
  $('find-next').addEventListener('click', () => jumpFind(1));
  $('find-prev').addEventListener('click', () => jumpFind(-1));
  $('find-close').addEventListener('click', closeFindBar);
  $('replace-one').addEventListener('click', () => {
    if (findCursor >= 0 && findMatches[findCursor]) {
      const [s, en] = findMatches[findCursor];
      insertTextAt(s, en, replaceInput.value);
      jumpFind(1);
    }
  });
  $('replace-all').addEventListener('click', () => {
    computeFindMatches();
    if (!findMatches.length) return;
    const escaped = findInput.value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const next = editor.value.replace(new RegExp(escaped, 'gi'), replaceInput.value);
    insertTextAt(0, editor.value.length, next, 0, 0);
    closeFindBar();
    showToast('已完成全部替换');
  });

  // 全局快捷键
  window.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === 'Escape') { closeMenu(); return; }
    if (!mod) return;
    const key = e.key.toLowerCase();

    if (e.altKey && key === '1') { e.preventDefault(); applyViewMode('edit'); return; }
    if (e.altKey && key === '2') { e.preventDefault(); applyViewMode('split'); return; }
    if (e.altKey && key === '3') { e.preventDefault(); applyViewMode('preview'); return; }
    if (key === 'tab') { e.preventDefault(); switchTabBy(e.shiftKey ? -1 : 1); return; }
    if (key === 'w' && !e.shiftKey) { e.preventDefault(); closeTab(); return; }
    if (key === 's' && e.shiftKey) { e.preventDefault(); saveAsCurrent(); return; }
    if (key === 's') { e.preventDefault(); saveCurrent(); return; }
    if (key === 'o') { e.preventDefault(); openViaDialog(); return; }
    if (key === 'n') { e.preventDefault(); newDocument(); return; }
    if (key === 'e' && !e.shiftKey) { e.preventDefault(); exportHtml(); return; }
    if (key === 'p' && e.shiftKey) { e.preventDefault(); exportPdf(); return; }
    if (key === 'l' && e.shiftKey) { e.preventDefault(); toggleTheme(); return; }
    if (key === 'f' && !e.shiftKey) { e.preventDefault(); openFindBar(false); return; }
    if (key === 'h' && !e.shiftKey) { e.preventDefault(); openFindBar(true); return; }

    if (document.activeElement === editor) {
      if (key === 'b') { e.preventDefault(); wrapSelection('**', '**', '粗体'); }
      else if (key === 'i' && !e.shiftKey) { e.preventDefault(); wrapSelection('*', '*', '斜体'); }
      else if (key === 'i' && e.shiftKey) { e.preventDefault(); pickAndInsertImage(); }
      else if (key === 'd') { e.preventDefault(); wrapSelection('~~', '~~', '删除线'); }
      else if (key === 'k') { e.preventDefault(); wrapSelection('[', '](https://)', '链接文字'); }
      else if (key === '/') { e.preventDefault(); wrapSelection('<!-- ', ' -->', '注释内容'); }
      else if (e.code === 'Backquote' && e.shiftKey) { e.preventDefault(); insertBlock('```\n内容\n```', 4); }
      else if (e.code === 'Backquote') { e.preventDefault(); wrapSelection('`', '`', 'code'); }
    }

    if (key === '=' || key === '+') { e.preventDefault(); applyFontSize(state.fontSize + 1); }
    if (key === '-') { e.preventDefault(); applyFontSize(state.fontSize - 1); }
    if (key === '0') { e.preventDefault(); applyFontSize(14.5); }
  });

  // 主进程菜单事件
  window.qm.onMenuCommand((cmd, payload) => {
    switch (cmd) {
      case 'new': newDocument(); break;
      case 'open': openViaDialog(); break;
      case 'open-path': openFilePath(payload); break;
      case 'save': saveCurrent(); break;
      case 'save-as': saveAsCurrent(); break;
      case 'export-html': exportHtml(); break;
      case 'export-pdf': exportPdf(); break;
      case 'theme': toggleTheme(); break;
      case 'help': $('help-dialog').showModal(); break;
      case 'about': openAboutDialog(); break;
      case 'view-mode': applyViewMode(payload); break;
      case 'outline': $('outline-sidebar').classList.toggle('hidden'); break;
      case 'close-tab': closeTab(); break;
      case 'save-all': saveAll(); break;
      case 'close-window-request': handleCloseWindowRequest(); break;
      case 'force-close': window.qm.forceClose(); break;
      default: break;
    }
  });

  window.qm.onOpenPathFromOs((filePath) => { openFilePath(filePath); });
}

// 测试钩子（供自动化冒烟测试调用）
window.__qmTest = {
  state,
  editor,
  preview,
  renderMarkdownNow: renderPreviewNow,
  renderMermaidDone: () => renderMermaidDiagrams(preview, state.theme === 'dark'),
  buildStandaloneHtml,
  loadDocument,
  createTab,
  newDocument,
  activateTab,
  closeTab,
  saveCurrent,
  saveAsCurrent,
  saveAll,
  openFilePath,
  handleCloseWindowRequest,
  writeRecoveryNow,
  switchTabBy,
  applyTheme,
  applyViewMode,
  openAboutDialog,
  updateLineNumbers,
};

// ---------- 启动 ----------
(async function init() {
  buildToolbar();
  bindEvents();

  const settings = (await window.qm.getSettings()) || {};
  state.settings = settings;
  applyTheme(settings.theme || 'light');
  applyWrap(settings.wordWrap !== false);
  applyViewMode(settings.viewMode || 'split', { persist: false });
  state.syncScroll = settings.syncScroll !== false;
  $('opt-sync').checked = state.syncScroll;
  if (settings.fontSize) applyFontSize(settings.fontSize);

  // 首次启动不创建默认标签页，直接展示无标签首页（Markdown 常用操作命令）
  syncHomeVisibility();

  // 检查是否有未保存的多标签恢复草稿
  try {
    const rec = await window.qm.getRecovery();
    const items = rec?.version === 2 && Array.isArray(rec.items)
      ? rec.items.filter((it) => it && typeof it.content === 'string' && (it.content.trim() || it.filePath))
      : (rec && typeof rec.content === 'string' && rec.content.trim()
          ? [{ filePath: rec.filePath || null, content: rec.content, savedContent: '', untitledLabel: '未命名' }]
          : []);
    if (items.length) {
      const restore = await window.qm.askRestoreRecovery(rec.savedAt || 0);
      if (restore) {
        for (const it of items) {
          createTab({
            filePath: it.filePath || null,
            content: it.content,
            savedContent: typeof it.savedContent === 'string' ? it.savedContent : '',
            dirty: true,
            untitledLabel: it.untitledLabel || undefined,
          });
        }
        window.qm.clearRecovery();
      } else {
        window.qm.clearRecovery();
      }
    }
  } catch (err) {
    console.warn('recovery check failed', err);
  }
  recoveryBootDone = true;
  updateStatusUI();

  // 命令行传入的文件（双击 .md 用本软件打开）：在新标签页打开
  const initialFile = await window.qm.getInitialFile();
  if (initialFile) await openFilePath(initialFile);

  document.body.dataset.ready = '1';
})();
