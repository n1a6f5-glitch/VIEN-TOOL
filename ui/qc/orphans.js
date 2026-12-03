// ui/qc/orphans.js — translations a re-import could not place (core/project.js listOrphans).
// OrphanList props: orphans, files, pid, onDiscarded() after one was deleted. Attaching one raises dataRev.
// Neither action can be undone, so every text that would be lost is shown before it happens.
import { html, useEffect, useLayoutEffect, useReducer, useRef, useState } from '../components/preact.js';
import { Button, Dialog, Sheet, VirtualList } from '../components/index.js';
import * as P from '../../core/project.js';
import { toast, toastError, withBusy } from '../dom.js';
import { flushDrafts } from '../editor/autosave.js';
import { openSource } from '../editor/entry-source.js';
import { ctx, markDataChanged, refreshStats } from '../state.js';
import { t } from '../strings.js';
import { qcSaved } from './qc-cache.js';

const SEARCH_DELAY = 250;
const textOf = x => (x.tgtName ? x.tgtName + ': ' : '') + (x.tgt || '');

// Rows of the orphan's own file, starting near its old place.
function RowPicker({ pid, orphan, onPick }) {
  const [q, setQ] = useState('');
  const [found, setFound] = useState(null);
  const [, redraw] = useReducer(x => x + 1, 0);
  const api = useRef(null);
  useEffect(() => {
    const ac = new AbortController();
    const timer = setTimeout(async () => {
      try {
        await flushDrafts();
        const src = await openSource(ctx.store, pid, { fid: orphan.fid, folder: '', status: '', q, onlyChoices: false }, { signal: ac.signal });
        const at = q.trim() ? 0 : Math.max(0, await src.indexOfGid(orphan.gid));
        await src.load(at, at + 20);
        if (!ac.signal.aborted) setFound({ src, at, key: q });
      } catch (err) { if (!ac.signal.aborted) toastError(t('orphan.attach'), err); }
    }, q ? SEARCH_DELAY : 0);
    return () => { ac.abort(); clearTimeout(timer); };
  }, [q]);
  useLayoutEffect(() => { if (found && found.at && api.current) api.current.scrollToIndex(found.at); }, [found]);

  return html`<div class="v-stack">
    <input class="v-input" type="search" data-testid="orphan-search" aria-label=${t('editor.search')} placeholder=${t('editor.search')} value=${q} onInput=${e => setQ(e.target.value)} />
    ${found ? html`<${VirtualList} key=${found.key} items=${found.src.items} itemKey=${it => it} estimate=${80} height="55vh" label=${t('editor.list')} apiRef=${api}
      onRange=${(a, b) => found.src.load(a, b).then(changed => { if (changed) redraw(); }, err => toastError(t('editor.list'), err))}
      renderItem=${(_, i) => {
        const e = found.src.at(i);
        return e ? html`<button type="button" class="v-qc-open" data-testid="orphan-target" data-gid=${e.gid} onClick=${() => onPick(e)}>
          <span class="v-muted v-entry-gid">#${e.gid}</span><span lang="ja">${e.src}</span><span>${textOf(e)}</span>
        </button>` : html`<div class="v-qc-open" aria-busy="true"></div>`;
      }} />` : html`<p class="v-muted">${t('editor.loading')}</p>`}
  </div>`;
}

function Text({ label, text, ...rest }) {
  return html`<div><div class="v-muted">${label}</div><blockquote class="v-qc-quote" ...${rest}>${text}</blockquote></div>`;
}

export function OrphanList({ pid, orphans, files, onDiscarded }) {
  const [picking, setPicking] = useState(null);
  const [target, setTarget] = useState(null);
  const [discard, setDiscard] = useState(null);
  const nameOf = fid => { const f = files.find(x => x.id === fid); return f ? f.path || f.name : ''; };

  const attach = (orphan, entry) => {
    setTarget(null);
    setPicking(null);
    return withBusy(t('orphan.attaching'), async () => {
      const e = await P.reattachOrphan(ctx.store, orphan.id, entry.id);
      markDataChanged();
      qcSaved([e]);
      await refreshStats();
      toast(t('orphan.attached', { gid: e.gid }));
    });
  };
  const pick = async row => {
    // Read again: the list may be older than the last save.
    const { rows } = await P.getEntryWindow(ctx.store, pid, { ids: [row.id], count: 1, context: 0 });
    const entry = rows[0].entry;
    if (!entry) throw new Error(t('editor.noGid', { gid: row.gid }));
    if (textOf(entry).trim()) setTarget(entry); else await attach(picking, entry);
  };
  const remove = () => {
    const { id } = discard;
    setDiscard(null);
    return withBusy(t('orphan.discarding'), async () => {
      await P.discardOrphans(ctx.store, pid, { ids: [id] });
      onDiscarded();
    });
  };

  return html`
    <${VirtualList} items=${orphans} itemKey=${o => o.id} estimate=${150} height="100%" label=${t('qc.group.orphan')} data-testid="orphan-list"
      renderItem=${o => html`<div class="v-qc-row v-qc-orphan" data-testid="orphan" data-id=${o.id}>
        <span class="v-muted">${nameOf(o.fid)}</span>
        <span lang="ja">${o.src}</span>
        <span>${textOf(o)}</span>
        <div class="v-row">
          <${Button} onClick=${() => setPicking(o)} data-testid="orphan-attach">${t('orphan.attach')}</${Button}>
          <${Button} variant="ghost" onClick=${() => setDiscard(o)} data-testid="orphan-discard">${t('orphan.discard')}</${Button}>
        </div>
      </div>`} />
    <${Sheet} open=${!!picking} onClose=${() => setPicking(null)} title=${t('orphan.attach')} data-testid="orphan-sheet">
      ${picking ? html`<div class="v-stack">
        <${Text} label=${t('orphan.text')} text=${textOf(picking)} />
        <${RowPicker} pid=${pid} orphan=${picking} onPick=${e => pick(e).catch(err => toastError(t('orphan.attach'), err))} />
      </div>` : null}
    </${Sheet}>
    <${Dialog} open=${!!(target && picking)} onClose=${() => setTarget(null)} title=${t('orphan.overwriteTitle', { gid: target ? target.gid : '' })} data-testid="orphan-overwrite"
      actions=${html`<${Button} onClick=${() => setTarget(null)}>${t('common.cancel')}</${Button}>
        <${Button} variant="danger" onClick=${() => attach(picking, target)} data-testid="orphan-overwrite-ok">${t('orphan.overwrite')}</${Button}>`}>
      ${target && picking ? html`<div class="v-stack">
        <p>${t('orphan.overwriteBody')}</p>
        <${Text} label=${t('orphan.lost')} text=${textOf(target)} data-testid="orphan-lost" />
        <${Text} label=${t('orphan.text')} text=${textOf(picking)} data-testid="orphan-new" />
      </div>` : null}
    </${Dialog}>
    <${Dialog} open=${!!discard} onClose=${() => setDiscard(null)} title=${t('orphan.discardTitle')} data-testid="orphan-confirm"
      actions=${html`<${Button} onClick=${() => setDiscard(null)} data-testid="orphan-discard-no">${t('common.cancel')}</${Button}>
        <${Button} variant="danger" onClick=${remove} data-testid="orphan-discard-ok">${t('orphan.discard')}</${Button}>`}>
      ${discard ? html`<div class="v-stack">
        <p>${t('orphan.discardBody')}</p>
        <${Text} label=${t('orphan.lost')} text=${textOf(discard)} data-testid="orphan-lost" />
      </div>` : null}
    </${Dialog}>`;
}
