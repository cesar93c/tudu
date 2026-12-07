// Settings › "MCP Connector": lets an AI app that supports MCP read and change the tasks and notes.
// TuDú puts the connector (tudu-mcp.mjs, the server in mcp/) in the folder it saves to, and it serves
// that same folder, so there is nothing to type: one Terminal line finds it and registers it.
// Without a folder there's nothing to connect to.

import { CONNECTOR_FILE, setupCommand, syncConnector } from '../connector.js';
import { folderSupported } from '../storage.js';
import { fill, h, icon } from './dom.js';

const KEY = 'simple-todo:mcp-setup';
const NODE_URL = 'https://nodejs.org/en/download';

/** @returns {'claude' | 'json'} the format last picked (remembered in this browser) */
function loadFormat() {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '{}')?.format === 'json' ? 'json' : 'claude';
  } catch {
    return 'claude';
  }
}

/** @param {'claude' | 'json'} format */
function saveFormat(format) {
  try {
    localStorage.setItem(KEY, JSON.stringify({ format }));
  } catch {
    // Storage blocked: Claude Code next time.
  }
}

const FORMATS = {
  claude: { label: 'Claude Code', step: 'Run this once in Terminal, then restart Claude Code:' },
  json: { label: 'Other apps', step: 'Run this once in Terminal. It prints the settings to add to your AI app’s MCP settings (its mcpServers list), with your folder’s full path. Then restart the app:' },
};

/** What the pane shows depends on this; Settings redraws it when it changes. */
export const mcpPaneKey = (store) => `${store.folderName}|${store.status === 'needs-permission'}`;

/** Draws Settings › MCP Connector into the settings dialog's panel. @param {HTMLElement} panel */
export function renderMcpPane(panel, ctx) {
  const { store } = ctx;
  panel.dataset.mcpKey = mcpPaneKey(store);
  const requirement = h(
    'p',
    { class: 'mcp-requirement small' },
    h('strong', null, 'Needs Node.js'),
    ' 20 or later on this Mac (free). ',
    h('a', { class: 'text-link', href: NODE_URL, target: '_blank', rel: 'noopener noreferrer' }, 'Download Node.js', h('span', { class: 'visually-hidden' }, ' (opens in a new tab)')),
  );
  const rerender = () => panel.isConnected && renderMcpPane(panel, ctx);
  // After Choose folder / Reconnect / Try again the button is gone: focus what replaced it.
  const rerenderAndFocus = () => {
    rerender();
    /** @type {HTMLElement | null} */ (panel.querySelector('.mcp-status, .banner button'))?.focus();
  };

  if (!folderSupported) {
    return fill(panel,
      h('div', { class: 'banner small' }, h('p', null, h('strong', null, 'This browser can’t save to a folder. '), 'The connector works on the files in your TuDú folder: open TuDú in Chrome or Edge on your Mac and choose a folder there.')),
    );
  }
  if (!store.folderName) {
    return fill(panel,
      h(
        'div',
        { class: 'banner small' },
        h('p', null, h('strong', null, 'Choose a folder first. '), 'The connector works on the files in your TuDú folder, so your tasks and notes need to be saved to one.'),
        h('button', { type: 'button', class: 'btn primary', onclick: () => store.chooseFolder().then(rerenderAndFocus) }, icon('folder', 16), 'Choose folder'),
      ),
      requirement,
    );
  }
  if (store.status === 'needs-permission') {
    return fill(panel,
      h(
        'div',
        { class: 'banner small' },
        h('p', null, h('strong', null, `“${store.folderName}” needs access. `), 'Reconnect so TuDú can put the connector in it.'),
        h('button', { type: 'button', class: 'btn primary', onclick: () => store.reconnect().then(rerenderAndFocus) }, 'Reconnect'),
      ),
      requirement,
    );
  }

  let format = loadFormat();
  const folderName = store.folderName;
  // Where the connector is: written (or checked) every time this pane opens.
  const status = h('p', { class: 'mcp-status small', role: 'status', tabindex: '-1' }, `Adding the connector to “${folderName}”…`);
  syncConnector(store, true).then(
    (result) => {
      if (result === 'no-folder') return rerender();
      fill(status, icon('check', 14), h('span', null, 'The connector (', h('code', null, CONNECTOR_FILE), `) is in “${folderName}”. TuDú keeps it up to date.`));
    },
    (error) => {
      fill(status,
        h('span', null, `Couldn’t add the connector to “${folderName}”: ${error?.message ?? error}.`),
        h('button', { type: 'button', class: 'btn btn-sm', onclick: rerenderAndFocus }, 'Try again'),
      );
    },
  );

  const code = h('code', { id: 'mcp-command' });
  const step = h('p', { class: 'mcp-step', id: 'mcp-step' });
  const tabs = h('div', { class: 'seg mcp-format', role: 'group', 'aria-label': 'Format' });
  const fallback = h('p', { class: 'muted small mcp-fallback' });
  const update = () => {
    code.textContent = setupCommand(folderName, format);
    step.textContent = FORMATS[format].step;
    fill(fallback,
      'Not found? Spotlight doesn’t search every folder. In Terminal type ',
      h('code', null, 'node'),
      ' and a space, drag ',
      h('code', null, CONNECTOR_FILE),
      ` from “${folderName}” into the window, type `,
      h('code', null, ` setup ${format}`),
      ' and press Return.',
    );
    fill(tabs,
      Object.entries(FORMATS).map(([key, f]) =>
        h(
          'button',
          {
            type: 'button',
            class: 'seg-btn',
            'aria-pressed': String(key === format),
            onclick: () => {
              format = /** @type {'claude' | 'json'} */ (key);
              saveFormat(format);
              update();
              /** @type {HTMLElement | null} */ (tabs.querySelector('[aria-pressed="true"]'))?.focus();
            },
          },
          f.label,
        ),
      ),
    );
  };
  update();

  fill(panel,
    requirement,
    status,
    tabs,
    step,
    h(
      'div',
      { class: 'mcp-command' },
      h('pre', { 'aria-labelledby': 'mcp-step' }, code),
      h(
        'button',
        {
          type: 'button',
          class: 'btn btn-sm',
          onclick: async () => {
            try {
              await navigator.clipboard.writeText(code.textContent ?? '');
              ctx.toast('Copied');
            } catch {
              ctx.toast('Couldn’t copy: select the text and copy it');
            }
          },
        },
        icon('copy', 14),
        'Copy',
      ),
    ),
    fallback,
    h(
      'p',
      { class: 'muted small' },
      'Then ask your assistant things like “what’s overdue?” or “add a task to call Ana on Friday #ClientX”. Changes show up here when you come back to TuDú. Writing needs an app that can show a confirmation dialog (MCP elicitation). Details, tools and how to restore a backup: README → “Using TuDú from an AI assistant”.',
    ),
  );
}
