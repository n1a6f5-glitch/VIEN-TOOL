// ui/kamus/glossary-data.js — reading and changing the project's glossary.
//   readGlossary(pid)         a copy of the stored { JP: TL }
//   changeGlossary(pid, fn)   fn(copy) changes the copy in place; resolves when it is stored
import * as P from '../../core/project.js';
import { queueWrite } from '../editor/autosave.js';
import { ctx, markQcDirty } from '../state.js';

export const readGlossary = async pid => ({ ...(await P.ensureMigrated(ctx.store, pid)).glossary });

export function changeGlossary(pid, fn) {
  return queueWrite(async () => {
    const glossary = await readGlossary(pid);
    fn(glossary);
    await P.setGlossary(ctx.store, pid, glossary);
    markQcDirty();
  });
}
