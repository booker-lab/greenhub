type DocumentRef = { path: string };
type DocumentSnap = { exists: boolean; data(): any };
type Query = { get(): Promise<{ docs: Array<{ id: string; data(): any }> }> };

/**
 * 한 번 읽은 문서를 기억하는 읽기 묶음. `load`로 필요한 문서를 한 번에 읽어 두면 뒤의 `get`은 왕복 없이
 * 같은 값을 돌려준다. 읽은 값은 이 묶음(트랜잭션이면 그 시도 한 번)에서만 쓴다.
 */
export class DocumentReads {
  private readonly loaded = new Map<string, DocumentSnap>();

  private constructor(
    private readonly fetchDocuments: (refs: any[]) => Promise<DocumentSnap[]>,
    private readonly fetchQuery: (query: any) => ReturnType<Query['get']>,
  ) {}

  /** 트랜잭션 안에서 읽는다. */
  static inTransaction(tx: any): DocumentReads {
    return new DocumentReads(
      (refs) => tx.getAll(...refs),
      (query) => tx.get(query),
    );
  }

  /** 트랜잭션 없이 지금 값을 읽는다. 잠그지 않으므로 이 값으로 쓰기를 정하지 않는다. */
  static outsideTransaction(): DocumentReads {
    return new DocumentReads(
      (refs) => Promise.all(refs.map((ref) => ref.get())),
      (query) => query.get(),
    );
  }

  /** 아직 읽지 않은 문서만 한 번에 읽는다. */
  async load(refs: DocumentRef[]): Promise<void> {
    const missing = [
      ...new Map(
        refs.filter((ref) => !this.loaded.has(ref.path)).map((ref) => [ref.path, ref]),
      ).values(),
    ];
    if (missing.length === 0) return;
    const snaps = await this.fetchDocuments(missing);
    missing.forEach((ref, index) => {
      this.loaded.set(ref.path, snaps[index]);
    });
  }

  async get(target: any): Promise<any> {
    if (typeof target.path !== 'string') return this.fetchQuery(target);
    await this.load([target]);
    return this.loaded.get(target.path);
  }
}
