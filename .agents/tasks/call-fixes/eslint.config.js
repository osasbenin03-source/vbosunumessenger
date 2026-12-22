// Temporary lint config used to check the call-fix changes with the project's
// installed eslint-config-expo preset (repo root has no .eslintrc). Includes
// the RN/browser globals that the Expo preset normally enables.
module.exports = {
  root: true,
  extends: ['expo'],
  env: { browser: true, node: true, es2021: true },
  globals: {
    btoa: 'readonly',
    atob: 'readonly',
    TextEncoder: 'readonly',
  },
};
