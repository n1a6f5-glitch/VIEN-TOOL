// ui/shell/log-sheet.js — LogSheet: the old footer log, now a side sheet with the same text.
// Props: open, onClose. The body subscribes to appStore.log only while mounted, and Sheet mounts its
// children only while open, so a closed Log costs no re-render per log line.
import { html, useLayoutEffect, useRef, useState } from '../components/preact.js';
import { Button, Sheet } from '../components/index.js';
import { appStore, useStore } from '../store.js';
import { copyText, clearConsole } from '../dom.js';
import { ctx } from '../state.js';
import { listLostDrafts, removeLostDraft } from '../editor/lost-drafts.js';
import { t } from '../strings.js';

function LostDrafts() {
  const [items, setItems] = useState(listLostDrafts);
  if (!items.length) return null;
  const remove = id => { removeLostDraft(id); setItems(listLostDrafts()); };
  return html`<section class="v-stack" data-testid="lost-drafts">
    <h3>${t('lost.title')}</h3>
    <ul class="v-plain-list v-stack">
      ${[...items].reverse().map(d => {
        const row = t('lost.row', { row: d.gid ? '#' + d.gid : '-' });
        return html`<li key=${d.id} class="v-card v-stack" data-testid="lost-draft">
          <div class="v-muted">${row} · ${new Date(d.ts).toLocaleString('id-ID')}${ctx.proj && d.pid !== ctx.proj.id ? ' · ' + t('lost.otherProject') : ''}</div>
          <div class="v-lost-text">${d.text}</div>
          <div class="v-row">
            <${Button} aria-label=${t('lost.copy') + ' ' + row} onClick=${() => copyText(d.text, t('lost.copied'))} data-testid="lost-copy">${t('lost.copy')}</${Button}>
            <${Button} variant="danger" aria-label=${t('lost.delete') + ' ' + row} onClick=${() => remove(d.id)} data-testid="lost-delete">${t('lost.delete')}</${Button}>
          </div>
        </li>`;
      })}
    </ul>
  </section>`;
}

function LogBody() {
  const log = useStore(s => s.log);
  const status = useStore(s => s.status);
  const ref = useRef(null);
  useLayoutEffect(() => { if (ref.current) ref.current.scrollTop = ref.current.scrollHeight; }, [log]);
  return html`<div class="v-stack">
    <${LostDrafts} />
    ${status.text ? html`<p class="v-muted" data-testid="log-status">${status.text}</p>` : null}
    ${log
      ? html`<pre ref=${ref} class="v-log" data-testid="log-body" tabindex="0">${log}</pre>`
      : html`<p class="v-muted" data-testid="log-body">${t('log.empty')}</p>`}
  </div>`;
}

export function LogSheet({ open, onClose }) {
  return html`<${Sheet} open=${open} onClose=${onClose} title=${t('log.title')} data-testid="log-sheet"
    actions=${html`
      <${Button} variant="ghost" onClick=${() => clearConsole()} data-testid="log-clear">${t('log.clear')}</${Button}>
      <${Button} onClick=${() => copyText(appStore.get().log, t('log.copied'))}
        data-testid="log-copy">${t('log.copy')}</${Button}>`}>
    <${LogBody} />
  </${Sheet}>`;
}
