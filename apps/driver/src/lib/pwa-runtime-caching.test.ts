import { runtimeCaching as defaultRuntimeCaching } from '@ducanh2912/next-pwa';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

type Rule = {
  urlPattern: unknown;
  handler: unknown;
  options?: { cacheName?: string };
};

const APP_ORIGIN = 'https://driver.example.test';
const PAGES = ['/board', '/board/order-1?tab=delivering', '/map', '/profile'];

let networkOnlyRuntimeCaching: Rule[] = [];
let pwaOptions: { fallbacks?: { document?: string } } = {};

/** 배송표를 켜거나 끈 판의 next.config.ts를 읽는다. */
async function loadConfig(enabled: boolean) {
  vi.resetModules();
  vi.doMock('./delivery-sheet/offline-path', () => ({
    DELIVERY_SHEET_ENABLED: enabled,
    OFFLINE_SHEET_PATH: '/offline-sheet',
  }));
  vi.doMock('@ducanh2912/next-pwa', () => ({
    default: (options: typeof pwaOptions) => {
      pwaOptions = options;
      return (config: unknown) => config;
    },
  }));
  const config = await import('../../next.config');
  networkOnlyRuntimeCaching = config.networkOnlyRuntimeCaching as Rule[];
}
afterAll(() => {
  vi.doUnmock('./delivery-sheet/offline-path');
  vi.doUnmock('@ducanh2912/next-pwa');
});

/**
 * next-pwa extendDefaultRuntimeCaching와 같은 순서(사용자 규칙 먼저, 같은 cacheName 기본 규칙은 뺀다)로
 * 합친 뒤 workbox 라우터처럼 처음 맞는 규칙을 고른다. 정규식은 다른 출처일 때 맨 앞에서 맞아야 한다.
 */
function mergedRules(): Rule[] {
  const custom = networkOnlyRuntimeCaching;
  const names = new Set(custom.map((rule) => rule.options?.cacheName).filter(Boolean));
  const defaults = (defaultRuntimeCaching as Rule[]).filter(
    (rule) => !rule.options?.cacheName || !names.has(rule.options.cacheName),
  );
  return [...custom, ...defaults];
}

function firstMatch(href: string, mode = 'cors'): Rule | undefined {
  const url = new URL(href);
  const sameOrigin = url.origin === APP_ORIGIN;
  // Node의 Request는 mode: 'navigate'를 만들 수 없다.
  const request = Object.defineProperty(new Request(href), 'mode', { value: mode });
  return mergedRules().find((rule) => {
    if (rule.urlPattern instanceof RegExp) {
      const match = rule.urlPattern.exec(url.href);
      return match !== null && (sameOrigin || match.index === 0);
    }
    if (typeof rule.urlPattern === 'function') {
      return Boolean(rule.urlPattern({ url, request, sameOrigin, event: undefined }));
    }
    return false;
  });
}

const SIGNED_PHOTO =
  'https://storage.googleapis.com/demo.appspot.com/deliveryPhotos/order-1/abc.jpg?X-Goog-Algorithm=GOOG4-RSA-SHA256&X-Goog-Credential=x&X-Goog-Signature=f00';

