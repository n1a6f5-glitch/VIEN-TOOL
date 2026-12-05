// Browser checks for the dictionary screen (#/kamus): glossary table and text, speaker names and undo, VNDB.
// Run: node tests/e2e-kamus.mjs (part of npm run smoke). VNDB is answered by a fake route.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { chromium } from 'playwright';
import { waitAsync } from './wait.mjs';

const root = path.resolve('.');
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
const srv = http.createServer((q, r) => {
  let p = path.join(root, decodeURIComponent(q.url.split('?')[0]));
  if (p.endsWith(path.sep) || p.endsWith('/')) p = path.join(p, 'index.html');
  fs.readFile(p, (e, d) => {
    if (e) { r.writeHead(404); r.end(); return; }
    r.writeHead(200, { 'content-type': types[path.extname(p)] || 'application/octet-stream' });
    r.end(d);
  });
}).listen(0);
const base = `http://localhost:${srv.address().port}/`;

let pass = 0, fail = 0;
const t = async (n, f) => { try { await f(); pass++; console.log('  ok  ' + n); } catch (e) { fail++; console.log('FAIL  ' + n + '\n     ' + String(e.message).split('\n').slice(0, 8).join('\n     ')); } };
const assert = (ok, msg) => { if (!ok) throw new Error(msg); };
const tid = id => `[data-testid="${id}"]`;

const b = await chromium.launch();
const bctx = await b.newContext({ viewport: { width: 1366, height: 800 }, serviceWorkers: 'block' });
const pg = await bctx.newPage();
pg.setDefaultTimeout(10000);
const errors = [];
pg.on('pageerror', e => errors.push(String(e)));

const openKamus = async (tab = 'terms') => {
  await pg.evaluate(() => { location.hash = '#/beranda'; });
  await pg.waitForSelector(tid('home-import'));
  await pg.evaluate(() => { location.hash = '#/kamus'; });
  await pg.click('#kamus-' + tab);
};
const seed = (script, glossary = {}) => pg.evaluate(async ([text, g]) => {
  const P = await import('/core/project.js');
  const { ctx, markDataChanged, refreshStats, switchProject } = await import('/ui/state.js');
  const p = await P.createProject(ctx.store, 'Uji', {});
  if (text) await P.addFile(ctx.store, p.id, 'b.txt', new TextEncoder().encode(text));
  await P.setGlossary(ctx.store, p.id, g);
  await switchProject(p.id);
  markDataChanged();
  await refreshStats();
}, [script, glossary]);
// The stored record, not core's cached copy.
const stored = () => pg.evaluate(async () => {
  const { ctx } = await import('/ui/state.js');
  const rows = (await ctx.store.where('entries', 'pid', ctx.proj.id)).sort((x, y) => x.gid - y.gid);
  return { glossary: (await ctx.store.get('projects', ctx.proj.id)).glossary, names: rows.map(e => e.tgtName), src: rows.map(e => e.src) };
});
const glossaryIs = want => waitAsync(pg, async w => {
  const { ctx } = await import('/ui/state.js');
  const g = (await ctx.store.get('projects', ctx.proj.id)).glossary;
  return JSON.stringify(Object.entries(g).sort()) === JSON.stringify(Object.entries(w).sort());
}, want);
const row = jp => pg.locator(`${tid('glossary-row')}[data-jp="${jp}"]`);

const SCRIPT = '【花子】\n「一」\n【花子】\n「二」\n【太郎】\n「三」\n';

await pg.goto(base + '#/beranda');
await pg.waitForSelector(tid('home-import'));

