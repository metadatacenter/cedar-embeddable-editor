// @ts-check
/**
 * ESLint flat config.
 *
 * Uses `.mjs` because `package.json` declares no `"type"`, so a `.js` file
 * would be parsed as CommonJS and ESM imports would fail.
 */
import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import angular from 'angular-eslint';
import prettierRecommended from 'eslint-plugin-prettier/recommended';

export default tseslint.config(
  {
    ignores: ['dist/**', 'dist-npm/**', 'out-tsc/**', 'node_modules/**'],
  },
  {
    // Flat config globs are literal: `**/*.ts` matches at any depth, whereas `*.ts`
    // would only match files in the repository root.
    files: ['**/*.ts'],
    extends: [
      js.configs.recommended,
      ...tseslint.configs.recommended,
      ...angular.configs.tsRecommended,
      prettierRecommended,
    ],
    processor: angular.processInlineTemplates,
    languageOptions: {
      globals: { ...globals.browser },
      parserOptions: {
        project: ['./tsconfig.eslint.json', './visual/tsconfig.json'],
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      'prettier/prettier': 'error',
      // A leading underscore marks a binding that an interface, override or callback
      // signature forces us to declare but that the body does not use.
      '@typescript-eslint/no-unused-vars': [
        'error',
        {
          argsIgnorePattern: '^_',
          varsIgnorePattern: '^_',
          caughtErrors: 'all',
          caughtErrorsIgnorePattern: '^_',
        },
      ],

      // Constructor injection is used across the codebase.
      '@angular-eslint/prefer-inject': 'off',
      // Components are NgModule-declared (`standalone: false`).
      '@angular-eslint/prefer-standalone': 'off',

      // CEE drives rendering from `DoCheck` and mutates its model objects in place;
      // under OnPush those mutations produce no view update, so components use
      // `ChangeDetectionStrategy.Eager`.
      '@angular-eslint/prefer-on-push-component-change-detection': 'off',
    },
  },
  {
    // A spec takes `test` from the suite's own fixture, whose page gives WebKit on Linux the
    // pointer focus Safari has on macOS. One that took Playwright's directly would pass in the
    // Linux container and could still fail in Safari.
    files: ['visual/tests/**/*.spec.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@playwright/test',
              allowTypeImports: true,
              message: "Import from './support/test', whose page gives WebKit on Linux Safari's pointer focus.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ['**/*.html'],
    // The accessibility rules catch what a template can state wrongly on its own: an image with no
    // text alternative, a click with no key, a handler on something focus cannot reach. CED uses the
    // same preset. A deliberate exception is disabled on its line with the reason beside it.
    extends: [...angular.configs.templateRecommended, ...angular.configs.templateAccessibility],
    rules: {
      // Prevents deprecated `*ngIf`/`*ngFor` syntax from re-entering templates.
      '@angular-eslint/template/prefer-control-flow': 'error',
    },
  },
  {
    files: ['**/*.js', '**/*.cjs'],
    extends: [js.configs.recommended, prettierRecommended],
    languageOptions: {
      globals: { ...globals.node },
      sourceType: 'script',
    },
  },
);
