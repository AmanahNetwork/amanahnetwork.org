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
      // Enforced at error level (Step 6 v2): all functions <= 10 cyclomatic complexity
      complexity: ['error', 10],
      // Enforced at error level (Step 6 v2): no backend source file over 250 lines
      'max-lines': ['error', { max: 250, skipBlankLines: false, skipComments: false }],
      // Express / Mongoose object indexing triggers frequent false positives on trusted keys
      'security/detect-object-injection': 'off',
      // Warn-only for dynamic RegExp built from escaped config strings
      'security/detect-non-literal-regexp': 'warn'
    }
  },
  // Architectural import-boundary rules (Step 6 v2): enforce one-way dependency flow
  {
    files: ['Amanah-backend/models/**/*.js', 'Amanah-backend/utils/**/*.js'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['**/routes/**', '../routes/*', './routes/*'], message: 'models/utils must not import from routes' },
            { group: ['**/controllers/**', '../controllers/*', './controllers/*'], message: 'models/utils must not import from controllers' },
            { group: ['**/services/**', '../services/*', './services/*'], message: 'models/utils must not import from services' }
          ]
        }
      ]
    }
  },
  {
    files: ['Amanah-backend/services/**/*.js'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['**/routes/**', '../routes/*', './routes/*'], message: 'services must not import from routes' },
            { group: ['**/controllers/**', '../controllers/*', './controllers/*'], message: 'services must not import from controllers' }
          ]
        }
      ]
    }
  },
  {
    files: ['Amanah-backend/controllers/**/*.js'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['**/routes/**', '../routes/*', './routes/*'], message: 'controllers must not import from routes' }
          ]
        }
      ]
    }
  },
  {
    files: ['Amanah-backend/tests/**/*.js'],
    rules: {
      complexity: 'off',
      'max-lines': 'off',
      'security/detect-non-literal-fs-filename': 'off'
    }
  },
  {
    // Build/maintenance CLI scripts operate strictly on repo-root constants, never HTTP input
    files: ['scripts/**/*.mjs', 'Amanah-backend/scripts/**/*.mjs'],
    rules: {
      'max-lines': 'off',
      'security/detect-non-literal-fs-filename': 'off'
    }
  }
];
