// The note editor: Tiptap with Markdown in and out, built into vendor/editor.js by
// `npm run build:editor` (the app itself has no build step and loads that file when a note opens).
//
// What the app gets is createNoteEditor(): a small API so the rest of TuDú never touches Tiptap.
// The rules here were checked against notes from Obsidian and transcription apps:
//   - Markdown other apps write but this editor doesn't support ([[wikilinks]], [^footnotes],
//     > [!callouts], HTML) is shown read-only and saved back exactly as it was.
//   - Text is saved with as little escaping as possible: file_name, Q&A and emails stay as typed.
//   - #word and @word are tags (Obsidian-style); "# " at the start of a line is a heading.

import { Editor, Extension, InputRule, Node, getTextBetween, getTextSerializersFromSchema } from '@tiptap/core';
import Document from '@tiptap/extension-document';
import Image from '@tiptap/extension-image';
import Link from '@tiptap/extension-link';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import Paragraph from '@tiptap/extension-paragraph';
import { TableKit } from '@tiptap/extension-table';
import { Placeholder } from '@tiptap/extensions';
import { Markdown } from '@tiptap/markdown';
import { DOMSerializer } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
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
 * }} options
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

  const linkShortcut = Extension.create({
    name: 'linkShortcut',
    addKeyboardShortcuts: () => ({ 'Mod-k': () => (api.run('link'), true) }),
  });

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

  editor = new Editor({
    element: options.element,
    // NoteClipboard writes the plain text instead.
    enableCoreExtensions: { clipboardTextSerializer: false },
    extensions: [
      // All six heading levels, so Obsidian's #### stay headings.
      StarterKit.configure({ link: false, paragraph: false, document: false }),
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
      linkShortcut,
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
      attributes: { class: 'note-body', role: 'textbox', 'aria-multiline': 'true', 'aria-label': 'Note text', spellcheck: 'true' },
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
  editor.on('update', () => {
    clearTimeout(changeTimer);
    changeTimer = setTimeout(emitChange, 250);
  });

  const commands = {
    heading: () => editor.chain().focus().toggleHeading({ level: 1 }).run(),
    subheading: () => editor.chain().focus().toggleHeading({ level: 2 }).run(),
    bold: () => editor.chain().focus().toggleBold().run(),
    italic: () => editor.chain().focus().toggleItalic().run(),
    strike: () => editor.chain().focus().toggleStrike().run(),
    bullet: () => editor.chain().focus().toggleBulletList().run(),
    ordered: () => editor.chain().focus().toggleOrderedList().run(),
    check: () => editor.chain().focus().toggleTaskList().run(),
    quote: () => editor.chain().focus().toggleBlockquote().run(),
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
  const activeChecks = {
    heading: () => editor.isActive('heading', { level: 1 }),
    subheading: () => editor.isActive('heading', { level: 2 }) || editor.isActive('heading', { level: 3 }),
    bold: () => editor.isActive('bold'),
    italic: () => editor.isActive('italic'),
    strike: () => editor.isActive('strike'),
    bullet: () => editor.isActive('bulletList') && !editor.isActive('taskList'),
    ordered: () => editor.isActive('orderedList'),
    check: () => editor.isActive('taskList'),
    quote: () => editor.isActive('blockquote'),
    link: () => editor.isActive('link'),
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
    /** @param {keyof typeof commands} name */
    run(name) {
      commands[name]?.();
    },
    /** @param {keyof typeof activeChecks} name */
    isActive(name) {
      return activeChecks[name]?.() ?? false;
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
     * @param {'rich' | 'markdown'} format
     */
    async copy(format) {
      const { state, view } = editor;
      const slice = state.selection.empty ? state.doc.slice(0, state.doc.content.size) : state.selection.content();
      if (format === 'markdown') {
        // The title line is saved apart from the body; copied, it becomes a heading.
        const content = slice.content.toJSON().map((node) => (node.type === 'noteTitle' ? { ...node, type: 'heading', attrs: { level: 1 } } : node));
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
