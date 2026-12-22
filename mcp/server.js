#!/usr/bin/env node
// TuDú's local MCP server: lets an AI assistant (Claude Code, or any MCP client that runs a local
// stdio server) read and change the tasks, notes and fields in the user's TuDú folder.
//
// TuDú puts it in that folder as one file, tudu-mcp.mjs (built from here by scripts/build-mcp.js),
// and the server works on the folder it's in:
//
//   node ~/Documents/Todos/tudu-mcp.mjs                 serve that folder
//   node ~/Documents/Todos/tudu-mcp.mjs setup claude    register it with Claude Code (or: setup json)
//   TUDU_DIR=~/Documents/Todos node mcp/server.js      from this repository: name the folder
//
// Speaks MCP (JSON-RPC 2.0, one message per line) on stdin/stdout; logs go to stderr.
// Write tools only prepare changes; apply_changes writes them after the user confirms in a dialog
// the client shows (MCP elicitation). See docs/specs/mcp.md.

import { existsSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { todayISO } from '../src/dates.js';
import { getNote } from '../src/notes.js';
import { OPERATIONS, createPending, preview, runOp } from './changes.js';
import { UserError } from './common.js';
import { commit, loadFolder, modifiedTime, plannedWrites, tasksJson } from './folder.js';
import { getNotes, listFields, listMeetingsToSummarize, listTasks, runView, searchNotes } from './read.js';
import { setup } from './setup.js';
import { INSTRUCTIONS, PROMPTS, TOOLS, promptMessages } from './tools.js';

const VERSION = '1.0.0';
const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];

/** @type {Record<string, (loaded: ReturnType<typeof loadFolder>, today: string, args: any) => object>} */
const READERS = {
  list_tasks: ({ data }, today, args) => listTasks(data, today, args),
  list_fields: ({ data }) => listFields(data),
  run_view: ({ data, own }, today, args) => runView(data, today, args, own),
  search_notes: ({ data, own }, today, args) => searchNotes(data, today, args, own),
  get_notes: ({ data, own }, today, args) => getNotes(data, today, args, own),
  list_meetings_to_summarize: ({ data, own }, today, args) => listMeetingsToSummarize(data, today, args, own),
};

/**
 * The server, independent of how messages travel (tests drive it directly).
 * @param {{ root: string, confirm?: 'dialog' | 'client', send: (message: object) => void,
 *   log?: (text: string) => void, today?: () => string, now?: () => Date }} options
 *   confirm: 'dialog' asks the user through the client (elicitation); 'client' relies on the
 *   client's own permission prompt for apply_changes (weaker, see the README).
 */
