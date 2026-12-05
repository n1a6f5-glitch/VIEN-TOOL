// ui/shell/settings.js — Settings (#/pengaturan). Every change is saved at once and announced with
// "Tersimpan" (data-testid="settings-saved").
// Props: onOpenProjects () => void — opens the project sheet ("Ganti proyek").
// Sections: Proyek (name, switch, new, delete, backup, restore), Penerjemahan (target language, quote
// mode, batch size), Wrap (width, separator incl. every mode resolveWrapSep knows), Impor (.txt hint,
// AST language, SCN slot, tagless, supported formats), Tampilan (theme, density, script size),
// Penyimpanan (usage and persist), Tentang (version).
// Project values are saved to ctx.proj.settings; Impor's AST/SCN/tagless stay global as before.
import { html, useEffect, useRef, useState } from '../components/preact.js';
import { Button, Dialog, Input, Select } from '../components/index.js';
import * as P from '../../core/project.js';
import { VERSION } from '../../core/version.js';
import { lsSet, logOut, toast } from '../dom.js';
import { ctx, S, render, saveProjectSettings } from '../state.js';
import { useStore } from '../store.js';
import { langOf, txtHintOf } from '../prefs.js';
import { openFormatsModal } from '../modal.js';
import { createWorkspace, renameWorkspace, backupWorkspace, restoreWorkspace, deleteWorkspace } from '../workspace-actions.js';
import { setDisplayPref, SCRIPT_SIZES } from './display.js';
import { t } from '../strings.js';

const opts = (pairs) => pairs.map(([value, label]) => ({ value, label }));
const WRAP_SEPS = ['auto', 'lf', 'crlf', 'lit-n', '[r]', '[n]', '<br>', 'rt2', 'custom'];

function Section({ id, title, children }) {
  return html`<section class="v-card v-stack" aria-labelledby=${'set-' + id} data-testid=${'settings-' + id + '-section'}>
    <h2 id=${'set-' + id}>${title}</h2>
    ${children}
  </section>`;
}

// Input saved on change. Saving any setting draws the whole screen again, which would put the stored value back over
// text still being typed, so that text is kept here until its own save is done.
function SavedInput({ value, onChange, ...rest }) {
  const [text, setText] = useState(null);
  const commit = async e => {
    const typed = e.currentTarget.value;
    await onChange(e);
    setText(cur => (cur === typed ? null : cur));
  };
  return html`<${Input} value=${text ?? value} onInput=${e => setText(e.currentTarget.value)} onChange=${commit} ...${rest} />`;
}

function useSaved() {
  const [n, setN] = useState(0);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  const mark = () => {
    setN(x => x + 1);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setN(0), 2500);
  };
  return [n > 0, mark];
}

function StorageInfo() {
  const st = globalThis.navigator && navigator.storage;
  const [info, setInfo] = useState(null);
  const refresh = async () => {
    try {
      const est = await st.estimate();
      const persisted = typeof st.persisted === 'function' ? await st.persisted() : false;
      setInfo({ usage: est.usage || 0, quota: est.quota || 0, persisted });
    } catch {
      setInfo({ unknown: true });
    }
  };
  useEffect(() => { if (st && typeof st.estimate === 'function') refresh(); }, []);
  if (!st || typeof st.estimate !== 'function') return html`<p class="v-muted">${t('settings.storage.unsupported')}</p>`;
  if (!info) return html`<p class="v-muted">${t('settings.storage.loading')}</p>`;
  if (info.unknown) return html`<p class="v-muted" data-testid="settings-storage">${t('settings.storage.unknown')}</p>`;
  const mb = n => (n / (1024 * 1024)).toFixed(1);
  const persist = async () => {
    let ok = false;
    try { ok = typeof st.persist === 'function' && await st.persist(); } catch { /* treated as refused */ }
    toast(ok ? 'Penyimpanan persisten aktif' : 'Browser menolak permintaan persist');
    await refresh();
  };
  return html`<div class="v-row" data-testid="settings-storage">
    <span class="v-grow">${t('settings.storage.usage', { used: mb(info.usage), quota: mb(info.quota) })}
      · ${info.persisted ? t('settings.storage.persisted') : t('settings.storage.notPersisted')}</span>
    ${info.persisted ? null : html`<${Button} onClick=${persist} data-testid="settings-persist">${t('settings.storage.persist')}</${Button}>`}
  </div>`;
}

function Check({ id, label, checked, onChange, ...rest }) {
  return html`<label class="v-check" for=${id}>
    <input type="checkbox" id=${id} checked=${checked} onChange=${onChange} ...${rest} />
    <span>${label}</span>
  </label>`;
}

