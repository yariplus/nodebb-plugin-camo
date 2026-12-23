import js from '@eslint/js'
import globals from 'globals'

export default [
  // Every plugin's repository has the same copy of these scripts.
  { ignores: ['.github/'] },
  js.configs.recommended,
  {
    // The recommended rules only. eslint-config-nodebb is for NodeBB's own code
    // style (tabs and semicolons), which this plugin doesn't use.
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: {
      'no-unused-vars': ['error', { caughtErrors: 'none' }],
      'no-var': 'error',
      'prefer-const': ['error', { destructuring: 'all' }],
    },
  },
  {
    files: ['lib/**/*.js', 'test/**/*.js'],
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: 'commonjs',
      globals: { ...globals.node },
    },
  },
  {
    // The admin page. Only what NodeBB still provides there is listed, so using
    // anything else is an error.
    files: ['public/js/**/*.js'],
    languageOptions: {
      ecmaVersion: 2020,
      sourceType: 'script',
      globals: {
        ...globals.browser,
        $: 'readonly',
        app: 'readonly',
        define: 'readonly',
        socket: 'readonly',
      },
    },
  },
]
