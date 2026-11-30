// ui/editor.js – Clean line editor with Choices / Status filters, Find & Replace, VN Box Preview, and QC Scanner.
import * as P from '../core/project.js';
import { h, toast, copyText, withBusy, logOut, lsSet } from './dom.js';
import { ctx, S, buildScopeSelect, resolveScopeFids, markQcDirty, render, renderNav } from './state.js';
import { openFindReplaceModal } from './modal.js';

const PAGE = 40;

function renderSrcTokens(src) {
  const out = [];
  let last = 0;
  const re = /<T\d+>|<BR>/g;
  let m;
  while ((m = re.exec(src))) {
    if (m.index > last) out.push(src.slice(last, m.index));
    out.push(h('span', { class: 'tag', title: 'Tag marker' }, m[0]));
    last = m.index + m[0].length;
  }
  if (last < src.length) out.push(src.slice(last));
  return out;
}

export async function renderEditor(v) {
  const files = await P.listFiles(ctx.store, ctx.proj.id);
  const p = ctx.proj;
  if (!files.length) {
    v.append(
      h('p', { class: 'section-desc' }, 'No scripts loaded yet. Load your scripts in Extract Script first.'),
      h('button', { class: 'btn primary', onclick: () => { S.tool = 'extract'; render(); } }, 'Go to Extract Script')
    );
    return;
  }

  const scopeSel = buildScopeSelect(files, () => { S.page = 1; render(); });
  const fids = resolveScopeFids(files);
  const qInp = h('input', {
    class: 'inp grow',
    placeholder: 'Search JP, translation, speaker, or #ID...',
    value: S.q,
    onkeydown: e => { if (e.key === 'Enter') { S.q = qInp.value; S.page = 1; loadPage(); } }
  });

  const vnPlate = h('span', { class: 'vn-plate' }, 'Speaker');
  const vnText = h('div', { class: 'vn-text' }, '');
  const vnWrap = h('div', { class: 'vn-box', hidden: !S.showVnPreview }, vnPlate, vnText);

  const prevChk = h('input', {
    type: 'checkbox',
    checked: S.showVnPreview,
    onchange: () => {
      S.showVnPreview = prevChk.checked;
      lsSet('vien.preview', S.showVnPreview ? '1' : '0');
      vnWrap.hidden = !S.showVnPreview;
    }
  });

  const qcBtn = h('button', {
    class: 'btn sm',
    onclick: () => withBusy(qcBtn, 'Scanning...', async () => {
      const issues = await P.qcRun(ctx.store, p.id, { fids });
      ctx.qcCache = { rev: ctx.qcRev, issues };
      const byType = {};
      for (const it of issues) byType[it.type] = (byType[it.type] || 0) + 1;
      const summary = Object.entries(byType).map(([k, n]) => `${k}:${n}`).join(', ') || '0 issues';
      logOut(`QC scan complete: ${issues.length} issues (${summary}).`);
      toast(`QC: ${issues.length} issues found`);
      paintQcBar();
    })
  }, 'Run QC Scan');

  const fixTagsBtn = h('button', {
    class: 'btn sm',
    onclick: () => withBusy(fixTagsBtn, 'Fixing...', async () => {
      const n = await P.fixAllTags(ctx.store, p.id);
      markQcDirty();
      logOut(`Auto-fixed <T#> tags on ${n} entries.`);
      toast(`Fixed tags on ${n} lines`);
      await loadPage();
    })
  }, 'Fix All Tags');

  const qcBar = h('div', { class: 'dim', style: 'margin:8px 0' });
  function paintQcBar() {
    if (!ctx.qcCache || ctx.qcCache.rev !== ctx.qcRev) {
      qcBar.textContent = '';
      return;
    }
    const iss = ctx.qcCache.issues;
    qcBar.textContent = iss.length
      ? `QC: ${iss.length} issues — ` + iss.slice(0, 5).map(x => `#${x.gid} (${x.type})`).join(', ') + (iss.length > 5 ? ' ...' : '')
      : 'QC: All clean (0 issues).';
  }
  paintQcBar();

  const statusChips = h('div', { class: 'chip-bar' },
    ...[
      ['', 'All'],
      ['todo', 'Untranslated'],
      ['draft', 'Draft'],
      ['done', 'Done'],
      ['flag', 'Flagged']
    ].map(([k, lbl]) => h('button', {
      class: 'chip' + (S.status === k ? ' on' : ''),
      onclick: () => { S.status = k; S.page = 1; render(); }
    }, lbl)),
    h('button', {
      class: 'chip' + (S.onlyChoices ? ' on' : ''),
      onclick: () => { S.onlyChoices = !S.onlyChoices; S.page = 1; render(); }
    }, 'Choices'),
    h('button', { class: 'btn sm', style: 'margin-left:auto', onclick: () => openFindReplaceModal(files) }, 'Find & Replace'),
    qcBtn,
    fixTagsBtn,
    h('label', { class: 'chk' }, prevChk, 'VN Preview')
  );

  const listBox = h('div');
  const pager = h('div', { class: 'btn-row', style: 'margin-top:10px;justify-content:space-between' });

  async function loadPage() {
    const res = await P.listEntriesPage(ctx.store, p.id, {
      fid: fids && fids.length === 1 ? fids[0] : undefined,
      fids: fids && fids.length > 1 ? fids : undefined,
      status: S.status || undefined,
      q: S.q || undefined,
      onlyChoices: S.onlyChoices,
      offset: (S.page - 1) * PAGE,
      limit: PAGE
    });

    const totalPages = Math.max(1, Math.ceil(res.total / PAGE));
    if (S.page > totalPages) { S.page = totalPages; return loadPage(); }

    if (!res.items.length) {
      listBox.replaceChildren(h('p', { class: 'dim' }, 'No matching lines found.'));
      pager.replaceChildren();
      return;
    }

    listBox.replaceChildren(...res.items.map(e => {
      const ta = h('textarea', {
        placeholder: 'Enter translation...',
        value: e.tgt || '',
        onfocus: () => {
          if (!S.showVnPreview) return;
          vnPlate.textContent = e.tgtName || e.name || 'Narasi';
          vnText.textContent = P.convertJpQuotes((ta.value || e.src || '').replace(/<BR>/g, '\n'), (p.settings && p.settings.quoteMode) || 'keep', e.src);
        },
        oninput: () => {
          if (S.showVnPreview) {
            vnPlate.textContent = e.tgtName || e.name || 'Narasi';
            vnText.textContent = P.convertJpQuotes((ta.value || e.src || '').replace(/<BR>/g, '\n'), (p.settings && p.settings.quoteMode) || 'keep', e.src);
          }
        },
        onchange: async () => {
          await P.setTranslation(ctx.store, e.id, { tgt: ta.value });
          markQcDirty();
          await renderNav();
        }
      });

      const spk = e.tgtName ? `${e.name} → ${e.tgtName}` : (e.name || 'Narasi');
      const card = h('div', { class: 'card ' + (e.status || '') },
        h('div', { class: 'card-head' },
          h('div', {},
            h('span', { class: 'badge' }, spk),
            ' ',
            h('span', { class: 'mono dim' }, `#${String(e.gid).padStart(6, '0')}`),
            e.kind === 'C' ? h('span', { class: 'badge ok', style: 'margin-left:6px' }, 'CHOICE') : null
          ),
          h('div', { class: 'btn-row' },
            h('button', { class: 'btn sm', onclick: () => copyText(e.src, 'JP copied') }, 'Copy JP'),
            h('button', {
              class: 'btn sm ' + (e.status === 'done' ? '' : 'primary'),
              onclick: async () => {
                const nextSt = e.status === 'done' ? 'draft' : 'done';
                await P.setTranslation(ctx.store, e.id, { tgt: ta.value, status: nextSt });
                markQcDirty();
                await loadPage();
                await renderNav();
              }
            }, e.status === 'done' ? 'Reopen' : 'Done')
          )
        ),
        h('div', { class: 'card-src' }, ...renderSrcTokens(e.src)),
        ta
      );
      return card;
    }));

    pager.replaceChildren(
      h('span', { class: 'dim mono' }, `Showing ${(S.page - 1) * PAGE + 1}–${Math.min(S.page * PAGE, res.total)} of ${res.total}`),
      h('div', { class: 'btn-row' },
        h('button', { class: 'btn sm', disabled: S.page <= 1, onclick: () => { S.page--; loadPage(); } }, 'Prev'),
        h('span', { class: 'mono dim' }, `${S.page}/${totalPages}`),
        h('button', { class: 'btn sm', disabled: S.page >= totalPages, onclick: () => { S.page++; loadPage(); } }, 'Next')
      )
    );
  }

  v.append(
    h('div', { class: 'input-row', style: 'margin-bottom:10px;max-width:980px' },
      scopeSel,
      qInp,
      h('button', { class: 'btn', onclick: () => { S.q = qInp.value; S.page = 1; loadPage(); } }, 'Search'),
      S.q ? h('button', { class: 'btn', onclick: () => { S.q = ''; qInp.value = ''; S.page = 1; render(); } }, 'Clear') : null
    ),
    statusChips,
    qcBar,
    vnWrap,
    listBox,
    pager
  );

  await loadPage();
}
