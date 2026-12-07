// The MCP connector: the Terminal line Settings shows, the setup it runs, and the built file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setupCommand } from '../src/connector.js';
import { claudeArgs, mcpJson, setup } from '../mcp/setup.js';

test('setupCommand finds the connector in the named folder, quoting the name for the shell', () => {
  const line = setupCommand("Ana's Todos", 'claude');
  assert.match(line, /mdfind -name tudu-mcp\.mjs/);
  // -r: GNU xargs (Linux) would otherwise run ls -t in the current folder when nothing is found.
  assert.match(line, /xargs -0 -r ls -t/);
  assert.ok(line.includes(`grep -F '/Ana'\\''s Todos/tudu-mcp.mjs'`), line);
  assert.match(line, /node "\$f" setup claude;/);
  assert.match(setupCommand('Todos', 'json'), /setup json;/);
});

test('setupCommand runs in sh when nothing is found, and says what to do', () => {
  const out = execFileSync('/bin/sh', ['-c', setupCommand('No such folder 7f3a', 'claude').replace('mdfind', 'true')], { encoding: 'utf8' });
  assert.match(out, /Not found yet/);
});

test('setup registers with Claude Code (replacing an earlier one) or prints JSON, with the real path', () => {
  const calls = [];
  const lines = [];
  const base = { script: '/Users/a/Todos/tudu-mcp.mjs', root: '/Users/a/Todos', hasTasks: true, env: {}, out: (t) => lines.push(t) };
  const run = (command, args) => {
    calls.push([command, ...args].join(' '));
    if (args[1] === 'remove') throw new Error('No MCP server named tudu');
  };
  assert.equal(setup({ ...base, kind: 'claude', run }), 0);
  assert.deepEqual(calls, ['claude mcp remove tudu -s user', 'claude mcp add tudu -s user -- node /Users/a/Todos/tudu-mcp.mjs']);
  assert.match(lines.join(''), /connected to Claude Code, for the folder \/Users\/a\/Todos/);

  lines.length = 0;
  assert.equal(setup({ ...base, kind: 'json' }), 0);
  assert.deepEqual(JSON.parse(lines.join('').slice(lines.join('').indexOf('{'))), { mcpServers: { tudu: { command: 'node', args: ['/Users/a/Todos/tudu-mcp.mjs'] } } });

  assert.equal(setup({ ...base, kind: 'claude', hasTasks: false }), 1);
  assert.equal(setup({ ...base, kind: 'other' }), 1);
  const missing = Object.assign(new Error('spawn claude ENOENT'), { code: 'ENOENT' });
  lines.length = 0;
  assert.equal(setup({ ...base, kind: 'claude', run: () => { throw missing; } }), 1);
  assert.match(lines.join(''), /setup json/);
});

test('TUDU_DIR and TUDU_CONFIRM set for the setup are passed on', () => {
  const env = { TUDU_DIR: '/x/Todos', TUDU_CONFIRM: 'client' };
  assert.deepEqual(claudeArgs('/s.mjs', env), ['mcp', 'add', 'tudu', '-s', 'user', '-e', 'TUDU_DIR=/x/Todos', '-e', 'TUDU_CONFIRM=client', '--', 'node', '/s.mjs']);
  assert.deepEqual(JSON.parse(mcpJson('/s.mjs', env)).mcpServers.tudu.env, env);
});

test('the built connector serves the folder it is in, with no TUDU_DIR', () => {
  const root = mkdtempSync(join(tmpdir(), 'tudu-connector-'));
  writeFileSync(join(root, 'todos.json'), JSON.stringify({ tasks: [{ id: 't1', title: 'Call Ana' }], fields: [] }));
  copyFileSync(new URL('../vendor/tudu-mcp.mjs', import.meta.url), join(root, 'tudu-mcp.mjs'));
  const input = [
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } },
    { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'list_tasks', arguments: {} } },
  ].map((m) => JSON.stringify(m)).join('\n');
  const { TUDU_DIR, ...env } = process.env;
  const out = execFileSync(process.execPath, [join(root, 'tudu-mcp.mjs')], { input, env, encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] });
  const answer = JSON.parse(out.trim().split('\n')[1]);
  assert.match(answer.result.content[0].text, /Call Ana/);
  assert.match(readFileSync(join(root, 'tudu-mcp.mjs'), 'utf8'), /^#!\/usr\/bin\/env node\n\/\/ TuDú MCP connector/);
  rmSync(root, { recursive: true });
});
