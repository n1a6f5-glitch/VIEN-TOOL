// tests/ui-strings.mjs — catches English UI text left behind after the F2-F translation.
// Scans string literals and template text in ui/**/*.js and app.js, plus text and labelling attributes in
// index.html, for common English UI words. A heuristic, not a full guard: it only catches what was forgotten.
// Strings kept in English on purpose are listed in docs/design/strings-kept-en.md (and ALLOW below).
// Run: node tests/ui-strings.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const WORDS = [
  'cancel', 'delete', 'loading', 'failed', 'save', 'saving', 'saved', 'close', 'search', 'clear', 'copy', 'copied',
  'replace', 'replaced', 'restore', 'restored', 'undo', 'apply', 'applied', 'export', 'exported', 'open', 'next',
  'prev', 'previous', 'showing', 'found', 'lines', 'issues', 'occurrences', 'scanning', 'fetching', 'fixing',
  'undoing', 'applying', 'exporting', 'extracting', 'extracted', 'ready', 'working', 'unknown', 'untranslated',
  'flagged', 'whole', 'translated', 'translation', 'invalid', 'selected', 'available', 'please', 'enter',
  'type', 'supported', 'recorded', 'entries', 'blocked', 'manually', 'choices', 'workspaces', 'reopen', 'processing',
  'action', 'path', 'match', 'preserve', 'marker', 'language', 'scope', 'only', 'all'
];
const WORD_RE = new RegExp(`\\b(${WORDS.join('|')})\\b`, 'i');

// Exact literals allowed to stay English (feature names, data, keyboard keys). Reasons: strings-kept-en.md.
const ALLOW = new Set([
  'Find & Replace',
  'Fix All Tags',
  'Fix All Tags (seluruh proyek)',
  // Keyboard key name compared with e.key.
  'Enter',
  // Output file-name suffixes (data).
  '-extracted.txt',
  '-extracted.zip'
]);

