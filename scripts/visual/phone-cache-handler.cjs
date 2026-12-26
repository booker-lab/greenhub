// 휴대폰 미리보기 완성본(start.mjs --phone --prod)의 Next 캐시 — 아무것도 남기지 않는다.
// 상황(scenario)을 바꾸면 서버가 그리는 화면도 바로 바뀌어야 한다. 운영 빌드의 캐시(예: 손님 홈 60초)가 남으면
// 앞 상황의 화면이 나온다. phone-next.cjs가 이 미리보기에서만 건다.
module.exports = class PhoneCacheHandler {
  async get() {
    return null;
  }
  async set() {}
  async revalidateTag() {}
  resetRequestCache() {}
};
