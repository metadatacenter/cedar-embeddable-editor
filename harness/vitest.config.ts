import { defineConfig } from 'vitest/config';
import type { Plugin } from 'vite';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { DOMAIN_OWNED_SPECS } from '../scripts/test-support/domain-owned-specs';

const here = path.dirname(fileURLToPath(import.meta.url));

/**
 * Modules Vite must transform rather than hand to node as-is.
 *
 * Anything vite-node externalizes gets loaded raw, so TypeScript reaches
 * node's vm and dies on the first `import` with "Invalid or unexpected token".
 * Both CEE's source and the harness's own code (including the stubs, which are
 * resolved to absolute paths by the plugin below) have to be listed.
 *
 * Keep this narrow. Inlining everything (`/.*​/`) also inlines `vitest` itself,
 * which hands the spec files a second copy of `describe`/`it` that the runner
 * never sees — the suite then "passes" having collected zero tests.
 */
const TRANSFORM = [/cedar-embeddable-editor[\\/]src[\\/]/, /cedar-embeddable-editor[\\/]harness[\\/](src|stubs)[\\/]/];

/**
 * Redirects Angular and harness-local packages before Vite resolves from the repo root.
 */
const ceeStubs = (): Plugin => ({
  name: 'cee-stubs',
  enforce: 'pre',
  resolveId(source: string) {
    // Keep the harness Angular-free. See stubs/angular-core.ts.
    if (source === '@angular/core') {
      return path.resolve(here, 'stubs/angular-core.ts');
    }
    // CEE no longer depends on lodash. The harness keeps its own copy so that
    // deep-value.spec.ts can hold CEE's deepClone and deepEqual to lodash's
    // results, and points the bare specifier at that copy.
    if (source === 'lodash-es') {
      return path.resolve(here, 'node_modules/lodash-es/lodash.js');
    }
    // Same reason: `root` is the repo, so vitest looks for its own coverage
    // provider beside CEE's package.json rather than beside the harness's.
    if (source === '@vitest/coverage-v8') {
      return path.resolve(here, 'node_modules/@vitest/coverage-v8/dist/index.js');
    }
    return null;
  },
});

export default defineConfig({
  // Root is the CEE repo, not `harness/` — the files under test are CEE's own
  // source, so the repo is the honest root.
  root: path.resolve(here, '..'),
  cacheDir: path.resolve(here, 'node_modules/.vite'),
  plugins: [ceeStubs()],
  resolve: {
    alias: [
      {
        find: '@cee',
        replacement: path.resolve(here, '../src/app/modules/shared'),
      },
      /**
       * One copy of the model library, shared with the app.
       *
       * The harness has its own `node_modules`, so without this alias Vite loads a
       * second copy of `InstanceDataContainer` and `instanceof` checks against
       * CEE's tree fail.
       */
      {
        find: /^cedar-model-typescript-library$/,
        replacement: path.resolve(here, '../node_modules/cedar-model-typescript-library'),
      },
    ],
  },
  // CEE's domain services carry `@Injectable()`, while `experimentalDecorators`
  // lives in `tsconfig.base.json` rather than the repo's `tsconfig.json`.
  // Configure Vite 8's oxc transform directly: `decorator.legacy` lowers legacy
  // decorators, and `setPublicClassFields` + `removeClassFieldsWithoutInitializer`
  // together preserve `useDefineForClassFields: false` so static class fields
  // (InputType, CedarModel, …) remain plain assignments matching Angular's build.
  oxc: {
    target: 'es2022',
    decorator: { legacy: true },
    assumptions: { setPublicClassFields: true },
    typescript: { removeClassFieldsWithoutInitializer: true },
  },
  ssr: {
    noExternal: TRANSFORM,
  },
  test: {
    reporters: ['default', './scripts/test-monitor-vitest.mjs'],
    setupFiles: [path.resolve(here, '../scripts/test-support/regex-worker.ts')],
    maxWorkers: process.env.CEDAR_TEST_WORKERS ? Number(process.env.CEDAR_TEST_WORKERS) : undefined,
    globals: true,
    // Every test starts from the real implementations and globals, as in the unit suite.
    restoreMocks: true,
    unstubGlobals: true,
    environment: 'node',
    // The framework-free specs under `src/` that the unit config leaves to this suite.
    include: ['harness/test/**/*.spec.ts', ...DOMAIN_OWNED_SPECS],
    server: {
      deps: {
        inline: TRANSFORM,
      },
    },
    // The generator builds a few hundred templates; give the suite room.
    testTimeout: 30_000,
    coverage: {
      provider: 'v8',
      reportsDirectory: path.resolve(here, 'coverage'),
      // Keep `.ts` explicit so Vitest's coverage remapper does not try to parse
      // Angular `.html` component templates as JavaScript.
      include: ['src/app/modules/shared/**/*.ts'],
      /**
       * Files excluded from domain coverage floors.
       *
       * Entries here must be either non-source test files or code unreachable in
       * this Angular-free, DOM-free harness (and covered in the unit or visual
       * suites instead) — never merely untested domain code.
       */
      exclude: [
        // Test files under `src/` are measured by the unit suite, not counted as source.
        'src/app/modules/shared/**/*.spec.ts',
        // Import `@ngx-translate/core` and `@angular/common/http`; covered by visual language tests.
        'src/app/modules/shared/util/fallback-translate-loader.ts',
        'src/app/modules/shared/util/fallback-translate-loader-factory.ts',
        // DOMPurify requires a DOM; the harness only exercises the fail-closed guard
        // (`template-markup-policy-fallback.spec.ts`), while the allowlist is covered under jsdom and in the browser.
        'src/app/modules/shared/util/template-markup-policy.ts',
        // Host/Angular boundary coordinators covered by dedicated root unit suites.
        'src/app/modules/shared/util/artifact-input-coordinator.ts',
        'src/app/modules/shared/util/wrapper-config-coordinator.ts',
      ],
      reporter: ['text'],
      /*
       * Aggregate thresholds for the headless domain directories, not per-file
       * gates. Angular components and REST/view models remain in the report for
       * visibility but do not dilute or satisfy these floors.
       *
       * Branches use a uniform 85% floor (statements stay at 90%) under Vitest's
       * AST-aware V8 remapping, which counts additional implicit branches in the
       * denominator.
       */
      thresholds: {
        'src/app/modules/shared/factory/**': { statements: 90, branches: 85 },
        'src/app/modules/shared/handler/**': { statements: 90, branches: 85 },
        'src/app/modules/shared/util/**': { statements: 90, branches: 85 },
        'src/app/modules/shared/validation/**': { statements: 90, branches: 85 },
        // High-risk files that broad directory averages can otherwise conceal.
        'src/app/modules/shared/service/active-component-registry.service.ts': {
          statements: 75,
          branches: 65,
        },
        'src/app/modules/shared/factory/template-representation.factory.ts': {
          statements: 95,
          branches: 95,
        },
      },
    },
  },
});
