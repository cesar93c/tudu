// The MCP connector: TuDú keeps tudu-mcp.mjs (built from mcp/ into vendor/) in the user's folder,
// where it serves that same folder to an AI app. Created from Settings › MCP Connector; after
// that, every start replaces it when the app has a newer one.

export const CONNECTOR_FILE = 'tudu-mcp.mjs';
const SOURCE = 'vendor/tudu-mcp.mjs';

/** @type {Promise<string> | null} */
let source = null;
const sourceText = () =>
  (source ??= fetch(SOURCE).then((response) => {
    if (!response.ok) throw new Error(`Couldn’t get the connector (${response.status})`);
    return response.text();
  })).catch((error) => {
    source = null; // try again next time
    throw error;
  });

/**
 * Puts the connector in the folder, or brings it up to date.
 * @param {{ putFolderFile: (name: string, getText: () => Promise<string>, options: { create: boolean }) => Promise<string> }} store
 * @param {boolean} create false: only update a connector that's already there
 */
export function syncConnector(store, create) {
  return store.putFolderFile(CONNECTOR_FILE, sourceText, { create });
}

/**
 * The Terminal line that finds the connector in the folder (with Spotlight; the newest one if
 * there are several) and runs its setup. The browser can't see the folder's full path, Terminal can.
 * @param {string} folderName @param {'claude' | 'json'} kind
 */
export function setupCommand(folderName, kind) {
  const quote = (/** @type {string} */ text) => `'${text.replace(/'/g, `'\\''`)}'`;
  const find = `mdfind -name ${CONNECTOR_FILE} 2>/dev/null | grep -F ${quote(`/${folderName}/${CONNECTOR_FILE}`)} | tr '\\n' '\\0' | xargs -0 -r ls -t 2>/dev/null | head -1`;
  return `f="$(${find})"; if [ -n "$f" ]; then node "$f" setup ${kind}; else echo "Not found yet: wait a few seconds and run it again."; fi`;
}
