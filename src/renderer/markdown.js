// 青墨 Markdown —— 干净重写的 Markdown 渲染管线
// 组合开源库：marked@12、DOMPurify、KaTeX、highlight.js，以及本地打包的 Mermaid。
import { Marked } from 'marked';
import DOMPurify from 'dompurify';
import katex from 'katex';
import hljs from 'highlight.js/lib/core';

import bash from 'highlight.js/lib/languages/bash';
import c from 'highlight.js/lib/languages/c';
import cpp from 'highlight.js/lib/languages/cpp';
import csharp from 'highlight.js/lib/languages/csharp';
import css from 'highlight.js/lib/languages/css';
import dart from 'highlight.js/lib/languages/dart';
import diff from 'highlight.js/lib/languages/diff';
import dockerfile from 'highlight.js/lib/languages/dockerfile';
import go from 'highlight.js/lib/languages/go';
import graphql from 'highlight.js/lib/languages/graphql';
import groovy from 'highlight.js/lib/languages/groovy';
import http from 'highlight.js/lib/languages/http';
import ini from 'highlight.js/lib/languages/ini';
import java from 'highlight.js/lib/languages/java';
import javascript from 'highlight.js/lib/languages/javascript';
import json from 'highlight.js/lib/languages/json';
import kotlin from 'highlight.js/lib/languages/kotlin';
import lua from 'highlight.js/lib/languages/lua';
import markdown from 'highlight.js/lib/languages/markdown';
import nginx from 'highlight.js/lib/languages/nginx';
import perl from 'highlight.js/lib/languages/perl';
import php from 'highlight.js/lib/languages/php';
import python from 'highlight.js/lib/languages/python';
import r from 'highlight.js/lib/languages/r';
import ruby from 'highlight.js/lib/languages/ruby';
import rust from 'highlight.js/lib/languages/rust';
import scala from 'highlight.js/lib/languages/scala';
import shell from 'highlight.js/lib/languages/shell';
import sql from 'highlight.js/lib/languages/sql';
import swift from 'highlight.js/lib/languages/swift';
import typescript from 'highlight.js/lib/languages/typescript';
import xml from 'highlight.js/lib/languages/xml';
import yaml from 'highlight.js/lib/languages/yaml';

const languages = {
  bash, c, cpp, csharp, css, dart, diff, dockerfile, go, graphql, groovy, http, ini,
  java, javascript, json, kotlin, lua, markdown, nginx, perl, php, python, r, ruby,
  rust, scala, shell, sql, swift, typescript, xml, yaml,
};
for (const [name, def] of Object.entries(languages)) {
  hljs.registerLanguage(name, def);
}
hljs.registerAliases(['js', 'jsx'], { languageName: 'javascript' });
hljs.registerAliases(['ts', 'tsx'], { languageName: 'typescript' });
hljs.registerAliases(['py'], { languageName: 'python' });
hljs.registerAliases(['sh', 'zsh'], { languageName: 'bash' });
hljs.registerAliases(['yml'], { languageName: 'yaml' });

