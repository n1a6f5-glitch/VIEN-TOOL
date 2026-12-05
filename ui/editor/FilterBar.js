// ui/editor/FilterBar.js — search box and status filters of the editor; the current values live in S.
// Props:
//   pid
//   onFilter(patch)  apply { q } / { status } / { onlyChoices }
//   onTyping()       the search text is changing: the search that is running is already out of date
import { html, useEffect, useRef, useState } from '../components/preact.js';
import { Chip } from '../components/index.js';
import { STATUSES } from '../components/chip.js';
import { S } from '../state.js';
import { t } from '../strings.js';
import { scopeStats, useFiles } from './FilesPanel.js';

const DELAY = 250;

export function FilterBar({ pid, onFilter, onTyping }) {
  const stats = scopeStats(useFiles(pid));
  const [text, setText] = useState(S.q);
  const timer = useRef(0);
  useEffect(() => () => clearTimeout(timer.current), []);

  const search = (value, delay) => {
    clearTimeout(timer.current);
    onTyping();
    timer.current = setTimeout(() => onFilter({ q: value }), delay);
  };
  const onInput = e => {
    setText(e.target.value);
    // While an IME composes Japanese text the value is not what the user means yet.
    if (!e.isComposing) search(e.target.value, DELAY);
  };
  const onKey = e => {
    if (e.key !== 'Enter' || e.isComposing) return;
    e.preventDefault();
    search(e.target.value, 0);
  };

  return html`<div class="v-editor-filter" role="search">
    <input type="search" class="v-input v-editor-search" data-testid="editor-search" aria-label=${t('editor.search')} placeholder=${t('editor.search')}
      value=${text} onInput=${onInput} onCompositionEnd=${e => search(e.target.value, DELAY)} onKeyDown=${onKey} autocomplete="off" spellcheck="false" />
    <div class="v-editor-chips" role="group" aria-label=${t('editor.filter')}>
      <${Chip} pressed=${!S.status} count=${stats.total} data-testid="editor-filter-all" onClick=${() => onFilter({ status: '' })}>${t('editor.filterAll')}</${Chip}>
      ${STATUSES.map(s => html`<${Chip} key=${s} icon=${s} pressed=${S.status === s} count=${stats[s]} data-testid=${'editor-filter-' + s}
        onClick=${() => onFilter({ status: S.status === s ? '' : s })}>${t('status.' + s)}</${Chip}>`)}
      <${Chip} pressed=${S.onlyChoices} data-testid="editor-filter-choices" onClick=${() => onFilter({ onlyChoices: !S.onlyChoices })}>${t('editor.onlyChoices')}</${Chip}>
    </div>
  </div>`;
}
