// ui/shell/legacy-host.js — LegacyHost: the place where an old screen (renderExtract, renderTranslate, …)
// draws while the shell is Preact. Props: route (id from ui/router.js with a `legacy` mapping).
// The element is handed to ui/state.js, whose render() then redraws only this container; Preact never
// renders children into it, so the old DOM code owns it fully.
import { html, useEffect, useRef } from '../components/preact.js';
import { logOut } from '../dom.js';
import { legacyFor } from '../router.js';
import { mountLegacyHost, unmountLegacyHost } from '../state.js';

export function LegacyHost({ route }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    mountLegacyHost(el, legacyFor(route)).catch(err => logOut(`[ERR] ${route}: ${err && err.message ? err.message : String(err)}`));
    return () => unmountLegacyHost(el);
  }, [route]);
  return html`<div ref=${ref} class="legacy-host" data-route=${route}></div>`;
}
