// `node tudu-mcp.mjs setup claude|json`: registers the connector with Claude Code, or prints the
// JSON entry other MCP apps take, with this file's real path. The browser can't see full paths,
// so TuDú's Settings › MCP Connector has the user run this instead of typing them.

import { execFileSync } from 'node:child_process';

/**
 * Environment the server is registered with: none for the tudu-mcp.mjs in the user's folder (it
 * serves the folder it's in); TUDU_DIR and TUDU_CONFIRM when they were set for the setup.
 * @typedef {Record<string, string>} Env
 */

/** The `claude mcp add` arguments. @param {string} script @param {Env} env */
export function claudeArgs(script, env) {
  return ['mcp', 'add', 'tudu', '-s', 'user', ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]), '--', 'node', script];
}

/** The "mcpServers" entry most MCP apps read from a JSON settings file. @param {string} script @param {Env} env */
export function mcpJson(script, env) {
  const entry = { command: 'node', args: [script], ...(Object.keys(env).length ? { env } : {}) };
  return JSON.stringify({ mcpServers: { tudu: entry } }, null, 2);
}

/**
 * Runs the setup and returns the exit code.
 * @param {{ kind: string | undefined, script: string, root: string, hasTasks: boolean, env: Env,
 *   out: (text: string) => void, run?: (command: string, args: string[], quiet: boolean) => void }} options
 */
export function setup({ kind, script, root, hasTasks, env, out, run = runCommand }) {
  if (!hasTasks) {
    out(`TuDú MCP: there is no todos.json in ${root}. This file has to stay in your TuDú folder, where TuDú puts it.\n`);
    return 1;
  }
  if (kind === 'json') {
    out(`Add this to your AI app’s MCP settings (its mcpServers list), then restart the app:\n\n${mcpJson(script, env)}\n`);
    return 0;
  }
  if (kind !== 'claude') {
    out('TuDú MCP: run `node tudu-mcp.mjs setup claude` (Claude Code) or `node tudu-mcp.mjs setup json` (other apps).\n');
    return 1;
  }
  try {
    // Replaces an earlier registration (e.g. one pointing at another folder).
    try {
      run('claude', ['mcp', 'remove', 'tudu', '-s', 'user'], true);
    } catch {
      // There was none.
    }
    run('claude', claudeArgs(script, env), false);
  } catch (error) {
    if (/** @type {any} */ (error)?.code === 'ENOENT') {
      out('TuDú MCP: Claude Code isn’t installed here (there is no `claude` command). For other apps, run this again with `setup json` instead of `setup claude`.\n');
    } else {
      out(`TuDú MCP: Claude Code couldn’t add the connector: ${/** @type {any} */ (error)?.message ?? error}\n`);
    }
    return 1;
  }
  out(`\nTuDú is connected to Claude Code, for the folder ${root}.\nRestart Claude Code, then ask it things like “what’s overdue?”.\n`);
  return 0;
}

/** @param {string} command @param {string[]} args @param {boolean} quiet */
function runCommand(command, args, quiet) {
  execFileSync(command, args, { stdio: quiet ? 'ignore' : 'inherit' });
}
