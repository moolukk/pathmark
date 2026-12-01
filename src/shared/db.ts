import type { AnnotationRecord, SessionRecord } from './types';

const DB_NAME = 'pathmark-db';
const DB_VERSION = 1;

const STORE_SESSIONS = 'sessions';
const STORE_CHUNKS = 'chunks';
const STORE_ANNOTATIONS = 'annotations';

interface VideoChunkRecord {
  id: string;
  sessionId: string;
  index: number;
  blob: Blob;
}

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_SESSIONS)) {
        const store = db.createObjectStore(STORE_SESSIONS, { keyPath: 'id' });
        store.createIndex('startedAtMs', 'startedAtMs', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_CHUNKS)) {
        const store = db.createObjectStore(STORE_CHUNKS, { keyPath: 'id' });
        store.createIndex('sessionId', 'sessionId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_ANNOTATIONS)) {
        const store = db.createObjectStore(STORE_ANNOTATIONS, { keyPath: 'id' });
        store.createIndex('sessionId', 'sessionId', { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Failed to open IndexedDB'));
  });
}

function txPromise<T>(tx: IDBTransaction, request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('IndexedDB request failed'));
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
  });
}

function waitTx(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

export async function saveSession(session: SessionRecord): Promise<void> {
  const db = await openDatabase();
  try {
    const tx = db.transaction(STORE_SESSIONS, 'readwrite');
    tx.objectStore(STORE_SESSIONS).put(session);
    await waitTx(tx);
  } finally {
    db.close();
  }
}

export async function getSession(sessionId: string): Promise<SessionRecord | null> {
  const db = await openDatabase();
  try {
    const tx = db.transaction(STORE_SESSIONS, 'readonly');
    const result = await txPromise<SessionRecord | undefined>(
      tx,
      tx.objectStore(STORE_SESSIONS).get(sessionId),
    );
    return result ?? null;
  } finally {
    db.close();
  }
}

export async function updateSession(
  sessionId: string,
  patch: Partial<SessionRecord>,
): Promise<SessionRecord | null> {
  const db = await openDatabase();
  try {
    const tx = db.transaction(STORE_SESSIONS, 'readwrite');
    const store = tx.objectStore(STORE_SESSIONS);
    const existing = await txPromise<SessionRecord | undefined>(tx, store.get(sessionId));
    if (!existing) {
      return null;
    }
    const updated: SessionRecord = { ...existing, ...patch };
    store.put(updated);
    await waitTx(tx);
    return updated;
  } finally {
    db.close();
  }
}

export async function listSessions(): Promise<SessionRecord[]> {
  const db = await openDatabase();
  try {
    const tx = db.transaction(STORE_SESSIONS, 'readonly');
    const all = await txPromise<SessionRecord[]>(
      tx,
      tx.objectStore(STORE_SESSIONS).getAll(),
    );
    return all.sort((a, b) => b.startedAtMs - a.startedAtMs);
  } finally {
    db.close();
  }
}

export async function appendVideoChunk(
  sessionId: string,
  index: number,
  blob: Blob,
): Promise<void> {
  const db = await openDatabase();
  try {
    const tx = db.transaction(STORE_CHUNKS, 'readwrite');
    const record: VideoChunkRecord = {
      id: `${sessionId}:${String(index).padStart(8, '0')}`,
      sessionId,
      index,
      blob,
    };
    tx.objectStore(STORE_CHUNKS).put(record);
    await waitTx(tx);
  } finally {
    db.close();
  }
}

export async function getVideoBlob(sessionId: string, mimeType: string): Promise<Blob | null> {
  const db = await openDatabase();
  try {
    const tx = db.transaction(STORE_CHUNKS, 'readonly');
    const index = tx.objectStore(STORE_CHUNKS).index('sessionId');
    const chunks = await txPromise<VideoChunkRecord[]>(tx, index.getAll(sessionId));
    if (chunks.length === 0) {
      return null;
    }
    chunks.sort((a, b) => a.index - b.index);
    return new Blob(
      chunks.map((c) => c.blob),
      { type: mimeType || 'video/webm' },
    );
  } finally {
    db.close();
  }
}

export async function addAnnotation(annotation: AnnotationRecord): Promise<void> {
  const db = await openDatabase();
  try {
    const tx = db.transaction(STORE_ANNOTATIONS, 'readwrite');
    tx.objectStore(STORE_ANNOTATIONS).put(annotation);
    await waitTx(tx);
  } finally {
    db.close();
  }
}

export async function listAnnotations(sessionId: string): Promise<AnnotationRecord[]> {
  const db = await openDatabase();
  try {
    const tx = db.transaction(STORE_ANNOTATIONS, 'readonly');
    const index = tx.objectStore(STORE_ANNOTATIONS).index('sessionId');
    const items = await txPromise<AnnotationRecord[]>(tx, index.getAll(sessionId));
    return items.sort((a, b) => a.index - b.index);
  } finally {
    db.close();
  }
}

export async function updateAnnotationNote(id: string, note: string): Promise<AnnotationRecord | null> {
  const db = await openDatabase();
  try {
    const tx = db.transaction(STORE_ANNOTATIONS, 'readwrite');
    const store = tx.objectStore(STORE_ANNOTATIONS);
    const existing = await txPromise<AnnotationRecord | undefined>(tx, store.get(id));
    if (!existing) {
      return null;
    }
    const updated: AnnotationRecord = { ...existing, note };
    store.put(updated);
    await waitTx(tx);
    return updated;
  } finally {
    db.close();
  }
}

export async function deleteAnnotation(id: string): Promise<void> {
  const db = await openDatabase();
  try {
    const tx = db.transaction(STORE_ANNOTATIONS, 'readwrite');
    tx.objectStore(STORE_ANNOTATIONS).delete(id);
    await waitTx(tx);
  } finally {
    db.close();
  }
}

export async function deleteSession(sessionId: string): Promise<void> {
  const db = await openDatabase();
  try {
    const tx = db.transaction([STORE_SESSIONS, STORE_CHUNKS, STORE_ANNOTATIONS], 'readwrite');
    tx.objectStore(STORE_SESSIONS).delete(sessionId);

    const chunkIndex = tx.objectStore(STORE_CHUNKS).index('sessionId');
    const chunkKeys = await txPromise<IDBValidKey[]>(tx, chunkIndex.getAllKeys(sessionId));
    for (const key of chunkKeys) {
      tx.objectStore(STORE_CHUNKS).delete(key);
    }

    const annIndex = tx.objectStore(STORE_ANNOTATIONS).index('sessionId');
    const annKeys = await txPromise<IDBValidKey[]>(tx, annIndex.getAllKeys(sessionId));
    for (const key of annKeys) {
      tx.objectStore(STORE_ANNOTATIONS).delete(key);
    }

    await waitTx(tx);
  } finally {
    db.close();
  }
}
