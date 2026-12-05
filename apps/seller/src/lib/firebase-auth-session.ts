// firebase-lazy.ts가 동적으로 불러오는 모듈. `import('firebase/auth')`를 바로 쓰면 번들러가 쓰지 않는
// 함수까지 모두 싣는다. 여기서 쓰는 함수만 정적으로 import해 tree-shaking이 되게 한다(PERF-5).
export { onAuthStateChanged, signInWithCustomToken, signOut } from 'firebase/auth';
export { getFirebaseAuth } from '@/lib/firebase';
