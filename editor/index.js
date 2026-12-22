// The note editor: Tiptap with Markdown in and out, built into vendor/editor.js by
// `npm run build:editor` (the app itself has no build step and loads that file when a note opens).
//
// What the app gets is createNoteEditor(): a small API so the rest of TuDú never touches Tiptap.
// The rules here were checked against notes from Obsidian and transcription apps:
//   - Markdown other apps write but this editor doesn't support ([[wikilinks]], [^footnotes],
//     > [!callouts], HTML) is shown read-only and saved back exactly as it was.
//   - Text is saved with as little escaping as possible: file_name, Q&A and emails stay as typed.
//   - #word and @word are tags (Obsidian-style); "# " at the start of a line is a heading.

import { Editor, Extension, InputRule, Mark, Node, getTextBetween, getTextSerializersFromSchema, markInputRule, wrappingInputRule } from '@tiptap/core';
import Document from '@tiptap/extension-document';
import Image from '@tiptap/extension-image';
import Link from '@tiptap/extension-link';
import { BulletList, ListItem, TaskItem, TaskList } from '@tiptap/extension-list';
import Paragraph from '@tiptap/extension-paragraph';
import { TableKit } from '@tiptap/extension-table';
import { Placeholder } from '@tiptap/extensions';
import { Markdown } from '@tiptap/markdown';
import { DOMSerializer, Fragment, Slice } from '@tiptap/pm/model';
import { AllSelection, Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import { canJoin } from '@tiptap/pm/transform';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import StarterKit from '@tiptap/starter-kit';
import Suggestion from '@tiptap/suggestion';

// ---- The title: the note's first line ---------------------------------------------
// It's edited as the first line of the text but saved apart (the file's header and name), so the
// Markdown body other apps read doesn't repeat it.

const NoteTitle = Node.create({
  name: 'noteTitle',
  content: 'text*',
  marks: '',
  defining: true,
  parseHTML: () => [{ tag: 'h1.note-title-line' }],
  renderHTML: () => ['h1', { class: 'note-title-line' }, 0],
});

/** The document is always: title, then the body. */
const NoteDocument = Document.extend({ content: 'noteTitle block+' });

// ---- Tags: #Project and @Owner chips, saved as plain "#ClientX" ------------------

const TAG_RE = /^([#@])([\p{L}\p{N}_][\p{L}\p{N}_/-]*)/u;
/** "#12" is an issue number, not a tag. */
const isNumber = (word) => /^\d+$/.test(word);

const Tag = Node.create({
  name: 'tag',
  group: 'inline',
  inline: true,
  atom: true,
  addOptions: () => ({ tagColor: () => null }),
  addAttributes: () => ({ char: { default: '#' }, label: { default: '' } }),
  parseHTML: () => [{ tag: 'span[data-tag]', getAttrs: (el) => ({ char: el.dataset.char, label: el.dataset.label }) }],
  renderHTML: ({ node }) => ['span', { 'data-tag': '', 'data-char': node.attrs.char, 'data-label': node.attrs.label }, node.attrs.char + node.attrs.label],
  renderText: ({ node }) => node.attrs.char + node.attrs.label,
  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement('span');
      const { char, label } = node.attrs;
      dom.className = `note-tag ${char === '@' ? 'note-tag-owner' : 'note-tag-project'}`;
      dom.dataset.tag = '';
      const color = this.options.tagColor(char, label);
      if (color) dom.style.setProperty('--chip', color);
      dom.textContent = char + label.replace(/_/g, ' ');
      return { dom };
    };
  },
  markdownTokenizer: {
    name: 'tag',
    level: 'inline',
    // Only at the start of a line or after a space, so emails, C# and URLs stay text.
    start: (src) => {
      const m = /(^|\s)[#@][\p{L}\p{N}_]/u.exec(src);
      return m ? m.index + m[1].length : -1;
    },
    tokenize: (src, tokens) => {
      const prev = tokens.at(-1);
      if (prev?.raw && !/\s$/.test(prev.raw)) return undefined;
      const m = TAG_RE.exec(src);
      if (!m || isNumber(m[2])) return undefined;
      return { type: 'tag', raw: m[0], char: m[1], label: m[2] };
    },
  },
  parseMarkdown: (token) => ({ type: 'tag', attrs: { char: token.char, label: token.label } }),
  renderMarkdown: (node) => node.attrs.char + node.attrs.label,
});

// ---- Content kept verbatim ----------------------------------------------------

// [[wikilinks]], [^footnotes], [!callout] markers, and inline HTML tags such as <mark> or <kbd>.
const RAW_INLINE_RE = /^(\[\[[^\]\n]+\]\]|\[\^[^\]\n]+\](?!:)|\[![\w-]+\][+-]?|<\/?[a-zA-Z][\w-]*(?:\s[^<>\n]*)?\/?>)/;
const RAW_NOTE = 'From another app: kept as written';

/** Syntax from Obsidian and inline HTML: shown read-only and saved exactly as it was. */
const RawInline = Node.create({
  name: 'rawInline',
  group: 'inline',
  inline: true,
  atom: true,
  addAttributes: () => ({ text: { default: '' } }),
  parseHTML: () => [{ tag: 'span[data-raw]', getAttrs: (el) => ({ text: el.textContent }) }],
  renderHTML: ({ node }) => ['span', { 'data-raw': '', class: 'note-raw', title: RAW_NOTE, 'aria-description': RAW_NOTE }, node.attrs.text],
  renderText: ({ node }) => node.attrs.text,
  markdownTokenizer: {
    name: 'rawInline',
    level: 'inline',
    start: (src) => src.search(/\[[[^!]|<\/?[a-zA-Z]/),
    tokenize: (src) => {
      // <u>…</u> is underline, which the editor supports (Apple Notes' ⌘U).
      if (/^<u>/i.test(src) && /<\/u>/i.test(src)) return undefined;
      const m = RAW_INLINE_RE.exec(src);
      return m ? { type: 'rawInline', raw: m[0], text: m[0] } : undefined;
    },
  },
  parseMarkdown: (token) => ({ type: 'rawInline', attrs: { text: token.text } }),
  renderMarkdown: (node) => node.attrs.text,
});

/** HTML blocks and footnote definitions: shown read-only, saved as they are. */
const RawBlock = Node.create({
  name: 'rawBlock',
  group: 'block',
  atom: true,
  addAttributes: () => ({ text: { default: '' } }),
  parseHTML: () => [{ tag: 'pre[data-raw]', getAttrs: (el) => ({ text: el.textContent }) }],
  renderHTML: ({ node }) => ['pre', { 'data-raw': '', class: 'note-raw-block', title: RAW_NOTE, 'aria-description': RAW_NOTE }, node.attrs.text],
  markdownTokenizer: {
    name: 'rawBlock',
    level: 'block',
    start: (src) => src.search(/^(<[a-zA-Z!]|\[\^[^\]\n]+\]:)/m),
    tokenize: (src) => {
      const m = /^(?:<[a-zA-Z!]|\[\^[^\]\n]+\]:)[^]*?(?=\n\s*\n|$(?![^]))/.exec(src);
      return m ? { type: 'rawBlock', raw: m[0], text: m[0] } : undefined;
    },
  },
  parseMarkdown: (token) => ({ type: 'rawBlock', attrs: { text: token.text } }),
  renderMarkdown: (node) => node.attrs.text,
});

