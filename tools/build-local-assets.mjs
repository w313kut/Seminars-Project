import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const publicFonts = resolve(root, 'public/fonts');
mkdirSync(publicFonts, { recursive: true });

const weights = [400, 500, 700, 800];
let tajawalCss = '';
for (const weight of weights) {
  for (const subset of ['arabic', 'latin']) {
    const name = `tajawal-${subset}-${weight}-normal.woff2`;
    copyFileSync(resolve(root, `node_modules/@fontsource/tajawal/files/${name}`), resolve(publicFonts, name));
    const sourceCss = readFileSync(resolve(root, `node_modules/@fontsource/tajawal/${subset}-${weight}.css`), 'utf8');
    const unicodeRange = sourceCss.match(/unicode-range:\s*([^;]+);/)?.[1] ?? '';
    tajawalCss += `@font-face{font-family:'Tajawal';font-style:normal;font-display:swap;font-weight:${weight};src:url('./fonts/${name}') format('woff2');unicode-range:${unicodeRange}}\n`;
  }
}
writeFileSync(resolve(root, 'public/tajawal-local.css'), tajawalCss);

const sources = [readFileSync(resolve(root, 'index.html'), 'utf8'), readFileSync(resolve(root, 'src/app.js'), 'utf8')].join('\n');
const iconNames = new Set([...sources.matchAll(/\bfa-([a-z0-9-]+)/g)].map(match => `fa-${match[1]}`));
for (const dynamic of ['fa-check', 'fa-exclamation-triangle', 'fa-exclamation', 'fa-info', 'fa-times']) iconNames.add(dynamic);
iconNames.delete('fa-spin');

const allCss = readFileSync(resolve(root, 'node_modules/@fortawesome/fontawesome-free/css/all.css'), 'utf8');
const declarations = new Map();
for (const match of allCss.matchAll(/([^{}]+)\{\s*--fa:\s*"([^"]+)";\s*\}/g)) {
  const selectors = match[1].split(',').map(value => value.trim());
  for (const selector of selectors) {
    const className = selector.match(/^\.(fa-[a-z0-9-]+)$/)?.[1];
    if (className) declarations.set(className, match[2]);
  }
}

const missing = [...iconNames].filter(name => !declarations.has(name));
if (missing.length) throw new Error(`Missing Font Awesome definitions: ${missing.join(', ')}`);
const codepoints = [...new Set([...iconNames].map(name => {
  const escaped = declarations.get(name);
  const hex = escaped.match(/^\\([0-9a-fA-F]{2,6})\s?$/)?.[1];
  return hex ? Number.parseInt(hex, 16) : escaped.startsWith('\\') ? escaped.codePointAt(1) : escaped.codePointAt(0);
}))].sort((a, b) => a - b);

const python = process.env.CODEX_PYTHON || 'python';
const pythonPath = resolve(root, 'tools/python-deps');
execFileSync(python, ['-m', 'fontTools.subset',
  resolve(root, 'node_modules/@fortawesome/fontawesome-free/webfonts/fa-solid-900.woff2'),
  `--unicodes=${codepoints.map(code => `U+${code.toString(16).toUpperCase()}`).join(',')}`,
  '--flavor=woff2', '--layout-features=*', '--no-hinting',
  `--output-file=${resolve(publicFonts, 'fa-solid-subset.woff2')}`
], { env: { ...process.env, PYTHONPATH: pythonPath } });

let iconCss = `@font-face{font-family:'Font Awesome 7 Free';font-style:normal;font-weight:900;font-display:swap;src:url('./fonts/fa-solid-subset.woff2') format('woff2')}\n`;
iconCss += `.fas,.fa-solid,.fa{font-family:'Font Awesome 7 Free';font-style:normal;font-weight:900;font-variant:normal;line-height:1;text-rendering:auto;text-align:center;width:1.25em;display:inline-block;-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale}.fas::before,.fa-solid::before,.fa::before{content:var(--fa)}\n`;
for (const name of [...iconNames].sort()) iconCss += `.${name}{--fa:"${declarations.get(name)}"}\n`;
iconCss += `.fa-spin{animation:fa-spin 2s linear infinite}@keyframes fa-spin{to{transform:rotate(360deg)}}\n`;
writeFileSync(resolve(root, 'public/fontawesome-subset.css'), iconCss);

console.log(`Local assets ready: ${weights.length * 2} Tajawal WOFF2 files, ${iconNames.size} Font Awesome icons.`);
