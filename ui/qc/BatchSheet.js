// ui/qc/BatchSheet.js — exports checked lines for an AI and applies its answer.
// Props: open, onClose, pid, issues (current QC rows, or null while there is no result).
import { html, useState } from '../components/preact.js';
import { Button, Input, Select, Sheet, Textarea } from '../components/index.js';
import * as P from '../../core/project.js';
import { ISSUE_LABEL } from '../../core/qc.js';
import { copyText, logOut, toast, withBusy } from '../dom.js';
import { ctx, markDataChanged, refreshStats, S } from '../state.js';
import { t } from '../strings.js';

const MODES = ['issues', 'polish', 'draft', 'done'];
const FILTERS = ['all', 'crit', 'tag', 'jepang', 'gls'];
const TAG_TYPES = ['tag', 'tag_malformed', 'br'];

// The same meaning as issueFilter of exportQcBatch, which has no range for issues.
const matches = (row, f) => f === 'all' || (f === 'crit' ? row.critical : row.issues.some(i => (f === 'tag' ? TAG_TYPES.includes(i.type) : i.type === f)));

export function BatchSheet({ open, onClose, pid, issues }) {
  const [mode, setMode] = useState('issues');
  const [filter, setFilter] = useState('all');
  const [from, setFrom] = useState('1');
  const [count, setCount] = useState('100');
  const [text, setText] = useState('');
  const [reply, setReply] = useState('');

  const build = () => withBusy(t('qc.batchBusy'), async () => {
    const start = parseInt(from, 10) || 1, n = Math.max(1, parseInt(count, 10) || 100);
    const qcItems = mode === 'issues' ? issues.filter(r => r.entry.gid >= start && matches(r, filter)).slice(0, n) : null;
    const b = await P.exportQcBatch(ctx.store, pid, {
      fid: S.fid, folder: S.folder, from: start, count: n, targetMode: mode, issueFilter: filter, promptLang: S.lang, qcItems
    });
    setText(b.count ? b.text : '');
    if (!b.count) { toast(t('qc.batchNone')); return; }
    await copyText(b.text, t('qc.batchCopied', { n: b.count, first: b.firstGid, last: b.lastGid }));
  });

  const apply = () => withBusy(t('qc.applyBusy'), async () => {
    const r = await P.applyBatch(ctx.store, pid, reply.trim());
    markDataChanged();
    await refreshStats();
    if (r.applied) setReply('');
    const msg = t('qc.applied', { n: r.applied, fixed: r.fixed, flags: r.flagged, bad: r.unreadable.length + r.unknown.length });
    logOut(msg);
    toast(msg);
  });

  return html`<${Sheet} open=${open} onClose=${onClose} title=${t('qc.batch')} data-testid="qc-batch">
    <div class="v-stack">
      <${Select} id="qc-batch-mode" label=${t('qc.batchMode')} value=${mode} onChange=${e => setMode(e.target.value)} data-testid="qc-batch-mode"
        options=${MODES.map(m => ({ value: m, label: t('qc.mode.' + m) }))} />
      ${mode === 'issues' ? html`<${Select} id="qc-batch-filter" label=${t('qc.batchFilter')} value=${filter} onChange=${e => setFilter(e.target.value)}
        data-testid="qc-batch-filter" options=${FILTERS.map(f => ({ value: f, label: f === 'all' || f === 'crit' || f === 'tag' ? t('qc.filter.' + f) : ISSUE_LABEL[f] }))} />` : null}
      <div class="v-row">
        <${Input} id="qc-batch-from" label=${t('qc.batchFrom')} type="number" min="1" value=${from} onInput=${e => setFrom(e.target.value)} data-testid="qc-batch-from" />
        <${Input} id="qc-batch-count" label=${t('qc.batchCount')} type="number" min="1" value=${count} onInput=${e => setCount(e.target.value)} data-testid="qc-batch-count" />
      </div>
      <${Button} variant="primary" onClick=${build} disabled=${mode === 'issues' && !issues} data-testid="qc-batch-build">${t('qc.batchBuild')}</${Button}>
      <${Textarea} id="qc-batch-text" label=${t('qc.batchText')} rows="6" script readOnly value=${text} data-testid="qc-batch-text" />
      <${Button} disabled=${!text} onClick=${() => copyText(text)} data-testid="qc-batch-copy">${t('qc.batchCopy')}</${Button}>
      <${Textarea} id="qc-batch-reply" label=${t('qc.batchReply')} rows="6" script value=${reply} onInput=${e => setReply(e.target.value)} data-testid="qc-batch-reply" />
      <${Button} variant="primary" disabled=${!reply.trim()} onClick=${apply} data-testid="qc-batch-apply">${t('qc.batchApply')}</${Button}>
    </div>
  </${Sheet}>`;
}
