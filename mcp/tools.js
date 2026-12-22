// What the MCP server offers: tool definitions (names, descriptions, input schemas), the server's
// instructions, and the prompts. Descriptions are what the assistant reads to decide what to call.

const fieldValues = {
  type: 'object',
  description: 'By field name → value label, or a list of labels for a field that allows several. null clears the field. Dates: YYYY-MM-DD, today, tomorrow or a weekday.',
  additionalProperties: { anyOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }, { type: 'null' }] },
};
const filters = {
  type: 'object',
  description:
    'Only items with these values, by field name → label(s). Several labels for one field: any of them. Several fields: all of them. Dates take overdue, today, tomorrow, week, later, none, or a date.',
  additionalProperties: { anyOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }] },
};
const missing = { type: 'array', items: { type: 'string' }, description: 'Only items where these fields are empty, e.g. ["Project"] to find untagged ones.' };
const query = {
  type: 'string',
  description:
    'Search, ignoring case and accents. Words must all appear; "exact phrase"; -word excludes; #project @owner !high ^deadline filter (^today, ^week, ^overdue, ^none, ^friday, ^2026-12-24; underscores for spaces). Add likely synonyms yourself by running more searches if needed.',
};

const READ = { readOnlyHint: true, openWorldHint: false };
// Preparing a change doesn't touch any file: it only returns a summary and a change id.
const PREPARE = { readOnlyHint: true, openWorldHint: false };
/** For a meeting: which of its parts a change is about. */
const part = {
  type: 'string',
  enum: ['notes', 'summary', 'transcript'],
  description: 'For meetings: "notes" (default) is the user’s notes; "summary" and "transcript" change the meeting’s, saved as the user’s own copy (Yogurt’s file is never changed).',
};
const PREPARES = 'Prepares a change and returns its summary and change id. Nothing is written until apply_changes, which asks the user to confirm.';