export function createServer({ root, confirm = 'dialog', send, log = () => {}, today = () => todayISO(), now = () => new Date() }) {
  const pending = createPending(() => now().getTime());
  let canAsk = false;
  let nextId = 1;
  /** Requests sent to the client, waiting for an answer. @type {Map<string | number, (message: any) => void>} */
  const waiting = new Map();

  /** Sends a request to the client and resolves with its answer. @param {string} method @param {object} params */
  function request(method, params) {
    const id = `tudu-${nextId++}`;
    return new Promise((resolve) => {
      waiting.set(id, resolve);
      send({ jsonrpc: '2.0', id, method, params });
    });
  }

  const textResult = (text, isError = false) => ({ content: [{ type: 'text', text }], ...(isError ? { isError: true } : {}) });
  const jsonResult = (value) => textResult(JSON.stringify(value));

  /** @param {string} name @param {any} args */
  async function callTool(name, args = {}) {
    const ctx = { today: today(), now: now().toISOString() };
    if (READERS[name]) return jsonResult(READERS[name](loadFolder(root), ctx.today, args));
    if (OPERATIONS[name]) return prepare({ tool: name, args }, ctx);
    if (name === 'apply_changes') return apply(args.ids, ctx);
    throw new UserError(`Unknown tool ${name}.`);
  }

  /** Runs a write tool on a copy and keeps it as a pending change. @param {{ tool: string, args: any }} op @param {{ today: string, now: string }} ctx */
  function prepare(op, ctx) {
    const loaded = loadFolder(root);
    const result = preview(loaded.data, op, withFolder(ctx, loaded));
    // The files this change was worked out from: todos.json, the notes it reads or changes, and
    // the user's copies of a meeting's summary or transcript it changes.
    const deps = { 'todos.json': loaded.times['todos.json'] ?? null };
    for (const id of [...result.notes, op.args?.id]) {
      const note = typeof id === 'string' ? getNote(loaded.data, id) : undefined;
      if (note?.file) deps[`notes/${note.file}`] = loaded.times[`notes/${note.file}`] ?? null;
    }
    for (const path of [...(result.files ?? []).map((f) => f.path), ...(result.reads ?? [])]) deps[path] = loaded.times[path] ?? null;
    const id = pending.add(op, result.summary, deps);
    return textResult(
      `Change ${id} (NOT applied yet):\n${result.summary.join('\n')}\n\nShow this to the user. To write it, call apply_changes with ["${id}"], together with any other changes you prepared for this request.`,
    );
  }

  /**
   * What a change needs to know about the folder besides the data: the user's copies of meeting
   * summaries and transcripts, and the names taken in notes/attachments/ (copied: a preview
   * mustn't change them).
   * @param {{ today: string, now: string }} ctx @param {ReturnType<typeof loadFolder>} loaded
   */
  const withFolder = (ctx, loaded) => ({ ...ctx, own: { ...loaded.own }, attachments: new Set(loaded.attachments) });

  /** @param {import('./changes.js').Change} change */
  const isStale = (change) => Object.entries(change.deps).some(([path, time]) => modifiedTime(root, path) !== time);

  /** @param {string[]} ids @param {{ today: string, now: string }} ctx */
  async function apply(ids, ctx) {
    if (!Array.isArray(ids) || !ids.length) throw new UserError('Give the ids of the changes to apply.');
    const { found, missing } = pending.take([...new Set(ids)]);
    if (missing.length) throw new UserError(`Unknown or expired change${missing.length > 1 ? 's' : ''}: ${missing.join(', ')}. Prepare ${missing.length > 1 ? 'them' : 'it'} again. Nothing was written.`);
    const stale = found.filter(isStale);
    if (stale.length) {
      stale.forEach((c) => pending.remove(c.id));
      throw new UserError(
        `The files changed since ${stale.map((c) => c.id).join(', ')} ${stale.length > 1 ? 'were' : 'was'} prepared (edited in TuDú or another app). Nothing was written. Prepare ${stale.length > 1 ? 'those changes' : 'it'} again (re-read first if needed).`,
      );
    }

    const message = `Apply ${found.length === 1 ? 'this change' : `these ${found.length} changes`} to TuDú?\n\n${found.map((c) => c.summary.join('\n')).join('\n\n')}`;
    if (confirm === 'dialog') {
      if (!canAsk) {
        throw new UserError(
          'This client can’t show a confirmation dialog (MCP elicitation), so nothing was written. Tell the user: either use a client that supports it (Claude Code does), or start the server with TUDU_CONFIRM=client and add a permission rule so the client always asks before apply_changes (see the TuDú README).',
        );
      }
      const answer = await request('elicitation/create', { message, requestedSchema: { type: 'object', properties: {} } });
      if (answer?.error) throw new UserError(`The confirmation dialog failed (${answer.error.message ?? 'unknown error'}). Nothing was written.`);
      const action = answer?.result?.action;
      if (action !== 'accept') return textResult(`The user ${action === 'decline' ? 'declined' : 'cancelled'}. Nothing was written. The changes are still prepared if they want to apply them later (for 30 minutes).`);
    }

    // Confirmed: work on the files as they are now.
    const loaded = loadFolder(root);
    const again = found.filter(isStale);
    if (again.length) throw new UserError(`The files changed while waiting for confirmation (${again.map((c) => c.id).join(', ')}). Nothing was written. Prepare the changes again.`);
    const notes = [];
    /** @type {Map<string, string>} the user's copies of meeting summaries and transcripts, by path */
    const files = new Map();
    const folderCtx = withFolder(ctx, loaded);
    for (const change of found) {
      const result = runOp(loaded.data, change.op, folderCtx);
      notes.push(...result.notes);
      for (const file of result.files ?? []) files.set(file.path, file.text);
    }
    if (tasksJson(loaded.data) !== loaded.json) loaded.data.updatedAt = ctx.now; // as the app does on every change
    const writes = [...[...files].map(([path, text]) => ({ path, text })), ...plannedWrites(loaded, notes)];
    const backup = writes.length ? commit(root, writes, now()) : null;
    found.forEach((c) => pending.remove(c.id));
    log(`applied ${found.map((c) => c.id).join(', ')}: ${writes.map((w) => w.path).join(', ') || 'nothing to write'}`);
    return textResult(
      writes.length
        ? `Applied. Written: ${writes.map((w) => w.path).join(', ')}. A copy of the previous files is in .tudu-backups/${backup}/. TuDú shows the changes when its window gets focus.`
        : 'Nothing needed writing (the files already had these values).',
    );
  }

  /** @param {any} message */
  async function handle(message) {
    const { id, method, params } = message;
    switch (method) {
      case 'initialize':
        canAsk = Boolean(params?.capabilities?.elicitation);
        return {
          protocolVersion: PROTOCOLS.includes(params?.protocolVersion) ? params.protocolVersion : PROTOCOLS[0],
          capabilities: { tools: {}, prompts: {} },
          serverInfo: { name: 'tudu', title: 'TuDú', version: VERSION },
          instructions: INSTRUCTIONS,
        };
      case 'ping':
        return {};
      case 'tools/list':
        return { tools: TOOLS };
      case 'tools/call':
        try {
          return await callTool(params?.name, params?.arguments ?? {});
        } catch (error) {
          if (error instanceof UserError) return textResult(error.message, true);
          log(`error in ${params?.name}: ${error?.stack ?? error}`);
          return textResult(`Unexpected error: ${error?.message ?? error}. Nothing was written.`, true);
        }
      case 'prompts/list':
        return { prompts: PROMPTS };
      case 'prompts/get': {
        const messages = promptMessages(params?.name, params?.arguments ?? {});
        if (!messages) throw Object.assign(new Error(`Unknown prompt ${params?.name}`), { code: -32602 });
        return { description: PROMPTS.find((p) => p.name === params.name)?.description, messages };
      }
      default:
        if (id === undefined) return undefined; // a notification: nothing to answer
        throw Object.assign(new Error(`Method not found: ${method}`), { code: -32601 });
    }
  }

  return {
    /** Takes one message from the client. @param {any} message */
    async receive(message) {
      if (message?.method === undefined && message?.id !== undefined) {
        // An answer to a request of ours.
        const resolve = waiting.get(message.id);
        waiting.delete(message.id);
        resolve?.(message);
        return;
      }
      try {
        const result = await handle(message);
        if (message.id !== undefined && message.id !== null) send({ jsonrpc: '2.0', id: message.id, result });
      } catch (error) {
        if (message.id !== undefined && message.id !== null) send({ jsonrpc: '2.0', id: message.id, error: { code: error.code ?? -32603, message: error.message } });
      }
    },
  };
}

