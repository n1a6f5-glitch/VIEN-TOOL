// ui/kamus/Vndb.js — fetches a visual novel's characters from VNDB and offers their names as glossary terms. Props: pid.
import { html, useState } from '../components/preact.js';
import { Button, EmptyState, Input } from '../components/index.js';
import * as P from '../../core/project.js';
import { fetchVndb, fetchVndbByUrl } from '../../core/vndb.js';
import { logOut, toast, withBusy } from '../dom.js';
import { ctx } from '../state.js';
import { t } from '../strings.js';
import { changeGlossary, readGlossary } from './glossary-data.js';

export function Vndb({ pid }) {
  const [id, setId] = useState('');
  const [error, setError] = useState('');
  const [res, setRes] = useState(null);

  const load = e => {
    e.preventDefault();
    const val = id.trim(), url = /vndb\.org\/v\d+/i.test(val);
    const bad = !url && !/^v?\d+$/i.test(val);
    setError(bad ? t('vndb.badId') : '');
    if (bad) return undefined;
    return withBusy(t('vndb.loading'), async () => {
      const chars = url ? await fetchVndbByUrl(val) : await fetchVndb(val);
      const { draft, matched, total, ambiguous } = await P.vndbGlossaryDraft(ctx.store, pid, chars);
      // Without any speaker to match, the characters' full names are offered.
      if (!total) for (const c of chars) if (c.original && c.name && !draft[c.original]) draft[c.original] = c.name;
      const have = await readGlossary(pid);
      setRes({ chars, matched, total, ambiguous, terms: Object.entries(draft).filter(([jp, tl]) => tl && !have[jp]) });
      logOut(t('vndb.found', { n: chars.length, matched, total }));
    });
  };
  const apply = () => withBusy(t('vndb.applying'), async () => {
    let n = 0;
    await changeGlossary(pid, g => { for (const [jp, tl] of res.terms) if (!g[jp]) { g[jp] = tl; n++; } });
    setRes({ ...res, terms: [] });
    toast(t('vndb.applied', { n }));
  });

  return html`<div class="v-stack">
    <form class="v-row v-row-end" onSubmit=${load}>
      <${Input} id="vndb-id" label=${t('vndb.id')} placeholder="v17" value=${id} error=${error} onInput=${e => setId(e.target.value)} data-testid="vndb-id" />
      <${Button} type="submit" variant="primary" data-testid="vndb-load">${t('vndb.load')}</${Button}>
    </form>
    ${res ? html`
      <p data-testid="vndb-found">${t('vndb.found', { n: res.chars.length, matched: res.matched, total: res.total })}</p>
      ${res.ambiguous.length ? html`<p class="v-muted">${t('vndb.ambiguous', { names: res.ambiguous.join(', ') })}</p>` : null}
      <h2>${t('vndb.terms')}</h2>
      ${res.terms.length ? html`
        <ul class="v-plain-list v-terms">${res.terms.map(([jp, tl]) => html`<li class="v-term v-speaker" key=${jp} data-testid="vndb-term"><span lang="ja">${jp}</span><span>${tl}</span></li>`)}</ul>
        <div><${Button} variant="primary" onClick=${apply} data-testid="vndb-apply">${t('vndb.apply', { n: res.terms.length })}</${Button}></div>`
        : html`<${EmptyState} icon="done" title=${t('vndb.none')} />`}
      <h2>${t('vndb.chars')}</h2>
      <ul class="v-plain-list v-terms">${res.chars.map((c, i) => html`<li class="v-term v-speaker" key=${c.id || i} data-testid="vndb-char"><span lang="ja">${c.original || '–'}</span><span>${c.name}</span></li>`)}</ul>`
    : null}
  </div>`;
}
