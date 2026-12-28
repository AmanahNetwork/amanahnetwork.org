import js from '@eslint/js';
import globals from 'globals';
import security from 'eslint-plugin-security';

export default [
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/coverage/**',
      'amanah-frontend/**',
      'docs/**',
      'loadtests/**',
      'e2e/**'
    ]
  },
  js.configs.recommended,
  security.configs.recommended,
  {
    files: ['Amanah-backend/**/*.{js,mjs}', 'scripts/**/*.{js,mjs}', 'api/**/*.js'],
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'module',
      globals: {
        ...globals.node
      }
    },
    rules: {
      // Allow intentionally ignored catch/next params prefixed with _
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      // Tracked for Step 3 refactor; set to error once legacy >10 complexity functions are split
      complexity: ['warn', 10],
      // Express / Mongoose object indexing triggers frequent false positives on trusted keys
      'security/detect-object-injection': 'off',
      // Warn-only for dynamic RegExp built from escaped config strings
      'security/detect-non-literal-regexp': 'warn'
    }
  },
  {
    files: ['Amanah-backend/tests/**/*.js'],
    rules: {
      complexity: 'off',
      'security/detect-non-literal-fs-filename': 'off'
    }
  },
  {
    // Build/maintenance CLI scripts operate strictly on repo-root constants, never HTTP input
    files: ['scripts/**/*.mjs', 'Amanah-backend/scripts/**/*.mjs'],
    rules: {
      'security/detect-non-literal-fs-filename': 'off'
    }
  }
];
