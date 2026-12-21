// Genera il PDF del manuale da MANUALE.md (e immagini in img/) con Chromium.
//   npm run manuale              → docs/manuale/manuale.pdf
// Chromium: /usr/bin/chromium-browser, /usr/bin/chromium, Chrome... oppure CHROME_PATH.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Marked } from 'marked';
import puppeteer from 'puppeteer-core';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(DIR, 'MANUALE.md');
const OUT = path.join(DIR, 'manuale.pdf');

const CHROMES = [
  process.env.CHROME_PATH,
  '/usr/bin/chromium-browser',
  '/usr/bin/chromium',
  '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
].filter(Boolean);
const chrome = CHROMES.find((p) => fs.existsSync(p));
if (!chrome) {
  console.error('Chromium/Chrome non trovato: indicare il percorso con CHROME_PATH');
  process.exit(1);
}

// Intestazione YAML minima (title, subtitle, version).
let md = fs.readFileSync(SRC, 'utf8');
const meta = {};
const fm = md.match(/^---\n([\s\S]*?)\n---\n/);
if (fm) {
  for (const line of fm[1].split('\n')) {
    const m = line.match(/^(\w+):\s*(.*)$/);
    if (m) meta[m[1]] = m[2];
  }
  md = md.slice(fm[0].length);
}

// Titoli numerati con ancore, per l'indice.
const toc = [];
const slug = (t) =>
  t
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
let h1 = 0;
let h2 = 0;
const marked = new Marked({
  gfm: true,
  renderer: {
    heading({ tokens, depth }) {
      const text = this.parser.parseInline(tokens);
      const plain = text.replace(/<[^>]+>/g, '');
      if (depth === 1) {
        h1++;
        h2 = 0;
        const id = `c${h1}-${slug(plain)}`;
        toc.push({ level: 1, num: `${h1}`, text, id });
        return `<h1 id="${id}"><span class="num">${h1}</span>${text}</h1>\n`;
      }
      if (depth === 2) {
        h2++;
        const id = `c${h1}-${h2}-${slug(plain)}`;
        toc.push({ level: 2, num: `${h1}.${h2}`, text, id });
        return `<h2 id="${id}"><span class="num">${h1}.${h2}</span>${text}</h2>\n`;
      }
      return `<h${depth}>${text}</h${depth}>\n`;
    },
    image({ href, title, text }) {
      return `<figure><img src="${href}" alt="${text}"${title ? ` title="${title}"` : ''}>${text ? `<figcaption>${text}</figcaption>` : ''}</figure>`;
    },
    listitem(item) {
      // Caselle di controllo "- [ ]" come quadratini da spuntare a penna.
      const body = this.parser.parse(item.tokens, !!item.loose).replace(/^<input[^>]*>\s*/, '');
      return item.task ? `<li class="task"><span class="box"></span>${body}</li>\n` : `<li>${body}</li>\n`;
    },
    paragraph({ tokens }) {
      // Un'immagine da sola non va dentro <p> (la figura spezzerebbe il paragrafo).
      if (tokens.length === 1 && tokens[0].type === 'image') return this.parser.parseInline(tokens) + '\n';
      return `<p>${this.parser.parseInline(tokens)}</p>\n`;
    },
    blockquote({ tokens }) {
      return `<aside class="note">${this.parser.parse(tokens)}</aside>\n`;
    },
  },
});
// Un titolo non resta mai da solo in fondo alla pagina: viaggia insieme al blocco che lo segue.
const body = marked.parse(md).replace(/(<h[23][^>]*>[\s\S]*?<\/h[23]>\s*)(<(p|figure|aside|pre|table)[\s>][\s\S]*?<\/\3>)/g, '<div class="keep">$1$2</div>');
const tocHtml = toc.map((t) => `<li class="l${t.level}"><a href="#${t.id}"><span class="n">${t.num}</span>${t.text}</a></li>`).join('\n');

