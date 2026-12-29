/**
 * Give a development build the version its package is published under.
 *
 * `package.json` carries the version of the last package a consumer moved to, and every commit until the next
 * move carries it too. The form's header, `window.cedarEmbeddableEditorVersion` and the load trace are compiled
 * from the sources, so a version written into the staged manifest after the build leaves all three naming an
 * older package. CI therefore runs this before it builds, and before it tests what it built.
 *
 * The version is the base, then the commit's own date and the commit. A release version is left alone.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const MANIFEST = resolve(ROOT, 'package.json');
const TRACE = resolve(
  ROOT,
  'src/app/modules/shared/components/cedar-embeddable-metadata-editor/cedar-embeddable-metadata-editor.component.ts',
);

/** npm reads an identifier of digits alone as a number, and drops the zeros in front of it. */
const identifier = (sha) => (/^\d+$/.test(sha) ? String(Number(sha)) : sha);

/**
 * @param {string} carried the version `package.json` carries.
 * @param {{ sha: string, date: string, time: string }} commit its short name, and when it was made, by
 *   its committer's clock. `cedarcli publish components` derives the name the same way to find the package.
 * @returns {{ version: string, trace: string } | null} null for a release version.
 */
export const developmentStamp = (carried, { sha, date, time }) => {
  if (!carried.includes('-dev.')) return null;
  const commit = identifier(sha);
  return {
    version: `${carried.split('-')[0]}-dev.${date.replaceAll('-', '')}.${commit}`,
    trace: `${date} ${time} ${commit}`,
  };
};

/** Replace the one place a text matches, and refuse a source in which there is none or more than one. */
export const replaceOnce = (text, pattern, replacement) => {
  const found = text.match(new RegExp(pattern.source, 'gm'))?.length ?? 0;
  if (found !== 1) throw new Error(`${pattern} matches ${found} places, not one`);
  return text.replace(new RegExp(pattern.source, 'm'), replacement);
};

export const stampManifest = (text, version) =>
  replaceOnce(text, /^ {2}"version": "[^"]*"/, `  "version": "${version}"`);
export const stampTrace = (text, trace) => replaceOnce(text, /INNER_VERSION = '[^']*'/, `INNER_VERSION = '${trace}'`);

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim();
  const manifest = readFileSync(MANIFEST, 'utf8');
  const [date, time] = git('show', '-s', '--format=%cd', '--date=format:%Y-%m-%d %H:%M', 'HEAD').split(' ');
  const carried = JSON.parse(manifest).version;
  const stamp = developmentStamp(carried, { sha: git('rev-parse', '--short=7', 'HEAD'), date, time });
  if (stamp) {
    writeFileSync(MANIFEST, stampManifest(manifest, stamp.version));
    writeFileSync(TRACE, stampTrace(readFileSync(TRACE, 'utf8'), stamp.trace));
  }
  console.log(stamp ? `development version ${stamp.version}` : `release version ${carried}, left as it is`);
}