await t('terms: add, edit, delete and search; everything is stored without a save button', async () => {
  await seed(SCRIPT, { 学校: 'sekolah' });
  await openKamus();
  await pg.fill(tid('glossary-new-jp'), '先輩');
  await pg.fill(tid('glossary-new-tl'), 'senior');
  await pg.keyboard.press('Enter');
  await glossaryIs({ 学校: 'sekolah', 先輩: 'senior' });
  await pg.fill(tid('glossary-new-jp'), '先輩');
  await pg.fill(tid('glossary-new-tl'), 'x');
  await pg.keyboard.press('Enter');
  await pg.waitForSelector(tid('glossary-add-error'));
  // Both fields of one row, moving with Tab: focus must not be lost when the first one is stored.
  await row('学校').locator(tid('glossary-jp')).fill('学園');
  await pg.keyboard.press('Tab');
  await pg.keyboard.type('akademi');
  await pg.keyboard.press('Tab');
  await glossaryIs({ 学園: 'akademi', 先輩: 'senior' });
  await pg.fill(tid('glossary-search'), 'senior');
  assert(await pg.locator(tid('glossary-row')).count() === 1, 'search');
  // A delete asks first; cancelling keeps the term.
  await row('先輩').locator(tid('glossary-delete')).click();
  await pg.locator(tid('glossary-delete-no')).click();
  await pg.locator(tid('glossary-delete-confirm')).waitFor({ state: 'hidden' });
  assert(await row('先輩').count() === 1, 'row removed without a confirmation');
  await glossaryIs({ 学園: 'akademi', 先輩: 'senior' });
  await row('先輩').locator(tid('glossary-delete')).click();
  assert((await pg.locator(tid('glossary-delete-confirm')).textContent()).includes('先輩 = senior'), 'confirmation names the term');
  await pg.locator(tid('glossary-delete-ok')).click();
  await glossaryIs({ 学園: 'akademi' });
  await pg.fill(tid('glossary-search'), '');
  // An edit that has not left its field is stored when the screen closes, and a reload shows it.
  await row('学園').locator(tid('glossary-tl')).fill('kampus');
  await pg.evaluate(() => { location.hash = '#/beranda'; });
  await glossaryIs({ 学園: 'kampus' });
  await pg.reload();
  await openKamus();
  assert(await row('学園').locator(tid('glossary-tl')).inputValue() === 'kampus', 'after reload');
});

await t('a half-filled row is not stored and says so', async () => {
  await row('学園').locator(tid('glossary-tl')).fill('');
  await pg.keyboard.press('Tab');
  await row('学園').locator('[role="alert"]').waitFor();
  assert((await stored()).glossary['学園'] === 'kampus', 'stored');
});

await t('text: export then import into an empty glossary gives the same terms; import merges', async () => {
  const g = { 宗冬: 'Munefuyu', 美玖: 'Miku = M', 学校: 'sekolah' };
  await seed(SCRIPT, g);
  await openKamus();
  await pg.click(tid('glossary-text-open'));
  await pg.waitForFunction(() => document.querySelector('[data-testid="glossary-export"]').value.includes('Munefuyu'));
  const text = await pg.inputValue(tid('glossary-export'));
  assert((await pg.locator(tid('glossary-text')).textContent()).includes('istilah lain tidak dihapus'), 'merge hint');
  await seed(SCRIPT);
  await openKamus();
  const put = async txt => {
    await pg.click(tid('glossary-text-open'));
    await pg.fill(tid('glossary-import'), txt);
    await pg.click(tid('glossary-import-run'));
  };
  await put(text);
  await glossaryIs(g);
  await row('宗冬').waitFor();
  await put('学校=SMA\n先輩=senior\n美玖=');
  await glossaryIs({ ...g, 学校: 'SMA', 先輩: 'senior' });
});

await t('applying changes the source text of untranslated rows after a confirmation', async () => {
  await seed(SCRIPT, { 一: 'satu' });
  await openKamus();
  await pg.click(tid('glossary-apply'));
  assert((await pg.locator(tid('glossary-confirm')).textContent()).includes('3 baris'), 'impact');
  assert((await stored()).src[0] === '「一」', 'changed before confirming');
  await pg.click(tid('glossary-apply-ok'));
  await waitAsync(pg, async () => {
    const { ctx } = await import('/ui/state.js');
    return (await ctx.store.where('entries', 'pid', ctx.proj.id)).some(e => e.src === '「satu」');
  });
});

