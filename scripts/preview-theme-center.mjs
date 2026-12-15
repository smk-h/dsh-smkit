/**
 * Visual smoke test for the merged theme center: one page carrying the REAL
 * shipped `row.css` (read verbatim from `src/`), the cards rendered exactly as
 * `ThemeCenterRow` renders them, and a mock shell that proves the migrated
 * skins still paint.
 *
 * Two things it exists to make visible, because none is provable by a unit
 * test:
 *
 * 1. **The card.** The markup is transcribed from the component — day panel,
 *    night strip, contrast badge, palette strip — and the CSS is the shipped
 *    file. What a screenshot shows is what the row draws, at the widths the
 *    settings column gives it.
 * 2. **The rescope.** The migrated skins' stylesheets are injected verbatim from
 *    `themes/<id>.css`, which is to say scoped on `body[data-smkit-theme="<id>"]`
 *    rather than on the `body[data-dsh-<dataset>]` they shipped with. The shell
 *    demo applies them the way `apply.ts` does — the attribute on the body, the
 *    sheet swapped into one `<style>` element — and prints the computed colors
 *    it can read back, so a silently-unmatched selector would show as an
 *    unpainted rail or a wrong fill instead of a plausible page.
 *
 * The labels are parsed out of the real `i18n/zh.ts` rather than retyped.
 *
 * Run: node scripts/preview-theme-center.mjs   → prints the page it wrote
 */

import { readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const CENTER = `${ROOT}/src/client/features/theme-center`
const read = (relative) => readFileSync(`${CENTER}/${relative}`, 'utf8')

const ROW_CSS = read('style/row.css')
/** The metadata list joined with each theme's own sheet, the way
 * `themes.data.ts` joins them: the rules live in `themes/<id>.css`. */
const THEMES = JSON.parse(read('themes.data.json')).map((theme) => ({
  ...theme,
  css: read(`themes/${theme.id}.css`),
}))

const OUT = join(tmpdir(), 'dsh-smkit-theme-center.html')

/** The Chinese copy for the card sample keys, out of `i18n/zh.ts`. */
function readLabels() {
  const out = {}
  for (const match of read('i18n/zh.ts').matchAll(/^\s{2}([A-Za-z_][\w-]*):\s*"([^"]*)",$/gm)) {
    out[match[1]] = match[2]
  }
  return out
}

const LABELS = readLabels()

/* ------------------------------------------------------------------- page */

/** The `--dsw-alias-*` values the shell would inject. The real shell always
 * defines these; the page has to stand in for it or every `var()` in the two
 * stylesheets resolves to nothing and the page renders unstyled. */
const TOKEN_STUBS = `
:root{
  --dsw-alias-label-primary:#1f2430;
  --dsw-alias-label-secondary:#5c6472;
  --dsw-alias-label-tertiary:#8b929e;
  --dsw-alias-bg-layer-1:#ffffff;
  --dsw-alias-bg-layer-2:#f4f5f7;
  --dsw-alias-bg-layer-3:#eceef1;
  --dsw-alias-bg-multi-select:#ffffff;
  --dsw-alias-bg-base:#f6f7f9;
  --dsw-alias-border-l1:#e8eaee;
  --dsw-alias-border-l2:#dde0e6;
  --dsw-alias-border-l4:#c3c8d2;
  --dsw-alias-brand-primary:#0e7490;
  --dsw-alias-interactive-bg-hover:rgba(31,36,48,.06);
  --dsw-alias-scrollbar-bg-l1:rgba(31,36,48,.18);
  --dsw-alias-scrollbar-hover-l1:rgba(31,36,48,.30);
}
`

