// ui/shell/placeholder.js — temporary Beranda and Pengaturan screens until F2-D builds the real ones.
// Pengaturan keeps the two header selectors that index.html used to carry (.txt engine hint and target
// language) with exactly their old behaviour, plus the Formats and Workspace modals, so nothing is lost.
import { html, useState } from '../components/preact.js';
import { Button, EmptyState, Select } from '../components/index.js';
import { lsSet, logOut } from '../dom.js';
import { ctx, S, render } from '../state.js';
import { openFormatsModal, openWorkspaceModal } from '../modal.js';
import { navigate } from '../router.js';
import { t } from '../strings.js';

export function HomePlaceholder() {
  return html`<div class="v-page">
    <${EmptyState} icon="home" title=${t('home.title')} body=${t('home.body')}
      action=${html`<div class="v-row">
        <${Button} variant="primary" icon="import" onClick=${() => navigate('impor')} data-testid="home-import">${t('home.import')}</${Button}>
        <${Button} icon="editor" onClick=${() => navigate('editor')}>${t('home.editor')}</${Button}>
      </div>`} />
  </div>`;
}

const ENGINE_OPTIONS = () => [
  { value: 'auto', label: t('settings.txtHint.auto') },
  { value: 'artemis', label: 'Artemis' },
  { value: 'kirikiri', label: 'Kirikiri' },
  { value: 'vntp', label: 'VNTP' }
];

export function SettingsPlaceholder() {
  const [engine, setEngine] = useState(S.engine);
  const [lang, setLang] = useState(S.lang);

  const onEngine = e => {
    S.engine = e.currentTarget.value;
    lsSet('vien.engine', S.engine);
    logOut(`Engine: ${S.engine}`);
    setEngine(S.engine);
  };

  const onLang = async e => {
    S.lang = e.currentTarget.value === 'en' ? 'en' : 'id';
    lsSet('vien.lang', S.lang);
    setLang(S.lang);
    if (ctx.proj) {
      ctx.proj.settings.promptLang = S.lang;
      ctx.proj.settings.qcPromptLang = S.lang;
      await ctx.store.put('projects', ctx.proj);
    }
    logOut(`Target language: ${S.lang.toUpperCase()}`);
    await render();
  };

  return html`<div class="v-page v-stack">
    <h1>${t('settings.title')}</h1>
    <p class="v-muted">${t('settings.body')}</p>
    <div class="v-card v-stack">
      <${Select} label=${t('settings.txtHint')} options=${ENGINE_OPTIONS()} value=${engine} onChange=${onEngine} data-testid="settings-engine" />
      <${Select} label=${t('settings.lang')} value=${lang} onChange=${onLang} data-testid="settings-lang"
        options=${[{ value: 'id', label: t('settings.lang.id') }, { value: 'en', label: t('settings.lang.en') }]} />
      <div class="v-row">
        <${Button} onClick=${() => openFormatsModal()} data-testid="settings-formats">${t('settings.formats')}</${Button}>
        <${Button} onClick=${() => openWorkspaceModal()} data-testid="settings-workspace">${t('settings.workspace')}</${Button}>
      </div>
    </div>
  </div>`;
}