// Identifier-like quoted literals (data-testid, keys, routes, CSS classes, icon names) are not display text;
// template text is always checked, since a fragment such as `${n} lines` is a lone lowercase word.
const IDENT_RE = /^[a-z0-9_.:\-/#[\]]*$/;

// Yields { text, template } for every string literal and template text part, skipping comments and
// regex literals. Template expressions (${…}) are scanned recursively as code.
export function literals(src) {
  const out = [];
  let i = 0;
  const n = src.length;
  let prevSig = '';
  const regexCan = () => prevSig === '' || /[(,=:[!&|?{};+\-*%<>~^]$/.test(prevSig) || /\b(return|typeof|case|of|in)$/.test(prevSig);

  function code(stopAtBrace) {
    let depth = 0;
    while (i < n) {
      const c = src[i];
      const d = src[i + 1];
      if (c === '/' && d === '/') { while (i < n && src[i] !== '\n') i++; continue; }
      if (c === '/' && d === '*') { const e = src.indexOf('*/', i + 2); i = e < 0 ? n : e + 2; continue; }
      if (c === '\'' || c === '"') { out.push({ text: quoted(c), template: false }); prevSig = 'x'; continue; }
      if (c === '`') { template(); prevSig = 'x'; continue; }
      if (c === '/' && regexCan()) { regex(); prevSig = 'x'; continue; }
      if (c === '{') depth++;
      if (c === '}') {
        if (stopAtBrace && depth === 0) { i++; return; }
        depth--;
      }
      if (!/\s/.test(c)) {
        if (/[\w$]/.test(c)) {
          let j = i;
          while (j < n && /[\w$]/.test(src[j])) j++;
          prevSig = src.slice(Math.max(0, i - 16), j).replace(/\s+/g, ' ');
          i = j;
          continue;
        }
        prevSig = c;
      }
      i++;
    }
  }
  function quoted(q) {
    let s = '';
    i++;
    while (i < n && src[i] !== q) {
      if (src[i] === '\\') { s += src[i + 1]; i += 2; continue; }
      if (src[i] === '\n') break;
      s += src[i++];
    }
    i++;
    return s;
  }
  function template() {
    let s = '';
    i++;
    while (i < n && src[i] !== '`') {
      if (src[i] === '\\') { s += src[i + 1]; i += 2; continue; }
      if (src[i] === '$' && src[i + 1] === '{') {
        out.push({ text: s, template: true }); s = '';
        i += 2;
        prevSig = '';
        code(true);
        continue;
      }
      s += src[i++];
    }
    i++;
    out.push({ text: s, template: true });
  }
  function regex() {
    let inClass = false;
    i++;
    while (i < n) {
      const c = src[i];
      if (c === '\\') { i += 2; continue; }
      if (c === '\n') break;
      if (c === '[') inClass = true;
      else if (c === ']') inClass = false;
      else if (c === '/' && !inClass) { i++; break; }
      i++;
    }
    while (i < n && /[a-z]/i.test(src[i])) i++;
  }
  code(false);
  return out;
}

// Display text of one literal: htm templates lose their attributes (attr="…" / attr=) and tag names first,
// so markup such as icon="close" is not mistaken for text.
function displayText({ text, template }) {
  let s = text;
  if (template) s = s.replace(/[\w-]+="[^"]*"/g, ' ').replace(/[\w-]+=$/g, ' ').replace(/<\/?[\w$.-]*/g, ' ').replace(/\/?>/g, ' ');
  return s.trim();
}

export function englishIn(src) {
  const bad = [];
  for (const lit of literals(src)) {
    const s = displayText(lit);
    if (!s || (!lit.template && IDENT_RE.test(s)) || ALLOW.has(s)) continue;
    const m = WORD_RE.exec(s);
    if (m) bad.push(`"${s.slice(0, 60)}" (${m[1]})`);
  }
  return bad;
}

function englishInHtml(src) {
  const bad = [];
  const body = src.replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '');
  const texts = [...body.matchAll(/>([^<]+)</g)].map(m => m[1].trim());
  for (const m of body.matchAll(/\b(?:title|aria-label|placeholder|alt)="([^"]*)"/g)) texts.push(m[1]);
  for (const s of texts) {
    if (!s || ALLOW.has(s)) continue;
    const m = WORD_RE.exec(s);
    if (m) bad.push(`"${s.slice(0, 60)}" (${m[1]})`);
  }
  return bad;
}

let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); pass++; console.log('  ok  ' + name); } catch (e) { fail++; console.log('FAIL  ' + name + '\n     ' + String(e.message).split('\n').join('\n     ')); } };
const assert = (ok, msg) => { if (!ok) throw new Error(msg); };

t('scanner catches English text and skips identifiers, markup, comments and regexes', () => {
  const src = [
    "const a = h('button', { 'data-testid': 'cancel-btn' }, 'Cancel');",
    'const b = html`<${Button} icon="close" label=${x}>Tutup</${Button}>`;',
    '// Delete this comment',
    "const re = /Failed 'x'/; const c = 'Batal';",
    'const d = `${n} lines`;'
  ].join('\n');
  const bad = englishIn(src);
  assert(bad.length === 2 && /Cancel/.test(bad[0]) && /lines/.test(bad[1]), JSON.stringify(bad));
});

const files = [
  'app.js',
  ...fs.readdirSync(path.join(root, 'ui'), { recursive: true })
    .filter(f => f.endsWith('.js'))
    .map(f => path.join('ui', f).replace(/\\/g, '/'))
];

for (const f of files) {
  t(`${f}: no English UI text`, () => {
    const bad = englishIn(fs.readFileSync(path.join(root, f), 'utf8'));
    assert(!bad.length, bad.join('\n'));
  });
}

t('index.html: no English UI text', () => {
  const bad = englishInHtml(fs.readFileSync(path.join(root, 'index.html'), 'utf8'));
  assert(!bad.length, bad.join('\n'));
});

console.log(`\nui-strings tests: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