const PAGE_CSS = `
*{box-sizing:border-box}
body{margin:0;font-family:'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);transition:background-color .15s}
.wrap{max-width:1000px;margin:0 auto;padding:24px 24px 60px;display:flex;flex-direction:column;gap:22px}
.panel{background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);border-radius:16px;padding:4px 20px 18px;transition:background-color .15s,border-color .15s}
.note{font-size:11px;line-height:17px;color:var(--dsw-alias-label-tertiary);margin:0;padding-top:12px}
h2{font-size:13px;font-weight:500;margin:0;padding:16px 0 10px;color:var(--dsw-alias-label-primary)}
.bar{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding-bottom:12px}
/* The data-on attribute from here down belongs to this page's own tool bar and
   mock shell, and is styled by the rules below. The shipped row uses
   data-smkit-on instead; the two are unrelated — do not sweep one into the
   other. */
.bar select,.bar button{font-size:12px;line-height:20px;padding:3px 10px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2);background:transparent;color:inherit;cursor:pointer}
.bar button[data-on="true"]{background:var(--dsw-alias-brand-primary);border-color:var(--dsw-alias-brand-primary);color:#fff}
.shell{display:flex;height:190px;border:1px solid var(--dsw-alias-border-l2);border-radius:12px;overflow:hidden}
.shell-rail{width:126px;flex:none;padding:12px 10px;display:flex;flex-direction:column;gap:4px;background:var(--dsw-specific-sidebar-fill,var(--dsw-alias-bg-layer-2))}
.shell-brand{font-size:12px;font-weight:600;padding:0 6px 8px}
.shell-item{font-size:12px;line-height:18px;padding:5px 8px;border-radius:6px}
.shell-item[data-on="true"]{background:var(--dsw-alias-bg-layer-3,rgba(0,0,0,.06))}
.shell-canvas{flex:1;min-width:0;padding:14px;display:flex;flex-direction:column;gap:9px}
.shell-title{font-size:13px;font-weight:600}
.shell-bubble{align-self:flex-start;max-width:70%;font-size:12px;line-height:18px;padding:6px 11px;border-radius:10px;background:var(--dsw-alias-bg-layer-2,rgba(0,0,0,.05))}
.shell-cta{align-self:flex-start;border:none;border-radius:8px;padding:6px 14px;font-size:12px;color:#fff;background:var(--dsw-alias-button-primary-fill,var(--dsw-alias-brand-primary,#333));cursor:pointer}
.report{font-family:ui-monospace,Consolas,monospace;font-size:11px;line-height:18px;white-space:pre-wrap;color:var(--dsw-alias-label-secondary);padding-top:10px}
.readout{width:100%;border-collapse:collapse;font-family:ui-monospace,Consolas,monospace;font-size:11px}
.readout th{text-align:left;font-weight:500;color:var(--dsw-alias-label-tertiary);border-bottom:1px solid var(--dsw-alias-border-l1);padding:4px 8px 4px 0}
.readout td{padding:3px 8px 3px 0;border-bottom:1px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-secondary)}
.readout td.sw{width:26px}
.readout i{display:block;width:18px;height:18px;border-radius:4px;border:1px solid var(--dsw-alias-border-l2)}
`

/** One palette chip, as the component renders it. */
const chip = (color) =>
  `<span class="smkit-theme-row-chip"><span class="smkit-theme-row-dot" style="background:${color}"></span><span class="smkit-theme-row-hex">${color}</span></span>`

/** One card, transcribed from `ThemeCenterRow`'s markup and style props. */
function card(theme, active) {
  const [bg, surface, accent, text] = theme.swatch.light
  const [nightBg, , , nightFg] = theme.swatch.dark
  const vars = [
    `--dt-day-bg:${bg}`,
    `--dt-day-fg:${text}`,
    `--dt-day-accent:${accent}`,
    `--dt-night-bg:${nightBg}`,
    `--dt-night-fg:${nightFg}`,
  ].join(';')
  return `
  <button type="button" class="smkit-theme-row-card" data-smkit-on="${active}" aria-pressed="${active}"
          title="${theme.nameZh} · ${theme.name}" style="${vars}">
    <span class="smkit-theme-row-prev">
      <span class="smkit-theme-row-day">
        <span class="smkit-theme-row-daytop"><span class="smkit-theme-row-aa">Aa</span><span class="smkit-theme-row-bub">用户消息…</span></span>
        <span class="smkit-theme-row-line">${LABELS.lineSample ?? 'Sample body text'}</span>
        <span class="smkit-theme-row-skel"></span>
        <span class="smkit-theme-row-grade">${theme.gradeDay}</span>
      </span>
      <span class="smkit-theme-row-night">
        <span class="smkit-theme-row-aa smkit-theme-row-aa-night">Aa</span>
        <span class="smkit-theme-row-nightgrade">夜间 ${theme.gradeNight}</span>
      </span>
    </span>
    <span class="smkit-theme-row-meta">
      <span class="smkit-theme-row-name">${theme.nameZh}</span>
      <span class="smkit-theme-row-tag">${theme.descZh}</span>
      <span class="smkit-theme-row-chips">${chip(bg)}${chip(surface)}${chip(accent)}</span>
    </span>
  </button>`
}

const MIGRATED = ['zcode']
/** One card per theme, with a migrated one — the ones whose stylesheets had to
 * be rewritten — wearing the applied ring. */
const GRID = THEMES.map((theme) => card(theme, theme.id === 'zcode')).join('')

/** Every theme's sheet, injected verbatim: all scoped on an attribute, so only
 * the active one can match. */
const THEME_CSS = THEMES.map((theme) => `/* ${theme.id} */\n${theme.css}`).join('\n')

