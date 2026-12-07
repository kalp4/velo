import { CACHE_KEY } from './constants.js';

const IDB_NAME = 'velo_ledger_db';
const IDB_STORE = 'workspaces';
const IDB_VERSION = 1;
const HOT_TX_CACHE_LIMIT = 400;
const HOT_TX_FALLBACK_LIMIT = 100;

let dbPromise = null;

function openWorkspaceDb() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      const request = indexedDB.open(IDB_NAME, IDB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: 'userId' });
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        db.onclose = () => {
          dbPromise = null;
        };
        resolve(db);
      };
      request.onerror = () => {
        dbPromise = null;
        resolve(null);
      };
      request.onblocked = () => {
        dbPromise = null;
        resolve(null);
      };
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });
  return dbPromise;
}

function buildHotTransactions(transactions, limit) {
  if (!Array.isArray(transactions)) return [];
  const head = transactions.slice(0, limit);
  const seen = new Set(head.map((tx) => tx?.id).filter(Boolean));
  const pendingExtras = [];
  for (let i = limit; i < transactions.length; i++) {
    const tx = transactions[i];
    if (tx?.pendingSync && (!tx.id || !seen.has(tx.id))) {
      if (tx.id) seen.add(tx.id);
      pendingExtras.push(tx);
    }
  }
  return pendingExtras.length ? [...head, ...pendingExtras] : head;
}

export function readHotCachedWorkspace() {
  try {
    return JSON.parse(localStorage.getItem(CACHE_KEY));
  } catch {
    return null;
  }
}

export function writeHotCachedWorkspace(workspace) {
  if (!workspace?.userId) return;
  const writeSlice = (limit) => {
    const hotPayload = {
      ...workspace,
      transactions: buildHotTransactions(workspace.transactions, limit)
    };
    localStorage.setItem(CACHE_KEY, JSON.stringify(hotPayload));
  };

  try {
    writeSlice(HOT_TX_CACHE_LIMIT);
  } catch (err) {
    const isQuotaError =
      err?.name === 'QuotaExceededError' ||
      err?.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
      err?.code === 22 ||
      err?.code === 1014;
    if (isQuotaError) {
      try {
        writeSlice(HOT_TX_FALLBACK_LIMIT);
      } catch {
        clearHotCachedWorkspace();
      }
    }
  }
}

export function clearHotCachedWorkspace() {
  try {
    localStorage.removeItem(CACHE_KEY);
  } catch {}
}

export async function readFullWorkspaceIdb(userId) {
  if (!userId) return null;
  const db = await openWorkspaceDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(userId);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
      tx.onerror = () => resolve(null);
      tx.onabort = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function writeFullWorkspaceIdb(workspace) {
  if (!workspace?.userId) return;
  const db = await openWorkspaceDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(workspace);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function clearFullWorkspaceIdb(userId) {
  if (!userId) return;
  const db = await openWorkspaceDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(userId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}