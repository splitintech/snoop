// Which project each saved project was made from. Snoop never overwrites a project, so "undo" means
// going back to the file an edit started from. Every save that started from another workspace file
// appends one line to <workspace>/.snoop/history.jsonl with both files' SHA-256, so undo can prove the
// files are still the ones it recorded.
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { appendFile, copyFile, lstat, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';

export const MAX_UNDO_STEPS = 40;
const sha256 = buffer => createHash('sha256').update(buffer).digest('hex');
const hashFile = async file => sha256(await readFile(file));

export function createLineage(root) {
  const folder = path.join(root, '.snoop');
  const log = path.join(folder, 'history.jsonl');
  let pending = Promise.resolve();
  const serial = task => {
    const result = pending.then(task);
    pending = result.catch(() => {});
    return result;
  };
  const relative = file => path.relative(root, file).split(path.sep).join('/');

  async function entries() {
    const info = await lstat(log).catch(error => (error.code === 'ENOENT' ? null : Promise.reject(error)));
    if (!info) return [];
    if (!info.isFile()) throw new Error('The edit history must be a regular file');
    return (await readFile(log, 'utf8')).split('\n').filter(Boolean).flatMap(line => {
      try {
        return [JSON.parse(line)];
      } catch {
        return [];
      }
    });
  }
  // The newest record for a file whose content still matches.
  async function parentOf(name, all) {
    const file = path.join(root, name);
    const sha = await hashFile(file).catch(() => null);
    return all.findLast(entry => entry.output === name && entry.outputSha256 === sha) ?? null;
  }

  return {
    log,
    // source: absolute path of the file the document was loaded from; output: absolute path just written.
    record({ source, output, tool }) {
      return serial(async () => {
        const [sourceSha256, outputSha256] = await Promise.all([hashFile(source), hashFile(output)]);
        await mkdir(folder, { recursive: true });
        const entry = { time: new Date().toISOString(), tool, output: relative(output), outputSha256, source: relative(source), sourceSha256 };
        await appendFile(log, JSON.stringify(entry) + '\n');
        return entry;
      });
    },
    // Write the project `steps` edits before `project` to `output`, a new file.
    undo({ project, output, steps = 1 }) {
      return serial(async () => {
        if (!(Number.isInteger(steps) && steps >= 1 && steps <= MAX_UNDO_STEPS)) throw new Error(`steps must be 1-${MAX_UNDO_STEPS}`);
        const all = await entries();
        const chain = [];
        let current = project;
        for (let step = 0; step < steps; step++) {
          const entry = await parentOf(current, all);
          if (!entry) {
            if (!chain.length) throw new Error(`No edit history for ${project}: it was not written by a Snoop edit, or it changed since.`);
            throw new Error(`Only ${chain.length} step${chain.length === 1 ? '' : 's'} of history exist for ${project}.`);
          }
          chain.push(entry);
          current = entry.source;
        }
        const restored = chain.at(-1);
        const sourceFile = path.join(root, restored.source);
        const sha = await hashFile(sourceFile).catch(() => null);
        if (sha === null) throw new Error(`The earlier version ${restored.source} no longer exists.`);
        if (sha !== restored.sourceSha256) throw new Error(`The earlier version ${restored.source} has changed since that edit, so it is not the version to go back to.`);
        if (path.extname(restored.source).toLowerCase() !== path.extname(output).toLowerCase()) {
          throw new Error(`output must have the same extension as ${restored.source}`);
        }
        await copyFile(sourceFile, path.join(root, output), constants.COPYFILE_EXCL);
        // The copy has the history of the file it restores, so undo can go on from it.
        const before = await parentOf(restored.source, all);
        if (before) {
          await mkdir(folder, { recursive: true });
          await appendFile(log, JSON.stringify({ ...before, time: new Date().toISOString(), tool: 'undo', output, outputSha256: sha }) + '\n');
        }
        return { project: output, restored: restored.source, steps: chain.map(entry => ({ from: entry.output, to: entry.source, tool: entry.tool ?? null })) };
      });
    },
    history(project) {
      return serial(async () => {
        const all = await entries();
        const chain = [];
        let current = project;
        for (let step = 0; step < MAX_UNDO_STEPS; step++) {
          const entry = await parentOf(current, all);
          if (!entry) break;
          chain.push({ project: entry.source, tool: entry.tool ?? null, time: entry.time });
          current = entry.source;
        }
        return chain;
      });
    },
  };
}
