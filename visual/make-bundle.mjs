/**
 * Build `public/cedar-embeddable-editor.js` — the single file the visual suite
 * serves and an embedder downloads.
 *
 * Replaces a `cat` of three hardcoded filenames. The files it joins, and whether
 * joining is even the right operation, come from resolve-build-output.mjs. A
 * sidecar manifest records what went in so the freshness guard and the size gate
 * can check the copy without re-deriving it.
 *
 * Usable as a module — `produceBundle()` returns the bytes and manifest without
 * writing — so the packaging step itself is testable against a synthetic build.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { DEFAULT_DIST, describeInputs, resolveBuildOutput } from './resolve-build-output.mjs';

const OUT = fileURLToPath(new URL('./public/cedar-embeddable-editor.js', import.meta.url));
const SOURCE_PACKAGE = fileURLToPath(new URL('../package.json', import.meta.url));
const MANIFEST = fileURLToPath(new URL('./public/bundle-manifest.json', import.meta.url));

/**
 * Flatten an ES module entry and its sibling chunks into one classic script.
 *
 * Only reached under the esbuild `application` builder. `iife` matters: the
 * artifact is loaded with a plain `<script>` by embedders who are not obliged to
 * use `type="module"`, and a top-level `import` would fail there.
 */
const flatten = async (entry) => {
  let esbuild;
  try {
    esbuild = await import('esbuild');
  } catch {
    throw new Error(
      'the build output is an ES module graph, which needs esbuild to flatten into one script.\n' +
        '  Run: npm --prefix visual install',
    );
  }
  const result = await esbuild.build({
    entryPoints: [entry],
    bundle: true,
    format: 'iife',
    // Flattening introduces bindings and wrapper code after Angular's minification.
    // Minify the combined program at the app's JS target, keeping public property names.
    target: 'es2022',
    minify: true,
    write: false,
    logLevel: 'silent',
    platform: 'browser',
  });
  return Buffer.from(result.outputFiles[0].contents);
};

/**
 * @param {string} [dist] build output root; defaults to the app's `dist`.
 * @param {string} [sourcePackage] the manifest the build read its version from.
 * @returns {Promise<{bundle: Buffer, manifest: object, strategy: string, inputs: string[]}>}
 */
export const produceBundle = async (dist = DEFAULT_DIST, sourcePackage = SOURCE_PACKAGE) => {
  const { dir, strategy, entry, inputs } = resolveBuildOutput(dist);

  let bundle;
  if (strategy === 'concat') {
    bundle = Buffer.concat(inputs.map((file) => readFileSync(file)));
  } else {
    // Polyfills are a separate entry rather than an import of main, so they are
    // flattened separately and kept first.
    const polyfills = inputs.find((p) => /polyfills/.test(p));
    const parts = [];
    if (polyfills) parts.push(await flatten(polyfills));
    parts.push(await flatten(entry));
    // Keep the polyfills and main entry in their own top-level IIFEs. Nesting
    // the full program in another closure increased cold-start blocking in CI.
    // Limit compression to local variables and preserve the host's global scope.
    const { minify } = await import('terser');
    const { code } = await minify(Buffer.concat(parts).toString('utf8'), {
      ecma: 2022,
      compress: {
        defaults: false,
        passes: 2,
        join_vars: true,
        reduce_vars: true,
        collapse_vars: true,
        unused: true,
        booleans: true,
        conditionals: true,
        comparisons: true,
        evaluate: true,
        dead_code: true,
        if_return: true,
        properties: true,
        hoist_props: true,
      },
      mangle: true,
      format: { ascii_only: true, comments: 'some' },
    });
    if (!code) throw new Error('Empty Editor bundle');
    bundle = Buffer.from(code + '\n');
  }

  return {
    bundle,
    strategy,
    inputs,
    /*
     * No timestamp. A build time in here made the manifest differ on every
     * rebuild even when the bundle was byte-identical, so the staged copy could
     * never be verified by comparison — which is how the committed artifact
     * drifted three commits behind without anything noticing. Nothing read it:
     * the freshness guard takes both its timestamps from the filesystem.
     */
    manifest: {
      strategy,
      inputs: describeInputs(dir, inputs),
      bytes: bundle.byteLength,
      sha256: createHash('sha256').update(bundle).digest('hex'),
      /*
       * The version the bundle reports as `window.cedarEmbeddableEditorVersion`, which is the
       * source manifest's. A development package is published under a version of its own, so a
       * consumer that checks which CEE it bundled reads this one. The bundle holds it as a bare
       * string, which nothing else identifies.
       */
      reportedVersion: JSON.parse(readFileSync(sourcePackage, 'utf8')).version,
    },
  };
};

const main = async () => {
  for (const hostFonts of [false, true]) {
    const dist = hostFonts ? resolve(DEFAULT_DIST, '../cedar-embeddable-editor-host-fonts') : DEFAULT_DIST;
    const { bundle, manifest, strategy, inputs } = await produceBundle(dist);
    const out = hostFonts ? OUT.replace('.js', '.host-fonts.js') : OUT;
    const manifestPath = hostFonts ? MANIFEST.replace('.json', '.host-fonts.json') : MANIFEST;
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, bundle);
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    console.log(
      `  bundle: ${hostFonts ? 'host fonts' : 'standalone'} ${strategy} of ${inputs.length} file(s) -> ${bundle.byteLength.toLocaleString('en-US')} bytes`,
    );
  }
};

// Only run when invoked directly, so importing this for tests has no side effect.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`\n  bundle: ${error.message ?? error}\n`);
    process.exit(1);
  });
}
