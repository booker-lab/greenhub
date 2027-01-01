/**
 * 운영 배포 범위와 대상. 범위가 배포하는 대상의 정본이고, 순서는 기록 표기 순서다.
 * production-deploy.yml의 단계 조건과 같다(deploy-plan.spec.mjs가 확인한다).
 */
export const SCOPE_TARGETS = Object.freeze({
  all: Object.freeze(['api', 'consumer', 'seller', 'driver', 'indexes', 'rules']),
  // 손님 앱을 뺀 서버와 업무 앱. 손님 화면을 그대로 두어야 할 때 쓴다.
  work: Object.freeze(['api', 'seller', 'driver']),
  indexes: Object.freeze(['indexes']),
  api: Object.freeze(['api']),
  frontends: Object.freeze(['consumer', 'seller', 'driver']),
  consumer: Object.freeze(['consumer']),
  'work-apps': Object.freeze(['seller', 'driver']),
  rules: Object.freeze(['rules']),
});
export const SCOPES = Object.freeze(Object.keys(SCOPE_TARGETS));

export function assertScope(scope) {
  if (!SCOPES.includes(scope)) throw new Error(`scope는 ${SCOPES.join('|')} 중 하나여야 합니다.`);
  return scope;
}
