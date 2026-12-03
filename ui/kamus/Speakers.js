// ui/kamus/Speakers.js — every speaker with its line count and translated name. Props: pid.
import { html, useEffect, useState } from '../components/preact.js';
import { Button, EmptyState } from '../components/index.js';
import * as P from '../../core/project.js';
import { listSpeakers } from '../../core/services/glossary.js';
import { logOut, toast, toastError, withBusy } from '../dom.js';
import { flushDrafts } from '../editor/autosave.js';
import { ctx, markDataChanged, refreshStats } from '../state.js';
import { useStore } from '../store.js';
import { t } from '../strings.js';
import { UndoButton } from '../undo-button.js';

function SpeakerRow({ speaker, onSave }) {
  const { name, count, tl, settled } = speaker;
  const [val, setVal] = useState(tl);
  useEffect(() => setVal(tl), [tl]);
  const changed = val.trim() !== tl || !settled;
  const submit = e => {
    e.preventDefault();
    if (changed) onSave(name, val.trim());
  };
  return html`<li data-testid="speaker-row" data-name=${name}>
    <form class="v-term v-speaker" onSubmit=${submit}>
      <span lang="ja">${name} <small class="v-muted" data-testid="speaker-count">${t('speakers.lines', { n: count })}</small></span>
      <input class="v-input" value=${val} aria-label=${t('speakers.tlOf', { name })} onInput=${e => setVal(e.target.value)} data-testid="speaker-tl" />
      <${Button} type="submit" disabled=${!changed} data-testid="speaker-save">${t('speakers.save')}</${Button}>
    </form>
  </li>`;
}

export function Speakers({ pid }) {
  const dataRev = useStore(s => s.dataRev);
  const [list, setList] = useState(null);
  useEffect(() => {
    let live = true;
    (async () => {
      await flushDrafts();
      const found = await listSpeakers(ctx.store, pid);
      if (live) setList(found);
    })().catch(err => toastError(t('kamus.tab.speakers'), err));
    return () => { live = false; };
  }, [pid, dataRev]);
  const save = (name, tl) => withBusy(t('speakers.saving'), async () => {
    const n = await P.renameSpeakerGlobally(ctx.store, pid, name, tl);
    markDataChanged();
    await refreshStats();
    logOut(t('speakers.saved', { name, n }));
    toast(t('speakers.saved', { name, n }));
  });
  if (!list) return html`<p class="v-muted" aria-busy="true">${t('speakers.loading')}</p>`;
  return html`<div class="v-stack">
    <div class="v-row">
      <p class="v-muted v-grow">${t('speakers.hint')}</p>
      <${UndoButton} pid=${pid} data-testid="kamus-undo" />
    </div>
    ${list.length ? html`<ul class="v-plain-list v-terms">${list.map(s => html`<${SpeakerRow} key=${s.name} speaker=${s} onSave=${save} />`)}</ul>`
      : html`<${EmptyState} icon="book" title=${t('speakers.empty')} />`}
  </div>`;
}
