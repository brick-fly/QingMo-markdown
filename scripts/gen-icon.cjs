// 生成精确 512x512 应用图标（按系统 DPI 反算窗口尺寸，不依赖 deviceEmulation）
const { app, BrowserWindow, screen } = require('electron');
const fs = require('fs');
const path = require('path');

app.whenReady().then(async () => {
  const root = path.resolve(__dirname, '..');
  const outDir = path.join(root, 'assets');
  fs.mkdirSync(outDir, { recursive: true });

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="100%" height="100%" viewBox="0 0 512 512">
  <rect x="24" y="24" width="464" height="464" rx="108" fill="#3f6253"/>
  <rect x="24" y="24" width="464" height="464" rx="108" fill="none" stroke="#335246" stroke-width="6"/>
  <g transform="rotate(45 256 246)">
    <rect x="208" y="100" width="96" height="24" rx="5" fill="#faf9f6"/>
    <path d="M210 132 L302 132 L308 222 Q308 248 292 266 L256 322 L220 266 Q204 248 204 222 Z" fill="#faf9f6"/>
    <line x1="256" y1="322" x2="256" y2="238" stroke="#3f6253" stroke-width="9" stroke-linecap="round"/>
    <circle cx="256" cy="226" r="13" fill="#3f6253"/>
  </g>
  <path d="M158 408 Q256 390 354 408" fill="none" stroke="#faf9f6" stroke-width="13" stroke-linecap="round" opacity="0.9"/>
</svg>`;

  const sf = screen.getPrimaryDisplay().scaleFactor || 1;
  const dip = 512 / sf;
  const html = `<!DOCTYPE html><html><body style="margin:0;padding:0;width:${dip}px;height:${dip}px;overflow:hidden;background:transparent">${svg}</body></html>`;
  const win = new BrowserWindow({
    width: Math.round(dip),
    height: Math.round(dip),
    useContentSize: true,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
  });
  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
  await new Promise((r) => setTimeout(r, 400));
  const img = await win.webContents.capturePage();
  fs.writeFileSync(path.join(outDir, 'icon.png'), img.toPNG());
  console.log('Icon saved:', img.toPNG().length, 'bytes', img.getSize());
  app.exit(0);
});
