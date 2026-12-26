// 휴대폰 미리보기 첫 목록(/__start) — 앱과 상황을 골라 여는 화면. 가짜 API(mock-api.mjs)가 준다.
// 목록은 자동 촬영이 쓰는 fixture screens에서 만든다. 눌러야 열리는 창처럼 주소만으로 열 수 없는 화면은 뺀다.
import { APPS, harnessSlot } from './apps.mjs';

const APP_LABELS = { consumer: '손님', seller: '판매자·어드민', driver: '기사' };
/** 주소를 여는 것만으로는 만들 수 없는 화면: 누르기·브라우저 저장값·결제창 대역·로그인 칸이 필요하다. */
const NEEDS_MORE = ['steps', 'storage', 'portone', 'devLogin', 'preview', 'closeBlocked', 'click'];

export function openableScreens(screens) {
  return screens.filter((screen) => !NEEDS_MORE.some((key) => screen[key]));
}

const escapeHtml = (text) =>
  String(text).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );

/** '오늘 · 배송 중' → 묶음 '오늘', 이름 '배송 중'. 가운뎃점이 없으면 그 화면의 기본 모습이다. */
function splitTitle(title) {
  const [head, ...rest] = title.split(' · ');
  return { head, label: rest.join(' · ') || '기본' };
}

/** 하루 흐름을 보여 주는 '오늘'을 맨 위에, 로그인처럼 한 번 보는 화면을 맨 아래에 둔다. */
const headOrder = (head) => (head === '오늘' ? 0 : head.startsWith('로그인') ? 2 : 1);

function sections(screens) {
  const result = new Map();
  for (const screen of openableScreens(screens)) {
    const section = screen.group.split(' · ')[0].replace('관리자', '어드민');
    const { head, label } = splitTitle(screen.title);
    if (!result.has(section)) result.set(section, new Map());
    const heads = result.get(section);
    if (!heads.has(head)) heads.set(head, []);
    heads.get(head).push({ id: screen.id, label });
  }
  return result;
}

export function startPage({ appName, screens, host }) {
  const tabs = Object.keys(APPS)
    .sort((a, b) => Object.keys(APP_LABELS).indexOf(a) - Object.keys(APP_LABELS).indexOf(b))
    .map((name) => {
      const { apiPort } = harnessSlot(name, { phone: true });
      const current = name === appName ? ' aria-current="page"' : '';
      return `<a href="http://${host}:${apiPort}/__start"${current}>${APP_LABELS[name]}</a>`;
    })
    .join('');
  const body = [...sections(screens)]
    .map(
      ([section, heads]) =>
        `<h2>${escapeHtml(section)}</h2>${[...heads]
          .sort(([a], [b]) => headOrder(a) - headOrder(b))
          .map(
            ([head, items]) =>
              `<section><h3>${escapeHtml(head)}</h3><div>${items
                .map(
                  ({ id, label }) =>
                    `<a href="/__open?id=${encodeURIComponent(id)}">${escapeHtml(label)}</a>`,
                )
                .join('')}</div></section>`,
          )
          .join('')}`,
    )
    .join('');
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${APP_LABELS[appName]} 미리보기</title><style>
*{box-sizing:border-box}body{margin:0;background:#eef2ee;color:#16201a;font:16px/1.5 system-ui,-apple-system,"Malgun Gothic",sans-serif}
main{max-width:900px;margin:0 auto;padding:16px}nav{display:flex;gap:8px;position:sticky;top:0;background:#eef2ee;padding:12px 0}
nav a{flex:1;text-align:center;padding:12px 4px;border-radius:12px;background:#fff;color:#16201a;text-decoration:none;font-weight:700}
nav a[aria-current]{background:#125a3c;color:#fff}.go{display:block;padding:16px;border-radius:12px;background:#125a3c;color:#fff;text-align:center;text-decoration:none;font-weight:700}
h1{font-size:20px;margin:8px 0}h2{font-size:18px;margin:28px 0 8px}h3{font-size:15px;margin:0 0 8px}p{margin:8px 0;color:#4a5750;font-size:14px}
section{background:#fff;border-radius:12px;padding:12px;margin:8px 0}section div{display:flex;flex-wrap:wrap;gap:8px}
section a{padding:10px 12px;border-radius:10px;background:#dff0e4;color:#125a3c;text-decoration:none;font-size:14px}
</style></head><body><main><nav>${tabs}</nav><h1>${APP_LABELS[appName]} 화면</h1>
<p>모두 지어낸 자료라 눌러 봐도 실제 주문·결제·알림에 닿지 않습니다.</p><a class="go" href="/__login">처음부터 써 보기</a>${body}</main></body></html>`;
}
