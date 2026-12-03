// Waits until an async function run in the page returns a truthy value. page.waitForFunction cannot do this: it takes
// the returned promise itself as truthy and stops waiting at once.
export async function waitAsync(page, fn, arg, { timeout = 10000 } = {}) {
  const end = Date.now() + timeout;
  while (!await page.evaluate(fn, arg)) {
    if (Date.now() > end) throw new Error('waitAsync timed out: ' + String(fn).replace(/\s+/g, ' ').slice(0, 160));
    await page.waitForTimeout(50);
  }
}