const shellOptions = THEMES.map(
  (theme) =>
    `<option value="${theme.id}"${theme.id === 'zcode' ? ' selected' : ''}>${theme.id}${MIGRATED.includes(theme.id) ? '  ← migrated' : ''}</option>`,
).join('')

const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>smkit 主题中心 · 合并后冒烟预览</title>
<style>${TOKEN_STUBS}${PAGE_CSS}</style>
<style id="smkit-theme-active-style"></style>
<style>${ROW_CSS}</style>
<style>${THEME_CSS}</style>
</head>
<body>
<div class="wrap">

  <div class="panel">
    <h2>一 · 主题中心的一行（真实 row.css + 组件同构 DOM）</h2>
    <div class="smkit-theme-row">
      <div class="smkit-theme-row-head">
        <div class="smkit-theme-row-title">主题中心<span class="smkit-theme-row-count">${THEMES.length} 款</span></div>
        <div class="smkit-theme-row-modes">
          <button type="button" data-smkit-on="true">自动</button>
          <button type="button" data-smkit-on="false">浅色</button>
          <button type="button" data-smkit-on="false">深色</button>
        </div>
      </div>
      <div class="smkit-theme-row-grid">${GRID}</div>
      <div class="smkit-theme-row-foot">
        <span class="smkit-theme-row-hint">选择即保存</span>
        <button type="button" class="smkit-theme-row-reset">恢复默认</button>
      </div>
    </div>
    <p class="note">ZCode 那张带选中环 —— 选中状态沿用主题中心原有的样式。每张卡片上半是昼间预览、右上角是实测对比度徽章，下半夜间条，再往下是名称、描述与三色板。</p>
  </div>

  <div class="panel">
    <h2>二 · 迁移皮肤的作用域验证（真实换肤路径）</h2>
    <div class="bar">
      <select id="pick">${shellOptions}</select>
      <button type="button" id="mode">切换夜间</button>
      <button type="button" id="clear">移除主题</button>
    </div>
    <div class="shell">
      <aside class="shell-rail">
        <div class="shell-brand">smkit</div>
        <div class="shell-item" data-on="true">会话</div>
        <div class="shell-item">技能</div>
        <div class="shell-item">设置</div>
      </aside>
      <main class="shell-canvas">
        <div class="shell-title">作用域验证</div>
        <div class="shell-bubble">用户消息…</div>
        <button type="button" class="shell-cta">主按钮</button>
      </main>
    </div>
    <div class="report" id="report"></div>
  </div>

</div>
<script>
  var THEMES = ${JSON.stringify(THEMES.map(({ id, css }) => ({ id, css })))};
  var styleEl = document.getElementById('smkit-theme-active-style');

  // The applier, reduced to what a preview needs: the attribute on the body and
  // the sheet in the one style element, exactly the pair apply.ts moves.
  function applyTheme(id) {
    if (id) {
      document.body.setAttribute('data-smkit-theme', id);
      var found = THEMES.filter(function (theme) { return theme.id === id; })[0];
      styleEl.textContent = found ? found.css : '';
    } else {
      document.body.removeAttribute('data-smkit-theme');
      styleEl.textContent = '';
    }
    refresh();
  }

  function refresh() {
    var cs = function (selector, property) {
      var el = document.querySelector(selector);
      return el ? getComputedStyle(el)[property] : '(missing)';
    };
    var body = getComputedStyle(document.body);
    document.getElementById('report').textContent = [
      'data-smkit-theme   = ' + (document.body.getAttribute('data-smkit-theme') || '(none)'),
      'data-ds-dark-theme = ' + document.body.hasAttribute('data-ds-dark-theme'),
      'body  background   = ' + body.backgroundColor,
      'body  color        = ' + body.color,
      'rail  background   = ' + cs('.shell-rail', 'backgroundColor') + '   (--dsw-specific-sidebar-fill)',
      'cta   background   = ' + cs('.shell-cta', 'backgroundColor') + '   (button-primary-fill)',
    ].join('\\n');
  }

  document.getElementById('pick').onchange = function (event) { applyTheme(event.target.value); };
  document.getElementById('clear').onclick = function () { applyTheme(null); };
  document.getElementById('mode').onclick = function (event) {
    if (document.body.hasAttribute('data-ds-dark-theme')) document.body.removeAttribute('data-ds-dark-theme');
    else document.body.setAttribute('data-ds-dark-theme', '');
    event.target.setAttribute('data-on', String(document.body.hasAttribute('data-ds-dark-theme')));
    refresh();
  };
  applyTheme(document.getElementById('pick').value);
</script>
</body>
</html>
`

writeFileSync(OUT, html)
console.log(`written ${OUT}`)
console.log(`${THEMES.length} cards · migrated: ${MIGRATED.join(', ')}`)