describe.each([true, false])('서비스워커 런타임 캐시: 배송 사진 (배송표 %s)', (enabled) => {
  beforeAll(() => loadConfig(enabled));

  it.each([
    ['서명 URL(경로형)', SIGNED_PHOTO],
    [
      '서명 URL(버킷 하위 도메인)',
      'https://demo.appspot.com.storage.googleapis.com/deliveryPhotos/order-2/def.jpg?X-Goog-Signature=f01',
    ],
    [
      'Firebase 다운로드 URL',
      'https://firebasestorage.googleapis.com/v0/b/demo.appspot.com/o/deliveryPhotos%2Forder-3_1.jpg?alt=media&token=t',
    ],
    [
      '이미지 최적화 경유',
      `${APP_ORIGIN}/_next/image?url=${encodeURIComponent(SIGNED_PHOTO)}&w=640&q=75`,
    ],
  ])('%s는 기본 cross-origin·이미지 캐시보다 먼저 NetworkOnly에 걸린다', (_label, href) => {
    const rule = firstMatch(href);
    expect(rule?.handler).toBe('NetworkOnly');
    expect(rule?.options?.cacheName).toBe('delivery-photos-network-only');
  });

  it('다른 출처 정적 응답(카카오 프로필 사진)과 같은 출처 정적 이미지는 기본 규칙 그대로다', () => {
    expect(
      firstMatch('https://k.kakaocdn.net/dn/profile/img_640x640.jpg')?.options?.cacheName,
    ).toBe('cross-origin');
    expect(firstMatch(`${APP_ORIGIN}/icons/icon-192x192.png`)?.options?.cacheName).toBe(
      'static-image-assets',
    );
  });
});

describe('서비스워커 런타임 캐시: 배송표를 끈 판의 로그인 검사 화면', () => {
  beforeAll(() => loadConfig(false));

  it.each(PAGES)('%s 문서는 저장하지 않고 대신 보이는 화면도 없다', (path) => {
    const rule = firstMatch(`${APP_ORIGIN}${path}`, 'navigate');
    expect(rule?.handler).toBe('NetworkOnly');
    expect(rule?.options).not.toHaveProperty('plugins');
    expect(pwaOptions.fallbacks).toBeUndefined();
  });
});

describe('서비스워커 런타임 캐시: 로그인 검사 화면', () => {
  beforeAll(() => loadConfig(true));

  it('받지 못한 문서 대신 배송표 화면을 보인다', () => {
    expect(pwaOptions.fallbacks).toEqual({ document: '/offline-sheet' });
  });

  it.each(PAGES)(
    '%s 문서는 저장하지 않고, 받지 못하거나 오래 걸리거나 서버 오류면 받아 둔 배송표 화면을 준다',
    async (path) => {
      const rule = firstMatch(`${APP_ORIGIN}${path}`, 'navigate') as Rule & {
        options: {
          networkTimeoutSeconds: number;
          plugins: {
            cacheWillUpdate: () => Promise<unknown>;
            cachedResponseWillBeUsed: (args: { request: string }) => Promise<unknown>;
            fetchDidSucceed: (args: { response: Response }) => Promise<Response>;
          }[];
        };
      };
      expect(rule.options.networkTimeoutSeconds).toBeGreaterThan(0);
      const [plugin] = rule.options.plugins;
      expect(await plugin.cacheWillUpdate()).toBeNull();
      // 서버 오류 화면(5xx)은 받지 못한 것과 같다. 이동·없는 화면 응답은 그대로 보인다.
      for (const status of [200, 307, 404]) {
        const response = new Response(null, { status });
        expect(await plugin.fetchDidSucceed({ response })).toBe(response);
      }
      for (const status of [500, 502, 503]) {
        const response = new Response(null, { status });
        await expect(plugin.fetchDidSucceed({ response })).rejects.toThrow();
      }
      vi.stubGlobal('self', { fallback: async (request: string) => `대신:${request}` });
      expect(await plugin.cachedResponseWillBeUsed({ request: path })).toBe(`대신:${path}`);
      vi.unstubAllGlobals();
    },
  );

  it('서버 오류를 배송표로 바꾸는 것은 화면 문서뿐이고 API·로그인 응답은 그대로다', () => {
    for (const path of ['/api/auth/session', '/board?_rsc=a1']) {
      expect(firstMatch(`${APP_ORIGIN}${path}`)?.options).not.toHaveProperty('plugins');
    }
  });

  it('화면 안 이동(RSC)은 저장하지 않고 기다리는 시간도 정하지 않는다', () => {
    const rule = firstMatch(`${APP_ORIGIN}/board?_rsc=a1`);
    expect(rule?.handler).toBe('NetworkOnly');
    expect(rule?.options).not.toHaveProperty('networkTimeoutSeconds');
  });
});
