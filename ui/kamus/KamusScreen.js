// ui/kamus/KamusScreen.js — the dictionary screen: glossary, speaker names, VNDB. No props.
import { html, useState } from '../components/preact.js';
import { TabPanel, Tabs } from '../components/index.js';
import { ctx } from '../state.js';
import { useStore } from '../store.js';
import { t } from '../strings.js';
import { Speakers } from './Speakers.js';
import { Terms } from './Terms.js';
import { Vndb } from './Vndb.js';

const TABS = { terms: Terms, speakers: Speakers, vndb: Vndb };

export function KamusScreen() {
  const project = useStore(s => s.project);
  const [tab, setTab] = useState('terms');
  const pid = project ? project.id : ctx.proj && ctx.proj.id;
  if (!pid) return null;
  const Panel = TABS[tab];
  return html`<div class="v-page v-stack" data-testid="kamus">
    <h1>${t('kamus.title')}</h1>
    <${Tabs} idPrefix="kamus" label=${t('kamus.title')} value=${tab} onChange=${setTab} tabs=${Object.keys(TABS).map(id => ({ id, label: t('kamus.tab.' + id) }))} />
    <${TabPanel} idPrefix="kamus" value=${tab}><${Panel} key=${pid + tab} pid=${pid} /></${TabPanel}>
  </div>`;
}
