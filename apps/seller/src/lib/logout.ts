import { signOut } from 'next-auth/react';
import { loadFirebaseAuth, mayHaveFirebaseSession } from '@/lib/firebase-lazy';
import { clearRoundWork } from '@/lib/round-work';

/**
 * 로그아웃: 이 기기에 적어 둔 회차 메모와 이 탭의 Firebase 로그인 상태를 먼저 지운 뒤 NextAuth 세션을 끝낸다.
 * API refresh token 폐기는 NextAuth signOut 이벤트(auth.ts)가 맡는다.
 * 판매자 설정 화면과 관리자 콘솔 헤더가 같이 쓴다.
 */
export async function logout() {
  clearRoundWork();
  try {
    // 이 탭에서 Firebase에 로그인한 적이 없으면 SDK를 불러오지 않는다(PERF-5).
    if (mayHaveFirebaseSession()) {
      const { auth, signOut: firebaseSignOut } = await loadFirebaseAuth();
      await firebaseSignOut(auth);
    }
  } catch {
    // Firebase 정리에 실패해도 로그아웃은 계속한다. 다음 화면의 useFirebaseAuth가 다시 정리한다.
  }
  await signOut({ callbackUrl: '/login' });
}
