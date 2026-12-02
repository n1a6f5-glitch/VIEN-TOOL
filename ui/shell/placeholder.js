// ui/shell/placeholder.js — temporary Pengaturan screen until F2-D builds the real one.
// Pengaturan keeps the two header selectors that index.html used to carry (.txt engine hint and target
// language) with exactly their old behaviour, plus the Formats and Workspace modals, so nothing is lost.
import { html, useState } from '../components/preact.js';
import { Button, Select } from '../components/index.js';
import { logOut } from '../dom.js';
import { ctx, render, saveProjectSettings } from '../state.js';
import { langOf, txtHintOf } from '../prefs.js';
import { openFormatsModal, openWorkspaceModal } from '../modal.js';
import { t } from '../strings.js';

const ENGINE_OPTIONS = () => [
  { value: 'auto', label: t('settings.txtHint.auto') },
  { value: 'kirikiri', label: 'Kirikiri' },
  { value: 'artemis', label: 'Artemis' }
];

export function SettingsPlaceholder() {
  const [engine, setEngine] = useState(() => txtHintOf(ctx.proj && ctx.proj.settings));
  const [lang, setLang] = useState(() => langOf(ctx.proj && ctx.proj.settings));

  const onEngine = async e => {
    const txtHint = e.currentTarget.value;
    setEngine(txtHint);
    await saveProjectSettings({ txtHint });
    logOut(`Engine: ${txtHint}`);
  };

  const onLang = async e => {
    const v = e.currentTarget.value === 'en' ? 'en' : 'id';
    setLang(v);
    await saveProjectSettings({ promptLang: v, qcPromptLang: v });
    logOut(`Target language: ${v.toUpperCase()}`);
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
