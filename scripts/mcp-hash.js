// A hash of the MCP server's source files, written into vendor/tudu-mcp.mjs by build-mcp.js and
// compared by check.js, so a change to mcp/ (or a module it imports) without a rebuild fails CI.
// No esbuild needed to check: CI runs without npm install.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** @param {string} root the repository @param {string[]} inputs paths relative to it */
export function sourceHash(root, inputs) {
  const hash = createHash('sha256');
  for (const file of [...inputs].sort()) hash.update(`${file}\n`).update(readFileSync(join(root, file))).update('\n');
  return hash.digest('hex').slice(0, 16);
}
