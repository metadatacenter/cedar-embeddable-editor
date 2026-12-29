import { strict as assert } from 'node:assert';
import { it } from 'node:test';
import { readFileSync } from 'node:fs';
import { developmentStamp, stampManifest, stampTrace } from './stamp-development-version.mjs';

const commit = { sha: '1f3db3a', date: '2026-12-28', time: '01:40' };

it('names a development build after the commit it is built from', () => {
  assert.deepEqual(developmentStamp('2.0.54-dev.20261225.27879333', commit), {
    version: '2.0.54-dev.20261228.1f3db3a',
    trace: '2026-12-28 01:40 1f3db3a',
  });
});

it('writes a commit of digits alone as npm does', () => {
  const stamp = developmentStamp('2.0.54-dev.20261225.27879333', { ...commit, sha: '0900316' });
  assert.equal(stamp.version, '2.0.54-dev.20261228.900316');
});

it('leaves a release version alone', () => {
  assert.equal(developmentStamp('2.0.54', commit), null);
});

it('changes the version and the load trace of this checkout, and nothing else in either file', () => {
  const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8');
  const manifest = read('../package.json');
  const stamped = stampManifest(manifest, '9.9.9-dev.20261228.1f3db3a');
  assert.deepEqual(JSON.parse(stamped), { ...JSON.parse(manifest), version: '9.9.9-dev.20261228.1f3db3a' });
  assert.equal(stampManifest(stamped, JSON.parse(manifest).version), manifest);

  const component = read(
    '../src/app/modules/shared/components/cedar-embeddable-metadata-editor/cedar-embeddable-metadata-editor.component.ts',
  );
  const traced = stampTrace(component, '2026-12-28 01:40 1f3db3a');
  assert.match(traced, /INNER_VERSION = '2026-12-28 01:40 1f3db3a'/);
  assert.equal(stampTrace(traced, component.match(/INNER_VERSION = '([^']*)'/)[1]), component);
});

it('refuses a source that holds no version to change', () => {
  assert.throws(() => stampManifest('{}', '1.0.0'), /matches 0 places/);
});

it('CI stamps the version before it builds, and before it tests that build', () => {
  const workflow = readFileSync(new URL('../.github/workflows/test.yml', import.meta.url), 'utf8');
  const job = (name) => workflow.split(new RegExp(`^  ${name}:$`, 'm'))[1].split(/^  [a-z-]+:$/m)[0];
  const stamp = 'node scripts/stamp-development-version.mjs';
  for (const [name, use] of [
    ['prepare', 'npm run build:production'],
    ['visual', 'bash visual/run-in-container.sh'],
  ]) {
    assert.ok(job(name).includes(stamp), `${name} stamps the version`);
    assert.ok(job(name).indexOf(stamp) < job(name).indexOf(use), `${name} stamps the version first`);
  }
  // What the publishing job ships is what those jobs built and tested, under the version it already has.
  assert.doesNotMatch(job('publish-dev'), /manifest\.version =/);
});
