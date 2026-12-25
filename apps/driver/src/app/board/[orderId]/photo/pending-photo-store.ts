/**
 * 사진 업로드 대기열 저장소. 실행기·화면은 이 인터페이스만 쓰고, 브라우저는 IndexedDB,
 * 테스트는 메모리 구현을 쓴다.
 *
 * - 저장하는 값은 pending-photo-policy의 항목뿐이다(토큰·주소·받는 분 같은 개인정보는 넣지 않는다).
 * - 읽을 때 형식이 맞지 않는 항목은 버리고 지운다(fail-closed).
 * - IndexedDB가 막혀 있거나(사생활 보호 모드·저장소 차단) 실패해도 화면으로 예외를 던지지 않는다.
 *   읽기는 읽지 못했다는 표시(unread)와 함께, 쓰기는 실패로 돌려준다. 이때 새 사진은 앱 메모리에만 두고 같은 실행기로 보낸다
 *   (createFallbackPendingPhotoStore).
 * - 주문 하나에 사진 하나다. 넣기는 비었을 때만 하고, 바꾸기·지우기는 주문뿐 아니라 그 사진의 멱등 키까지 같을 때만
 *   한다. 확인과 쓰기는 한 거래(transaction)다. 먼저 보낸 요청의 늦은 결과나 다른 탭이 새 사진을 지우거나 덮지 않는다.
 */

import {
  PENDING_PHOTO_DB_NAME,
  PENDING_PHOTO_DB_VERSION,
  PENDING_PHOTO_OBJECT_STORE,
  type PendingPhotoEntry,
  pendingPhotoKey,
  readPendingPhotoEntry,
} from './pending-photo-policy';

export type PendingPhotoAddResult = 'added' | 'exists' | 'failed';

export interface PendingPhotoListing {
  entries: PendingPhotoEntry[];
  /** 휴대폰 저장소를 읽지 못했다. entries에 없는 사진이 있을 수 있으므로 비었거나 올라갔다고 보지 않는다. */
  unread: boolean;
}

export interface PendingPhotoStore {
  /** 형식이 맞는 모든 항목(모든 사용자). 깨진 항목은 지운다. */
  list(): Promise<PendingPhotoListing>;
  get(key: string): Promise<PendingPhotoEntry | null>;
  /** 이 주문의 사진이 없을 때만 넣는다. 이미 있으면 그대로 두고 'exists', 쓰지 못하면 'failed'. */
  add(entry: PendingPhotoEntry): Promise<PendingPhotoAddResult>;
  /**
   * 그 사진(멱등 키)이 있을 때만 한 거래 안에서 바꾼다. mutate가 null이면 바꾸지 않는다.
   * 바꾼 항목, 없거나 다른 사진이거나 바꾸지 않았거나 실패하면 null. (지운 항목을 되살리지 않는다.)
   */
  update(
    key: string,
    idempotencyKey: string,
    mutate: (current: PendingPhotoEntry) => PendingPhotoEntry | null,
  ): Promise<PendingPhotoEntry | null>;
  /** 그 사진(멱등 키)일 때만 지운다. 지웠으면 true. */
  delete(key: string, idempotencyKey: string): Promise<boolean>;
  clear(): Promise<void>;
}

export function pendingPhotoEntryKey(entry: Pick<PendingPhotoEntry, 'userId' | 'orderId'>): string {
  return pendingPhotoKey(entry.userId, entry.orderId);
}

