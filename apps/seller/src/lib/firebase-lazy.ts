// Firebase(Auth·Firestore SDK)는 Firestore 구독·Storage 업로드를 쓰는 화면이 요청할 때만 불러온다
// (2026-11-28 야간 감사 PERF-5, 기사 앱 useFirebaseAuth와 같은 동적 import). 로그인·설정·회차·관리자
// 화면 첫 번들에는 실리지 않는다.

let loaded = false;

export async function loadFirebaseAuth() {
  const [{ onAuthStateChanged, signInWithCustomToken, signOut }, { getFirebaseAuth }] =
    await Promise.all([import('firebase/auth'), import('@/lib/firebase')]);
  loaded = true;
  return { auth: getFirebaseAuth(), onAuthStateChanged, signInWithCustomToken, signOut };
}

/**
 * 이 탭에 지울 Firebase 로그인 상태가 있을 수 있는지. SDK를 이미 불러왔거나, 탭 세션 저장소
 * (browserSessionPersistence)에 로그인 사용자가 남아 있으면 true다. 없으면 로그아웃 정리를 위해
 * SDK를 불러오지 않는다.
 */
export function mayHaveFirebaseSession(): boolean {
  if (loaded) return true;
  try {
    for (let i = 0; i < window.sessionStorage.length; i += 1) {
      if (window.sessionStorage.key(i)?.startsWith('firebase:authUser:')) return true;
    }
    return false;
  } catch {
    // 저장소를 읽을 수 없으면 정리를 건너뛰지 않는다.
    return true;
  }
}
