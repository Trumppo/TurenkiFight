/**
 * The only place the bot report writes to disk: `artifacts/playtest` of the
 * project, or a directory under it. A path that names another place, a link on
 * the way there and a target that is not a plain file of its own are refused.
 * It does not guard against something replacing a directory while it writes.
 */
import { lstatSync, mkdirSync, realpathSync, renameSync, rmSync, writeFileSync, type Stats } from 'node:fs';
import { join } from 'node:path';

export const OUTPUT_ROOT = 'artifacts/playtest';

/** Plain names only: nothing Windows would trim, redirect to a device or read as a stream. */
const SEGMENT = /^[A-Za-z0-9_-](?:[A-Za-z0-9._-]*[A-Za-z0-9_-])?$/;
const DEVICE = /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i;

/** The directory names of `out`, relative to the project; throws unless it stays under `OUTPUT_ROOT`. */
export function outputSegments(out: string): string[] {
  const segments = out.replace(/[\\/]+$/, '').split(/[\\/]/);
  if (segments[0] !== 'artifacts' || segments[1] !== 'playtest' || !segments.every(name => SEGMENT.test(name) && !DEVICE.test(name))) {
    throw new Error(`--out must be ${OUTPUT_ROOT} or a directory under it, relative to the project: ${out}`);
  }
  return segments;
}

const existing = (path: string): Stats | undefined => lstatSync(path, { throwIfNoEntry: false });

/** A junction is a symbolic link to `lstat` too. */
function outputDirectory(projectRoot: string, out: string): string {
  let directory = realpathSync(projectRoot);
  for (const name of outputSegments(out)) {
    directory = join(directory, name);
    if (!existing(directory)) mkdirSync(directory);
    const info = lstatSync(directory);
    if (info.isSymbolicLink() || !info.isDirectory()) throw new Error(`Output path has a link or a file where a directory belongs: ${name}`);
  }
  return directory;
}

/**
 * Writes the files into `out`. Every target is checked before the first is
 * written; an earlier report there is replaced, by renaming a new file over it.
 */
export function writeReportFiles(projectRoot: string, out: string, files: Readonly<Record<string, string>>): void {
  const directory = outputDirectory(projectRoot, out);
  const targets = Object.entries(files).map(([name, content]) => ({ name, path: join(directory, name), content }));
  for (const { name, path } of targets) {
    const info = existing(path);
    // A symbolic link is not a file to `lstat`; a second hard link makes the content someone else's too.
    if (info && (!info.isFile() || info.nlink > 1)) throw new Error(`Will not overwrite ${name}: it is a link or not a plain file`);
  }
  for (const { path, content } of targets) {
    const temporary = `${path}.${process.pid}.tmp`;
    writeFileSync(temporary, content, { flag: 'wx' });
    try {
      renameSync(temporary, path);
    } catch (error) {
      rmSync(temporary, { force: true });
      throw error;
    }
  }
}
