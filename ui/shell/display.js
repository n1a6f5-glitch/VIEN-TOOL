// ui/shell/display.js — display preferences (theme, density, script text size): kept in localStorage
// (vien.theme, vien.density, vien.scriptSize), mirrored in appStore, applied to <html> as
// data-theme / data-density and the --v-fs-script token (ui/tokens.css).
//   applyDisplayPrefs()        read the saved values and apply them (call once before mounting the shell)
//   setDisplayPref(key, value) key 'theme' | 'density' | 'scriptSize'; saves, applies, updates appStore
import { lsGet, lsSet } from '../dom.js';
import { appStore } from '../store.js';

export const THEMES = ['auto', 'light', 'dark'];
export const DENSITIES = ['comfy', 'compact'];
export const SCRIPT_SIZES = [14, 16, 18, 20, 22];
const DEFAULT_SCRIPT_SIZE = 16;

const KEYS = { theme: 'vien.theme', density: 'vien.density', scriptSize: 'vien.scriptSize' };

function read() {
  const theme = lsGet(KEYS.theme);
  const density = lsGet(KEYS.density);
  const size = parseInt(lsGet(KEYS.scriptSize) || '', 10);
  return {
    theme: THEMES.includes(theme) ? theme : 'auto',
    density: DENSITIES.includes(density) ? density : 'comfy',
    scriptSize: SCRIPT_SIZES.includes(size) ? size : DEFAULT_SCRIPT_SIZE
  };
}

function apply({ theme, density, scriptSize }) {
  const root = document.documentElement;
  if (theme === 'auto') root.removeAttribute('data-theme'); else root.setAttribute('data-theme', theme);
  if (density === 'comfy') root.removeAttribute('data-density'); else root.setAttribute('data-density', density);
  if (scriptSize === DEFAULT_SCRIPT_SIZE) root.style.removeProperty('--v-fs-script');
  else root.style.setProperty('--v-fs-script', scriptSize + 'px');
}

export function applyDisplayPrefs() {
  const prefs = read();
  apply(prefs);
  appStore.set(prefs);
}

export function setDisplayPref(key, value) {
  if (!(key in KEYS)) return;
  lsSet(KEYS[key], String(value));
  applyDisplayPrefs();
}