/** The folder from TUDU_DIR ("~" allowed). @param {string | undefined} value */
export function folderFrom(value) {
  if (!value?.trim()) return null;
  return resolve(value.trim().replace(/^~(?=$|\/)/, homedir()));
}

// ---- Run as a program ------------------------------------------------------------

const self = fileURLToPath(import.meta.url);
const realPath = (/** @type {string} */ path) => {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
};

if (process.argv[1] && realPath(process.argv[1]) === realPath(self)) {
  // TUDU_DIR names the folder; without it, the folder this file is in (where TuDú puts tudu-mcp.mjs).
  const root = folderFrom(process.env.TUDU_DIR) ?? dirname(self);
  const hasTasks = existsSync(join(root, 'todos.json'));
  if (process.argv[2] === 'setup') {
    const env = {
      ...(process.env.TUDU_DIR ? { TUDU_DIR: root } : {}),
      ...(process.env.TUDU_CONFIRM === 'client' ? { TUDU_CONFIRM: 'client' } : {}),
    };
    const out = (/** @type {string} */ text) => process.stdout.write(text);
    process.exit(setup({ kind: process.argv[3], script: self, root, hasTasks, env, out }));
  }
  if (!hasTasks) {
    process.stderr.write(
      process.env.TUDU_DIR
        ? `TuDú MCP: there is no todos.json in ${root}. Set TUDU_DIR to the folder you chose in TuDú (it has todos.json in it).\n`
        : `TuDú MCP: there is no todos.json in ${root}. Use the tudu-mcp.mjs that TuDú puts in your folder (Settings › MCP Connector).\n`,
    );
    process.exit(1);
  }
  const confirm = process.env.TUDU_CONFIRM === 'client' ? 'client' : 'dialog';
  const server = createServer({
    root,
    confirm,
    send: (message) => process.stdout.write(`${JSON.stringify(message)}\n`),
    log: (text) => process.stderr.write(`TuDú MCP: ${text}\n`),
  });
  const lines = createInterface({ input: process.stdin });
  /** @type {Set<Promise<void>>} */
  const inFlight = new Set();
  lines.on('line', (line) => {
    if (!line.trim()) return;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })}\n`);
      return;
    }
    const handling = server.receive(message);
    inFlight.add(handling);
    void handling.finally(() => inFlight.delete(handling));
  });
  // Answer what's already been asked before exiting.
  lines.on('close', () => void Promise.allSettled([...inFlight]).then(() => process.exit(0)));
  process.stderr.write(`TuDú MCP: serving ${root}${confirm === 'client' ? ' (confirmation by the client’s permission prompt)' : ''}\n`);
}
