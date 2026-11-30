import { emptyStore, parseStore } from "../queue/task-model.js";

/** @param {string} appHome */
export function queueDataPath(appHome) {
  return `${appHome}/mods/task-queue-herdr/.task-queue-herdr.json`;
}

/**
 * @param {(path: string) => Promise<string | null>} readTextFile
 * @param {string} path
 */
export async function loadQueue(readTextFile, path) {
  const snapshot = await readTextFile(path);
  const store = snapshot ? parseStore(snapshot) : emptyStore();
  let migrated = false;
  if (snapshot) {
    try {
      const before = JSON.parse(snapshot);
      migrated = JSON.stringify(before) !== JSON.stringify(store);
    } catch {
      migrated = false;
    }
  }
  return { snapshot, store, migrated };
}

/**
 * @param {(path: string, text: string, expected: string | null) => Promise<null>} writeTextFile
 * @param {string} path
 * @param {import("../queue/task-types.js").QueueStore} store
 * @param {string | null} snapshot
 */
export async function saveQueue(writeTextFile, path, store, snapshot) {
  const text = JSON.stringify(store, null, 2);
  await writeTextFile(path, text, snapshot);
  return text;
}
