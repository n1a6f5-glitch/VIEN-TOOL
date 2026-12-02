// ui/shell/log-sheet.js — LogSheet: the old footer log, now a side sheet with the same text.
// Props: open, onClose. The body subscribes to appStore.log only while mounted, and Sheet mounts its
// children only while open, so a closed Log costs no re-render per log line.
import { html, useLayoutEffect, useRef } from '../components/preact.js';
import { Button, Sheet } from '../components/index.js';
import { appStore, useStore } from '../store.js';
import { copyText, clearConsole } from '../dom.js';
import { t } from '../strings.js';

function LogBody() {
  const log = useStore(s => s.log);
  const status = useStore(s => s.status);
  const ref = useRef(null);
  useLayoutEffect(() => { if (ref.current) ref.current.scrollTop = ref.current.scrollHeight; }, [log]);
  return html`<div class="v-stack">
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
