/**
 * Patches @expo/cli Metro externals for Node 24 compatibility.
 * Node 24 adds 'node:sea', 'node:sqlite', 'node:test' etc. to builtinModules.
 * On Windows, 'node:' prefix creates invalid directory names (colon not allowed).
 * This patch adds !x.startsWith("node:") to the filter so those entries are excluded.
 *
 * Run automatically via postinstall in package.json.
 */

const fs = require('fs');
const path = require('path');

const filePath = path.join(
  __dirname, '..', 'node_modules', '@expo', 'cli', 'build',
  'src', 'start', 'server', 'metro', 'externals.js'
);

if (!fs.existsSync(filePath)) {
  console.log('patch-metro-node24: file not found, skipping.');
  process.exit(0);
}

let content = fs.readFileSync(filePath, 'utf8');

const alreadyPatched = content.includes('startsWith("node:")');
if (alreadyPatched) {
  console.log('patch-metro-node24: already patched, skipping.');
  process.exit(0);
}

// Add !x.startsWith("node:") to filter out node: prefixed builtins (Node 24+)
const original = `).filter((x)=>!/^_|^(internal|v8|node-inspect)\\/|\\//.test(x) && ![`;
const patched  = `).filter((x)=>!/^_|^(internal|v8|node-inspect)\\/|\\//.test(x) && !x.startsWith("node:") && ![`;

if (!content.includes(original)) {
  console.log('patch-metro-node24: pattern not found, may already be patched or format changed.');
  process.exit(0);
}

content = content.replace(original, patched);
fs.writeFileSync(filePath, content, 'utf8');
console.log('patch-metro-node24: applied successfully.');
