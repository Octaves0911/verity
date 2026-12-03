import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/.next/**',
      '**/coverage/**',
      'app/next-env.d.ts',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['app/src/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: {
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
  {
    // UI code runs on the main thread and is pre-rendered on the server: importing the engine's
    // values there bundles HyperFormula into the page (and broke server rendering once). Types are
    // fine; everything else goes through the worker (see .kiro/steering/app-architecture.md).
    files: ['app/src/{components,lib,ai,app}/**/*.{ts,tsx}', 'app/src/engine/{client,api}.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@verity/core',
              message: 'Only type imports in UI code; call the engine through getEngine().',
              allowTypeImports: true,
            },
          ],
        },
      ],
    },
  },
  {
    files: ['core/src/**/*.ts'],
    rules: {
      // The engine must stay free of UI and AI dependencies (see .kiro/steering/data-model.md).
      'no-restricted-imports': [
        'error',
        { patterns: ['react', 'react-dom', 'next', 'next/*', '@anthropic-ai/*'] },
      ],
    },
  },
);