const html = `<!doctype html>
<html lang="it"><head><meta charset="utf-8">
<base href="${pathToFileURL(DIR + path.sep).href}">
<title>${meta.title ?? 'Manuale'}</title>
<style>
@page { size: A4; margin: 18mm 16mm 20mm 16mm; }
* { box-sizing: border-box; }
html { font-family: 'Noto Sans', 'DejaVu Sans', Arial, sans-serif; font-size: 10.5pt; color: #212529; line-height: 1.5; }
body { margin: 0; }
.cover { height: 255mm; display: flex; flex-direction: column; justify-content: center; page-break-after: always; }
.cover .brand { font-size: 13pt; font-weight: 700; color: #495057; letter-spacing: .02em; }
.cover .brand b { color: #4263eb; }
.cover .title { font-weight: 700; font-size: 34pt; margin: 6mm 0 2mm; line-height: 1.1; border: 0; padding: 0; }
.cover .subtitle { font-size: 15pt; color: #495057; }
.cover .version { margin-top: 14mm; color: #868e96; }
.cover .bar { width: 40mm; height: 3mm; background: #4263eb; border-radius: 2mm; margin-bottom: 8mm; }
.toc { page-break-after: always; }
.toc h2 { border: 0; font-size: 18pt; margin-top: 0; }
.toc ol { list-style: none; padding: 0; margin: 0; }
.toc li { margin: 0; }
.toc li.l1 { font-weight: 700; margin-top: 3mm; }
.toc li.l2 { padding-left: 8mm; color: #343a40; }
.toc a { color: inherit; text-decoration: none; }
.toc .n { display: inline-block; min-width: 9mm; color: #4263eb; }
h1 { font-size: 20pt; margin: 0 0 4mm; padding-bottom: 2mm; border-bottom: 2px solid #4263eb; page-break-before: always; }
h1 .num { color: #4263eb; margin-right: 4mm; }
h2 { font-size: 14pt; margin: 7mm 0 2mm; page-break-after: avoid; }
h2 .num { color: #4263eb; margin-right: 3mm; font-weight: 600; }
h3 { font-size: 11.5pt; margin: 5mm 0 1mm; page-break-after: avoid; }
p { margin: 1.5mm 0 2.5mm; }
ul, ol { margin: 1mm 0 3mm; padding-left: 6mm; }
li { margin: .6mm 0; }
li.task { list-style: none; margin-left: -6mm; }
li.task .box { display: inline-block; width: 3.6mm; height: 3.6mm; border: 1.3px solid #495057; border-radius: .8mm; margin-right: 2.5mm; vertical-align: -0.6mm; }
li.task p { display: inline; }
code { font-family: 'DejaVu Sans Mono', monospace; font-size: 9pt; background: #f1f3f5; padding: .2mm 1.2mm; border-radius: 1mm; }
pre { background: #f1f3f5; padding: 3mm 4mm; border-radius: 2mm; page-break-inside: avoid; }
pre code { background: none; padding: 0; }
.keep { break-inside: avoid; page-break-inside: avoid; }
figure { margin: 3mm 0 5mm; page-break-inside: avoid; text-align: center; }
figure img { max-width: 100%; max-height: 195mm; border: 1px solid #dee2e6; border-radius: 1.5mm; }
figure img[src$=".svg"] { border: 0; }
figcaption { font-size: 8.5pt; color: #868e96; margin-top: 1mm; }
table { border-collapse: collapse; width: 100%; margin: 2mm 0 4mm; font-size: 9.5pt; page-break-inside: avoid; }
th, td { border: 1px solid #dee2e6; padding: 1.5mm 2.5mm; vertical-align: top; text-align: left; }
th { background: #f1f3f5; }
table.phones { table-layout: fixed; }
table.phones td { border: 0; text-align: center; font-size: 9pt; padding: 1mm 2mm 3mm; }
table.phones img { width: 100%; max-width: 52mm; border: 1px solid #ced4da; border-radius: 2mm; }
aside.note { border-left: 1.2mm solid #f59f00; background: #fff9db; padding: 2mm 4mm; margin: 3mm 0 4mm; border-radius: 0 1.5mm 1.5mm 0; page-break-inside: avoid; }
aside.note p { margin: 1mm 0; }
a { color: #364fc7; }
</style></head>
<body>
<section class="cover">
  <div class="bar"></div>
  <div class="brand">NetworkPro <b>Game Brain</b></div>
  <div class="title">${meta.title ?? 'Manuale'}</div>
  <div class="subtitle">${meta.subtitle ?? ''}</div>
  <div class="version">${meta.version ?? ''}</div>
</section>
<section class="toc"><h2>Indice</h2><ol>${tocHtml}</ol></section>
${body.replace(/<h1 /, '<h1 style="page-break-before:auto" ')}
</body></html>`;

const tmp = path.join(DIR, '.manuale.html');
fs.writeFileSync(tmp, html);
const browser = await puppeteer.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox', '--disable-gpu', '--allow-file-access-from-files'] });
try {
  const page = await browser.newPage();
  await page.goto(pathToFileURL(tmp).href, { waitUntil: 'load', timeout: 120_000 });
  await page.evaluate(() => document.fonts.ready);
  await page.pdf({
    path: OUT,
    format: 'A4',
    printBackground: true,
    displayHeaderFooter: true,
    headerTemplate: '<span></span>',
    footerTemplate: `<div style="width:100%;font-size:8px;color:#868e96;padding:0 16mm;display:flex;justify-content:space-between;font-family:Noto Sans,DejaVu Sans,Arial"><span>${(meta.title ?? '') + ' · ' + (meta.subtitle ?? '')}</span><span><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>`,
    margin: { top: '18mm', bottom: '20mm', left: '16mm', right: '16mm' },
    timeout: 300_000,
  });
} finally {
  await browser.close();
  fs.rmSync(tmp, { force: true });
}
console.log(`Manuale creato: ${path.relative(process.cwd(), OUT)} (${Math.round(fs.statSync(OUT).size / 1024)} KB)`);