export function Settings({ onOpenProjects }) {
  const project = useStore(s => s.project);
  const theme = useStore(s => s.theme);
  const density = useStore(s => s.density);
  const scriptSize = useStore(s => s.scriptSize);
  const [saved, markSaved] = useSaved();
  const [count, setCount] = useState(0);
  const [confirmDel, setConfirmDel] = useState(false);
  const [, bump] = useState(0);
  const [globals, setGlobals] = useState({ astLang: S.astLang, scnLang: S.scnLang, tagless: S.tagless });
  const [newName, setNewName] = useState('');
  const restoreInp = useRef(null);

  useEffect(() => {
    let live = true;
    P.listProjects(ctx.store).then(l => { if (live) setCount(l.length); });
    return () => { live = false; };
  }, [project && project.id]);

  const p = ctx.proj;
  if (!p) return html`<div class="v-page" aria-busy="true"></div>`;
  const s = p.settings || {};

  const save = async patch => {
    await saveProjectSettings(patch);
    bump(x => x + 1);
    markSaved();
  };
  const val = e => e.currentTarget.value;

  const onName = async e => {
    if (await renameWorkspace(val(e))) markSaved();
  };
  const onLang = async e => {
    const v = val(e) === 'en' ? 'en' : 'id';
    await save({ promptLang: v, qcPromptLang: v });
    logOut(`Bahasa target: ${v.toUpperCase()}`);
  };
  const onBatchSize = e => save({ batchSize: Math.max(10, parseInt(val(e), 10) || 300) });
  const onWrapWidth = e => save({ wrapWidth: Math.max(0, parseInt(val(e), 10) || 0) });
  const onTxtHint = async e => {
    await save({ txtHint: val(e) });
    logOut(`Format .txt: ${txtHintOf(ctx.proj.settings)}`);
  };
  const setGlobal = (key, lsKey, value, stored) => {
    S[key] = value;
    lsSet(lsKey, stored);
    setGlobals(g => ({ ...g, [key]: value }));
    markSaved();
  };
  const display = (key, value) => { setDisplayPref(key, value); markSaved(); };

  const onNew = async () => {
    await createWorkspace(newName);
    setNewName('');
    await render();
    markSaved();
  };
  const onRestore = async e => {
    const f = e.currentTarget.files[0];
    e.currentTarget.value = '';
    if (f) await restoreWorkspace(f);
  };
  const onDelete = async () => {
    setConfirmDel(false);
    await deleteWorkspace(p.id);
  };

  return html`<div class="v-page v-stack">
    <div class="v-row">
      <h1 class="v-grow">${t('settings.title')}</h1>
      <span class="v-saved" role="status" data-testid="settings-saved">${saved ? t('settings.saved') : ''}</span>
    </div>

    <${Section} id="project" title=${t('settings.project')}>
      <${SavedInput} id="set-name" label=${t('settings.name')} value=${p.name} onChange=${onName} data-testid="settings-name" />
      <div class="v-row">
        <${Button} icon="folder" onClick=${onOpenProjects} data-testid="settings-switch">${t('settings.switch')}</${Button}>
        <${Button} icon="export" onClick=${() => backupWorkspace(p.id)} data-testid="settings-backup">${t('settings.backup')}</${Button}>
        <${Button} icon="import" onClick=${() => restoreInp.current && restoreInp.current.click()} data-testid="settings-restore">${t('settings.restore')}</${Button}>
        <input ref=${restoreInp} type="file" hidden accept=".zip,.vien,.json,.gz,.kopipe" onChange=${onRestore} data-testid="settings-restore-input" />
      </div>
      <div class="v-row v-row-end">
        <div class="v-grow">
          <${Input} id="set-new" label=${t('settings.newName')} value=${newName} onInput=${e => setNewName(val(e))} placeholder=${t('settings.newPlaceholder')} data-testid="settings-new-name" />
        </div>
        <${Button} icon="plus" onClick=${onNew} data-testid="settings-new">${t('settings.new')}</${Button}>
      </div>
      <div class="v-row">
        <${Button} variant="danger" disabled=${count < 2} onClick=${() => setConfirmDel(true)} data-testid="settings-delete">${t('settings.delete')}</${Button}>
        ${count < 2 ? html`<span class="v-muted">${t('settings.deleteOnly')}</span>` : null}
      </div>
    </${Section}>

    <${Section} id="translate" title=${t('settings.translate')}>
      <${Select} id="set-lang" label=${t('settings.lang')} value=${langOf(s)} onChange=${onLang} data-testid="settings-lang"
        options=${opts([['id', t('settings.lang.id')], ['en', t('settings.lang.en')]])} />
      <${Select} id="set-quote" label=${t('settings.quote')} value=${s.quoteMode || 'keep'} onChange=${e => save({ quoteMode: val(e) })}
        data-testid="settings-quote"
        options=${opts([['keep', t('settings.quote.keep')], ['ascii', t('settings.quote.ascii')], ['curly', t('settings.quote.curly')]])} />
      <${SavedInput} id="set-batch" type="number" min="10" label=${t('settings.batchSize')} value=${s.batchSize || 300}
        onChange=${onBatchSize} data-testid="settings-batch-size" />
    </${Section}>

    <${Section} id="wrap" title=${t('settings.wrap')}>
      <${SavedInput} id="set-wrap" type="number" min="0" label=${t('settings.wrapWidth')} hint=${t('settings.wrapWidthHint')}
        value=${s.wrapWidth || 0} onChange=${onWrapWidth} data-testid="settings-wrap-width" />
      <${Select} id="set-wrapsep" label=${t('settings.wrapSep')} value=${s.wrapSep || 'auto'} onChange=${e => save({ wrapSep: val(e) })}
        data-testid="settings-wrap-sep" options=${WRAP_SEPS.map(v => ({ value: v, label: t('settings.wrapSep.' + v) }))} />
      ${(s.wrapSep || 'auto') === 'custom' ? html`<${SavedInput} id="set-wrapsep-custom" label=${t('settings.wrapSepCustom')}
        hint=${t('settings.wrapSepCustomHint')} value=${s.wrapSepCustom || ''} onChange=${e => save({ wrapSepCustom: val(e) })}
        data-testid="settings-wrap-sep-custom" />` : null}
    </${Section}>

    <${Section} id="import" title=${t('settings.import')}>
      <${Select} id="set-txt" label=${t('settings.txtHint')} value=${txtHintOf(s)} onChange=${onTxtHint} data-testid="settings-engine"
        options=${opts([['auto', t('settings.txtHint.auto')], ['kirikiri', 'Kirikiri'], ['artemis', 'Artemis']])} />
      <${Select} id="set-ast" label=${t('settings.astLang')} value=${globals.astLang} data-testid="settings-ast-lang"
        onChange=${e => setGlobal('astLang', 'vien.astLang', val(e), val(e))}
        options=${opts([['ja', t('settings.astLang.ja')], ['en', t('settings.astLang.en')], ['id', t('settings.astLang.id')]])} />
      <${Select} id="set-scn" label=${t('settings.scnLang')} value=${String(globals.scnLang)} data-testid="settings-scn-lang"
        onChange=${e => { const n = parseInt(val(e), 10) || 0; setGlobal('scnLang', 'vien.scnLang', n, String(n)); }}
        options=${[0, 1, 2, 3].map(n => ({ value: String(n), label: t('settings.scnLang.slot', { n }) }))} />
      <${Check} id="set-tagless" label=${t('settings.tagless')} checked=${globals.tagless} data-testid="settings-tagless"
        onChange=${e => setGlobal('tagless', 'vien.tagless', e.currentTarget.checked, e.currentTarget.checked ? '1' : '0')} />
      <div class="v-row">
        <${Button} onClick=${() => openFormatsModal()} data-testid="settings-formats">${t('settings.formats')}</${Button}>
      </div>
    </${Section}>

    <${Section} id="display" title=${t('settings.display')}>
      <${Select} id="set-theme" label=${t('settings.theme')} value=${theme} onChange=${e => display('theme', val(e))} data-testid="settings-theme"
        options=${opts([['auto', t('settings.theme.auto')], ['light', t('settings.theme.light')], ['dark', t('settings.theme.dark')]])} />
      <${Select} id="set-density" label=${t('settings.density')} value=${density} onChange=${e => display('density', val(e))}
        data-testid="settings-density"
        options=${opts([['comfy', t('settings.density.comfy')], ['compact', t('settings.density.compact')]])} />
      <${Select} id="set-script" label=${t('settings.scriptSize')} value=${String(scriptSize)}
        onChange=${e => display('scriptSize', parseInt(val(e), 10))} data-testid="settings-script-size"
        options=${SCRIPT_SIZES.map(n => ({ value: String(n), label: n + ' px' }))} />
      <p class="v-script v-script-sample">${t('settings.scriptSample')}</p>
    </${Section}>

    <${Section} id="storage" title=${t('settings.storage')}>
      <${StorageInfo} />
    </${Section}>

    <${Section} id="about" title=${t('settings.about')}>
      <p data-testid="settings-version">${t('settings.version', { version: VERSION })}</p>
    </${Section}>

    <${Dialog} open=${confirmDel} onClose=${() => setConfirmDel(false)} title=${t('settings.deleteTitle')} data-testid="settings-delete-dialog"
      actions=${html`
        <${Button} variant="ghost" onClick=${() => setConfirmDel(false)}>${t('common.cancel')}</${Button}>
        <${Button} variant="danger" onClick=${onDelete} data-testid="settings-delete-confirm">${t('settings.delete')}</${Button}>`}>
      <p>${t('settings.deleteBody', { name: p.name })}</p>
    </${Dialog}>
  </div>`;
}