/** 메모리 저장소(휴대폰 저장소를 쓸 수 없을 때·테스트). 깨진 값도 그대로 넣어 볼 수 있게 raw로 둔다. */
export function createMemoryPendingPhotoStore(
  initial: Iterable<[string, unknown]> = [],
): PendingPhotoStore & { raw: Map<string, unknown> } {
  const raw = new Map<string, unknown>(initial);
  const read = (key: string): PendingPhotoEntry | null => {
    if (!raw.has(key)) return null;
    const entry = readPendingPhotoEntry(raw.get(key), key);
    if (!entry) raw.delete(key);
    return entry;
  };
  return {
    raw,
    async list() {
      const entries: PendingPhotoEntry[] = [];
      for (const key of [...raw.keys()]) {
        const entry = read(key);
        if (entry) entries.push(entry);
      }
      return { entries, unread: false };
    },
    async get(key) {
      return read(key);
    },
    async add(entry) {
      const checked = readPendingPhotoEntry(entry);
      if (!checked) return 'failed';
      const key = pendingPhotoEntryKey(checked);
      if (read(key)) return 'exists';
      raw.set(key, checked);
      return 'added';
    },
    async update(key, idempotencyKey, mutate) {
      const current = read(key);
      if (current?.idempotencyKey !== idempotencyKey) return null;
      const next = mutate(current);
      if (!next) return null;
      const checked = readPendingPhotoEntry(next, key);
      if (!checked) return null;
      raw.set(key, checked);
      return checked;
    },
    async delete(key, idempotencyKey) {
      if (read(key)?.idempotencyKey !== idempotencyKey) return false;
      return raw.delete(key);
    },
    async clear() {
      raw.clear();
    },
  };
}

export interface FallbackPendingPhotoStore extends PendingPhotoStore {
  /** 이 항목이 휴대폰에 저장되지 못하고 앱 메모리에만 있는가. */
  isMemoryOnly(key: string): boolean;
}

/**
 * 휴대폰 저장소(primary)에 쓰지 못한 항목만 앱 메모리에 둔다. 저장소가 막힌 휴대폰에서도 보내는 길을
 * 실행기 하나로 유지한다. 메모리 항목은 앱을 닫으면 사라지므로 화면이 그 사실을 알린다.
 */
export function createFallbackPendingPhotoStore(
  primary: PendingPhotoStore | null,
): FallbackPendingPhotoStore {
  const memory = createMemoryPendingPhotoStore();
  return {
    isMemoryOnly: (key) => memory.raw.has(key),
    async list() {
      const saved = (await primary?.list()) ?? { entries: [], unread: false };
      return { ...saved, entries: [...saved.entries, ...(await memory.list()).entries] };
    },
    async get(key) {
      return (await memory.get(key)) ?? (await primary?.get(key)) ?? null;
    },
    async add(entry) {
      if (await memory.get(pendingPhotoEntryKey(entry))) return 'exists';
      const saved = (await primary?.add(entry)) ?? 'failed';
      return saved === 'failed' ? memory.add(entry) : saved;
    },
    async update(key, idempotencyKey, mutate) {
      if (memory.raw.has(key)) return memory.update(key, idempotencyKey, mutate);
      return (await primary?.update(key, idempotencyKey, mutate)) ?? null;
    },
    async delete(key, idempotencyKey) {
      if (await memory.delete(key, idempotencyKey)) return true;
      return (await primary?.delete(key, idempotencyKey)) ?? false;
    },
    async clear() {
      await memory.clear();
      await primary?.clear();
    },
  };
}

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () =>
      reject(transaction.error ?? new Error('IndexedDB transaction aborted'));
  });
}

/**
 * IndexedDB 저장소. factory를 얻지 못하면 null(대기열 없이 예전 동작).
 * 모든 동작은 예외를 삼키고 실패를 값으로 돌려준다.
 */
