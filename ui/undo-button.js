// ui/undo-button.js — undoes the newest bulk action of the project and names it.
// Props: pid, plus any Button attribute (data-testid…).
import { html, useEffect, useState } from './components/preact.js';
import { Button } from './components/index.js';
import * as P from '../core/project.js';
import { toast, withBusy } from './dom.js';
import { ctx, markDataChanged, refreshStats } from './state.js';
import { useStore } from './store.js';
import { t } from './strings.js';

export function UndoButton({ pid, ...rest }) {
  const dataRev = useStore(s => s.dataRev);
  const [undo, setUndo] = useState(null);
  useEffect(() => {
    let live = true;
    P.canUndo(ctx.store, pid).then(u => { if (live) setUndo(u); }, () => {});
    return () => { live = false; };
  }, [pid, dataRev]);
  const run = () => withBusy(t('undo.busy'), async () => {
    const n = await P.undoApply(ctx.store, pid);
    markDataChanged();
    await refreshStats();
    toast(t('undo.done', { n }));
  });
  return html`<${Button} disabled=${!undo} onClick=${run} ...${rest}>${undo ? t('undo.label', undo) : t('undo.none')}</${Button}>`;
}
