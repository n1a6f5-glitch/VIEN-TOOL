import globals from 'globals';

const rules = { 'no-undef': 'error', 'no-unused-vars': 'warn' };

export default [
  // vendor/ holds verbatim minified third-party files.
  { ignores: ['tests/ref/**', 'node_modules/**', 'vendor/**'] },
  {
    // core/ must stay DOM-free, so it keeps an explicit allowlist instead of the browser preset.
    files: ['core/**/*.js'],
    languageOptions: { ecmaVersion: 2022, sourceType: 'module',
      globals: { TextDecoder:'readonly', TextEncoder:'readonly', Response:'readonly', Blob:'readonly', DecompressionStream:'readonly', CompressionStream:'readonly', fetch:'readonly', console:'readonly', setTimeout:'readonly', BigInt:'readonly', Uint8Array:'readonly', DataView:'readonly', ArrayBuffer:'readonly', Set:'readonly', Map:'readonly', Math:'readonly', Object:'readonly', Array:'readonly', JSON:'readonly', Promise:'readonly', Error:'readonly', RegExp:'readonly', String:'readonly', Number:'readonly', parseInt:'readonly', Uint16Array:'readonly', Uint32Array:'readonly', crypto:'readonly', structuredClone:'readonly', indexedDB:'readonly', IDBKeyRange:'readonly', globalThis:'readonly', btoa:'readonly', atob:'readonly', Date:'readonly', self:'readonly', Worker:'readonly', URL:'readonly' } },
    rules: { 'no-undef': 'error' }
  },
  {
    files: ['ui/**/*.js', 'app.js'],
    languageOptions: { ecmaVersion: 2022, sourceType: 'module', globals: { ...globals.browser } },
    rules
  },
  {
    files: ['sw.js'],
    languageOptions: { ecmaVersion: 2022, sourceType: 'script', globals: { ...globals.serviceworker } },
    rules
  },
  {
    files: ['tests/**/*.{js,mjs}', 'scripts/**/*.{js,mjs}', 'eslint.config.mjs'],
    languageOptions: { ecmaVersion: 'latest', sourceType: 'module', globals: { ...globals.node } },
    rules
  },
  {
    // Playwright scripts: callbacks passed to page.evaluate run in the browser.
    files: ['tests/smoke.mjs', 'tests/wait.mjs', 'tests/perf.mjs', 'tests/perf-idb.mjs', 'tests/deploy.mjs', 'tests/ui-components.mjs', 'tests/shell.mjs', 'tests/home-settings.mjs', 'tests/e2e-editor.mjs', 'tests/e2e-qc.mjs', 'tests/e2e-kamus.mjs', 'tests/e2e-replace.mjs', 'tests/e2e-punctuation.mjs', 'tests/e2e-perf.mjs', 'tests/responsive.mjs', 'tests/a11y.mjs', 'scripts/shots.mjs'],
    languageOptions: { globals: { ...globals.node, ...globals.browser } }
  }
];
