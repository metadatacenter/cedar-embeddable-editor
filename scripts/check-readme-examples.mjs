/**
 * Compile the README's TypeScript examples against the staged declarations CEE ships.
 *
 * Reads the staged package rather than the repository so the `.d.ts` and `README.md`
 * pair that ships together is verified. Only fenced `ts` and `typescript` blocks are
 * compiled; blocks marked `fragment` in the fence are skipped because they show
 * partial snippets rather than standalone modules.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync, copyFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { ROOT, TARGET } from './npm-package.mjs';

const PACKAGE_NAME = 'cedar-embeddable-editor';
const FENCE = /```(ts|typescript)([^\n]*)\n([\s\S]*?)```/g;

/** Every compilable TypeScript example in a README, with the line it starts on. */
export const typeScriptExamples = (markdown) => {
  const examples = [];
  for (const match of markdown.matchAll(FENCE)) {
    if (match[2].includes('fragment')) {
      continue;
    }
    examples.push({
      line: markdown.slice(0, match.index).split('\n').length,
      code: match[3],
    });
  }
  return examples;
};

/**
 * A throwaway project that resolves the package name to the staged declarations.
 * Uses `moduleResolution: bundler` to avoid deprecated `node10` resolution diagnostics.
 */
const project = (examples, types) => {
  const dir = mkdtempSync(join(tmpdir(), 'cee-readme-'));
  const stub = join(dir, 'node_modules', PACKAGE_NAME);
  mkdirSync(stub, { recursive: true });
  copyFileSync(types, join(stub, 'cedar-embeddable-editor.d.ts'));
  writeFileSync(
    join(stub, 'package.json'),
    JSON.stringify({ name: PACKAGE_NAME, version: '0.0.0', types: 'cedar-embeddable-editor.d.ts' }),
  );
  writeFileSync(
    join(dir, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        strict: true,
        noEmit: true,
        module: 'ESNext',
        moduleResolution: 'bundler',
        target: 'ES2022',
        lib: ['ES2022', 'DOM'],
        types: [],
      },
    }),
  );
  // One file per example, named for the README line it came from, so a compiler
  // error points at the documentation rather than at a temporary directory.
  for (const { line, code } of examples) {
    writeFileSync(join(dir, `README-line-${line}.ts`), code);
  }
  return dir;
};

const run = () => {
  const readme = resolve(TARGET, 'README.md');
  const types = resolve(TARGET, 'cedar-embeddable-editor.d.ts');
  const examples = typeScriptExamples(readFileSync(readme, 'utf8'));
  if (examples.length === 0) {
    throw new Error(
      'no TypeScript examples found in the staged README.\n' +
        '  This check exists to compile them, so finding none means the fences moved.',
    );
  }

  const dir = project(examples, types);
  try {
    execFileSync(resolve(ROOT, 'node_modules/.bin/tsc'), ['-p', 'tsconfig.json'], {
      cwd: dir,
      stdio: 'pipe',
      encoding: 'utf8',
    });
  } catch (error) {
    const output = (error.stdout ?? '') + (error.stderr ?? '');
    throw new Error(
      `a README TypeScript example does not compile against the shipped declarations.\n\n${output.trim()}\n\n` +
        '  Each file above is named for the README line its example starts on.',
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  return examples;
};

try {
  const examples = run();
  console.log(`  README types: ${examples.length} TypeScript example(s) compile against the shipped declarations`);
} catch (error) {
  console.error(`\n  README types: ${error.message ?? error}\n`);
  process.exit(1);
}