export function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeAttr(s) {
  return escapeHtml(s).replace(/'/g, '&#39;');
}

function renderMath(tex, displayMode) {
  try {
    return katex.renderToString(tex, {
      displayMode,
      throwOnError: false,
      output: 'htmlAndMathml',
    });
  } catch (err) {
    return `<code class="math-error">${escapeHtml(tex)}</code>`;
  }
}

// ---------- 脚注定义抽取（跳过围栏代码块） ----------
function extractFootnoteDefs(src) {
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  const defs = {};
  const kept = [];
  let fenceChar = null;
  let fenceLen = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fenceMatch = line.match(/^ {0,3}(`{3,}|~{3,})/);
    if (fenceMatch) {
      const ch = fenceMatch[1][0];
      const len = fenceMatch[1].length;
      if (!fenceChar) {
        fenceChar = ch;
        fenceLen = len;
      } else if (ch === fenceChar && len >= fenceLen) {
        fenceChar = null;
        fenceLen = 0;
      }
      kept.push(line);
      continue;
    }
    if (fenceChar) {
      kept.push(line);
      continue;
    }

    const defMatch = line.match(/^ {0,3}\[\^([^\]\n]+)\]:[ \t]*(.*)$/);
    if (defMatch) {
      const label = defMatch[1].trim();
      const bodyLines = [defMatch[2]];
      let j = i + 1;
      while (j < lines.length) {
        const next = lines[j];
        if (next.trim() === '') {
          // 空行后仍缩进则视为多段脚注
          if (j + 1 < lines.length && /^(?: {2,}|\t)\S/.test(lines[j + 1])) {
            bodyLines.push('');
            j++;
            continue;
          }
          break;
        }
        if (/^(?: {2,}|\t)/.test(next)) {
          bodyLines.push(next.replace(/^(?: {2,4}|\t)/, ''));
          j++;
          continue;
        }
        break;
      }
      if (defs[label] === undefined) defs[label] = bodyLines.join('\n').trim();
      i = j - 1;
      continue;
    }
    kept.push(line);
  }
  return { body: kept.join('\n'), defs };
}

// ---------- 标题锚点与目录 ----------
export function slugify(text) {
  const clean = String(text)
    .replace(/<[^>]+>/g, '')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s+/g, '-');
  return clean || 'section';
}

function collectHeadings(tokens, visit) {
  for (const t of tokens || []) {
    if (t.type === 'heading') visit(t);
    if (Array.isArray(t.tokens)) collectHeadings(t.tokens, visit);
    if (Array.isArray(t.items)) {
      for (const item of t.items) {
        if (Array.isArray(item.tokens)) collectHeadings(item.tokens, visit);
      }
    }
  }
}

function plainInlineText(text) {
  return String(text)
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");
}

function renderTocTree(items) {
  if (!items.length) return '';
  const level = items[0].depth;
  let html = '<ul>';
  let i = 0;
  while (i < items.length) {
    const h = items[i];
    let j = i + 1;
    while (j < items.length && items[j].depth > level) j++;
    html += `<li><a href="#${escapeAttr(h.slug)}">${escapeHtml(h.text)}</a>`;
    if (j > i + 1) html += renderTocTree(items.slice(i + 1, j));
    html += '</li>';
    i = j;
  }
  return html + '</ul>';
}

function buildTocHtml(headings) {
  const items = headings.filter((h) => h.depth <= 4);
  const inner = items.length ? renderTocTree(items) : '<div class="toc-empty">暂无标题</div>';
  return `<nav class="toc"><div class="toc-title">目录</div>${inner}</nav>`;
}

const CALLOUT_MAP = {
  NOTE: ['callout-note', '备注'],
  INFO: ['callout-note', '信息'],
  TIP: ['callout-tip', '提示'],
  WARNING: ['callout-warn', '注意'],
  CAUTION: ['callout-danger', '警示'],
  IMPORTANT: ['callout-warn', '重要'],
  DANGER: ['callout-danger', '危险'],
};

// 每次同步解析前的临时上下文（解析过程无 await，单线程安全）
let activeCtx = null;

const mathBlockExt = {
  name: 'mathBlock',
  level: 'block',
  start(src) { return src.indexOf('$$'); },
  tokenizer(src) {
    const m = /^\$\$[ \t]*([\s\S]+?)[ \t]*\$\$(?:\n+|$)/.exec(src);
    if (m && m[1].trim()) {
      return { type: 'mathBlock', raw: m[0], text: m[1].trim() };
    }
  },
  renderer(token) {
    return `<div class="math-block">${renderMath(token.text, true)}</div>\n`;
  },
};

const mathInlineExt = {
  name: 'mathInline',
  level: 'inline',
  start(src) { return src.indexOf('$'); },
  tokenizer(src) {
    const m = /^\$(?!\s)([^$\n]+?)(?<!\s)\$(?![\d$])/.exec(src);
    if (m) return { type: 'mathInline', raw: m[0], text: m[1] };
  },
  renderer(token) {
    return `<span class="math-inline">${renderMath(token.text, false)}</span>`;
  },
};

const markExt = {
  name: 'highlightMark',
  level: 'inline',
  start(src) { return src.indexOf('=='); },
  tokenizer(src) {
    const m = /^==(?!\s)([\s\S]+?)(?<!\s)==/.exec(src);
    if (m) return { type: 'highlightMark', raw: m[0], text: m[1] };
  },
  renderer(token) {
    return `<mark>${escapeHtml(token.text)}</mark>`;
  },
};

const footnoteRefExt = {
  name: 'footnoteRef',
  level: 'inline',
  start(src) {
    const i = src.indexOf('[^');
    return i === -1 ? undefined : i;
  },
  tokenizer(src) {
    const m = /^\[\^([^\]\n]+)\]/.exec(src);
    if (!m || !activeCtx || activeCtx.defs[m[1]] === undefined) return undefined;
    return { type: 'footnoteRef', raw: m[0], label: m[1] };
  },
  renderer(token) {
    const order = activeCtx.order;
    let idx = order.indexOf(token.label);
    if (idx === -1) {
      order.push(token.label);
      idx = order.length - 1;
    }
    const n = idx + 1;
    const title = escapeAttr(activeCtx.defs[token.label].replace(/\s+/g, ' '));
    return `<sup class="fn-ref" id="fnref-${n}"><a href="#fn-${n}" title="${title}">${n}</a></sup>`;
  },
};

const tocExt = {
  name: 'tocBlock',
  level: 'block',
  start(src) {
    const m = /^[ \t]*\[TOC\][ \t]*$/im.exec(src);
    return m ? m.index : undefined;
  },
  tokenizer(src) {
    const m = /^\[TOC\][ \t]*(?:\n+|$)/i.exec(src);
    if (m) return { type: 'tocBlock', raw: m[0] };
  },
  renderer() {
    return activeCtx ? buildTocHtml(activeCtx.headings) : '';
  },
};

function createMainMarked() {
  const m = new Marked({ gfm: true, breaks: true, pedantic: false });

  m.use({
    extensions: [mathBlockExt, mathInlineExt, markExt, footnoteRefExt, tocExt],
    renderer: {
      heading(text, level, rawPlain) {
        const plain = plainInlineText(rawPlain || text);
        const slug = activeCtx ? activeCtx.nextSlug(plain) : slugify(plain);
        return `<h${level} id="${escapeAttr(slug)}">${text}</h${level}>\n`;
      },
      code(code, infostring) {
        const lang = String(infostring || '').trim().split(/\s+/)[0].toLowerCase();
        if (lang === 'mermaid') {
          // 源码放文本节点：避免 DOMPurify SAFE_FOR_XML 剥掉含 --> 的属性，也避免属性换行折叠
          return `<div class="mermaid-diagram">${escapeHtml(code)}</div>\n`;
        }
        let highlighted;
        try {
          if (lang && hljs.getLanguage(lang)) {
            highlighted = hljs.highlight(code, { language: lang, ignoreIllegals: true }).value;
          } else if (!lang && code.trim() && code.length < 4000) {
            highlighted = hljs.highlightAuto(code).value;
          } else {
            highlighted = escapeHtml(code);
          }
        } catch {
          highlighted = escapeHtml(code);
        }
        const langLabel = escapeHtml(lang || 'text');
        return `<div class="code-block"><div class="code-head"><span class="code-lang">${langLabel}</span><button type="button" class="code-copy" data-copy="1">复制</button></div><pre><code class="hljs language-${escapeAttr(lang || 'plaintext')}">${highlighted}</code></pre></div>\n`;
      },
      blockquote(quote) {
        const match = quote.match(/^\s*<p>\s*\[!(NOTE|INFO|TIP|WARNING|CAUTION|IMPORTANT|DANGER)\][ \t]*(?:<br\s*\/?>\s*)?([\s\S]*?)<\/p>([\s\S]*)$/i);
        if (match) {
          const [, kind, restFirst, restRest] = match;
          const [cls, title] = CALLOUT_MAP[kind.toUpperCase()] || CALLOUT_MAP.NOTE;
          const body = (restFirst.trim() ? `<p>${restFirst}</p>` : '') + restRest;
          return `<blockquote class="callout ${cls}"><div class="callout-title">${title}</div><div class="callout-body">${body}</div></blockquote>\n`;
        }
        return `<blockquote>${quote}</blockquote>\n`;
      },
    },
  });

  return m;
}

const mainMarked = createMainMarked();

// 脚注正文专用轻量实例（不复用主实例的脚注状态）
const footnoteMarked = new Marked({ gfm: true, breaks: true });
footnoteMarked.use({ extensions: [mathInlineExt, markExt] });

export function renderMarkdown(source) {
  const { body, defs } = extractFootnoteDefs(source || '');
  const slugCounts = new Map();

  // 必须在 lexer 之前准备好 defs：marked 12 会在 lexer 阶段直接处理行内 token
  activeCtx = {
    defs,
    order: [],
    headings: [],
    slugCursor: 0,
    nextSlug() {
      const s = this.headings[this.slugCursor]?.slug || 'section';
      this.slugCursor += 1;
      return s;
    },
  };

  const tokens = mainMarked.lexer(body);
  const headings = [];
  collectHeadings(tokens, (t) => {
    const plain = plainInlineText(t.text || '');
    const base = slugify(plain);
    const count = slugCounts.get(base) || 0;
    slugCounts.set(base, count + 1);
    const slug = count === 0 ? base : `${base}-${count}`;
    headings.push({ depth: t.depth, text: plain, slug });
  });
  activeCtx.headings = headings;

  let html;
  try {
    html = mainMarked.parser(tokens);
  } finally {
    const order = activeCtx.order.slice();
    activeCtx = null;
    if (order.length) {
      const items = order.map((label, i) => {
        const n = i + 1;
        const bodyHtml = footnoteMarked.parse(defs[label] || '');
        return `<li id="fn-${n}">${bodyHtml}<a href="#fnref-${n}" class="fn-back" title="返回正文">↩</a></li>`;
      });
      html += `<section class="footnotes"><hr><ol>${items.join('')}</ol></section>`;
    }
  }

  return sanitizeMarkdownHtml(html);
}

export function sanitizeMarkdownHtml(html) {
  return DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true, mathMl: true },
    FORBID_TAGS: ['style'],
    ADD_ATTR: ['align', 'color'],
    // 保留默认 SANITIZE_DOM 与 SAFE_FOR_XML 防护；SANITIZE_NAMED_PROPS 会改写 id 破坏目录锚点故不开
  });
}

// 提取文档大纲（用于侧边栏大纲）
export function extractOutline(source) {
  const { body } = extractFootnoteDefs(source || '');
  const tokens = mainMarked.lexer(body);
  const out = [];
  collectHeadings(tokens, (t) => {
    out.push({ depth: t.depth, text: plainInlineText(t.text || ''), slug: '' });
  });
  // 重新按与渲染一致的顺序计算 slug
  const slugCounts = new Map();
  for (const h of out) {
    const base = slugify(h.text);
    const count = slugCounts.get(base) || 0;
    slugCounts.set(base, count + 1);
    h.slug = count === 0 ? base : `${base}-${count}`;
  }
  return out;
}

// ---------- Mermaid 本地渲染（懒加载 + 串行队列） ----------
let mermaidPromise = null;
let mermaidQueue = Promise.resolve();
let mermaidIdCounter = 0;

const MERMAID_LIGHT_VARS = {
  fontFamily: '"Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif',
  primaryColor: '#e8efe9', primaryTextColor: '#233029', primaryBorderColor: '#6c8f7e',
  secondaryColor: '#f3efe6', secondaryTextColor: '#2f332e', secondaryBorderColor: '#a8a18f',
  tertiaryColor: '#f4f5f2', tertiaryTextColor: '#2b2e2b', tertiaryBorderColor: '#b9beb6',
  lineColor: '#6c7a70', textColor: '#2b2e2b',
  clusterBkg: '#f5f6f2', clusterBorder: '#c8cdc4',
  actorBkg: '#e8efe9', actorBorder: '#6c8f7e', actorTextColor: '#233029',
  signalColor: '#56685d', signalTextColor: '#233029',
  labelBoxBkgColor: '#f5f6f2', labelBoxBorderColor: '#b9beb6', labelTextColor: '#233029',
  noteBkgColor: '#f4ecc8', noteBorderColor: '#c5b36b', noteTextColor: '#3b3520',
  edgeLabelBackground: '#faf9f6',
};

const MERMAID_DARK_VARS = {
  fontFamily: '"Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif',
  primaryColor: '#2c3830', primaryTextColor: '#dce5de', primaryBorderColor: '#6d9581',
  secondaryColor: '#332f28', secondaryTextColor: '#e0ddd4', secondaryBorderColor: '#8a8271',
  tertiaryColor: '#262a26', tertiaryTextColor: '#d6dbd4', tertiaryBorderColor: '#566057',
  lineColor: '#9ab3a5', textColor: '#d8dbd4',
  clusterBkg: '#222822', clusterBorder: '#4b594f',
  actorBkg: '#2c3830', actorBorder: '#6d9581', actorTextColor: '#dce5de',
  signalColor: '#9ab3a5', signalTextColor: '#dce5de',
  labelBoxBkgColor: '#2a302b', labelBoxBorderColor: '#566057', labelTextColor: '#dce5de',
  noteBkgColor: '#4a4128', noteBorderColor: '#9c8a4e', noteTextColor: '#f3ecd2',
  edgeLabelBackground: '#232623',
};

function loadMermaid() {
  if (!mermaidPromise) {
    const url = new URL('./mermaid/mermaid.esm.js', import.meta.url).href;
    mermaidPromise = import(url).then((mod) => mod.default || mod);
  }
  return mermaidPromise;
}

export function renderMermaidDiagrams(container, isDark) {
  const runBatch = async () => {
    // 在串行队列真正执行时重新查询未渲染节点，避免并发批次重复消费同一节点
    const nodes = Array.from(container.querySelectorAll('.mermaid-diagram:not([data-mermaid-rendered])'));
    if (!nodes.length) return 0;
    const mermaid = await loadMermaid();
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      theme: 'base',
      themeVariables: isDark ? MERMAID_DARK_VARS : MERMAID_LIGHT_VARS,
      flowchart: { htmlLabels: true, curve: 'basis' },
    });
    let okCount = 0;
    for (const el of nodes) {
      if (!el.isConnected || el.dataset.mermaidRendered) continue;
      const source = el.textContent || '';
      const id = `qm-mmd-${Date.now()}-${mermaidIdCounter++}`;
      try {
        const { svg, bindFunctions } = await mermaid.render(id, source);
        if (!el.isConnected) continue;
        el.innerHTML = svg;
        el.dataset.mermaidRendered = '1';
        if (bindFunctions) bindFunctions(el);
        okCount++;
      } catch (err) {
        console.error('[Mermaid] render error:', err?.message || err);
        // 清理 mermaid 失败时可能残留到 body 下的临时节点
        document.getElementById(id)?.remove();
        document.querySelectorAll(`[id^="d${id}"]`).forEach((n) => n.remove());
        if (!el.isConnected) continue;
        el.innerHTML = '';
        const errBox = document.createElement('div');
        errBox.className = 'mermaid-error';
        errBox.textContent = 'Mermaid 渲染失败：' + (err?.message || String(err)).slice(0, 300);
        el.appendChild(errBox);
        el.dataset.mermaidRendered = 'error';
      }
    }
    return okCount;
  };

  mermaidQueue = mermaidQueue.then(runBatch, runBatch);
  return mermaidQueue;
}
