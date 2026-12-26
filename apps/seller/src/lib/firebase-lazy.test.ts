import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// 루트 providers가 읽는 파일이 Firebase SDK를 정적으로 읽으면 모든 화면 첫 번들에 다시 실린다(PERF-5).
const ROOT_PATH_FILES = [
  '../app/providers.tsx',
  '../hooks/useFirebaseAuth.ts',
  './firebase-lazy.ts',
  './logout.ts',
];
const STATIC_FIREBASE_IMPORT = /^import[^;]*from '(firebase\/[a-z]+|@\/lib\/firebase)';/m;

describe('Firebase SDK는 쓰는 화면이 요청할 때만 불러온다', () => {
  it.each(ROOT_PATH_FILES)('%s는 Firebase를 정적으로 import하지 않는다', (file) => {
    const source = readFileSync(new URL(file, import.meta.url), 'utf8');
    expect(source).not.toMatch(STATIC_FIREBASE_IMPORT);
  });

  it('useFirebaseReady를 부른 화면이 Firebase 로그인을 요청한다', () => {
    const providers = readFileSync(new URL('../app/providers.tsx', import.meta.url), 'utf8');
    expect(providers).toMatch(/useEffect\(\(\) => \{\n {4}request\(\);\n {2}\}, \[request\]\);/);
    const hook = readFileSync(new URL('../hooks/useFirebaseAuth.ts', import.meta.url), 'utf8');
    expect(hook).toContain('if (!requested) return;');
    expect(hook).toContain("if (requested && status === 'authenticated'");
  });
});

describe('사진을 올리기 전에 Firebase 로그인을 기다린다', () => {
  const unsubscribe = vi.fn();
  let notifyUser: (user: object | null) => void = () => {};

  beforeEach(() => {
    vi.useFakeTimers();
    unsubscribe.mockClear();
    vi.doMock('@/lib/firebase', () => ({ getFirebaseAuth: () => ({}) }));
    vi.doMock('firebase/auth', () => ({
      signInWithCustomToken: vi.fn(),
      signOut: vi.fn(),
      onAuthStateChanged: (_auth: unknown, next: typeof notifyUser) => {
        notifyUser = next;
        next(null);
        return unsubscribe;
      },
    }));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.doUnmock('@/lib/firebase');
    vi.doUnmock('firebase/auth');
    vi.resetModules();
  });

  async function startWaiting() {
    const { waitForFirebaseSignIn } = await import('./firebase-lazy');
    const done = vi.fn();
    void waitForFirebaseSignIn(1000).then(done);
    await vi.advanceTimersByTimeAsync(500);
    return done;
  }

  it('로그인한 사용자가 올 때까지 기다린다', async () => {
    const done = await startWaiting();
    expect(done).not.toHaveBeenCalled();
    notifyUser({ uid: 'seller-1' });
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toHaveBeenCalledTimes(1);
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('로그인이 끝나지 않아도 제한 시간 뒤에는 멈추지 않는다', async () => {
    const done = await startWaiting();
    await vi.advanceTimersByTimeAsync(1000);
    expect(done).toHaveBeenCalledTimes(1);
    expect(unsubscribe).toHaveBeenCalledTimes(1);
  });
});