export function createIndexedDbPendingPhotoStore(factory: IDBFactory): PendingPhotoStore {
  let opening: Promise<IDBDatabase> | null = null;

  const open = (): Promise<IDBDatabase> => {
    if (opening) return opening;
    opening = new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open(PENDING_PHOTO_DB_NAME, PENDING_PHOTO_DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(PENDING_PHOTO_OBJECT_STORE)) {
          db.createObjectStore(PENDING_PHOTO_OBJECT_STORE);
        }
      };
      request.onsuccess = () => {
        const db = request.result;
        // 다른 탭이 버전을 올리면 닫고 다음 동작에서 다시 연다.
        db.onversionchange = () => {
          db.close();
          opening = null;
        };
        db.onclose = () => {
          opening = null;
        };
        resolve(db);
      };
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('IndexedDB open blocked'));
    }).catch((cause: unknown) => {
      opening = null;
      throw cause;
    });
    return opening;
  };

  const withStore = async <T>(
    mode: IDBTransactionMode,
    run: (store: IDBObjectStore) => Promise<T>,
  ): Promise<T> => {
    const db = await open();
    const transaction = db.transaction(PENDING_PHOTO_OBJECT_STORE, mode);
    const done = transactionDone(transaction);
    // 거래가 실패하면 run의 결과보다 실패를 먼저 알린다.
    done.catch(() => undefined);
    const result = await run(transaction.objectStore(PENDING_PHOTO_OBJECT_STORE));
    await done;
    return result;
  };

  /** 깨진 값만 지운다. 읽은 뒤 다른 탭이 새 사진을 넣었을 수 있어 지우기 직전에 다시 본다. */
  const deleteBroken = (keys: readonly IDBValidKey[]) =>
    withStore('readwrite', async (store) => {
      for (const key of keys) {
        const value = await requestResult(store.get(key));
        if (value !== undefined && !readPendingPhotoEntry(value, key)) store.delete(key);
      }
    }).catch(() => undefined);

  return {
    async list() {
      try {
        const broken: IDBValidKey[] = [];
        const entries = await withStore('readonly', async (store) => {
          const [keys, values] = await Promise.all([
            requestResult(store.getAllKeys()),
            requestResult(store.getAll()),
          ]);
          const result: PendingPhotoEntry[] = [];
          keys.forEach((key, index) => {
            const entry = readPendingPhotoEntry(values[index], key);
            if (entry) result.push(entry);
            else broken.push(key);
          });
          return result;
        });
        if (broken.length > 0) await deleteBroken(broken);
        return { entries, unread: false };
      } catch {
        return { entries: [], unread: true };
      }
    },
    async get(key) {
      try {
        const value = await withStore('readonly', (store) => requestResult(store.get(key)));
        if (value === undefined) return null;
        const entry = readPendingPhotoEntry(value, key);
        if (!entry) await deleteBroken([key]);
        return entry;
      } catch {
        return null;
      }
    },
    async add(entry) {
      const checked = readPendingPhotoEntry(entry);
      if (!checked) return 'failed';
      const key = pendingPhotoEntryKey(checked);
      try {
        return await withStore('readwrite', async (store) => {
          if (readPendingPhotoEntry(await requestResult(store.get(key)), key)) return 'exists';
          store.put(checked, key);
          return 'added';
        });
      } catch {
        return 'failed';
      }
    },
    async update(key, idempotencyKey, mutate) {
      try {
        return await withStore('readwrite', async (store) => {
          const current = readPendingPhotoEntry(await requestResult(store.get(key)), key);
          if (current?.idempotencyKey !== idempotencyKey) return null;
          const next = mutate(current);
          if (!next) return null;
          const checked = readPendingPhotoEntry(next, key);
          if (!checked) return null;
          store.put(checked, key);
          return checked;
        });
      } catch {
        return null;
      }
    },
    async delete(key, idempotencyKey) {
      try {
        return await withStore('readwrite', async (store) => {
          const current = readPendingPhotoEntry(await requestResult(store.get(key)), key);
          if (current?.idempotencyKey !== idempotencyKey) return false;
          store.delete(key);
          return true;
        });
      } catch {
        // 지우지 못하면 다음 실행·만료가 다시 정리한다.
        return false;
      }
    },
    async clear() {
      try {
        await withStore('readwrite', async (store) => {
          store.clear();
        });
      } catch {
        // 지우지 못해도 로그아웃은 계속한다. 다른 사용자가 로그인하면 실행기가 다시 지운다.
      }
    },
  };
}
