// Syntax-checks every JS file, verifies the service worker caches every app file (including the
// prebuilt note editor, vendor/editor.js), and that the MCP connector (vendor/tudu-mcp.mjs) is
// built from the current mcp/ sources.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { sourceHash } from './mcp-hash.js';

const root = resolve(import.meta.dirname, '..');
const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
const jsFiles = ['src', 'scripts', 'tests', 'editor', 'mcp'].flatMap((d) => walk(join(root, d))).filter((f) => f.endsWith('.js'));

for (const file of [...jsFiles, join(root, 'sw.js'), join(root, 'vendor', 'tudu-mcp.mjs')]) execFileSync(process.execPath, ['--check', file]);

const sw = readFileSync(join(root, 'sw.js'), 'utf8');
const appFiles = [...walk(join(root, 'src')), ...walk(join(root, 'vendor'))].map((f) => relative(root, f)).filter((f) => f.endsWith('.js'));
if (!appFiles.includes('vendor/editor.js')) {
  console.error('vendor/editor.js is missing: run npm run build:editor');
  process.exit(1);
}
const connector = readFileSync(join(root, 'vendor', 'tudu-mcp.mjs'), 'utf8');
const inputs = connector.match(/^\/\/ Inputs: (.+)$/m)?.[1].split(' ') ?? [];
const builtHash = connector.match(/^\/\/ Source hash: (\w+)$/m)?.[1];
if (!inputs.length || inputs.some((f) => !existsSync(join(root, f))) || builtHash !== sourceHash(root, inputs)) {
  console.error('vendor/tudu-mcp.mjs is out of date: run npm run build:mcp');
  process.exit(1);
}
const missing = appFiles.filter((f) => !sw.includes(`'${f}'`));
if (missing.length) {
  console.error(`sw.js SHELL is missing: ${missing.join(', ')}`);
  process.exit(1);
}

// Every file the service worker caches must exist and be published by the deploy workflow:
// one that 404s on the site makes the worker's install fail, so offline updates stop.
const shell = [...(sw.match(/const SHELL = \[([\s\S]*?)\];/)?.[1] ?? '').matchAll(/'([^']+)'/g)].map((m) => m[1]).filter((f) => f !== './');
const copyLine = readFileSync(join(root, '.github/workflows/deploy.yml'), 'utf8').match(/cp -r ([^\n]+) _site\//)?.[1].split(/\s+/) ?? [];
const absent = shell.filter((f) => !existsSync(join(root, f)));
const unpublished = shell.filter((f) => !copyLine.includes(f.split('/')[0]));
if (absent.length || unpublished.length) {
  if (absent.length) console.error(`sw.js SHELL lists files that don't exist: ${absent.join(', ')}`);
  if (unpublished.length) console.error(`sw.js SHELL lists files the deploy workflow doesn't publish (add them to "Collect site files"): ${unpublished.join(', ')}`);
  process.exit(1);
}
console.log(`Checked ${jsFiles.length + 1} files.`);
