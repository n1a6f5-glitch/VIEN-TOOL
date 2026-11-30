// ui/batch.js – Streamlined AI Batch Export/Apply + Glossary JP=TL manager.
import * as P from '../core/project.js';
import { loadGls, sortGls } from '../core/util.js';
import { fetchVndb } from '../core/vndb.js';
import { h, toast, toastError, copyText, withBusy, logOut, lsSet } from './dom.js';
import { ctx, S, buildScopeSelect, resolveScopeFids, markQcDirty, render, renderNav } from './state.js';

export async function renderBatch(v) {
  const files = await P.listFiles(ctx.store, ctx.proj.id);
  const p = ctx.proj;
  if (!files.length) {
    v.append(
      h('p', { class: 'section-desc' }, 'No scripts loaded yet. Load your scripts in Extract Script first.'),
      h('button', { class: 'btn primary', onclick: () => { S.tool = 'extract'; render(); } }, 'Go to Extract Script')
    );
    return;
  }

  let curBatch = null;
  let undoAvail = await P.hasUndo(ctx.store, p.id);

  const scopeSel = buildScopeSelect(files, () => { S.batchFrom = null; render(); });
  const fids = resolveScopeFids(files);
  const firstEntry = await P.getFirstEntryInScope(ctx.store, p.id, { fids, status: S.batchStatus || undefined });
  if (S.batchFrom == null) S.batchFrom = firstEntry ? firstEntry.gid : 1;

  const statusSel = h('select', {
    class: 'inp',
    onchange: async () => {
      S.batchStatus = statusSel.value;
      const fe = await P.getFirstEntryInScope(ctx.store, p.id, { fids, status: S.batchStatus || undefined });
      S.batchFrom = fe ? fe.gid : 1;
      fromInp.value = S.batchFrom;
    }
  },
    h('option', { value: 'todo', selected: S.batchStatus === 'todo' }, 'Untranslated only'),
    h('option', { value: '', selected: S.batchStatus === '' }, 'All lines')
  );

  const fromInp = h('input', { type: 'number', class: 'inp', style: 'width:90px', min: 1, value: S.batchFrom });
  const sizeInp = h('input', {
    type: 'number',
    class: 'inp',
    style: 'width:84px',
    min: 10,
    max: 2000,
    value: p.settings.batchSize || 300,
    onchange: async () => { p.settings.batchSize = Math.max(10, parseInt(sizeInp.value, 10) || 300); await ctx.store.put('projects', p); }
  });

  const taglessChk = h('input', {
    type: 'checkbox',
    checked: S.tagless,
    onchange: () => { S.tagless = taglessChk.checked; lsSet('vien.tagless', S.tagless ? '1' : '0'); }
  });

  const outBox = h('textarea', { class: 'inp', rows: 8, readOnly: true, placeholder: 'Click Generate & Copy to build an AI prompt + numbered script batch...' });
  const inBox = h('textarea', { class: 'inp', rows: 7, placeholder: 'Paste AI translation output here (000001. ... Markdown code blocks & headers are stripped automatically)...' });

  async function buildAndCopy(fromGid) {
    const b = await P.exportBatch(ctx.store, p.id, {
      fids,
      status: S.batchStatus || undefined,
      from: fromGid,
      count: parseInt(sizeInp.value, 10) || 300,
      tagless: S.tagless,
      promptLang: S.lang === 'en' ? 'en' : 'id'
    });
    curBatch = b;
    if (!b.count) {
      outBox.value = '';
      toast('No matching lines in this range');
      return;
    }
    outBox.value = b.text;
    await copyText(b.text, `Copied ${b.count} lines (#${b.firstId}–#${b.lastId})`);
    logOut(`Generated AI batch: ${b.count} lines (#${b.firstId}–#${b.lastId}).`);
  }

  const genBtn = h('button', { class: 'btn primary', onclick: () => buildAndCopy(parseInt(fromInp.value, 10) || 1) }, 'Generate & Copy');
  const nextBtn = h('button', {
    class: 'btn',
    onclick: async () => {
      const nextFrom = curBatch && curBatch.nextFrom ? curBatch.nextFrom : ((parseInt(fromInp.value, 10) || 1) + (parseInt(sizeInp.value, 10) || 300));
      fromInp.value = nextFrom;
      S.batchFrom = nextFrom;
      await buildAndCopy(nextFrom);
    }
  }, 'Next Batch >>');

  const undoBtn = h('button', {
    class: 'btn',
    disabled: !undoAvail,
    onclick: () => withBusy(undoBtn, 'Undoing...', async () => {
      const n = await P.undoApply(ctx.store, p.id);
      markQcDirty();
      ctx.proj = await P.ensureMigrated(ctx.store, p.id);
      undoAvail = await P.hasUndo(ctx.store, p.id);
      undoBtn.disabled = !undoAvail;
      logOut(`Undid last apply (${n} lines restored).`);
      toast(`Restored ${n} lines`);
      await renderNav();
    })
  }, 'Undo Last Apply');

  const applyBtn = h('button', {
    class: 'btn primary',
    onclick: () => withBusy(applyBtn, 'Applying...', async () => {
      const txt = inBox.value.trim();
      if (!txt) return toast('Paste translated lines first');
      const r = await P.applyBatch(ctx.store, p.id, txt);
      markQcDirty();
      ctx.proj = await P.ensureMigrated(ctx.store, p.id);
      undoAvail = await P.hasUndo(ctx.store, p.id);
      undoBtn.disabled = !undoAvail;
      if (r.applied) inBox.value = '';
      const msg = `Applied ${r.applied} lines` + (r.missing.length ? `, ${r.missing.length} missing` : '') + (r.unreadable.length ? `, ${r.unreadable.length} unreadable` : '') + (r.tagMismatch.length ? `, ${r.tagMismatch.length} tag warnings` : '');
      logOut(msg + '.');
      toast(msg);
      await renderNav();
    })
  }, 'Apply Translations');

  // Glossary section
  const glsEntries = Object.entries(p.glossary || {});
  const glsBox = h('textarea', {
    class: 'inp',
    rows: 6,
    placeholder: 'JP=TL (one per line), e.g.\n宗冬=Munefuyu\n美玖=Miku',
    value: glsEntries.map(([k, val]) => `${k}=${val}`).join('\n')
  });
  const vndbInp = h('input', { class: 'inp', style: 'width:150px', placeholder: 'VNDB ID (e.g. v17)' });

  const vndbBtn = h('button', {
    class: 'btn sm',
    onclick: () => withBusy(vndbBtn, 'Fetching...', async () => {
      try {
        const chars = await fetchVndb(vndbInp.value);
        const draft = chars.filter(c => c.original && c.name).map(c => `${c.original}=${c.name}`).join('\n');
        glsBox.value = (glsBox.value.trim() ? glsBox.value.trim() + '\n' : '') + draft;
        logOut(`Fetched ${chars.length} characters from VNDB.`);
        toast(`Added ${chars.length} characters to draft`);
      } catch (err) { toastError('VNDB fetch failed', err); }
    })
  }, 'Fetch VNDB');

  const saveGlsBtn = h('button', {
    class: 'btn sm primary',
    onclick: () => withBusy(saveGlsBtn, 'Saving...', async () => {
      const parsed = loadGls(glsBox.value);
      p.glossary = Object.fromEntries(sortGls(parsed));
      await ctx.store.put('projects', p);
      const count = await P.reapplyGlossary(ctx.store, p.id);
      markQcDirty();
      logOut(`Saved glossary (${Object.keys(p.glossary).length} rules) and applied to ${count} untranslated lines.`);
      toast(`Saved ${Object.keys(p.glossary).length} glossary rules`);
      await renderNav();
    })
  }, 'Save & Re-apply to Untranslated');

  v.append(
    h('div', { class: 'form-stack' },
      h('div', { class: 'panel' },
        h('div', { class: 'panel-head' }, h('span', {}, '1. Export AI Batch'), h('span', { class: 'dim' }, `Prompt: ${S.lang === 'en' ? 'English' : 'Indonesian'}`)),
        h('div', { class: 'panel-body', style: 'display:flex;flex-direction:column;gap:10px' },
          h('div', { class: 'check-row' },
            scopeSel,
            statusSel,
            h('label', { class: 'chk' }, 'From #ID:', fromInp),
            h('label', { class: 'chk' }, 'Batch Size:', sizeInp),
            h('label', { class: 'chk' }, taglessChk, 'Strip edge <T#> tags')
          ),
          h('div', { class: 'btn-row' }, genBtn, nextBtn),
          outBox
        )
      ),
      h('div', { class: 'panel' },
        h('div', { class: 'panel-head' }, h('span', {}, '2. Apply AI Output'), undoBtn),
        h('div', { class: 'panel-body', style: 'display:flex;flex-direction:column;gap:10px' },
          inBox,
          h('div', { class: 'btn-row' }, applyBtn)
        )
      ),
      h('div', { class: 'panel' },
        h('div', { class: 'panel-head' },
          h('span', {}, `3. Glossary (${glsEntries.length} rules)`),
          h('div', { class: 'btn-row' }, vndbInp, vndbBtn, saveGlsBtn)
        ),
        h('div', { class: 'panel-body' }, glsBox)
      )
    )
  );
}
