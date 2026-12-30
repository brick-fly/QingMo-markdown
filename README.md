# 青墨 Markdown（QingMo Markdown）

离线、干净重写（Clean-Room）的桌面 Markdown 编辑器，基于 Electron 构建。界面、交互与渲染管线均为自写代码，不依赖任何第三方在线编辑器前端代码，全量静态资源本地打包，无运行时网络请求。

## 功能特性

- **三种视图模式**：`编辑器` / `编辑器/预览` / `预览`，双栏分割线可拖拽并自适应满宽（`Ctrl+Alt+1 / 2 / 3`）。
- **多标签页**：新建、打开、拖放多个 `.md` 文件并存；同路径自动去重激活；未保存标签互不干扰；支持 `Ctrl+W` 关闭、`Ctrl+Tab` 切换与多标签草稿恢复。
- **丰富语法**：GFM 表格与任务列表、保留源换行（`breaks: true`）、KaTeX 数学公式、Mermaid 图表、代码高亮（highlight.js）、Callout、脚注、`==高亮==`。
- **安全渲染**：DOMPurify 消毒 + 严格 CSP + 自定义特权协议 `app://`（静态资源本地加载，图片扩展名白名单）。
- **编辑器体验**：行号（含软换行高度对齐与滚动同步）、自动换行开关、字号调整、深浅色主题。
- **导入导出**：导出独立 HTML（内联样式与字体）、导出 PDF；支持 Windows 文件关联双击打开。
- **开源合规**：使用 DOMPurify 等宽松许可证依赖，构建时自动生成第三方许可证全文 `THIRD_PARTY_LICENSES.txt`（仓库根目录与 `dist/` 各一份），菜单「帮助 → 查看第三方许可证全文」跳转到仓库中的该文件。

## 技术栈与目录结构

| 目录 / 文件 | 说明 |
| --- | --- |
| `src/main/` | Electron 主进程（`main.js`）与预加载脚本（`preload.js`） |
| `src/renderer/` | 前端源码：`index.html`、`styles.css`、`app.js`（应用逻辑）、`markdown.js`（渲染管线） |
| `assets/` | 应用图标 |
| `scripts/` | `package-win.mjs`（Windows 打包）、`smoke-main.cjs` / `smoke-test.mjs`（冒烟测试）、`verify-packaged.mjs`（打包产物验证） |
| `build.mjs` | esbuild 构建脚本：打包渲染层与 Mermaid 单文件 ESM、复制 KaTeX 字体/CSS、汇总第三方许可证到仓库根目录与 `dist/` |

核心依赖：`marked@12`、`DOMPurify@3`、`KaTeX@0.16.9`、`highlight.js@11.9`、`Mermaid@11.15`；构建工具 `esbuild`，打包工具 `electron-builder@26`，运行环境 `Electron@44`。

## 开发与运行

环境要求：Node.js 20+（建议 22）与 npm。

```bash
npm install
npm start          # 启动开发态应用
npm run build      # 构建前端与 vendor 资源到 dist/
npm run test:smoke # 构建并运行 Electron 冒烟测试（报告与截图输出到 test-output/、artifacts/）
```

## 打包 Windows 桌面版

```bash
npm run dist
```

- 构建脚本会先运行 esbuild 生成 `dist/`，再调用 `electron-builder` 打包 NSIS 安装包（`.exe`）与便携压缩包（`.zip`）。
- 每次打包写入全新的 `.pack-out/pkg-<timestamp>` 目录，并将最终安装包与压缩包复制到 `deliverables/`。
- `package.json` 中的 `build.electronDist` 指向本地 `node_modules/electron/dist`，打包时直接复用本地 Electron，不重复下载。
- 打包完成后可运行 `node scripts/verify-packaged.mjs` 验证打包版功能。

## 许可证

项目自身代码以 [MIT License](LICENSE) 开源。第三方依赖许可证由 `npm run build` 汇总生成至仓库根目录的 [THIRD_PARTY_LICENSES.txt](THIRD_PARTY_LICENSES.txt)（同时复制到 `dist/THIRD_PARTY_LICENSES.txt` 随安装包分发）。
