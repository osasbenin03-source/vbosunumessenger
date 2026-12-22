// Temporary lint harness config (task-scoped, not a project file).
// `npx expo lint` is not a valid command in this SDK 50 project and the repo
// ships no .eslintrc, so ESLint is pointed at the installed eslint-config-expo.
module.exports = {
  root: true,
  env: { browser: true, node: true, es2021: true },
  extends: ['expo'],
};
