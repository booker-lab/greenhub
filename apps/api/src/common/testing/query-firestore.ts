// "처리할 일"·주문 검색 테스트용 읽기 전용 Firestore. 쓰기 메서드가 없어 쓰려고 하면 바로 실패한다.
// 실제 Firestore처럼 필드가 없는 문서는 그 필드의 조건·정렬 결과에서 빠진다.

type Row = Record<string, any>;
type Filter = [field: string, op: string, value: any];

export function timestamp(iso: string) {
  const date = new Date(iso);
  return {
    _seconds: Math.floor(date.getTime() / 1000),
    _nanoseconds: 0,
    toDate: () => date,
    toMillis: () => date.getTime(),
  };
}

const readPath = (row: Row, path: string) =>
  path.split('.').reduce<any>((value, key) => value?.[key], row);

const sortValue = (value: any) =>
  typeof value?.toMillis === 'function' ? value.toMillis() : value;

function matches(row: Row, [field, op, value]: Filter): boolean {
  const actual = readPath(row, field);
  if (actual === undefined) return false;
  if (op === '==') return actual === value;
  if (op === 'in') return value.includes(actual);
  if (op === '>') return typeof actual === typeof value && actual > value;
  throw new Error(`지원하지 않는 조건: ${op}`);
}

export function createQueryFirestore(records: Record<string, Row>) {
  const queries: Array<{ collection: string; filters: Filter[]; order: string | null }> = [];
  const failures = new Map<string, Error>();
  let documentReads = 0;

  const query = (
    collection: string,
    filters: Filter[] = [],
    order: [string, 'asc' | 'desc'] | null = null,
    max = Number.POSITIVE_INFINITY,
  ) => ({
    where: (field: string, op: string, value: unknown) =>
      query(collection, [...filters, [field, op, value]], order, max),
    orderBy: (field: string, direction: 'asc' | 'desc' = 'asc') =>
      query(collection, filters, [field, direction], max),
    limit: (value: number) => query(collection, filters, order, value),
    get: async () => {
      queries.push({ collection, filters, order: order?.[0] ?? null });
      const failure = failures.get(`${collection}:${filters[0]?.[0] ?? '*'}`);
      if (failure) throw failure;
      let rows = Object.entries(records)
        .filter(([path]) => path.startsWith(`${collection}/`))
        .map(([path, data]) => ({ id: path.split('/')[1], data }))
        .filter(({ data }) => filters.every((filter) => matches(data, filter)));
      if (order) {
        const [field, direction] = order;
        rows = rows
          .filter(({ data }) => readPath(data, field) !== undefined)
          .sort((a, b) => {
            const compared =
              sortValue(readPath(a.data, field)) < sortValue(readPath(b.data, field)) ? -1 : 1;
            return direction === 'desc' ? -compared : compared;
          });
      }
      const docs = rows.slice(0, max).map(({ id, data }) => ({ id, data: () => data }));
      // 결과가 없는 조회도 1건 읽기로 센다(Firestore 과금 기준).
      documentReads += Math.max(docs.length, 1);
      return { docs, size: docs.length, empty: docs.length === 0 };
    },
  });

  return {
    queries,
    /** `컬렉션:첫 조건 필드` 조회 또는 `문서 경로` 읽기를 실패시킨다. */
    fail: (target: string, error: Error = new Error('읽기 실패')) => failures.set(target, error),
    documentReads: () => documentReads,
    firestore: {
      collection: (name: string) => query(name),
      doc: (path: string) => ({
        get: async () => {
          documentReads += 1;
          const failure = failures.get(path);
          if (failure) throw failure;
          return { id: path.split('/')[1], exists: path in records, data: () => records[path] };
        },
      }),
      Timestamp: { fromDate: (date: Date) => timestamp(date.toISOString()) },
    },
  };
}
