// 휴대폰 미리보기 전용 webpack 로더 — 앱이 고정해 둔 값 세 가지를 이 미리보기에서만 바꿔 읽는다(phone-next.cjs가 건다).
// - emulator: 로컬 에뮬레이터 주소 127.0.0.1:8080(Firestore)·9099(Auth)·9199(Storage)를 휴대폰이 닿는 주소로.
//   앱은 127.0.0.1만 허용한다(apps/seller/src/lib/firebase.ts).
// - development: 완성본에서도 http 가짜 API와 에뮬레이터를 쓰게 process.env.NODE_ENV를 개발 값으로.
// - photoOrigin: 앱이 <img>로 바로 여는 사진(손님 앱의 배송 완료 사진)을 가짜 API에서. 휴대폰 브라우저의 요청은
//   자동 촬영처럼 가로챌 수 없고, 앱은 https 주소만 받아 fixture 주소를 http로 바꿔 둘 수도 없다.
// 앱 파일과 운영 빌드는 그대로다.
function rewriteSource(source, { emulator, development, photoOrigin } = {}) {
  let next = source;
  if (emulator) {
    next = next
      .replaceAll('127.0.0.1', emulator.firestore.host)
      .replace(/\b8080\b/g, String(emulator.firestore.port))
      .replace(/\b9099\b/g, String(emulator.auth.port))
      .replace(/\b9199\b/g, String(emulator.storage.port));
  }
  if (development) next = next.replaceAll('process.env.NODE_ENV', "'development'");
  if (photoOrigin) {
    next = next.replaceAll(
      'url.toString()',
      `url.toString().replace('https://firebasestorage.googleapis.com', '${photoOrigin}')`,
    );
  }
  return next;
}

module.exports = function phoneSourceLoader(source) {
  return rewriteSource(source, this.getOptions());
};
module.exports.rewriteSource = rewriteSource;