// ---- Clean Markdown output ------------------------------------------------------

/** Escape only what would change meaning when read back. @param {string} text */
function minimalEscape(text) {
  return text
    .replace(/[\\`*[\]~]/g, '\\$&')
    // "==word==" typed as text mustn't read back as a highlight.
    .replace(/==(?=[^\s=])/g, '\\==')
    .replace(/(^|[^\p{L}\p{N}])_|_(?=$|[^\p{L}\p{N}])/gu, (m) => m.replace('_', '\\_'))
    .replace(/&(?=#?\w+;)/g, '&amp;')
    .replace(/<(?=[a-zA-Z/!?])/g, '&lt;');
}

const CleanMarkdown = Extension.create({
  name: 'cleanMarkdown',
  priority: 50, // after Markdown (100), which creates editor.markdown
  onBeforeCreate() {
    const manager = /** @type {any} */ (this.editor).markdown;
    if (!manager) return;
    const original = manager.encodeTextForMarkdown.bind(manager);
    manager.encodeTextForMarkdown = (text, node, parent) => {
      const isCode = original('`', node, parent) === '`'; // the original leaves code untouched
      return isCode ? text : minimalEscape(text);
    };
  },
});

/** A paragraph that literally starts with "# ", "- ", "1) " or ">", or is "---", must stay a paragraph. */
const SafeParagraph = Paragraph.extend({
  renderMarkdown(node, h, ctx) {
    const out = this.parent?.(node, h, ctx) ?? '';
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(out)) return out.replace(/^(\s*)/, '$1\\');
    return out.replace(/^(\s*)(#{1,6}(?=\s|$)|[-+](?=\s)|\d+(?=[.)]\s)|>)/gm, (m, sp, mark) =>
      /^\d/.test(mark) ? `${sp}${mark}\\` : `${sp}\\${mark}`,
    );
  },
});

/** A link whose text is its own address (a typed email or URL) is saved bare, as typed. */
const BareLink = Link.extend({
  renderMarkdown(node, h, ctx) {
    const text = ctx?.meta?.markText; // marks render around a placeholder; the text comes here
    const href = node.attrs?.href ?? '';
    if (text && (href === text || href === `mailto:${text}`)) return h.renderChildren(node);
    return this.parent?.(node, h, ctx);
  },
});

/** The "- [ ] " habit: "- " makes a bullet, then "[ ] " or "[x] " turns it into a checkbox. */
const BulletToCheckbox = Extension.create({
  name: 'bulletToCheckbox',
  addInputRules() {
    return [
      new InputRule({
        find: /^\[( |x)?\]\s$/,
        handler: ({ state, range, match, chain }) => {
          const $from = state.doc.resolve(range.from);
          if ($from.depth < 2 || $from.node(-1).type.name !== 'listItem') return null;
          chain().deleteRange(range).toggleTaskList().updateAttributes('taskItem', { checked: match[1] === 'x' }).run();
        },
      }),
    ];
  },
});

// ---- Apple Notes styles ------------------------------------------------------------
// Each one is saved in a Markdown form Obsidian also reads (docs/specs/apple-notes-editing.md).

/** "==text==": opening == right before a non-space, closing == right after one. */
const HIGHLIGHT_RE = /^==(?=[^\s=])([^\n]*?[^\s\\=])==(?!=)/;

/** Highlight, saved as ==text== (Obsidian's highlight). One color. */
const Highlight = Mark.create({
  name: 'highlight',
  parseHTML: () => [{ tag: 'mark' }],
  renderHTML: () => ['mark', { class: 'note-highlight' }, 0],
  addInputRules() {
    return [markInputRule({ find: /(?:^|\s)(==(?!\s)([^=\n]+?)(?<!\s)==)$/, type: this.type })];
  },
  markdownTokenizer: {
    name: 'highlight',
    level: 'inline',
    start: (src) => src.indexOf('=='),
    tokenize: (src, _tokens, lexer) => {
      const m = HIGHLIGHT_RE.exec(src);
      return m ? { type: 'highlight', raw: m[0], text: m[1], tokens: lexer.inlineTokens(m[1]) } : undefined;
    },
  },
  parseMarkdown: (token, helpers) => helpers.applyMark('highlight', helpers.parseInline(token.tokens ?? [])),
  renderMarkdown: (node, h) => `==${h.renderChildren(node)}==`,
});

/**
 * Two plain list types, like Apple Notes: "* " bulleted (•) and "- " dashed (–). The marker is the
 * list's attribute and the file keeps it, so Obsidian shows the same list.
 */
const MarkedBulletList = BulletList.extend({
  addAttributes() {
    return {
      marker: {
        // Pasted lists from web pages and other apps are bullets.
        default: '*',
        parseHTML: (el) => (el.getAttribute('data-marker') === '-' ? '-' : '*'),
        renderHTML: (attrs) => ({ 'data-marker': attrs.marker }),
      },
    };
  },
  parseMarkdown: (token, helpers) => {
    if (token.type !== 'list' || token.ordered) return [];
    const marker = /^\s*([-+*])/.exec(token.raw ?? '')?.[1] === '*' ? '*' : '-';
    return { type: 'bulletList', attrs: { marker }, content: token.items ? helpers.parseChildren(token.items) : [] };
  },
  // Apple's ⇧⌘7 / ⇧⌘8 are set in AppleKeys.
  addKeyboardShortcuts: () => ({}),
  addInputRules() {
    const markerOf = (match) => (match[1] === '*' ? '*' : '-');
    return [
      wrappingInputRule({
        find: /^\s*([-+*])\s$/,
        type: this.type,
        getAttributes: (match) => ({ marker: markerOf(match) }),
        // A dashed list right after a bulleted one stays its own list (and the other way round).
        joinPredicate: (match, node) => node.attrs.marker === markerOf(match),
      }),
    ];
  },
});

/** A bulleted list's items are written "* ", a dashed list's "- ". */
const MarkedListItem = ListItem.extend({
  renderMarkdown(node, h, ctx) {
    const out = this.parent?.(node, h, ctx) ?? '';
    return ctx?.parentType === 'bulletList' && ctx?.meta?.parentAttrs?.marker === '*' ? out.replace(/^- /, '* ') : out;
  },
});

// ---- Collapsible sections -----------------------------------------------------------
// A heading folds everything under it up to the next heading of its level or higher. Nothing is
// written to the file: which sections are folded is remembered by the app, by heading text.

const foldKey = new PluginKey('fold');

/** The body's top-level headings, with where their section ends. */
function sections(doc) {
  /** @type {{ node: any, pos: number }[]} */
  const tops = [];
  doc.forEach((node, pos) => tops.push({ node, pos }));
  /** @type {{ pos: number, level: number, from: number, end: number, text: string }[]} */
  const out = [];
  tops.forEach(({ node, pos }, i) => {
    if (node.type.name !== 'heading') return;
    const level = node.attrs.level;
    const next = tops.slice(i + 1).find((t) => t.node.type.name === 'heading' && t.node.attrs.level <= level);
    out.push({ pos, level, from: pos + node.nodeSize, end: next ? next.pos : doc.content.size, text: node.textContent });
  });
  return out;
}

/** The section the cursor is in: its heading, or the nearest heading above it. */
function sectionAt(doc, pos) {
  const all = sections(doc);
  return all.filter((s) => s.pos <= pos && pos <= s.end).at(-1) ?? null;
}

/** @param {(texts: string[]) => void} onFold */
function foldPlugin(onFold) {
  const chevron = (folded) => (view, getPos) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'note-fold';
    button.contentEditable = 'false';
    button.tabIndex = -1; // keyboard: Aa › Collapse section
    button.setAttribute('aria-label', folded ? 'Expand section' : 'Collapse section');
    button.setAttribute('aria-expanded', String(!folded));
    button.title = folded ? 'Expand section' : 'Collapse section';
    button.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';
    button.addEventListener('mousedown', (e) => e.preventDefault());
    button.addEventListener('click', (e) => {
      e.preventDefault();
      const pos = getPos();
      if (typeof pos === 'number') view.dispatch(view.state.tr.setMeta(foldKey, { toggle: pos - 1 }));
    });
    return button;
  };
  return new Plugin({
    key: foldKey,
    state: {
      init: () => /** @type {number[]} */ ([]),
      apply(tr, folded, _old, state) {
        const meta = tr.getMeta(foldKey);
        let next = folded.map((pos) => tr.mapping.map(pos)).filter((pos) => state.doc.nodeAt(pos)?.type.name === 'heading');
        if (meta?.texts) {
          const wanted = [...meta.texts];
          next = sections(state.doc)
            .filter((s) => {
              const i = wanted.indexOf(s.text);
              return i >= 0 && wanted.splice(i, 1);
            })
            .map((s) => s.pos);
        }
        if (meta?.toggle != null) next = next.includes(meta.toggle) ? next.filter((p) => p !== meta.toggle) : [...next, meta.toggle];
        if (meta?.expandAll) next = [];
        // The cursor never sits in hidden text: moving into a folded section opens it.
        const { selection } = state;
        if (!(selection instanceof AllSelection) && next.length) {
          const all = sections(state.doc);
          next = next.filter((pos) => {
            const s = all.find((x) => x.pos === pos);
            return !s || !(selection.head > s.from && selection.head <= s.end);
          });
        }
        return next.length === folded.length && next.every((p, i) => p === folded[i]) ? folded : next;
      },
    },
    view: () => ({
      update(view, prev) {
        const now = foldKey.getState(view.state);
        if (now === foldKey.getState(prev)) return;
        const texts = sections(view.state.doc).filter((s) => now.includes(s.pos)).map((s) => s.text);
        onFold(texts);
      },
    }),
    props: {
      decorations(state) {
        const folded = foldKey.getState(state);
        /** @type {Decoration[]} */
        const decos = [];
        for (const s of sections(state.doc)) {
          const isFolded = folded.includes(s.pos);
          decos.push(Decoration.widget(s.pos + 1, chevron(isFolded), { side: -1, key: `fold-${isFolded}`, ignoreSelection: true }));
          if (!isFolded) continue;
          decos.push(Decoration.node(s.pos, s.from, { class: 'is-folded' }));
          state.doc.nodesBetween(s.from, s.end, (node, pos) => {
            if (pos >= s.from && pos < s.end) decos.push(Decoration.node(pos, pos + node.nodeSize, { class: 'note-folded' }));
            return false;
          });
        }
        return DecorationSet.create(state.doc, decos);
      },
    },
  });
}

/**
 * While focus is in the Aa menu, the text that was selected stays tinted, so it's clear what a
 * style will apply to (the browser hides an unfocused selection).
 */
const blurKey = new PluginKey('blurSelection');
/**
 * Text without a title line (a meeting's Summary or Transcript, edited): the title line stays in
 * the document, empty and hidden, and the cursor and every change keep out of it.
 */
const Untitled = Extension.create({
  name: 'untitled',
  addProseMirrorPlugins: () => [
    new Plugin({
      key: new PluginKey('untitled'),
      // Nothing may write into the hidden line (Backspace at the start would join the text to it).
      filterTransaction: (tr) => !tr.docChanged || tr.doc.firstChild?.content.size === 0,
      appendTransaction: (_trs, _old, state) => {
        const bodyStart = state.doc.firstChild.nodeSize;
        const { from, $to, empty } = state.selection;
        if (from >= bodyStart) return null;
        const $body = state.doc.resolve(bodyStart);
        const selection = empty || $to.pos <= bodyStart ? TextSelection.near(state.doc.resolve(bodyStart + 1)) : TextSelection.between($body, $to);
        return state.tr.setSelection(selection).setMeta('addToHistory', false);
      },
    }),
  ],
});

const BlurSelection = Extension.create({
  name: 'blurSelection',
  addProseMirrorPlugins: () => [
    new Plugin({
      key: blurKey,
      state: { init: () => false, apply: (tr, focused) => tr.getMeta(blurKey) ?? focused },
      props: {
        handleDOMEvents: {
          focus: (view) => (view.dispatch(view.state.tr.setMeta(blurKey, true)), false),
          blur: (view) => (view.isDestroyed || view.dispatch(view.state.tr.setMeta(blurKey, false)), false),
        },
        decorations(state) {
          const { from, to, empty } = state.selection;
          if (blurKey.getState(state) || empty || state.selection instanceof AllSelection) return null;
          return DecorationSet.create(state.doc, [Decoration.inline(from, to, { class: 'note-blur-selection' })]);
        },
      },
    }),
  ],
});

// ---- Copying ---------------------------------------------------------------------
// What lands in the clipboard should look like the note: one line per line. ProseMirror's
// defaults put a blank line between every paragraph in the plain text, and give HTML paragraphs
// that email and Docs space apart while empty lines (<p></p>) vanish.

/**
 * The plain-text version: a line per line, lists marked "- ", "1. ", "- [ ] ", table cells
 * separated by tabs, and a blank line before a heading.
 * @param {import('@tiptap/pm/model').Fragment} fragment
 * @param {Record<string, any>} textSerializers
 */
function notePlainText(fragment, textSerializers) {
  /** @type {string[]} */
  const lines = [];
  const text = (node) => getTextBetween(node, { from: 0, to: node.content.size }, { textSerializers });
  const walk = (parent, indent) =>
    parent.forEach((node) => {
      const name = node.type.name;
      if (name === 'heading' && lines.length && lines.at(-1) !== '') lines.push('');
      if (node.isTextblock) {
        for (const line of text(node).split('\n')) lines.push(indent + line);
      } else if (name === 'bulletList' || name === 'orderedList' || name === 'taskList') {
        let n = node.attrs.start ?? 1;
        node.forEach((item) => {
          const mark = name === 'orderedList' ? `${n++}. ` : name === 'taskList' ? `- [${item.attrs.checked ? 'x' : ' '}] ` : '- ';
          const first = lines.length;
          const inner = indent + ' '.repeat(mark.length);
          walk(item, inner);
          if (lines.length > first) lines[first] = indent + mark + lines[first].slice(inner.length);
        });
      } else if (name === 'table') {
        node.forEach((row) => {
          const cells = [];
          row.forEach((cell) => cells.push(text(cell).replace(/\s*\n\s*/g, ' ')));
          lines.push(indent + cells.join('\t'));
        });
      } else if (name === 'blockquote') {
        walk(node, `${indent}> `);
      } else if (name === 'horizontalRule') {
        lines.push(`${indent}---`);
      } else if (name === 'image') {
        if (node.attrs.alt) lines.push(indent + node.attrs.alt);
      } else if (name === 'rawBlock') {
        for (const line of String(node.attrs.text ?? '').split('\n')) lines.push(indent + line);
      } else {
        walk(node, indent);
      }
    });
  walk(fragment, '');
  return lines.join('\n');
}

/** The HTML version: paragraphs without the gap email and Docs add, and empty lines kept. */
function clipboardSerializer(schema) {
  const base = DOMSerializer.fromSchema(schema);
  const style = 'margin:0';
  return new DOMSerializer(
    {
      ...base.nodes,
      paragraph: (node) => (node.content.size ? ['p', { style }, 0] : ['p', { style }, ['br']]),
    },
    base.marks,
  );
}

const NoteClipboard = Extension.create({
  name: 'noteClipboard',
  addProseMirrorPlugins() {
    const { schema } = this.editor;
    const textSerializers = getTextSerializersFromSchema(schema);
    return [
      new Plugin({
        key: new PluginKey('noteClipboard'),
        props: {
          clipboardSerializer: clipboardSerializer(schema),
          clipboardTextSerializer: (slice) => notePlainText(slice.content, textSerializers),
        },
      }),
    ];
  },
});

// ---- Images ---------------------------------------------------------------

/** Images show the file the app resolves (attachments/x.png → the file in the folder). */
const NoteImage = Image.extend({
  addOptions() {
    return { ...this.parent?.(), resolveImage: async () => null };
  },
  addNodeView() {
    return ({ node }) => {
      const dom = document.createElement('div');
      dom.className = 'note-image';
      const img = document.createElement('img');
      img.alt = node.attrs.alt ?? '';
      if (node.attrs.title) img.title = node.attrs.title;
      const missing = () => {
        dom.classList.add('missing');
        dom.textContent = node.attrs.alt || `Image not found: ${node.attrs.src}`;
      };
      img.onerror = missing;
      dom.append(img);
      this.options.resolveImage(node.attrs.src).then((url) => (url ? (img.src = url) : missing()), missing);
      return { dom };
    };
  },
});

// ---- Suggestions popup for #/@ ---------------------------------------------------

let popupCount = 0;

/** The list under the caret while typing #word or @word. Reuses the quick-add list styles. */
function suggestionPopup(editorDom) {
  /** @type {HTMLUListElement | null} */
  let el = null;
  let items = [];
  let active = 0;
  let pick = (_item) => {};
  let char = '#';
  const id = `note-suggest-${++popupCount}`;

  const close = () => {
    el?.remove();
    el = null;
    editorDom().removeAttribute('aria-controls');
    editorDom().removeAttribute('aria-activedescendant');
  };
  const draw = () => {
    if (!items.length) return close();
    if (!el) {
      el = document.createElement('ul');
      el.id = id;
      el.className = 'suggestions editor-suggest';
      el.setAttribute('role', 'listbox');
      el.setAttribute('aria-label', char === '@' ? 'Owners' : 'Projects');
      // Inside the open dialog so it isn't made inert by the modal.
      (editorDom().closest('dialog') ?? document.body).append(el);
    }
    el.replaceChildren(
      ...items.map((item, i) => {
        const li = document.createElement('li');
        li.id = `${id}-${i}`;
        li.setAttribute('role', 'option');
        li.setAttribute('aria-selected', String(i === active));
        li.className = `suggestion${item.create ? ' create' : ''}`;
        const mark = document.createElement('span');
        if (item.color) {
          mark.className = 'dot';
          mark.style.background = item.color;
        } else {
          mark.className = 'sigil';
          mark.textContent = char;
        }
        const label = document.createElement('span');
        label.className = 'suggestion-label';
        label.textContent = item.label;
        li.append(mark, label);
        if (item.hint) {
          const hint = document.createElement('span');
          hint.className = 'suggestion-hint';
          hint.textContent = item.hint;
          li.append(hint);
        }
        li.addEventListener('mousedown', (e) => {
          e.preventDefault();
          pick(item);
        });
        return li;
      }),
    );
    const dom = editorDom();
    // aria-expanded isn't allowed on a textbox; the active option is announced through activedescendant.
    dom.setAttribute('aria-controls', id);
    dom.setAttribute('aria-activedescendant', `${id}-${active}`);
  };
  const place = (rect) => {
    if (!el || !rect) return;
    const top = rect.bottom + 6 + el.offsetHeight > window.innerHeight ? rect.top - 6 - el.offsetHeight : rect.bottom + 6;
    el.style.top = `${Math.max(8, top)}px`;
    el.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - el.offsetWidth - 8))}px`;
  };

  return {
    onStart(props) {
      char = props.text?.[0] ?? '#';
      this.onUpdate(props);
    },
    onUpdate(props) {
      items = props.items;
      active = 0;
      pick = props.command;
      draw();
      place(props.clientRect?.());
    },
    onKeyDown({ event }) {
      if (!items.length) return false;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        active = (active + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        draw();
        return true;
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        pick(items[active]);
        return true;
      }
      if (event.key === 'Escape') {
        items = [];
        close();
        return true;
      }
      return false;
    },
    onExit: close,
  };
}

// ---- The editor ------------------------------------------------------------------

/**
 * @typedef {{ label: string, insert: string, color?: string, hint?: string, create?: boolean }} SuggestionItem
 * @param {{
 *   element: HTMLElement,
 *   title: string,
 *   markdown: string,
 *   placeholder?: string,
 *   onChange: (change: { title: string, body: string }) => void,
 *   suggest: (char: '#' | '@', query: string) => SuggestionItem[],
 *   onTag: (char: '#' | '@', item: SuggestionItem) => void,
 *   tagColor: (char: string, label: string) => string | null,
 *   resolveImage: (src: string) => Promise<string | null>,
 *   saveImages: (files: File[]) => Promise<string[]>,
 *   askLink: (current: string) => string | null,
 *   onEscape?: () => void,
 *   folded?: string[],
 *   onFold?: (headings: string[]) => void,
 *   onZoom?: (step: -1 | 0 | 1) => void,
 *   editable?: boolean,
 *   untitled?: boolean,
 *   label?: string,
 * }} options
 *   folded / onFold: the headings whose sections are collapsed (a view setting the app keeps);
 *   onZoom: ⇧⌘. bigger, ⇧⌘, smaller, ⇧⌘0 default text size.
 *   editable: false shows the text read-only (a meeting's summary or transcript); label names it.
 *   untitled: text without a title line (a meeting's summary or transcript, edited).
 */
export function createNoteEditor(options) {
  let changeTimer = 0;
  /** @type {Editor} */
  let editor;

  const suggestionKeys = { '#': new PluginKey('tag-#'), '@': new PluginKey('tag-@') };
  const suggesting = () => Object.values(suggestionKeys).some((key) => key.getState(editor.state)?.active);

  const tagSuggestions = Extension.create({
    name: 'tagSuggestions',
    addProseMirrorPlugins() {
      return /** @type {const} */ (['#', '@']).map((char) =>
        Suggestion({
          editor: this.editor,
          pluginKey: suggestionKeys[char],
          char,
          allowSpaces: false,
          // No tags in the title line.
          allow: ({ state, range }) => state.doc.resolve(range.from).parent.type.name !== 'noteTitle',
          items: ({ query }) => (!query || isNumber(query) ? [] : options.suggest(char, query)),
          command: ({ editor: ed, range, props }) => {
            options.onTag(char, props); // first, so a new value exists (with its color) when the chip draws
            ed.chain()
              .focus()
              .insertContentAt(range, [{ type: 'tag', attrs: { char, label: props.insert } }, { type: 'text', text: ' ' }])
              .run();
          },
          render: () => suggestionPopup(() => editor.view.dom),
        }),
      );
    },
  });

  /** A shortcut that runs a command; `when` limits it to where it applies (else the key goes on). */
  const key = (name, when) => () => (when && !when() ? false : (api.run(name), true));
  const inTable = () => editor.isActive('table');
  // Apple Notes' shortcuts (docs/specs/apple-notes-editing.md). Ahead of Tiptap's own, some of
  // which use the same keys for other things (⇧⌘B was quote, ⇧⌘7 numbered, ⇧⌘9 checklist).
  const appleKeys = Extension.create({
    name: 'appleKeys',
    priority: 1000,
    addKeyboardShortcuts: () => ({
      'Mod-k': key('link'),
      'Mod-Shift-t': key('title'),
      'Mod-Shift-h': key('heading'),
      'Mod-Shift-j': key('subheading'),
      'Mod-Shift-b': key('body'),
      'Mod-Shift-m': key('mono'),
      'Mod-Shift-7': key('bullet'),
      'Mod-Shift-8': key('dashed'),
      'Mod-Shift-9': key('ordered'),
      'Mod-Shift-l': key('check'),
      'Mod-Shift-u': key('toggleChecked', () => inList('taskList')),
      "Mod-'": key('quote'),
      'Mod-]': key('indent'),
      'Mod-[': key('outdent'),
      Tab: key('indent', () => !inTable() && canIndent()),
      'Ctrl-Mod-ArrowUp': key('moveUp', () => !!itemAt()),
      'Ctrl-Mod-ArrowDown': key('moveDown', () => !!itemAt()),
      'Mod-l': key('divider'),
      'Alt-Mod-t': key('table'),
      'Alt-Mod-ArrowUp': key('rowAbove', inTable),
      'Alt-Mod-ArrowDown': key('rowBelow', inTable),
      'Alt-Mod-ArrowLeft': key('columnLeft', inTable),
      'Alt-Mod-ArrowRight': key('columnRight', inTable),
      'Mod-Shift-x': key('strike'),
      'Mod-Shift-e': key('highlight'),
      'Mod-Shift-.': () => (options.onZoom?.(1), true),
      'Mod-Shift-,': () => (options.onZoom?.(-1), true),
      'Mod-Shift-0': () => (options.onZoom?.(0), true),
    }),
  });

  // ⌘-click a checkbox: check the whole checklist, or uncheck it if it was all checked (Apple).
  const checkAllOnCommandClick = (event) => {
    const box = /** @type {HTMLElement} */ (event.target);
    if (!(event.metaKey || event.ctrlKey) || !box.matches?.('ul[data-type="taskList"] > li input[type="checkbox"]')) return;
    event.preventDefault();
    event.stopPropagation();
    const li = /** @type {HTMLElement} */ (box.closest('li'));
    const pos = editor.view.posAtDOM(li, 0);
    const list = checklistAround(editor.state.doc.resolve(pos));
    if (!list) return;
    let allChecked = true;
    list.node.descendants((n) => void (n.type.name === 'taskItem' && !n.attrs.checked && (allChecked = false)));
    setChecked(list, !allChecked);
  };

  // ProseMirror swallows Escape, so a dialog around the editor would never close. While a #/@
  // suggestion is active, Escape is left to it (it closes the list and keeps the text).
  const escape = Extension.create({
    name: 'escapeToClose',
    addKeyboardShortcuts: () => ({
      Escape: () => {
        if (suggesting()) return false;
        options.onEscape?.();
        return true;
      },
    }),
  });

  async function insertImages(files) {
    const images = files.filter((f) => f.type.startsWith('image/'));
    if (!images.length) return false;
    const paths = await options.saveImages(images);
    // Each image on its own line, and the cursor on a new line below, so typing doesn't replace it.
    // The file name is the starting description (alt text): "Screenshot 2026-11-28 at 10.04".
    const content = paths.map((src, i) => ({ type: 'image', attrs: { src, alt: images[i]?.name.replace(/\.[a-z0-9]+$/i, '') ?? '' } }));
    editor.chain().focus().insertContent([...content, { type: 'paragraph' }]).run();
    return true;
  }

  const editable = options.editable !== false;
  const untitled = Boolean(options.untitled) || !editable;
  editor = new Editor({
    element: options.element,
    editable,
    // NoteClipboard writes the plain text instead.
    enableCoreExtensions: { clipboardTextSerializer: false },
    extensions: [
      // All six heading levels, so Obsidian's #### stay headings.
      StarterKit.configure({ link: false, paragraph: false, document: false, bulletList: false, listItem: false }),
      MarkedBulletList,
      MarkedListItem,
      Highlight,
      NoteDocument,
      NoteTitle,
      SafeParagraph,
      BareLink.configure({ openOnClick: false, autolink: true, defaultProtocol: 'https' }),
      Markdown,
      CleanMarkdown,
      NoteImage.configure({ resolveImage: options.resolveImage }),
      TaskList,
      TaskItem.configure({ nested: true }),
      TableKit,
      Tag.configure({ tagColor: options.tagColor }),
      RawInline,
      RawBlock,
      BulletToCheckbox,
      NoteClipboard,
      tagSuggestions,
      appleKeys,
      Extension.create({ name: 'fold', addProseMirrorPlugins: () => [foldPlugin((texts) => options.onFold?.(texts))] }),
      BlurSelection,
      ...(untitled ? [Untitled] : []),
      escape,
      Placeholder.configure({
        showOnlyCurrent: false,
        // "Title" on an empty first line; the hint on the body while it's a single empty line.
        placeholder: ({ editor: ed, node, pos }) => {
          if (node.type.name === 'noteTitle') return 'Title';
          const doc = ed.state.doc;
          return doc.childCount === 2 && pos === doc.firstChild.nodeSize ? options.placeholder ?? '' : '';
        },
      }),
    ],
    editorProps: {
      attributes: {
        class: ['note-body', untitled ? 'note-untitled' : '', editable ? '' : 'note-readonly'].filter(Boolean).join(' '),
        role: 'textbox',
        'aria-multiline': 'true',
        'aria-label': options.label ?? 'Note text',
        ...(editable ? { spellcheck: 'true' } : { 'aria-readonly': 'true' }),
      },
      handlePaste: (_view, event) => {
        const files = [...(event.clipboardData?.files ?? [])];
        if (!files.some((f) => f.type.startsWith('image/'))) return false;
        event.preventDefault();
        void insertImages(files);
        return true;
      },
      handleDrop: (_view, event) => {
        const files = [...(event.dataTransfer?.files ?? [])];
        if (!files.some((f) => f.type.startsWith('image/'))) return false;
        event.preventDefault();
        void insertImages(files);
        return true;
      },
      // ⌘-click (Ctrl-click) opens a web or email link; a plain click places the cursor to edit it.
      handleClick: (_view, _pos, event) => {
        const link = /** @type {HTMLAnchorElement | null} */ (/** @type {HTMLElement} */ (event.target).closest?.('a[href]'));
        if (!link || !(event.metaKey || event.ctrlKey)) return false;
        if (/^(https?|mailto):/i.test(link.href)) window.open(link.href, '_blank', 'noopener');
        return true;
      },
    },
  });

  /** The note as the app stores it: the first line is the title, the rest the Markdown body. */
  const current = () => {
    const json = editor.getJSON();
    const [first, ...rest] = json.content ?? [];
    const title = (first?.content ?? []).map((t) => t.text ?? '').join('').replace(/\s+/g, ' ').trim();
    const body = /** @type {any} */ (editor).markdown.serialize({ type: 'doc', content: rest });
    return { title, body };
  };
  const emitChange = () => {
    clearTimeout(changeTimer);
    changeTimer = 0;
    options.onChange(current());
  };

  // Title line + the parsed body (a body that's empty still gets one line to write in).
  const parsed = /** @type {any} */ (editor).markdown.parse(options.markdown ?? '');
  editor.commands.setContent(
    {
      type: 'doc',
      content: [
        { type: 'noteTitle', content: options.title ? [{ type: 'text', text: options.title }] : [] },
        ...(parsed.content?.length ? parsed.content : [{ type: 'paragraph' }]),
      ],
    },
    { emitUpdate: false },
  );
  if (options.folded?.length) editor.view.dispatch(editor.state.tr.setMeta(foldKey, { texts: options.folded }).setMeta('addToHistory', false));
  editor.view.dom.addEventListener('click', checkAllOnCommandClick, true);
  editor.on('update', () => {
    clearTimeout(changeTimer);
    changeTimer = setTimeout(emitChange, 250);
  });

  // ---- Lists ----

  const LISTS = ['bulletList', 'orderedList', 'taskList'];
  /** The innermost list around a position (or of the given type). */
  function listAround($pos, type) {
    for (let d = $pos.depth; d > 0; d--) {
      const node = $pos.node(d);
      if (type ? node.type.name === type : LISTS.includes(node.type.name)) return { node, pos: $pos.before(d), depth: d };
    }
    return null;
  }
  /** The whole checklist around a position: the outermost one, nested items included. */
  function checklistAround($pos) {
    for (let d = 1; d <= $pos.depth; d++) if ($pos.node(d).type.name === 'taskList') return { node: $pos.node(d), pos: $pos.before(d), depth: d };
    return null;
  }
  const inList = (type, marker) => {
    const list = listAround(editor.state.selection.$from);
    return !!list && list.node.type.name === type && (marker == null || list.node.attrs.marker === marker);
  };
  /** The list or checklist item the cursor is in. */
  function itemAt() {
    const { $from } = editor.state.selection;
    for (let d = $from.depth; d > 0; d--) {
      const name = $from.node(d).type.name;
      if (name === 'listItem' || name === 'taskItem') return { node: $from.node(d), depth: d, $from };
    }
    return null;
  }
  const itemType = () => itemAt()?.node.type.name ?? 'listItem';
  const canIndent = () => !!itemAt() && editor.can().sinkListItem(itemType());

  /** Joins the bulleted/dashed list at the cursor with a neighbour of the same marker. */
  function joinSameMarker(tr, marker) {
    for (const side of ['before', 'after']) {
      const list = listAround(tr.selection.$from, 'bulletList');
      if (!list) return true;
      const at = side === 'before' ? list.pos : list.pos + list.node.nodeSize;
      const $at = tr.doc.resolve(at);
      const other = side === 'before' ? $at.nodeBefore : $at.nodeAfter;
      if (other?.type.name === 'bulletList' && other.attrs.marker === marker && canJoin(tr.doc, at)) tr.join(at);
    }
    return true;
  }

  /**
   * Bulleted (*) or dashed (-): on, off, switched over from the other kind, or converted from a
   * numbered list or checklist. Tiptap's toggle isn't used to turn it on: it joins the new list
   * with any list next to it, whatever its marker.
   */
  function setBulletList(chain, marker) {
    const list = listAround(editor.state.selection.$from);
    if (list?.node.type.name === 'bulletList') {
      if (list.node.attrs.marker === marker) return chain.toggleBulletList();
      return chain.command(({ tr }) => (tr.setNodeAttribute(list.pos, 'marker', marker), joinSameMarker(tr, marker)));
    }
    if (!list) return chain.wrapInList('bulletList', { marker }).command(({ tr }) => joinSameMarker(tr, marker));
    return chain.command(({ tr }) => {
      const { schema } = editor;
      const items = [];
      list.node.forEach((item) => items.push(item.type.name === 'listItem' ? item : schema.nodes.listItem.create(null, item.content)));
      const { from, to } = tr.selection;
      // Same sizes (one wrapper per item), so the cursor stays where it was.
      tr.replaceWith(list.pos, list.pos + list.node.nodeSize, schema.nodes.bulletList.create({ marker }, items));
      tr.setSelection(TextSelection.create(tr.doc, from, to));
      return joinSameMarker(tr, marker);
    });
  }

  /** Indent, keeping a dashed list's sub-items dashed (ProseMirror would make them bullets). */
  function indent(chain) {
    const marker = listAround(editor.state.selection.$from)?.node.attrs.marker;
    return chain
      .sinkListItem(itemType())
      .command(({ tr }) => {
        const list = listAround(tr.selection.$from, 'bulletList');
        if (marker && list && list.node.attrs.marker !== marker) tr.setNodeAttribute(list.pos, 'marker', marker);
        return true;
      });
  }

  /** ⌃⌘↑ / ⌃⌘↓: swaps the item (with what's nested in it) with the one above or below. */
  function moveItem(dir) {
    const item = itemAt();
    if (!item) return;
    const { node, depth, $from } = item;
    const parent = $from.node(depth - 1);
    const index = $from.index(depth - 1);
    const sibling = parent.maybeChild(index + dir);
    if (!sibling) return;
    const start = $from.before(depth);
    const { from, to } = editor.state.selection;
    const tr = editor.state.tr;
    if (dir < 0) tr.replaceWith(start - sibling.nodeSize, start + node.nodeSize, Fragment.fromArray([node, sibling]));
    else tr.replaceWith(start, start + node.nodeSize + sibling.nodeSize, Fragment.fromArray([sibling, node]));
    const shift = dir < 0 ? -sibling.nodeSize : sibling.nodeSize;
    tr.setSelection(TextSelection.create(tr.doc, from + shift, to + shift));
    editor.view.dispatch(tr.scrollIntoView());
  }

  /** Checks (or unchecks) every item of a checklist, nested ones included. */
  function setChecked(list, checked) {
    const tr = editor.state.tr;
    list.node.descendants((n, pos) => {
      if (n.type.name === 'taskItem' && n.attrs.checked !== checked) tr.setNodeAttribute(list.pos + 1 + pos, 'checked', checked);
    });
    if (tr.docChanged) editor.view.dispatch(tr);
  }

  /** ⇧⌘U: the selected checklist items flip; if some are unchecked, all become checked. */
  function toggleChecked() {
    const { state } = editor;
    const { from, to, $from } = state.selection;
    /** @type {number[]} */
    const items = [];
    state.doc.nodesBetween(from, to, (n, pos) => void (n.type.name === 'taskItem' && items.push(pos)));
    // The cursor's own item first; the nested ones are only included when selected.
    const own = itemAt();
    const list = own?.node.type.name === 'taskItem' ? [$from.before(own.depth)] : [];
    const targets = from === to ? list : items;
    if (!targets.length) return;
    const checked = targets.some((pos) => !state.doc.nodeAt(pos)?.attrs.checked);
    const tr = state.tr;
    for (const pos of targets) tr.setNodeAttribute(pos, 'checked', checked);
    editor.view.dispatch(tr);
  }

  // ---- Commands: the toolbar, the Aa menu and the shortcuts all run these ----

  /** @type {Record<string, (c: any) => any>} chain → chain, without .run() */
  const styles = {
    title: (c) => c.setHeading({ level: 1 }),
    heading: (c) => c.setHeading({ level: 2 }),
    subheading: (c) => c.setHeading({ level: 3 }),
    // Body: a plain line, out of any list, quote or Monostyled block.
    body: (c) => c.clearNodes(),
    mono: (c) => (editor.isActive('codeBlock') ? c : c.setCodeBlock()),
    bold: (c) => c.toggleBold(),
    italic: (c) => c.toggleItalic(),
    underline: (c) => c.toggleUnderline(),
    strike: (c) => c.toggleStrike(),
    highlight: (c) => c.toggleMark('highlight'),
    bullet: (c) => setBulletList(c, '*'),
    dashed: (c) => setBulletList(c, '-'),
    ordered: (c) => c.toggleOrderedList(),
    check: (c) => c.toggleTaskList(),
    quote: (c) => c.toggleBlockquote(),
    indent: (c) => indent(c),
    outdent: (c) => c.liftListItem(itemType()),
    divider: (c) => c.setHorizontalRule(),
    table: (c) => c.insertTable({ rows: 2, cols: 2, withHeaderRow: true }),
    rowAbove: (c) => c.addRowBefore(),
    rowBelow: (c) => c.addRowAfter(),
    columnLeft: (c) => c.addColumnBefore(),
    columnRight: (c) => c.addColumnAfter(),
    deleteRow: (c) => c.deleteRow(),
    deleteColumn: (c) => c.deleteColumn(),
    deleteTable: (c) => c.deleteTable(),
  };
  /** Commands that make their own change. @type {Record<string, () => void>} */
  const actions = {
    moveUp: () => moveItem(-1),
    moveDown: () => moveItem(1),
    toggleChecked,
    checkAll: () => {
      const list = checklistAround(editor.state.selection.$from);
      if (list) setChecked(list, true);
    },
    uncheckAll: () => {
      const list = checklistAround(editor.state.selection.$from);
      if (list) setChecked(list, false);
    },
    fold: () => {
      const section = sectionAt(editor.state.doc, editor.state.selection.from);
      if (!section) return;
      // Folding from inside the section puts the cursor on its heading (it can't stay hidden).
      const tr = editor.state.tr.setMeta(foldKey, { toggle: section.pos });
      if (editor.state.selection.from > section.from) tr.setSelection(TextSelection.create(tr.doc, section.from - 1));
      editor.view.dispatch(tr);
    },
    expandAll: () => editor.view.dispatch(editor.state.tr.setMeta(foldKey, { expandAll: true })),
  };

  /**
   * A selection that starts in the title line (⌘A, or ⇧-selecting up to the top) is styled from
   * the body's start: the title takes no styles, and with it in the range most commands refuse.
   */
  const bodySelection = (c) =>
    c.command(({ tr }) => {
      const bodyStart = tr.doc.firstChild.nodeSize;
      const { from, $to, empty } = tr.selection;
      if (!empty && from < bodyStart && $to.pos > bodyStart) tr.setSelection(TextSelection.between(tr.doc.resolve(bodyStart), $to));
      return true;
    });
  const commands = {
    ...Object.fromEntries(Object.entries(styles).map(([name, apply]) => [name, (focus) => apply(bodySelection(focus ? editor.chain().focus() : editor.chain())).run()])),
    ...Object.fromEntries(Object.entries(actions).map(([name, act]) => [name, (focus) => (act(), focus && editor.commands.focus())])),
    link: () => {
      const current = editor.getAttributes('link').href ?? '';
      const url = options.askLink(current);
      if (url === null) return editor.commands.focus();
      if (!url.trim()) return editor.chain().focus().extendMarkRange('link').unsetLink().run();
      // "mailto:…" and "https://…" as given; anything else ("example.com", "localhost:3000") is a web address.
      const href = /^(https?:\/\/|mailto:)/i.test(url.trim()) ? url.trim() : `https://${url.trim().replace(/^\/+/, '')}`;
      if (editor.state.selection.empty && !editor.isActive('link')) {
        return editor.chain().focus().insertContent({ type: 'text', text: url.trim(), marks: [{ type: 'link', attrs: { href } }] }).run();
      }
      return editor.chain().focus().extendMarkRange('link').setLink({ href }).run();
    },
  };
  /** The paragraph style at the cursor, as the Aa menu names it. */
  const paragraphStyle = () => {
    const block = editor.state.selection.$from.parent;
    if (block.type.name === 'heading') return block.attrs.level === 1 ? 'title' : block.attrs.level === 2 ? 'heading' : 'subheading';
    if (block.type.name === 'codeBlock') return 'mono';
    return block.type.name === 'noteTitle' ? '' : 'body';
  };
  const activeChecks = {
    title: () => paragraphStyle() === 'title',
    heading: () => paragraphStyle() === 'heading',
    subheading: () => paragraphStyle() === 'subheading',
    body: () => paragraphStyle() === 'body',
    mono: () => paragraphStyle() === 'mono',
    bold: () => editor.isActive('bold'),
    italic: () => editor.isActive('italic'),
    underline: () => editor.isActive('underline'),
    strike: () => editor.isActive('strike'),
    highlight: () => editor.isActive('highlight'),
    bullet: () => inList('bulletList', '*'),
    dashed: () => inList('bulletList', '-'),
    ordered: () => inList('orderedList'),
    check: () => inList('taskList'),
    quote: () => editor.isActive('blockquote'),
    link: () => editor.isActive('link'),
    table: () => inTable(),
    folded: () => {
      const section = sectionAt(editor.state.doc, editor.state.selection.from);
      return !!section && foldKey.getState(editor.state).includes(section.pos);
    },
  };
  /** Whether a command can do anything where the cursor is (the menu disables the rest). */
  const enabledChecks = {
    indent: () => canIndent(),
    outdent: () => !!itemAt() && editor.can().liftListItem(itemType()),
    moveUp: () => !!itemAt(),
    moveDown: () => !!itemAt(),
    checkAll: () => !!checklistAround(editor.state.selection.$from),
    uncheckAll: () => !!checklistAround(editor.state.selection.$from),
    fold: () => !!sectionAt(editor.state.doc, editor.state.selection.from),
    expandAll: () => foldKey.getState(editor.state).length > 0,
  };

  /** Plain text of a node, with tags and raw bits as written. */
  const textOf = (node) => {
    let out = '';
    node.descendants((child) => {
      if (child.isText) out += child.text;
      else if (child.type.name === 'tag') out += `${child.attrs.char}${child.attrs.label}`;
      else if (child.type.name === 'rawInline') out += child.attrs.text;
      else if (child.type.name === 'hardBreak') out += ' ';
      else if (child.type.name === 'taskList' || child.type.name === 'bulletList' || child.type.name === 'orderedList') return false;
      return true;
    });
    return out.replace(/\s+/g, ' ').trim();
  };

  const api = {
    /**
     * Runs a command. With focus: false (from the Aa menu) focus stays where it is, and the
     * command applies to the text selected before the menu opened.
     * @param {keyof typeof commands} name @param {{ focus?: boolean }} [opts]
     */
    run(name, { focus = true } = {}) {
      commands[name]?.(focus);
    },
    /** @param {keyof typeof activeChecks} name */
    isActive(name) {
      return activeChecks[name]?.() ?? false;
    },
    /** @param {string} name */
    isEnabled(name) {
      return enabledChecks[name]?.() ?? true;
    },
    /** Calls back on every cursor move or change, e.g. to update toolbar buttons. @param {() => void} fn */
    onState(fn) {
      editor.on('transaction', fn);
    },
    /** Adds images (from a file picker). @param {File[]} files */
    addImages(files) {
      return insertImages(files);
    },
    /**
     * The lines "Make task" turns into tasks: the checklist items in the selection, or else the
     * line the cursor is on.
     * @returns {string[]}
     */
    selectedLines() {
      const { from, to, $from } = editor.state.selection;
      const items = [];
      editor.state.doc.nodesBetween(from, to, (node) => {
        if (node.type.name !== 'taskItem' && node.type.name !== 'listItem') return true;
        const first = node.firstChild;
        const text = first ? textOf(first) : '';
        if (text) items.push(text);
        return true; // nested items count too
      });
      if (items.length) return items;
      const block = $from.parent;
      const text = block.isTextblock ? textOf(block) : '';
      return text ? [text] : [];
    },
    /** @param {'start' | 'end'} [where] without it, the cursor stays where it was */
    focus(where) {
      editor.commands.focus(where ?? null);
    },
    /** Cursor at the start of the body (the line after the title). */
    focusBody() {
      editor.chain().focus().setTextSelection(editor.state.doc.firstChild.nodeSize + 1).run();
    },
    /** Sends any pending change now (e.g. before closing). */
    flush() {
      if (changeTimer) emitChange();
    },
    /** The body as Markdown (without the title line). */
    getMarkdown: () => current().body,
    /** True when text is selected: Copy copies the selection, otherwise the whole note. */
    hasSelection: () => !editor.state.selection.empty,
    /**
     * Copies the selection (or the whole note, title included) to the clipboard:
     * 'rich' as it looks (HTML, plus plain text), 'markdown' as the Markdown the note is saved as.
     * `sections` (a meeting's Summary and Transcript) follow the whole note, each under its own
     * heading, with the note's body under `bodyHeading`; their headings move one level down, so
     * they stay inside their section. A selection is copied alone.
     * @param {'rich' | 'markdown'} format
     * @param {{ bodyHeading?: string, sections?: { heading: string, markdown: string }[] }} [extra]
     */
    async copy(format, extra = {}) {
      const { state, view } = editor;
      const whole = state.selection.empty;
      let slice = whole ? state.doc.slice(0, state.doc.content.size) : state.selection.content();
      // The title line is saved apart from the body; copied, it becomes a heading.
      const asHeading = (node) => (node.type === 'noteTitle' ? { ...node, type: 'heading', attrs: { level: 1 } } : node);
      let content = slice.content.toJSON().map(asHeading);
      const sections = whole ? (extra.sections ?? []).filter((s) => s.markdown.trim()) : [];
      if (sections.length) {
        const heading = (text) => ({ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text }] });
        const lower = (node) => (node.type === 'heading' ? { ...node, attrs: { ...node.attrs, level: Math.min(6, (node.attrs?.level ?? 1) + 1) } } : node);
        const [title, ...body] = content;
        const hasBody = body.some((node) => node.content?.length || node.type !== 'paragraph');
        content = [
          title,
          ...(hasBody ? [heading(extra.bodyHeading ?? 'Notes'), ...body.map(lower)] : []),
          ...sections.flatMap((s) => [heading(s.heading), .../** @type {any} */ (editor).markdown.parse(s.markdown).content.map(lower)]),
        ];
        slice = new Slice(Fragment.fromJSON(state.schema, content), 0, 0);
      }
      if (format === 'markdown') {
        const markdown = /** @type {any} */ (editor).markdown.serialize({ type: 'doc', content }).trim();
        return navigator.clipboard.writeText(markdown);
      }
      const { dom, text } = view.serializeForClipboard(slice);
      const html = dom.innerHTML;
      if (typeof ClipboardItem === 'undefined') return navigator.clipboard.writeText(text);
      return navigator.clipboard.write([
        new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([text], { type: 'text/plain' }),
        }),
      ]);
    },
    destroy() {
      api.flush();
      editor.destroy();
    },
  };
  return api;
}
