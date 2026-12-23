import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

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
