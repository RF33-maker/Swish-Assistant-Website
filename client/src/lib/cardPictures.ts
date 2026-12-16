/**
 * Pictures added to a social card for that card only: kept in this browser (IndexedDB), never
 * uploaded, so trying one out does not change the player's photo anywhere on the site.
 */
const DB = "swish-social-card-pictures";
const STORE = "pictures";

function withStore<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction(STORE, mode);
      const req = run(tx.objectStore(STORE));
      tx.oncomplete = () => {
        resolve(req.result);
        db.close();
      };
      tx.onerror = tx.onabort = () => {
        reject(tx.error ?? req.error);
        db.close();
      };
    };
  });
}

const urls = new Map<string, string>();

/** Keeps a picture and returns its key. Fails when the file is not a picture this browser can draw. */
export async function keepCardPicture(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  const ok = await new Promise<boolean>((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img.naturalWidth > 0);
    img.onerror = () => resolve(false);
    img.src = url;
  });
  if (!ok) {
    URL.revokeObjectURL(url);
    throw new Error("That file isn't a picture a browser can show. Save it as a PNG or JPG and try again.");
  }
  const key = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  urls.set(key, url);
  // A private window may refuse storage; the picture still works until the page is closed.
  await withStore("readwrite", (s) => s.put(file, key)).catch(() => undefined);
  return key;
}

/** The address of a kept picture, or null when this browser no longer has it. */
export async function cardPictureUrl(key: string): Promise<string | null> {
  const known = urls.get(key);
  if (known) return known;
  const blob = (await withStore("readonly", (s) => s.get(key)).catch(() => null)) as Blob | null | undefined;
  if (!blob) return null;
  const again = urls.get(key);
  if (again) return again;
  const url = URL.createObjectURL(blob);
  urls.set(key, url);
  return url;
}