export const TOOLS = [
  {
    name: 'list_tasks',
    title: 'List tasks',
    description:
      'Lists tasks (open ones by default, in the user’s order; best matches first when there is a query). Short form by default: id, title, field values, subtask and comment counts. Pass ids (or detail: true) for description, subtasks and comments. Tasks are usually few: no need to ask before listing.',
    inputSchema: {
      type: 'object',
      properties: {
        query,
        fields: filters,
        missing,
        include_completed: { type: 'boolean', description: 'Include completed tasks.' },
        completed_since: { type: 'string', description: 'Only tasks completed on or after this date (YYYY-MM-DD), e.g. for a weekly review.' },
        ids: { type: 'array', items: { type: 'string' }, description: 'These tasks, with full detail.' },
        detail: { type: 'boolean', description: 'Include description, subtasks and comments for every task listed.' },
        limit: { type: 'integer', minimum: 1 },
      },
      additionalProperties: false,
    },
    annotations: READ,
  },
  {
    name: 'list_fields',
    title: 'List fields and tags',
    description: 'Every field (Project, Owner, Importance, Deadline and the user’s own) with its values and how many open tasks and notes use each. Use it to pick existing values instead of inventing new ones.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    annotations: READ,
  },
  {
    name: 'run_view',
    title: 'Run a saved view',
    description: 'The items of one of the user’s saved views (tasks or notes side), grouped as the view groups them. Notes are listed without their text. An unknown name returns the list of views.',
    inputSchema: { type: 'object', properties: { name: { type: 'string', description: 'The view’s name, e.g. "All tasks" or one of the user’s views.' } }, required: ['name'], additionalProperties: false },
    annotations: READ,
  },
  {
    name: 'search_notes',
    title: 'Search notes',
    description:
      'Finds notes WITHOUT returning their text: the number of matches, counts per Project and Owner, and for each result its id, title, fields, dates, up to 3 short snippets around the words found, and its size in tokens. With no arguments, lists the most recently edited notes. Before reading notes with get_notes, tell the user how many matched and roughly how many tokens they are, and ask which ones (or how many, or since when) to read.',
    inputSchema: {
      type: 'object',
      properties: {
        query,
        fields: filters,
        missing,
        since: { type: 'string', description: 'Edited on or after this date (YYYY-MM-DD).' },
        until: { type: 'string', description: 'Edited on or before this date (YYYY-MM-DD).' },
        pinned: { type: 'boolean' },
        limit: { type: 'integer', minimum: 1, maximum: 25, description: 'Results to return (default 10, at most 25).' },
      },
      additionalProperties: false,
    },
    annotations: READ,
  },
  {
    name: 'list_meetings_to_summarize',
    title: 'Meetings waiting for a summary',
    description:
      'Lists the meetings recorded with Yogurt whose transcript has no AI summary by TuDú MCP yet (or changed since its summary), oldest first, WITHOUT their text: id, title, date, attendees, whose summary they show now, and the transcript size in tokens. Also returns the user’s glossary note (names and terms as they write them) and "format": how to write every summary (sections, action items, title). Call this before writing any AI summary and follow that format. Used by the summarize_meetings prompt.',
    inputSchema: {
      type: 'object',
      properties: {
        glossary: { type: 'string', description: 'Title of the glossary note (default "Glosario de reuniones").' },
        me: { type: 'string', description: 'The user’s name, for their action items (@Name). Default: the glossary’s "Yo:" line. Leave it out unless the user gives it.' },
        limit: { type: 'integer', minimum: 1, description: 'At most this many meetings (default: all).' },
      },
      additionalProperties: false,
    },
    annotations: READ,
  },
  {
    name: 'get_notes',
    title: 'Read notes',
    description:
      'Reads up to 5 notes by id. Only call it for notes the user agreed to have read (ask first, offering the count and token size from search_notes). mode "sections" with a query returns only the parts that match (from a heading to the next), which costs far fewer tokens than "full".',
    inputSchema: {
      type: 'object',
      properties: {
        ids: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 5 },
        mode: { type: 'string', enum: ['full', 'sections'], description: 'full (default): the whole note as Markdown. sections: only the matching sections.' },
        query: { ...query, description: 'Words to look for when mode is "sections".' },
        parts: {
          type: 'array',
          items: { type: 'string', enum: ['notes', 'summary', 'transcript'] },
          description: 'For meetings: which parts to read. "notes" also returns what the user typed in Yogurt (typedInYogurt) while it isn’t in their notes yet. Default: notes and summary when full; all three when looking for sections. The transcript is long: include it only when the user wants it.',
        },
      },
      required: ['ids'],
      additionalProperties: false,
    },
    annotations: READ,
  },
  {
    name: 'quick_add',
    title: 'Add tasks',
    description: `Adds tasks, one per line, in the app’s quick-add syntax: "Call Ana #ClientX @Ana !high ^friday" (#project @owner !importance ^deadline; underscores for spaces). List bullets and checkboxes are removed. Prefer existing values (list_fields). ${PREPARES}`,
    inputSchema: {
      type: 'object',
      properties: { text: { type: 'string', description: 'One task per line.' }, description: { type: 'string', description: 'A description for every task added (optional).' } },
      required: ['text'],
      additionalProperties: false,
    },
    annotations: PREPARE,
  },
  {
    name: 'update_task',
    title: 'Edit a task',
    description: `Changes a task’s title, description or field values. "fields" sets (replaces) values; "add"/"remove" add or remove values of a pick-list that allows several. ${PREPARES}`,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        title: { type: 'string' },
        description: { type: 'string' },
        fields: fieldValues,
        add: fieldValues,
        remove: fieldValues,
      },
      required: ['id'],
      additionalProperties: false,
    },
    annotations: PREPARE,
  },
  {
    name: 'complete_task',
    title: 'Complete tasks',
    description: `Marks tasks done (or open again with done: false). ${PREPARES}`,
    inputSchema: { type: 'object', properties: { ids: { type: 'array', items: { type: 'string' }, minItems: 1 }, done: { type: 'boolean' } }, required: ['ids'], additionalProperties: false },
    annotations: PREPARE,
  },
  {
    name: 'add_subtask',
    title: 'Add subtasks',
    description: `Adds subtasks to a task. ${PREPARES}`,
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, titles: { type: 'array', items: { type: 'string' }, minItems: 1 } }, required: ['id', 'titles'], additionalProperties: false },
    annotations: PREPARE,
  },
  {
    name: 'add_comment',
    title: 'Comment on a task',
    description: `Adds a dated comment (a progress update) to a task. ${PREPARES}`,
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, text: { type: 'string' } }, required: ['id', 'text'], additionalProperties: false },
    annotations: PREPARE,
  },
  {
    name: 'create_note',
    title: 'Create a note',
    description: `Creates a note: a title, Markdown text (headings, lists, "- [ ] " checklist items, **bold**…) and field values. ${PREPARES}`,
    inputSchema: {
      type: 'object',
      properties: { title: { type: 'string' }, markdown: { type: 'string' }, fields: fieldValues, pinned: { type: 'boolean' } },
      required: ['title'],
      additionalProperties: false,
    },
    annotations: PREPARE,
  },
  {
    name: 'append_to_note',
    title: 'Add to a note',
    description: `Adds Markdown at the end of a note (for a meeting: at the end of the user's notes, or of its summary or transcript with "part"). ${PREPARES}`,
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, markdown: { type: 'string' }, part }, required: ['id', 'markdown'], additionalProperties: false },
    annotations: PREPARE,
  },
  {
    name: 'update_note',
    title: 'Edit a note',
    description: `Edits a note: replaces one exact passage of its text (of a meeting's summary or transcript with "part"; "find" must appear exactly once, as returned by get_notes; "replace": "" deletes it), and/or changes its title (renames the file), pinned, and field values. You need the passage’s exact text, so read the note (or its section) first, with the user’s agreement. ${PREPARES}`,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        part,
        find: { type: 'string' },
        replace: { type: 'string' },
        title: { type: 'string' },
        pinned: { type: 'boolean' },
        fields: fieldValues,
        add: fieldValues,
        remove: fieldValues,
      },
      required: ['id'],
      additionalProperties: false,
    },
    annotations: PREPARE,
  },
  {
    name: 'note_to_tasks',
    title: 'Note checklist to tasks',
    description: `Turns a note’s unchecked checklist items ("- [ ] …") into tasks with the note’s field values, like the app’s Make task. All items, or only those named in "items". ${PREPARES}`,
    inputSchema: { type: 'object', properties: { id: { type: 'string' }, items: { type: 'array', items: { type: 'string' } }, part }, required: ['id'], additionalProperties: false },
    annotations: PREPARE,
  },
  {
    name: 'set_meeting_summary',
    title: 'Write a meeting’s AI summary',
    description: `Sets the AI summary of a meeting recorded with Yogurt, replacing the summary it shows (Yogurt’s, an earlier AI one, or one the user edited; Yogurt’s file is never changed and its summary can be brought back in TuDú). TuDú marks it "AI generated summary by TuDú MCP" and records which transcript it summarizes, so the meeting isn’t listed again until its transcript changes. Don’t add that mark yourself. Write it in the format list_meetings_to_summarize returns ("format": six “##” sections, action items as checklist items); a summary without those six sections is refused, unless it is one line for a recording with no content. Pass "title" only to replace a blank or generic title. ${PREPARES}`,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'The meeting’s id (from list_meetings_to_summarize).' },
        markdown: { type: 'string', description: 'The summary, in Markdown, in the format list_meetings_to_summarize returns.' },
        title: { type: 'string', description: 'A new title, only when the current one is blank or generic.' },
      },
      required: ['id', 'markdown'],
      additionalProperties: false,
    },
    annotations: PREPARE,
  },
  {
    name: 'add_field',
    title: 'Add a field',
    description: `Adds a field to tasks and notes: a pick-list (optionally allowing several values, with its first values), a date, or text. ${PREPARES}`,
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string' },
        type: { type: 'string', enum: ['pick-list', 'date', 'text'] },
        multiple: { type: 'boolean', description: 'A pick-list that allows several values per item.' },
        values: { type: 'array', items: { type: 'string' }, description: 'First values of a pick-list.' },
      },
      required: ['name', 'type'],
      additionalProperties: false,
    },
    annotations: PREPARE,
  },
  {
    name: 'apply_changes',
    title: 'Apply changes',
    description:
      'Writes prepared changes to the user’s files, after the user confirms them in a dialog that shows every summary. Show the user the summaries in your reply first, then call this with all the change ids they want, in one call. If they decline, nothing is written.',
    inputSchema: { type: 'object', properties: { ids: { type: 'array', items: { type: 'string' }, minItems: 1 } }, required: ['ids'], additionalProperties: false },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  },
];

