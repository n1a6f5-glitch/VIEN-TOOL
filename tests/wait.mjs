// Waits until an async function run in the page returns a truthy value. page.waitForFunction cannot do this: it takes
// the returned promise itself as truthy and stops waiting at once.
export async function waitAsync(page, fn, arg, { timeout = 10000 } = {}) {
  const end = Date.now() + timeout;
  while (!await page.evaluate(fn, arg)) {
    if (Date.now() > end) throw new Error('waitAsync timed out: ' + String(fn).replace(/\s+/g, ' ').slice(0, 160));
    await page.waitForTimeout(50);
  }
}

// Waits until a route is drawn: its old screen filled the host, or its new screen rendered its content.
export function waitRoute(page, id, { timeout = 10000 } = {}) {
  return page.waitForFunction(r => {
    if (location.hash.split('?')[0] !== '#/' + r) return false;
    const host = document.querySelector(`.legacy-host[data-route="${r}"]`);
    if (host) return !!host.querySelector('.container') && host.querySelector('.container').childElementCount > 0;
    // Kamus tabs load their data after the screen appears; an empty panel is still loading.
    const own = { editor: '.v-editor:not([aria-busy])', cek: '.v-qc', kamus: '[data-testid="kamus"] .v-tabpanel > :not([aria-busy])' }[r];
    return !!document.querySelector('#view ' + (own || '.v-page:not([aria-busy])'));
  }, id, { timeout });
}