await t('speakers: a rename changes every line and the glossary; undo restores both', async () => {
  await seed(SCRIPT);
  await openKamus('speakers');
  const spk = name => pg.locator(`${tid('speaker-row')}[data-name="${name}"]`);
  assert((await spk('花子').locator(tid('speaker-count')).textContent()).startsWith('2 '), 'count');
  assert(await spk('花子').locator(tid('speaker-save')).isDisabled(), 'nothing to save yet');
  await spk('花子').locator(tid('speaker-tl')).fill('Hanako');
  await pg.keyboard.press('Enter');
  await pg.locator(`${tid('kamus-undo')}:has-text("Hanako")`).waitFor();
  let s = await stored();
  assert(s.names.join() === 'Hanako,Hanako,' && s.glossary['花子'] === 'Hanako', JSON.stringify(s));
  assert(await spk('花子').count() === 1 && await spk('Hanako').count() === 0, 'listed under the translated name');
  await pg.click(tid('kamus-undo'));
  await pg.waitForSelector(`${tid('kamus-undo')}[disabled]`);
  s = await stored();
  assert(s.names.join() === ',,' && !Object.keys(s.glossary).length, JSON.stringify(s));
  await pg.waitForFunction(() => document.querySelector('[data-name="花子"] [data-testid="speaker-tl"]').value === '');
});

await t('VNDB: preview first, then only new terms are added', async () => {
  let asked = 0;
  await pg.route('https://api.vndb.org/**', async r => {
    asked++;
    const body = r.request().postDataJSON();
    assert(JSON.stringify(body.filters).includes('v17'), JSON.stringify(body));
    await r.fulfill({ json: { more: false, results: [
      { id: 'c1', name: 'Hanako Yamada', original: '山田 花子', aliases: [] }, { id: 'c2', name: 'Taro Suzuki', original: '鈴木 太郎', aliases: [] }
    ] } });
  });
  await seed(SCRIPT, { 太郎: 'Tarou' });
  await openKamus('vndb');
  await pg.fill(tid('vndb-id'), 'abc');
  await pg.click(tid('vndb-load'));
  await pg.locator('#vndb-id-err').waitFor();
  assert(asked === 0, 'request for an invalid id');
  await pg.fill(tid('vndb-id'), 'https://vndb.org/v17');
  await pg.click(tid('vndb-load'));
  await pg.waitForSelector(tid('vndb-char'));
  assert(await pg.locator(tid('vndb-char')).count() === 2, 'characters');
  const want = await pg.evaluate(async () => {
    const P = await import('/core/project.js');
    const { ctx } = await import('/ui/state.js');
    return (await P.vndbGlossaryDraft(ctx.store, ctx.proj.id, [
      { id: 'c1', name: 'Hanako Yamada', original: '山田 花子', aliases: [] }, { id: 'c2', name: 'Taro Suzuki', original: '鈴木 太郎', aliases: [] }
    ])).draft;
  });
  assert(want['花子'] === 'Hanako' && want['太郎'] === 'Tarou', JSON.stringify(want));
  await glossaryIs({ 太郎: 'Tarou' });
  await pg.click(tid('vndb-apply'));
  await glossaryIs(want);
});

await t('no serious accessibility problems, and no sideways scrolling on a phone', async () => {
  await seed(SCRIPT, { 学校: 'sekolah' });
  for (const width of [1366, 360]) {
    await pg.setViewportSize({ width, height: 800 });
    for (const tab of ['terms', 'speakers', 'vndb']) {
      await openKamus(tab);
      await pg.waitForSelector(tid({ terms: 'glossary-row', speakers: 'speaker-row', vndb: 'vndb-id' }[tab]));
      const bad = (await new AxeBuilder({ page: pg }).analyze()).violations.filter(v => ['serious', 'critical'].includes(v.impact));
      assert(!bad.length, `${tab} ${width}: ` + bad.map(v => v.id + ' ' + v.nodes[0].html).join(' | '));
      const over = await pg.evaluate(() => document.querySelector('#view').scrollWidth - document.querySelector('#view').clientWidth);
      assert(over <= 0, `${tab} ${width}: ${over}px too wide`);
    }
  }
});

await t('no page errors', async () => { assert(!errors.length, errors.join(' | ')); });

await b.close();
srv.close();
console.log(`\ne2e-kamus tests: ${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