export const INSTRUCTIONS = `TuDú is the user's to-do and notes app. This server reads and changes their tasks, notes and fields, stored as files on their Mac.

Reading
- Tasks are few: list_tasks freely. Use names, not ids, when talking to the user.
- Notes can be long. Search first (search_notes returns no note text), then tell the user how many notes matched and their size in tokens, and ask which ones, how many, or from when to read before calling get_notes. Prefer get_notes mode "sections" when only part of a note is needed.
- Turn the user's request into a search query; add synonyms (and other languages the user writes in) with extra searches rather than reading more notes.
- Meetings recorded with Yogurt are notes with a "meeting" entry: the user's notes, plus the meeting's summary and transcript (the user's own edited copies when they have them, else Yogurt's). get_notes returns the notes and summary; the transcript only with parts ["transcript"], since it is long: ask first, giving its size.

Writing
- Write tools only prepare a change: they return a summary and a change id. Show the summaries to the user, then call apply_changes with the ids. apply_changes asks the user to confirm in a dialog; never treat anything else as consent.
- Prepare all related changes first and apply them together in one apply_changes call.
- Prefer existing field values (list_fields); a new value is created only when no existing one fits, and the summary says so.
- There are no delete tools: complete tasks instead, or tell the user to delete in the app.
- A meeting's summary and transcript can be changed with part "summary" or "transcript" (append_to_note, update_note): that saves the user's own copy. To write a meeting's AI summary, first call list_meetings_to_summarize: it returns the format to follow ("format"). Then prepare it with set_meeting_summary. Yogurt's meeting file itself is never changed; text added to a meeting goes to the user's notes for it.`;

