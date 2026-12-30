// 冒烟测试入口（由 scripts/smoke-test.mjs 用 Electron 启动）
const { app, BrowserWindow, dialog, screen } = require('electron');
const fs = require('fs');
const path = require('path');
const os = require('os');

const ROOT = path.resolve(__dirname, '..');
const ARTIFACTS = path.join(ROOT, 'artifacts');
const TEST_OUT = path.join(ROOT, 'test-output');
fs.mkdirSync(ARTIFACTS, { recursive: true });
fs.mkdirSync(TEST_OUT, { recursive: true });

// 独立 userData 目录，避免测试污染正式配置或触发草稿恢复弹窗
const tmpUserData = fs.mkdtempSync(path.join(os.tmpdir(), 'qm-smoke-userdata-'));
app.setPath('userData', tmpUserData);

const consoleErrors = [];
const pageErrors = [];
let externalRequests = [];

require('../src/main/main.js');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function run() {
  const results = [];
  const check = (name, ok, detail) => {
    results.push({ name, ok: !!ok, detail: detail === undefined ? '' : detail });
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail !== undefined ? ' -> ' + JSON.stringify(detail).slice(0, 300) : ''}`);
  };

  // 等待主窗口加载就绪
  let win = null;
  for (let i = 0; i < 80; i++) {
    win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().startsWith('app://bundle/')) || null;
    if (win) {
      try {
        const ready = await win.webContents.executeJavaScript('document.body.dataset.ready === "1"');
        if (ready) break;
      } catch { /* 尚未就绪 */ }
    }
    await sleep(200);
  }
  if (!win) {
    console.error('FATAL: main window never became ready');
    app.exit(2);
    return;
  }

  // 挂载日志与网络请求监听后重新加载一次，捕获完整启动过程
  win.webContents.on('console-message', (...args) => {
    // 兼容 Electron 新版 event 对象参数与旧版位置参数
    let level, message;
    if (args[1] && typeof args[1] === 'object' && 'level' in args[1]) {
      level = args[1].level; message = args[1].message;
    } else {
      level = args[1]; message = args[2];
    }
    // level 可能为数字（3=error）或字符串（'error'）
    if (level === 3 || level === 'error' || (typeof message === 'string' && /Uncaught|SyntaxError|ReferenceError/.test(message))) {
      consoleErrors.push(String(message));
    }
    if (level === 3 || level === 'error') {
      console.log('  [renderer error]', String(message).slice(0, 400));
    }
  });
  win.webContents.on('render-process-gone', (_e, details) => pageErrors.push(JSON.stringify(details)));

  win.webContents.session.webRequest.onBeforeRequest((details, cb) => {
    const u = details.url;
    // 只检查主编辑器窗口的 http/https 网络请求（排除本地导出 PDF 隐藏窗口加载本地临时文件）
    if (details.webContentsId === win.webContents.id && /^https?:\/\//i.test(u)) {
      externalRequests.push(u);
    }
    cb({ cancel: false });
  });

  win.webContents.reload();
  for (let i = 0; i < 100; i++) {
    await sleep(200);
    try {
      if (await win.webContents.executeJavaScript('document.body.dataset.ready === "1"')) break;
    } catch { /* ignore */ }
  }
  await sleep(500);

  const js = (code) => win.webContents.executeJavaScript(`(async () => { ${code} })()`);

  const initSize = win.getSize();
  const workArea = screen.getPrimaryDisplay().workArea;
  check('初始窗口尺寸不超过当前屏幕工作区（适配 14 寸笔记本）',
    initSize[0] <= workArea.width && initSize[1] <= workArea.height,
    { initSize, workArea: [workArea.width, workArea.height] });

  // 1. 首次启动：不创建默认标签页，直接显示无标签首页
  const bootState = await js(`
    return {
      tabCount: window.__qmTest.state.tabs.length,
      homeVisible: !document.getElementById('home-view').classList.contains('hidden'),
      workspaceHidden: document.getElementById('workspace').classList.contains('hidden'),
      tabbarHidden: document.getElementById('tabbar').classList.contains('hidden'),
      homeHasSyntax: document.getElementById('home-content').innerHTML.includes('<table>'),
    };
  `);
  check('首次启动无默认标签，直接显示 Markdown 常用命令首页',
    bootState.tabCount === 0 && bootState.homeVisible && bootState.workspaceHidden &&
    bootState.tabbarHidden && bootState.homeHasSyntax, bootState);

  const initialWinTitle = win.getTitle();
  check('启动窗口标题为「青墨 Markdown」且无重复应用名后缀', initialWinTitle === '青墨 Markdown', initialWinTitle);

  // 2. 载入样例文档验证标题/表格/公式/代码块与 Mermaid 渲染
  const sampleDoc = [
    '# 样例文档',
    '',
    '## 快速上手',
    '### 数学公式',
    '行内 $E = mc^2$ 与 $a^2 + b^2 = c^2$，价格 $5 和 $10 不误判为公式。',
    '',
    '$$',
    '\\int_a^b f(x)\\,dx = F(b) - F(a)',
    '$$',
    '',
    '### 表格',
    '| 功能 | 写法 |',
    '| --- | --- |',
    '| 公式 | $...$ |',
    '',
    '### 代码',
    '```python',
    'print("hello")',
    '```',
    '',
    '### Mermaid',
    '```mermaid',
    'graph TD',
    '  A[开始] --> B[完成]',
    '```',
    '',
  ].join('\n');
  await js(`window.__qmTest.loadDocument(null, ${JSON.stringify(sampleDoc)}); return true;`);
  await sleep(300);
  const defaultInfo = await js(`
    return {
      headings: document.querySelectorAll('#preview h1, #preview h2, #preview h3').length,
      tables: document.querySelectorAll('#preview table').length,
      katex: document.querySelectorAll('#preview .katex').length,
      codeBlocks: document.querySelectorAll('#preview .code-block').length,
    };
  `);
  check('样例文档渲染标题/表格/公式/代码块', defaultInfo.headings > 5 && defaultInfo.tables >= 1 && defaultInfo.katex >= 2 && defaultInfo.codeBlocks >= 1, defaultInfo);

  await js('await window.__qmTest.renderMermaidDone(); return true;');
  const defaultMermaid = await js(`
    const d = document.querySelector('#preview .mermaid-diagram');
    return { hasSvg: !!d?.querySelector('svg'), htmlLen: d?.querySelector('svg')?.outerHTML.length || 0, errText: d?.querySelector('.mermaid-error')?.textContent || null };
  `);
  check('Mermaid 本地 ESM 渲染出 SVG', defaultMermaid.hasSvg && defaultMermaid.htmlLen > 500, defaultMermaid);

  // 3. 富语法测试文档（含 XSS、伪代码内脚注、货币美元符号等边界用例）
  const richMd = [
    '# 自动化测试标题',
    '',
    '[TOC]',
    '',
    '## 数学与边界',
    '',
    '行内 $a^2 + b^2 = c^2$，价格 $5 和 $10 不应误判为公式。',
    '',
    '$$',
    '\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}',
    '$$',
    '',
    '## 代码与引用',
    '',
    '```javascript',
    'const answer = 42; // 注释',
    'function hello(name) { return `Hi ${name}`; }',
    '```',
    '',
    '> [!WARNING]',
    '> 这是一条警告提示框',
    '',
    '这是 ==高亮文字==，以及脚注[^a]。',
    '',
    '```text',
    '[^fake]: 代码块里的脚注定义不能被抽取',
    '```',
    '',
    '[^a]: 真正的**脚注内容**与 $x$ 公式',
    '',
    '## 安全过滤测试',
    '',
    '<script>window.__xss = 1;</script>',
    '<img src="bad-url-test" onerror="window.__xss = 2" />',
    '<a href="javascript:window.__xss=3">恶意链接</a>',
    '',
    '- [ ] 待办任务 A',
    '- [x] 已完成任务 B',
    '',
  ].join('\n');

  await js(`window.__qmTest.loadDocument(null, ${JSON.stringify(richMd)}); return true;`);
  await sleep(300);
  await js('await window.__qmTest.renderMermaidDone(); return true;');

  const richChecks = await js(`
    const p = document.querySelector('#preview');
    return {
      tocLinks: p.querySelectorAll('.toc a').length,
      tocHrefValid: !!document.getElementById(p.querySelector('.toc a')?.getAttribute('href').slice(1)),
      katexCount: p.querySelectorAll('.katex').length,
      mathmlCount: p.querySelectorAll('.katex-mathml math').length,
      hljsSpans: p.querySelectorAll('.code-block code.hljs span').length,
      markText: p.querySelector('mark')?.textContent,
      calloutWarn: p.querySelectorAll('.callout-warn').length,
      fnCount: p.querySelectorAll('.footnotes li').length,
      fnHasBold: !!p.querySelector('.footnotes li strong'),
      fakeNotExtracted: p.textContent.includes('[^fake]: 代码块里的脚注定义不能被抽取'),
      xss: window.__xss,
      scriptTags: p.querySelectorAll('script').length,
      jsLink: p.querySelector('a[href^="javascript:"]')?.outerHTML || null,
      checkboxes: Array.from(p.querySelectorAll('input[type="checkbox"]')).map(c => ({ checked: c.checked, disabled: c.disabled })),
      pricePreserved: p.textContent.includes('$5') && p.textContent.includes('$10'),
    };
  `);
  check('TOC 目录链接与锚点', richChecks.tocLinks >= 3 && richChecks.tocHrefValid, { tocLinks: richChecks.tocLinks, tocHrefValid: richChecks.tocHrefValid });
  check('KaTeX 行内+块级公式渲染（且不误判价格）', richChecks.katexCount === 3 && richChecks.mathmlCount === 3 && richChecks.pricePreserved, { katexCount: richChecks.katexCount, mathmlCount: richChecks.mathmlCount, pricePreserved: richChecks.pricePreserved });
  check('highlight.js 代码语法高亮', richChecks.hljsSpans >= 5, richChecks.hljsSpans);
  check('高亮标记 ==text==', richChecks.markText === '高亮文字', richChecks.markText);
  check('Callout 提示框', richChecks.calloutWarn === 1, richChecks.calloutWarn);
  check('脚注解析（支持富文本/数学，且忽略代码块内定义）', richChecks.fnCount === 1 && richChecks.fnHasBold && richChecks.fakeNotExtracted, { fnCount: richChecks.fnCount, fnHasBold: richChecks.fnHasBold, fakeNotExtracted: richChecks.fakeNotExtracted });
  check('DOMPurify 过滤 script / onerror / javascript: 链接', richChecks.xss === undefined && richChecks.scriptTags === 0 && !richChecks.jsLink, { xss: richChecks.xss, scriptTags: richChecks.scriptTags, jsLink: richChecks.jsLink });
  check('任务列表复选框可交互', richChecks.checkboxes.length === 2 && richChecks.checkboxes.every((c) => !c.disabled) && richChecks.checkboxes[1].checked, richChecks.checkboxes);

  // 4. 点击任务复选框回写 Markdown 源文件
  const toggleRes = await js(`
    document.querySelector('#preview input[type="checkbox"]').click();
    await new Promise(r => setTimeout(r, 180));
    return { hasCheckedA: document.querySelector('#editor').value.includes('- [x] 待办任务 A'), dirty: window.__qmTest.state.dirty };
  `);
  check('点击预览复选框回写 Markdown 文本并标记未保存', toggleRes.hasCheckedA && toggleRes.dirty === true, toggleRes);

  // 5. 真实磁盘文件保存与读取往返（含原子写入）
  const diskFile = path.join(TEST_OUT, 'roundtrip-test.md');
  const fileRoundtrip = await js(`
    const content = window.__qmTest.editor.value;
    const s = await window.qm.saveFile({ filePath: ${JSON.stringify(diskFile)}, content });
    const r = await window.qm.readFile(${JSON.stringify(diskFile)});
    return { saveOk: s.ok, readOk: r.ok, same: r.content === content, filePath: s.filePath };
  `);
  check('本地磁盘保存/读取往返一致', fileRoundtrip.saveOk && fileRoundtrip.readOk && fileRoundtrip.same, fileRoundtrip);

  // 6. 本地图片落盘 assets/ + 预览通过 app://img 协议解码显示
  const tinyPngB64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7Z0ioAAAAASUVORK5CYII=';
  const imgTest = await js(`
    const dir = ${JSON.stringify(TEST_OUT)};
    const saved = await window.qm.saveImage({ base64: ${JSON.stringify(tinyPngB64)}, ext: 'png', docDir: dir });
    const targetMd = '![测试图片](' + saved.relPath + ')';
    window.__qmTest.loadDocument(${JSON.stringify(diskFile)}, targetMd);
    await new Promise((resolve) => {
      const img = document.querySelector('#preview img');
      if (img.complete && img.naturalWidth > 0) return resolve(true);
      img.onload = () => resolve(true);
      img.onerror = () => resolve(false);
      setTimeout(() => resolve(img.naturalWidth > 0), 4000);
    });
    const img = document.querySelector('#preview img');
    return { ok: saved.ok, relPath: saved.relPath, src: img.src.slice(0, 20), naturalWidth: img.naturalWidth, absPath: img.dataset.absPath };
  `);
  check('图片写入 assets/ 且经 app://img 协议加载成功', imgTest.ok && imgTest.relPath.startsWith('assets/') && imgTest.src.startsWith('app://img/') && imgTest.naturalWidth > 0, imgTest);

  // 7. 准备展示文档并导出 HTML / PDF
  const showcaseMd = [
    '# 青墨 Markdown 桌面版',
    '',
    '一款**离线优先、本地文件管理**的 Markdown 编辑器，支持实时预览与多格式导出。',
    '',
    '支持 ==黄色高亮标记== 与 [蓝色参考链接](https://markdown.com.cn)。',
    '',
    '> [!TIP]',
    '> 所有渲染都在本地完成，断网状态下数学公式、图表和代码高亮均可正常使用。',
    '',
    '## 功能特性',
    '',
    '| 功能 | 技术实现 | 离线可用 |',
    '| --- | --- | --- |',
    '| Markdown 解析 | marked + DOMPurify 安全过滤 | ✅ |',
    '| 数学公式 | KaTeX 本地字体渲染 | ✅ |',
    '| 图表绘制 | Mermaid 本地 ESM | ✅ |',
    '| 代码高亮 | highlight.js 多语言支持 | ✅ |',
    '',
    '## 任务进度',
    '',
    '- [x] 干净重写前端界面',
    '- [x] 真实磁盘文件读写',
    '- [x] 导出 HTML 与 PDF',
    '',
    '## 数学公式',
    '',
    '欧拉公式 $e^{i\\pi} + 1 = 0$ 与正态分布密度函数：',
    '',
    '$$f(x) = \\frac{1}{\\sigma\\sqrt{2\\pi}} e^{-\\frac{(x-\\mu)^2}{2\\sigma^2}}$$',
    '',
    '## 流程图',
    '',
    '```mermaid',
    'flowchart LR',
    '    A[编辑 Markdown] --> B[实时解析预览]',
    '    B --> C{选择导出格式}',
    '    C --> D[Markdown 文件]',
    '    C --> E[自包含 HTML]',
    '    C --> F[矢量 PDF]',
    '```',
    '',
    '## 代码示例',
    '',
    '```javascript',
    'export function sum(numbers) {',
    '  return numbers.reduce((acc, n) => acc + n, 0);',
    '}',
    '```',
    '',
    '支持 ==高亮标记== 与脚注[^doc]。',
    '',
    '[^doc]: 本文档用于桌面版自动化验证与界面截图。',
    '',
  ].join('\n');

  await js(`window.__qmTest.loadDocument(${JSON.stringify(path.join(TEST_OUT, '青墨示例.md'))}, ${JSON.stringify(showcaseMd)}); return true;`);
  await js('await window.__qmTest.renderMermaidDone(); return true;');
  await sleep(500);

  const exportHtmlPath = path.join(TEST_OUT, '青墨示例-导出.html');
  const exportPdfPath = path.join(TEST_OUT, '青墨示例-导出.pdf');

  const htmlRes = await js(`
    const html = await window.__qmTest.buildStandaloneHtml(false);
    return { htmlLen: html.length, html };
  `);
  fs.writeFileSync(exportHtmlPath, htmlRes.html, 'utf8');
  const htmlCheck = await js(`return true;`).then(async () => {
    const h = htmlRes.html;
    return {
      woff2Inlined: (h.match(/data:font\/woff2;base64,/g) || []).length,
      relFontLeft: /url\(fonts\/[^)]+\.woff2\)/.test(h),
      externalCdn: /jsdelivr|bootcdn|unpkg/i.test(h),
      svgInline: h.includes('<svg'),
      noCopyBtn: !h.includes('code-copy"'),
    };
  });
  check('自包含 HTML 导出（字体内联、无外链 CDN、图表 SVG 内联）',
    htmlCheck.woff2Inlined === 20 && !htmlCheck.relFontLeft && !htmlCheck.externalCdn && htmlCheck.svgInline,
    { ...htmlCheck, sizeKB: Math.round(htmlRes.html.length / 1024) });

  const pdfRes = await js(`
    return await window.qm.testWriteExportPdf({ targetPath: ${JSON.stringify(exportPdfPath)}, html: await window.__qmTest.buildStandaloneHtml(true) });
  `);
  check('PDF 导出（A4 printToPDF）', pdfRes.ok && pdfRes.pdfBase64Head.startsWith('%PDF') && pdfRes.bytes > 30000, pdfRes);

  // 7.5 分割线拖到极左 + 预览自适应宽度验证
  const layoutRes = await js(`
    const div = document.getElementById('divider');
    const r = div.getBoundingClientRect();
    div.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: r.left + r.width / 2 }));
    window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: r.left - 600 }));
    window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    const edW = document.getElementById('editor-pane').getBoundingClientRect().width;
    const pvW = document.getElementById('preview-pane').getBoundingClientRect().width;
    const articleW = document.getElementById('preview').getBoundingClientRect().width;
    return { edW: Math.round(edW), pvW: Math.round(pvW), articleW: Math.round(articleW), maxWidth: getComputedStyle(document.getElementById('preview')).maxWidth };
  `);
  check('分割线可拉到极左且预览正文 100% 自适应铺满（无 max-width 上限）',
    layoutRes.edW <= 90 && layoutRes.pvW > layoutRes.edW * 6 && layoutRes.articleW >= layoutRes.pvW - 12 && layoutRes.maxWidth === 'none',
    layoutRes);

  // 极左分割状态截图
  win.setSize(1440, 900);
  await sleep(300);
  const shotWide = await win.capturePage();
  fs.writeFileSync(path.join(ARTIFACTS, 'screenshot-wide-preview.png'), shotWide.toPNG());

  // 恢复 50/50 默认布局用于截图
  await js(`document.querySelector('#divider').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })); return true;`);

  // 7.6 多标签页端到端验证
  // 包装原生消息框：任何意外弹窗记录并立即返回 cancel，避免卡住自动化测试
  let nativeMsgBoxCount = 0;
  const origShowMessageBox = dialog.showMessageBox.bind(dialog);
  dialog.showMessageBox = async (...args) => {
    nativeMsgBoxCount++;
    return { response: 2, checkboxChecked: false };
  };

  // A. 当前文档未保存时，新建多个标签不弹窗、不丢失原文档，且可并存多个未命名标签
  const mtNew = await js(`
    const T = window.__qmTest;
    while (T.state.tabs.length > 1) await T.closeTab(T.state.tabs[T.state.tabs.length - 1].id, 'discard');
    T.editor.value = '# 第一个草稿\\n\\n尚未保存的内容 A';
    T.editor.dispatchEvent(new Event('input'));
    const firstId = T.state.activeTabId;
    T.newDocument(); // 同步检查：若走旧的 confirmIfDirty 异步分支，标签数不会立刻增加
    const firstSync = { count: T.state.tabs.length, activeChanged: T.state.activeTabId !== firstId };
    document.querySelector('.side-new').click();
    document.querySelector('.side-new').click();
    const firstTab = T.state.tabs.find(t => t.id === firstId);
    return {
      ...firstSync,
      total: T.state.tabs.length,
      domTabCount: document.querySelectorAll('#tab-list .tab-item').length,
      dirtyDots: document.querySelectorAll('#tab-list .tab-item.tab-dirty').length,
      firstKept: !!firstTab && firstTab.dirty && firstTab.content.includes('尚未保存的内容 A'),
      currentBlank: T.editor.value === '',
    };
  `);
  check('多标签：当前文档未保存也可直接新建（Ctrl+N / + 按钮），不弹保存确认',
    mtNew.count === 2 && mtNew.activeChanged && mtNew.total === 4 && mtNew.domTabCount === 4 && mtNew.firstKept && mtNew.currentBlank && nativeMsgBoxCount === 0,
    { ...mtNew, nativeMsgBoxCount });

  // B. 打开文件在新标签打开、同文件去重切换、多标签内容/光标/滚动互不干扰
  const fileA = path.join(TEST_OUT, 'tab-A.md');
  const fileB = path.join(TEST_OUT, 'tab-B.md');
  fs.writeFileSync(fileA, '# 标签文件 A\n\n' + Array.from({ length: 120 }, (_, i) => `第 ${i + 1} 行内容 abcdefghijklmnop`).join('\n\n'), 'utf8');
  fs.writeFileSync(fileB, '# 标签文件 B\n\n内容 B\n', 'utf8');
  const mtOpen = await js(`
    const T = window.__qmTest;
    // 让当前活动标签（未命名 3）有未保存内容
    T.editor.value = '未命名标签里的未保存文字';
    T.editor.dispatchEvent(new Event('input'));
    const dirtyUntitledId = T.state.activeTabId;

    const rA = await T.openFilePath(${JSON.stringify(fileA)});
    const aId = T.state.activeTabId;
    // 修改 A 并滚动/移动光标
    T.editor.value = '# 标签文件 A（本地修改）\\n' + T.editor.value.slice(2) + '\\n\\n尾部补充修改行'.repeat(80);
    T.editor.dispatchEvent(new Event('input'));
    // 光标放在滚动视口内部的第 20 行附近（避免浏览器“聚焦选区可见”把滚动拉回顶部）
    const selPos = T.editor.value.indexOf('第 20 行');
    T.editor.setSelectionRange(selPos, selPos + 4);
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    T.editor.scrollTop = 260;
    await new Promise(r => setTimeout(r, 50));

    const rB = await T.openFilePath(${JSON.stringify(fileB)});
    const bId = T.state.activeTabId;
    const editorHasB = T.editor.value.includes('内容 B');

    // 再次打开 A：应直接切回已有标签，不重复新建、不覆盖未保存修改
    const rA2 = await T.openFilePath(${JSON.stringify(fileA)});
    await new Promise(r => setTimeout(r, 150));
    const backOnA = {
      isActive: T.state.activeTabId === aId,
      unsavedKept: T.editor.value.startsWith('# 标签文件 A（本地修改）'),
      dirty: T.state.dirty,
      selStart: T.editor.selectionStart,
      expectedSelStart: selPos,
      scrollTop: T.editor.scrollTop,
    };

    // 快捷键循环切换：Ctrl+Tab 逻辑 switchTabBy(1)
    T.switchTabBy(1);
    const afterNext = T.state.tabs.find(t => t.id === T.state.activeTabId);

    return {
      rA, rB, rA2, aId, bId, dirtyUntitledId,
      editorHasB,
      backOnA,
      afterNextTitle: afterNext ? (afterNext.filePath || afterNext.untitledLabel) : null,
      untitledStillDirty: T.state.tabs.find(t => t.id === dirtyUntitledId)?.content === '未命名标签里的未保存文字',
      totalTabs: T.state.tabs.length,
    };
  `);
  check('多标签：打开文件进新标签且同文件去重激活（不覆盖未保存修改）',
    mtOpen.rA?.ok && !mtOpen.rA.alreadyOpen && mtOpen.rB?.ok && mtOpen.rA2?.alreadyOpen === true && mtOpen.backOnA.isActive && mtOpen.backOnA.unsavedKept && mtOpen.backOnA.dirty && mtOpen.untitledStillDirty,
    { alreadyOpen: mtOpen.rA2?.alreadyOpen, backOnA: mtOpen.backOnA, totalTabs: mtOpen.totalTabs });
  check('多标签：切换后恢复光标位置与滚动位置',
    mtOpen.backOnA.selStart === mtOpen.backOnA.expectedSelStart && Math.abs(mtOpen.backOnA.scrollTop - 260) < 40,
    { selStart: mtOpen.backOnA.selStart, expected: mtOpen.backOnA.expectedSelStart, scrollTop: mtOpen.backOnA.scrollTop });

  // C. 关闭标签粒度确认：取消不关、不保存只关该标签、关闭最后一个标签不退出窗口
  const mtClose = await js(`
    const T = window.__qmTest;
    const bId = T.state.tabs.find(t => t.filePath && t.filePath.endsWith('tab-B.md')).id;
    const bCleanClosed = await T.closeTab(bId, 'cancel'); // 干净标签无视 override 直接关
    const dirtyId = T.state.tabs.find(t => !t.filePath && t.content === '未命名标签里的未保存文字').id;
    const cancelRes = await T.closeTab(dirtyId, 'cancel');
    const afterCancelStillThere = T.state.tabs.some(t => t.id === dirtyId);
    const discardRes = await T.closeTab(dirtyId, 'discard');
    const otherStillDirty = T.state.tabs.some(t => t.id !== dirtyId && t.dirty);

    // 关闭全部标签 -> 标签栏真正清空、显示首页且不退出应用
    for (const id of T.state.tabs.map(t => t.id)) {
      await T.closeTab(id, 'discard');
    }
    return {
      bCleanClosed, cancelRes, afterCancelStillThere, discardRes, otherStillDirty,
      finalCount: T.state.tabs.length,
      homeVisible: !document.getElementById('home-view').classList.contains('hidden'),
      workspaceHidden: document.getElementById('workspace').classList.contains('hidden'),
      finalBlank: T.editor.value === '' && !T.state.dirty,
    };
  `);
  check('多标签：脏标签按单个标签确认（取消/不保存互不影响），关闭最后一个标签真正清空并显示首页',
    mtClose.bCleanClosed === true && mtClose.cancelRes === false && mtClose.afterCancelStillThere && mtClose.discardRes === true && mtClose.otherStillDirty && mtClose.finalCount === 0 && mtClose.homeVisible && mtClose.workspaceHidden && mtClose.finalBlank && nativeMsgBoxCount === 0,
    { ...mtClose, nativeMsgBoxCount });

  // D. 关闭窗口流程：逐个处理脏标签，任一取消即中止；全部处理后才触发真正关闭
  const mtWinClose = await js(`
    const T = window.__qmTest;
    T.newDocument();
    T.editor.value = '关窗前草稿 1';
    T.editor.dispatchEvent(new Event('input'));
    T.newDocument();
    T.editor.value = '关窗前草稿 2';
    T.editor.dispatchEvent(new Event('input'));

    window.__closeCalled = 0;
    let seen = 0;
    const rCancel = await T.handleCloseWindowRequest({
      confirm: async () => { seen++; return seen === 2 ? 'cancel' : 'discard'; },
      onClose: () => { window.__closeCalled++; },
    });

    seen = 0;
    const rDiscardAll = await T.handleCloseWindowRequest({
      confirm: async () => { seen++; return 'discard'; },
      onClose: () => { window.__closeCalled++; },
    });
    return { rCancel, rDiscardAll, closeCalled: window.__closeCalled, confirmCallsFirstRound: 2 };
  `);
  check('多标签：关闭窗口时逐个确认脏标签，取消立即中止且不退出',
    mtWinClose.rCancel === false && mtWinClose.rDiscardAll === true && mtWinClose.closeCalled === 1 && nativeMsgBoxCount === 0,
    { ...mtWinClose, nativeMsgBoxCount });

  // E. 多标签恢复草稿（v2 格式包含全部脏标签）
  const mtRecovery = await js(`
    const T = window.__qmTest;
    for (const id of T.state.tabs.map(t => t.id)) await T.closeTab(id, 'discard');
    T.newDocument();
    T.editor.value = '草稿一未保存';
    T.editor.dispatchEvent(new Event('input'));
    T.newDocument();
    T.editor.value = '草稿二未保存';
    T.editor.dispatchEvent(new Event('input'));
    T.writeRecoveryNow();
    await new Promise(r => setTimeout(r, 150));
    const rec = await window.qm.getRecovery();
    // 清理恢复文件，避免影响后续截图/重启
    await T.handleCloseWindowRequest({ confirm: async () => 'discard', onClose: () => {} });
    return { version: rec?.version, itemCount: rec?.items?.length, contents: rec?.items?.map(i => i.content) };
  `);
  check('多标签恢复草稿保存所有未保存标签（v2 items）',
    mtRecovery.version === 2 && mtRecovery.itemCount === 2 && mtRecovery.contents.includes('草稿一未保存') && mtRecovery.contents.includes('草稿二未保存'),
    mtRecovery);

  dialog.showMessageBox = origShowMessageBox;

  // F. 高亮与链接配色对齐网页端（mark #fef08a/#854d0e，链接纯蓝 #2563eb）
  const markContrast = await js(`
    const T = window.__qmTest;
    T.applyViewMode('split');
    T.editor.value = '高亮测试 ==黄色高亮标记== 与 [蓝色参考链接](https://example.com)';
    T.editor.dispatchEvent(new Event('input'));
    T.renderMarkdownNow();
    await new Promise(r => setTimeout(r, 120));
    const el = document.querySelector('#preview mark');
    const link = document.querySelector('#preview a[href^="https://"]');
    const parseRgb = (s) => s.match(/\\d+(\\.\\d+)?/g).slice(0, 3).map(Number);
    const lum = ([r,g,b]) => {
      const f = c => { c /= 255; return c <= 0.04045 ? c/12.92 : Math.pow((c+0.055)/1.055, 2.4); };
      return 0.2126*f(r) + 0.7152*f(g) + 0.0722*f(b);
    };
    const ratio = (a, b) => { const [l1,l2] = [lum(a),lum(b)].sort((x,y)=>y-x); return +((l1+0.05)/(l2+0.05)).toFixed(2); };
    const cs = getComputedStyle(el);
    const bg = parseRgb(cs.backgroundColor);
    const fg = parseRgb(cs.color);
    const lcs = getComputedStyle(link);
    const linkRgb = parseRgb(lcs.color);
    return { bg: cs.backgroundColor, fg: cs.color, textVsBg: ratio(fg, bg), linkColor: lcs.color, linkVsPaper: ratio(linkRgb, [252,251,248]) };
  `);
  check('高亮色与网页端一致（#fef08a 暖黄底 + #854d0e 棕金字）且链接为清晰蓝色 #2563eb',
    markContrast.bg === 'rgb(254, 240, 138)' && markContrast.fg === 'rgb(133, 77, 14)' && markContrast.textVsBg >= 5.5 &&
    markContrast.linkColor === 'rgb(37, 99, 235)' && markContrast.linkVsPaper >= 4.5,
    markContrast);

  // F2. 预览保留源文档换行（GFM breaks: true）
  const lineBreakCheck = await js(`
    const T = window.__qmTest;
    const orig = T.editor.value;
    T.editor.value = '> 第一行说明\\n> 第二行说明\\n\\n普通第一行\\n普通第二行';
    T.editor.dispatchEvent(new Event('input'));
    T.renderMarkdownNow();
    const bq = document.querySelector('#preview blockquote');
    const p = document.querySelector('#preview > p');
    const res = { bqBr: bq?.querySelectorAll('br').length || 0, pBr: p?.querySelectorAll('br').length || 0, bqH: bq?.querySelectorAll('p').length || 0 };
    T.loadDocument(null, orig);
    return res;
  `);
  check('预览保留源文档换行（引用块与普通段落的单行换行渲染为 <br>，不合并成一段）',
    lineBreakCheck.bqBr >= 1 && lineBreakCheck.pBr >= 1 && lineBreakCheck.bqH === 1,
    lineBreakCheck);

  // G. 三种视图模式：编辑器 / 编辑器预览 / 预览 按钮点击与持久化
  const viewModes = await js(`
    const btns = Array.from(document.querySelectorAll('.view-mode-btn'));
    const snap = () => {
      const d = (id) => getComputedStyle(document.getElementById(id)).display !== 'none';
      return {
        editorVisible: d('editor-pane'), previewVisible: d('preview-pane'), dividerVisible: d('divider'),
        edW: Math.round(document.getElementById('editor-pane').getBoundingClientRect().width),
        pvW: Math.round(document.getElementById('preview-pane').getBoundingClientRect().width),
      };
    };
    btns.find(b => b.dataset.viewMode === 'edit').click();
    const editOnly = snap();
    const editSaved = (await window.qm.getSettings()).viewMode;

    btns.find(b => b.dataset.viewMode === 'preview').click();
    const previewOnly = snap();
    const previewSaved = (await window.qm.getSettings()).viewMode;

    btns.find(b => b.dataset.viewMode === 'split').click();
    await new Promise(r => setTimeout(r, 80));
    const split = snap();
    const splitSaved = (await window.qm.getSettings()).viewMode;

    return {
      labels: btns.map(b => b.textContent),
      editOnly, editSaved, previewOnly, previewSaved, split, splitSaved,
    };
  `);
  const wsWidth = await js(`return Math.round(document.getElementById('workspace').getBoundingClientRect().width);`);
  check('三种视图按钮文字为 编辑器 / 编辑器/预览 / 预览，且仅编辑器/预览双栏、其余单栏满宽、设置持久化',
    JSON.stringify(viewModes.labels) === JSON.stringify(['编辑器', '编辑器/预览', '预览']) &&
    viewModes.editOnly.editorVisible && !viewModes.editOnly.previewVisible && !viewModes.editOnly.dividerVisible && viewModes.editOnly.edW >= wsWidth - 10 &&
    !viewModes.previewOnly.editorVisible && viewModes.previewOnly.previewVisible && !viewModes.previewOnly.dividerVisible && viewModes.previewOnly.pvW >= wsWidth - 10 &&
    viewModes.split.editorVisible && viewModes.split.previewVisible && viewModes.split.dividerVisible && Math.abs(viewModes.split.edW - viewModes.split.pvW) < 80 &&
    viewModes.editSaved === 'edit' && viewModes.previewSaved === 'preview' && viewModes.splitSaved === 'split',
    { wsWidth, ...viewModes });

  // H. 新建 + 已移至左侧纵向工具栏顶部，标签栏无 + 且无标签时隐藏整行
  const newBtns = await js(`
    const T = window.__qmTest;
    const sideNew = document.querySelector('.side-toolbar .side-new');
    const before = T.state.tabs.length;
    sideNew.click();
    const after = T.state.tabs.length;
    for (const id of T.state.tabs.map(t => t.id)) await T.closeTab(id, 'discard');
    const tabbarHiddenWhenEmpty = document.getElementById('tabbar').classList.contains('hidden');
    T.newDocument();
    const tabbarVisibleWithTab = !document.getElementById('tabbar').classList.contains('hidden');
    return {
      sideNewText: sideNew?.textContent.trim(), sideNewTitle: sideNew?.title || '',
      hasTabbarPlus: !!document.getElementById('new-tab-btn'),
      sideLeft: Math.round(sideNew.getBoundingClientRect().left),
      created: after === before + 1,
      tabbarHiddenWhenEmpty, tabbarVisibleWithTab,
    };
  `);
  check('新建 + 位于左侧竖栏顶部，标签栏无 + 且无标签时隐藏整行',
    newBtns.sideNewText === '新建' && /Ctrl\+N/.test(newBtns.sideNewTitle) && !newBtns.hasTabbarPlus &&
    newBtns.sideLeft <= 8 && newBtns.created && newBtns.tabbarHiddenWhenEmpty && newBtns.tabbarVisibleWithTab,
    newBtns);

  // H3. 编辑器行号栏：行数匹配、与文本基线对齐、滚动同步、自动换行行高匹配
  const gutterCheck = await js(`
    const T = window.__qmTest;
    T.applyViewMode('split');
    T.editor.value = Array.from({ length: 60 }, (_, i) => '第 ' + (i + 1) + ' 行短文本').join('\\n') + '\\n' + '这是一段特别长的文本用来测试自动换行时行号高度是否跟随编辑器软换行一起增高'.repeat(8);
    T.editor.dispatchEvent(new Event('input'));
    T.editor.scrollTop = 0;
    T.updateLineNumbers();
    const rows = Array.from(document.querySelectorAll('#line-gutter-inner .line-gutter-row'));
    const edRect = T.editor.getBoundingClientRect();
    const gRect = document.getElementById('line-gutter').getBoundingClientRect();
    const padLeft = parseFloat(getComputedStyle(T.editor).paddingLeft);
    const r0 = rows[0].getBoundingClientRect();
    const r1 = rows[1].getBoundingClientRect();
    const firstTopOffset = r0.top - edRect.top;
    // 自动换行最后一行应高于普通单行高度
    const lastH = rows[rows.length - 1].getBoundingClientRect().height;
    const normalH = r1.height;
    // 滚动同步检查
    T.editor.scrollTop = 60;
    T.editor.dispatchEvent(new Event('scroll'));
    const r0AfterScroll = rows[0].getBoundingClientRect().top - edRect.top;
    T.editor.scrollTop = 0;
    T.editor.dispatchEvent(new Event('scroll'));
    return {
      rowCount: rows.length, firstTopOffset: Math.round(firstTopOffset * 10) / 10,
      rowStep: Math.round((r1.top - r0.top) * 10) / 10, normalH: Math.round(normalH),
      lastWrappedH: Math.round(lastH), textStartsAfterGutter: padLeft >= gRect.right - edRect.left,
      scrolledOffset: Math.round(r0AfterScroll * 10) / 10,
    };
  `);
  check('编辑器显示行号，与首行位置对齐且支持软换行高度同步与滚动跟随',
    gutterCheck.rowCount === 61 && Math.abs(gutterCheck.firstTopOffset - 26) < 1.5 &&
    gutterCheck.lastWrappedH > gutterCheck.normalH * 2 && gutterCheck.textStartsAfterGutter &&
    Math.abs(gutterCheck.scrolledOffset - (26 - 60)) < 1.5,
    gutterCheck);

  // I. 关于弹窗：自绘弹窗可正常打开与 × 关闭；主进程已彻底移除静默导出许可证逻辑
  const mainSrc = fs.readFileSync(path.join(ROOT, 'src/main/main.js'), 'utf8');
  const aboutDialog = await js(`
    await window.__qmTest.openAboutDialog();
    const opened = document.getElementById('about-dialog').open;
    document.getElementById('about-close').click();
    const closedByX = !document.getElementById('about-dialog').open;
    return { opened, closedByX };
  `);
  const licenseInfo = await js(`return await window.qm.getAppInfo();`);
  check('关于弹窗自绘、× 直接关闭，许可证跳转 GitHub 且不存在导出到 Downloads 的逻辑',
    aboutDialog.opened && aboutDialog.closedByX && !mainSrc.includes("app.getPath('downloads')") &&
    !mainSrc.includes('导出第三方许可证全文') &&
    mainSrc.includes('shell.openExternal(LICENSE_URL)') &&
    licenseInfo.licenseUrl === 'https://github.com/brick-fly/QingMo-markdown/blob/main/THIRD_PARTY_LICENSES.txt',
    { ...aboutDialog, licenseUrl: licenseInfo.licenseUrl });

  // J. 左侧纵向工具栏：原顶部横向两组按钮改为竖排，下拉向右弹出，工作区紧接其右侧
  const sideBar = await js(`
    const side = document.getElementById('side-toolbar');
    const ws = document.getElementById('workspace');
    const btns = Array.from(side.querySelectorAll('.side-btn'));
    const r = side.getBoundingClientRect();
    const wr = ws.getBoundingClientRect();
    const tops = btns.map(b => Math.round(b.getBoundingClientRect().top));
    const strictlyVertical = tops.every((t, i) => i === 0 || t > tops[i - 1]);
    const topbarBtns = Array.from(document.querySelectorAll('.topbar .tb-btn'))
      .filter(b => /打开|保存|最近|大纲|主题|导出|帮助/.test(b.textContent));
    const exportBtn = btns.find(b => b.textContent.includes('导出'));
    exportBtn.click();
    const menu = document.querySelector('.menu-pop');
    const mr = menu.getBoundingClientRect();
    const br = exportBtn.getBoundingClientRect();
    const menuRight = mr.left >= br.right - 1 && mr.top >= 0;
    document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    const themeBtn = side.querySelector('[data-role="theme"]');
    themeBtn.click();
    const themeLabel = themeBtn.textContent.trim();
    themeBtn.click();
    return {
      sideWidth: Math.round(r.width), sideLeft: Math.round(r.left), sideHeight: Math.round(r.height),
      wsLeft: Math.round(wr.left), count: btns.length, labels: btns.map(b => b.textContent.trim()),
      strictlyVertical, topbarBtns: topbarBtns.length, menuRight, themeLabel,
    };
  `);
  check('横向文件/工具按钮改为左侧纵向工具栏（7 项竖排、无重复帮助入口、菜单向右弹出）',
    sideBar.sideLeft <= 2 && sideBar.sideWidth > 40 && sideBar.sideWidth < 80 &&
    sideBar.wsLeft >= sideBar.sideLeft + sideBar.sideWidth - 1 &&
    sideBar.count === 7 && sideBar.strictlyVertical && sideBar.topbarBtns === 0 &&
    !sideBar.labels.includes('帮助') && sideBar.menuRight && sideBar.themeLabel === '主题', sideBar);

  // K. 去掉左上角 logo；关闭最后一个标签真正删除，首页展示 Markdown 常用命令，且未命名序号不递增
  const homeState = await js(`
    const T = window.__qmTest;
    const hasBrand = !!document.querySelector('.brand, .brand-mark, .brand-name');
    for (const id of T.state.tabs.map(t => t.id)) await T.closeTab(id, 'discard');
    const afterCloseCount = T.state.tabs.length;
    const homeVisible = !document.getElementById('home-view').classList.contains('hidden');
    const homeHtml = document.getElementById('home-content').innerHTML;
    const homeText = document.getElementById('home-content').textContent;
    const hasSyntax = homeHtml.includes('<table>') && homeHtml.includes('<pre>') &&
      ['标题', '粗体', '高亮', '任务', '表格', '公式', 'mermaid', 'Ctrl + S'].every(k => homeText.includes(k));
    // 点 × 多次不应产生新标签或让「未命名」数值上涨
    const closeBtn = document.querySelector('#tab-list .tab-close');
    if (closeBtn) closeBtn.click();
    await new Promise(r => setTimeout(r, 80));
    const afterExtraClick = T.state.tabs.map(t => t.untitledLabel);
    // 首页可见时测量内容块居中与左对齐
    const hc = document.getElementById('home-content');
    const hcr = hc.getBoundingClientRect();
    const sr = document.querySelector('.home-scroll');
    const srLeft = sr.getBoundingClientRect().left;
    // 用滚动容器的 clientWidth 作为可用宽度，排除垂直滚动条占位
    const availWidth = sr.clientWidth;
    const centerDiff = Math.round(2 * (hcr.left - srLeft) + hcr.width - availWidth);
    const textAlign = getComputedStyle(hc).textAlign;
    // 新建文档：序号重新从「未命名」开始
    T.newDocument();
    const newLabel = T.state.tabs[0]?.untitledLabel;
    return { hasBrand, afterCloseCount, homeVisible, hasSyntax, afterExtraClick, newLabel, homeLen: homeText.length,
      centerDiff, textAlign, contentWidth: Math.round(hcr.width), viewWidth: availWidth };
  `);
  check('去除左上角 logo；关闭最后一个标签真正删除、首页展示 MD 常用命令且内容居中左对齐、未命名序号不再上涨',
    !homeState.hasBrand && homeState.afterCloseCount === 0 && homeState.homeVisible && homeState.hasSyntax &&
    homeState.afterExtraClick.length === 0 && homeState.newLabel === '未命名' &&
    Math.abs(homeState.centerDiff) <= 2 && homeState.textAlign === 'left' && homeState.contentWidth < homeState.viewWidth,
    homeState);

  // L. 工具条 8 组共 34 项，补齐表情/颜色/锚点/折叠/时间/对齐/PlantUML 等动作
  const toolbarFull = await js(`
    const T = window.__qmTest;
    const btns = Array.from(document.querySelectorAll('#toolbar-format .tb-btn'));
    const titles = btns.map(b => b.title);
    const mustHave = ['1 级标题','6 级标题','加粗','删除线','斜体','引用','高亮标记',
      '有序列表','无序列表','水平线','段落内换行','段落居左','段落居中','段落居右','水平居中',
      '行内代码','代码块','行内公式','整行公式','超链接','锚点连接','任务列表','折叠区域','插入当前时间',
      '文字颜色','插入表情','插入表格','插入图片','Mermaid 绘图','PlantUML 绘图'];
    const missing = mustHave.filter(k => !titles.some(t => t.includes(k)));
    const find = (k) => btns.find(b => b.title.includes(k));
    T.editor.value = '';
    const tEmoji0 = performance.now();
    find('插入表情').click();
    const emojiBuildMs = +(performance.now() - tEmoji0).toFixed(1);
    const emojiCount = document.querySelectorAll('.emoji-item').length;
    const emojiTabs = document.querySelectorAll('.emoji-tab').length;
    const defaultMoreHidden = document.querySelector('.emoji-more').hidden &&
      getComputedStyle(document.querySelector('.emoji-more')).display === 'none';
    // 切换到「全部」并点加载更多，验证分页懒加载生效
    document.querySelector('.emoji-tab[data-cat="all"]').click();
    const moreBtn = document.querySelector('.emoji-more');
    const hasMoreBtn = !!moreBtn && !moreBtn.hidden;
    document.querySelector('.emoji-more').click();
    const emojiAfterMore = document.querySelectorAll('.emoji-item').length;
    const search = document.querySelector('.emoji-search');
    search.value = '火箭';
    search.dispatchEvent(new Event('input'));
    const searchHit = Array.from(document.querySelectorAll('.emoji-item')).some(b => b.dataset.emoji === '🚀');
    search.value = '';
    search.dispatchEvent(new Event('input'));
    document.querySelector('.emoji-item').click();
    const afterEmoji = T.editor.value;
    find('文字颜色').click();
    const colorCount = document.querySelectorAll('.color-swatch').length;
    const colorTheme = document.querySelectorAll('.color-panel-theme .color-swatch').length;
    const colorTints = document.querySelectorAll('.color-panel-tints .color-swatch').length;
    const colorStandard = document.querySelectorAll('.color-panel-standard .color-swatch').length;
    const moreColorBtn = document.querySelector('.color-more-btn');
    const hasNativePicker = !!document.querySelector('.color-more-btn + .color-native-picker[type="color"]');
    const hasMoreColorBtn = !!moreColorBtn && moreColorBtn.textContent.includes('其他颜色(M)');
    const noHexInput = !document.querySelector('.color-hex');
    document.querySelector('.color-swatch').click();
    const afterPresetColor = T.editor.value;
    find('文字颜色').click();
    const nativePicker = document.querySelector('.color-native-picker');
    nativePicker.value = '#123456';
    nativePicker.dispatchEvent(new Event('change'));
    const afterColor = T.editor.value;
    find('段落居中').click();
    find('折叠区域').click();
    find('插入当前时间').click();
    find('PlantUML 绘图').click();
    const md = T.editor.value;
    T.renderMarkdownNow();
    const html = T.preview.innerHTML;
    return {
      count: btns.length, separators: document.querySelectorAll('#toolbar-format .tb-sep').length,
      missing, emojiBuildMs, emojiCount, emojiAfterMore, emojiTabs, defaultMoreHidden, hasMoreBtn, searchHit,
      colorCount, colorTheme, colorTints, colorStandard, hasMoreColorBtn, hasNativePicker, noHexInput,
      afterEmoji, afterPresetColor, afterColor,
      hasAlign: html.includes('align="center"'), hasDetails: html.includes('<details>'),
      hasTime: /\\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2}/.test(md),
      hasPlantUml: md.includes('\`\`\`plantuml'),
    };
  `);
  check('工具条 8 组 34 项；表情分页加载无卡顿，Office 色板 + 系统原生颜色对话框',
    toolbarFull.count === 34 && toolbarFull.separators === 7 && toolbarFull.missing.length === 0 &&
    toolbarFull.emojiBuildMs < 500 && toolbarFull.emojiCount === 150 && toolbarFull.emojiAfterMore > 150 &&
    toolbarFull.emojiTabs === 10 && toolbarFull.defaultMoreHidden && toolbarFull.hasMoreBtn && toolbarFull.searchHit &&
    toolbarFull.colorCount === 80 && toolbarFull.colorTheme === 10 &&
    toolbarFull.colorTints === 60 && toolbarFull.colorStandard === 10 &&
    toolbarFull.hasMoreColorBtn && toolbarFull.hasNativePicker && toolbarFull.noHexInput &&
    toolbarFull.afterEmoji.length > 0 && toolbarFull.afterPresetColor.includes('<font color=') &&
    toolbarFull.afterColor.includes('<font color="#123456">') &&
    toolbarFull.hasAlign && toolbarFull.hasDetails && toolbarFull.hasTime && toolbarFull.hasPlantUml, toolbarFull);

  // M. 14 寸笔记本常见宽度下工具条 34 项一屏完整显示（无横向裁切）
  const narrowResults = [];
  for (const [w, h] of [[1366, 768], [1100, 720]]) {
    win.setSize(w, h);
    await sleep(200);
    const r = await js(`
      const fg = document.getElementById('toolbar-format');
      const btns = Array.from(fg.querySelectorAll('.tb-btn'));
      const tb = document.querySelector('.topbar').getBoundingClientRect();
      const first = btns[0].getBoundingClientRect();
      const last = btns[btns.length - 1].getBoundingClientRect();
      return {
        width: window.innerWidth,
        overflow: fg.scrollWidth - fg.clientWidth,
        firstLeft: Math.round(first.left),
        lastRight: Math.round(last.right),
        topbarRight: Math.round(tb.right),
        fits: fg.scrollWidth <= fg.clientWidth + 2 && first.left >= 0 && last.right <= tb.right,
      };
    `);
    narrowResults.push(r);
  }
  win.setSize(1360, 860);
  await sleep(200);
  check('14 寸笔记本宽度（1366 / 1100）工具条 34 项一屏完整显示、无左侧裁切',
    narrowResults.every((r) => r.fits), narrowResults);

  // 首页（MD 常用命令）截图目检
  await js(`
    const T = window.__qmTest;
    for (const id of T.state.tabs.map(t => t.id)) await T.closeTab(id, 'discard');
    return true;
  `);
  await sleep(250);
  fs.writeFileSync(path.join(ARTIFACTS, 'screenshot-home.png'), (await win.capturePage()).toPNG());

  // 关于弹窗截图目检
  await js(`await window.__qmTest.openAboutDialog(); return true;`);
  await sleep(200);
  const shotAbout = await win.capturePage();
  fs.writeFileSync(path.join(ARTIFACTS, 'screenshot-about.png'), shotAbout.toPNG());
  await js(`document.getElementById('about-close').click(); return true;`);

  // 准备多标签展示状态用于截图（3 个落盘标签 + 1 个未保存标签，激活展示文档）
  const showcaseMdForTabs = showcaseMd;
  await js(`
    const T = window.__qmTest;
    for (const id of T.state.tabs.map(t => t.id)) await T.closeTab(id, 'discard');
    T.loadDocument(${JSON.stringify(path.join(TEST_OUT, '青墨示例.md'))}, ${JSON.stringify(showcaseMdForTabs)});
    await T.openFilePath(${JSON.stringify(fileA)});
    await T.openFilePath(${JSON.stringify(fileB)});
    T.newDocument();
    T.editor.value = '# 临时笔记\\n\\n这是一条还没保存的草稿，带未保存圆点。';
    T.editor.dispatchEvent(new Event('input'));
    T.loadDocument(${JSON.stringify(path.join(TEST_OUT, '青墨示例.md'))}, ${JSON.stringify(showcaseMdForTabs)});
    // 切回展示标签（loadDocument 已激活它）
    await T.renderMermaidDone();
    return true;
  `);
  await sleep(600);

  const shotMulti = await win.capturePage();
  fs.writeFileSync(path.join(ARTIFACTS, 'screenshot-multitab.png'), shotMulti.toPNG());

  // 8. 界面截图（浅色 + 深色）
  win.setSize(1440, 900);
  await sleep(500);
  const shotLight = await win.capturePage();
  fs.writeFileSync(path.join(ARTIFACTS, 'screenshot-light.png'), shotLight.toPNG());

  await js(`window.__qmTest.applyTheme('dark'); window.__qmTest.renderMarkdownNow(); await window.__qmTest.renderMermaidDone(); return true;`);
  await sleep(400);
  const shotDark = await win.capturePage();
  fs.writeFileSync(path.join(ARTIFACTS, 'screenshot-dark.png'), shotDark.toPNG());
  await js(`window.__qmTest.applyTheme('light'); return true;`);

  check('全程零外部网络请求（完全本地自包含）', externalRequests.length === 0, externalRequests.slice(0, 10));
  check('渲染进程无未捕获 JS 异常', consoleErrors.length === 0 && pageErrors.length === 0, { consoleErrors: consoleErrors.slice(0, 10), pageErrors });

  const failed = results.filter((r) => !r.ok);
  const summary = { total: results.length, passed: results.length - failed.length, failed: failed.map((f) => f.name), results, externalRequests, consoleErrors };
  fs.writeFileSync(path.join(TEST_OUT, 'smoke-report.json'), JSON.stringify(summary, null, 2), 'utf8');
  console.log(`\nSMOKE SUMMARY: ${summary.passed}/${summary.total} passed.`);
  app.exit(failed.length ? 1 : 0);
}

app.whenReady().then(() => {
  run().catch((err) => {
    console.error('SMOKE EXCEPTION:', err);
    app.exit(3);
  });
});
