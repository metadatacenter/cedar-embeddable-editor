import { strict as assert } from 'node:assert';
import { createRequire } from 'node:module';
import { describe, it } from 'node:test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { assertNoEmbeddedPackageMetadata, packageMetadata } from './npm-package.mjs';

it('the integration build preserves every hosted style replacement while deferring RDF', () => {
  const angular = JSON.parse(readFileSync(new URL('../angular.json', import.meta.url), 'utf8'));
  const configurations = angular.projects['cedar-embeddable-editor'].architect.build.configurations;
  for (const replacement of configurations['host-fonts'].fileReplacements)
    assert.ok(
      configurations.integration.fileReplacements.some(
        (candidate) => candidate.replace === replacement.replace && candidate.with === replacement.with,
      ),
    );
  assert.ok(
    configurations.integration.fileReplacements.some(
      (candidate) =>
        candidate.replace.endsWith('/rdf-runtime.ts') && candidate.with.endsWith('/rdf-runtime.integration.ts'),
    ),
  );
});

it('the editor and fixture generator use the same model and enforce absolute annotation keys', () => {
  const model = 'cedar-model-typescript-library';
  const versions = ['../', '../visual/'].map((directory) => {
    const root = new URL(directory, import.meta.url);
    const lock = JSON.parse(readFileSync(new URL('package-lock.json', root), 'utf8'));
    const locked = lock.packages['node_modules/' + model];
    const { IdentifierPolicy } = createRequire(new URL('package.json', root))(model);
    assert.equal(typeof IdentifierPolicy.isValidAnnotationKey, 'function', directory + ' needs the annotation policy');
    assert.equal(IdentifierPolicy.isValidAnnotationKey('https://example.org/note'), true);
    assert.equal(IdentifierPolicy.isValidAnnotationKey('schema:name'), false);
    return [locked.version, locked.integrity];
  });
  assert.deepEqual(versions[0], versions[1], 'The editor and visual fixture locks must select the same model');
});

const source = (version) => ({
  version,
  description: 'A reusable Web Component for creating and editing CEDAR metadata instances.',
});

describe('published CEE channel identity', () => {
  it('stages a stable version unscoped for npmjs', () => {
    const metadata = packageMetadata(source('2.0.2'));
    assert.equal(metadata.name, 'cedar-embeddable-editor');
    assert.equal(metadata.version, '2.0.2');
    assert.equal(metadata.publishConfig, undefined);
  });

  it('stages a development version scoped for Nexus under the dev tag', () => {
    const metadata = packageMetadata(source('2.0.3-dev.20260827.ab718c8'));
    assert.equal(metadata.name, '@org.metadatacenter/cedar-embeddable-editor');
    assert.deepEqual(metadata.publishConfig, {
      registry: 'https://nexus.bmir.stanford.edu/repository/npm-cedar/',
      tag: 'dev',
    });
  });

  it('treats a train-owned development version as the Nexus channel', () => {
    const metadata = packageMetadata(source('2.0.3-dev.20260827.1711.gab718c87781a'));
    assert.equal(metadata.name, '@org.metadatacenter/cedar-embeddable-editor');
    assert.equal(metadata.version, '2.0.3-dev.20260827.1711.gab718c87781a');
    assert.equal(metadata.publishConfig.tag, 'dev');
  });
});

it('ships both font variants while retaining the standalone default and aligned exports', () => {
  const metadata = packageMetadata(source('2.0.16'));
  assert.equal(metadata.main, 'cedar-embeddable-editor.js');
  assert.deepEqual(metadata.sideEffects, [
    './cedar-embeddable-editor.js',
    './cedar-embeddable-editor.host-fonts.js',
  ]);
  assert.deepEqual(metadata.exports['.'], {
    types: './cedar-embeddable-editor.d.ts',
    default: './cedar-embeddable-editor.js',
  });
  assert.equal(metadata.exports['./cedar-embeddable-editor.js'], './cedar-embeddable-editor.js');
  assert.equal(metadata.exports['./host-fonts'], './cedar-embeddable-editor.host-fonts.js');
  assert.equal(metadata.exports['./cedar-embeddable-editor.host-fonts.js'], './cedar-embeddable-editor.host-fonts.js');
  assert.equal(metadata.exports['./integration'], './integration.mjs');
  assert.equal(metadata.exports['./integration.mjs'], './integration.mjs');
  assert.equal(metadata.exports['./package.json'], './package.json');
  assert.ok(metadata.files.includes('cedar-embeddable-editor.host-fonts.js'));
  assert.ok(metadata.files.includes('bundle-manifest.host-fonts.json'));
});

it('rejects embedded package.json metadata in compiled CEE bundles', () => {
  assert.doesNotThrow(() =>
    assertNoEmbeddedPackageMetadata(Buffer.from('var v="2.0.43";console.log(v);'), 'standalone'),
  );
  assert.throws(
    () =>
      assertNoEmbeddedPackageMetadata(Buffer.from('var p={devDependencies:{"@angular/cli":"22"}};'), 'standalone'),
    /embeds package\.json metadata/,
  );
  assert.throws(
    () =>
      assertNoEmbeddedPackageMetadata(
        Buffer.from('var r="https://nexus.bmir.stanford.edu/repository/npm-cedar/";'),
        'host-fonts',
      ),
    /embeds package\.json metadata/,
  );
});

it('source files import only named version from package.json', () => {
  const srcRoot = resolve(fileURLToPath(new URL('..', import.meta.url)), 'src');
  const walk = (dir) =>
    readdirSync(dir).flatMap((entry) => {
      const full = join(dir, entry);
      return statSync(full).isDirectory() ? walk(full) : [full];
    });
  const violations = [];
  const pattern = /^\s*import\s+(.+?)\s+from\s+['"]([^'"]*package\.json)['"]/gm;
  for (const file of walk(srcRoot).filter((f) => f.endsWith('.ts') && !f.endsWith('.spec.ts'))) {
    const text = readFileSync(file, 'utf8');
    for (const match of text.matchAll(pattern)) {
      if (!/^\{\s*version(?:\s+as\s+[A-Za-z_$][\w$]*)?\s*\}$/.test(match[1].trim())) {
        violations.push(relative(srcRoot, file));
      }
    }
  }
  assert.deepEqual(violations, []);
});