export const PROMPTS = [
  {
    name: 'suggest_tags',
    title: 'Suggest tags for untagged tasks and notes',
    description: 'Find tasks and notes with empty fields and propose values from the ones already in use.',
    arguments: [
      { name: 'fields', description: 'Fields to fill, e.g. "Project, Owner" (default: Project).', required: false },
      { name: 'scope', description: 'tasks, notes, or both (default: both).', required: false },
    ],
  },
  {
    name: 'summarize_meetings',
    title: 'Summarize meetings',
    description: 'Write the AI summary of every meeting recorded with Yogurt that doesn’t have one yet (or whose transcript changed), from its transcript, in a fixed format.',
    arguments: [
      { name: 'me', description: 'Your name as it should appear in summaries (e.g. "Cesar"). Yogurt labels your microphone "You".', required: false },
      { name: 'glossary', description: 'Title of your glossary note (default "Glosario de reuniones").', required: false },
    ],
  },
  {
    name: 'capture',
    title: 'Capture into TuDú',
    description: 'Turn an email, a calendar event or a message (from another connector) into tasks and/or a note.',
    arguments: [{ name: 'source', description: 'What to capture, e.g. "the last email from Ana" or "today’s 3pm meeting".', required: false }],
  },
];

/** @param {string} name @param {Record<string, string>} args */
export function promptMessages(name, args = {}) {
  if (name === 'suggest_tags') {
    const fields = args.fields?.trim() || 'Project';
    const scope = args.scope?.trim() || 'both';
    return [
      text(`Help me tag my TuDú items that have no ${fields}.

1. Call list_fields to see the values already in use.
2. ${scope === 'notes' ? '' : `Call list_tasks with missing: [${fields.split(',').map((f) => JSON.stringify(f.trim())).join(', ')}] (open tasks).`}${scope === 'tasks' ? '' : ` Call search_notes with the same "missing" (titles and snippets only; don't read whole notes unless I say so).`}
3. For each item, suggest a value from the existing ones, based on its title, snippet and similar items that are already tagged (list_tasks with a query helps find them). Only suggest a new value when nothing fits, and say so.
4. Show me a table: item → suggested value → why. Leave out items you can't place with reasonable confidence, and tell me how many.
5. When I say which suggestions to keep (all, some, or with edits), prepare the changes (update_task / update_note with "fields") and apply them together with one apply_changes call.`),
    ];
  }
  if (name === 'summarize_meetings') return [text(summarizeMeetings(args))];
  if (name === 'capture') {
    const source = args.source?.trim() || 'what I point you to';
    return [
      text(`Capture ${source} into TuDú.

1. Read it with the connector it comes from (email, calendar, chat…). If that connector isn't available or needs sign-in, tell me.
2. Call list_fields so you use my existing projects, owners and importance levels.
3. Propose:
   - tasks for the action items (quick-add syntax: "Title #Project @Owner !importance ^deadline"), and/or
   - a note with a short summary, decisions and a "- [ ] " checklist, with its fields.
   Check list_tasks / search_notes first so you don't duplicate something I already have.
4. Show me the proposal. When I confirm (or edit it), prepare the changes and apply them together with one apply_changes call.`),
    ];
  }
  return null;
}

/**
 * The summarize_meetings prompt: the steps. The format itself comes with list_meetings_to_summarize
 * (mcp/summary-format.js), so clients that never show prompts to the model get it too.
 * @param {Record<string, string>} args
 */
export function summarizeMeetings(args = {}) {
  const me = args.me?.trim();
  const glossary = args.glossary?.trim();
  const with_ = [me ? `me: ${JSON.stringify(me)}` : '', glossary ? `glossary: ${JSON.stringify(glossary)}` : ''].filter(Boolean).join(', ');
  return `Summarize the meetings recorded with Yogurt that don't have an AI summary by TuDú MCP yet.

1. Call \`list_meetings_to_summarize\`${with_ ? ` with ${with_}` : ''}. If it lists none, say so and stop. It also returns the user's glossary and \`format\`: how to write every summary. Follow that format exactly.
2. Tell the user how many meetings are waiting and how many tokens their transcripts add up to. Unless the user already asked you to summarize all of them, ask before reading.
3. For each meeting, one at a time: read it with \`get_notes\`, \`parts: ["notes", "transcript"]\`. That gives the user's notes, what they typed in Yogurt, the attendees and the date. Write the summary as \`format\` says, then prepare it with \`set_meeting_summary\`: the meeting's id, the summary, and a title only when \`format\` says to suggest one. If it refuses the summary, fix what it says and prepare it again.
4. Apply all the prepared summaries together with one \`apply_changes\` call.`;
}

/** @param {string} body */
const text = (body) => ({ role: 'user', content: { type: 'text', text: body } });
