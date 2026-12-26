'use client';

import {
  KAKAO_CHANNEL_DETAIL,
  KAKAO_CHANNEL_LABEL,
  KAKAO_CHANNEL_TITLE,
} from '@/lib/kakao-channel-copy';
import { PUBLIC_BUSINESS_INFO } from '@/lib/publicBusinessInfo';

// 카카오톡 채널로 가는 안내 상자. 주문 시작 전 회차에서는 기능 토글 open-alert가 켜졌을 때만 보인다.
// 자체 알림 신청은 마케팅 동의가 필요해 파일럿에서 쓰지 않으므로, 카카오 채널 추가로 안내한다.
export default function KakaoChannelCta({
  title = KAKAO_CHANNEL_TITLE,
  description = KAKAO_CHANNEL_DETAIL,
  compact = false,
}: {
  title?: string;
  description?: string;
  compact?: boolean;
}) {
  return (
    <section
      aria-label={KAKAO_CHANNEL_LABEL}
      className={compact ? 'p-3' : 'p-4'}
      style={{
        alignItems: 'center',
        // 상자는 흰 종이 면이고(ui-redesign-plan.md §3.1), 채널 추가 버튼만 카카오 노랑이다.
        background: 'var(--color-surface-muted)',
        borderRadius: 'var(--radius)',
        display: 'flex',
        flexWrap: 'wrap',
        gap: 12,
        justifyContent: 'space-between',
      }}
    >
      {/* 좁은 폭에서 "카카오 / 톡"처럼 낱말 중간에서 줄이 바뀌지 않게 낱말 단위로 줄을 바꾼다.
          글이 열 글자 폭도 못 쓰면(큰 글자) 버튼이 아래로 내려간다. */}
      <div className="flex-[1_1_10em] break-keep" style={{ minWidth: 0 }}>
        <p
          className="m-0 p-0 leading-[1.55]"
          style={{
            color: 'var(--color-text)',
            fontSize: 'var(--font-size-sm)',
            fontWeight: 'var(--fw-bold)',
          }}
        >
          {title}
        </p>
        {!compact && (
          <p
            className="m-0 mt-0.5 p-0 font-normal leading-[1.55]"
            style={{ color: 'var(--color-text-secondary)', fontSize: 'var(--font-size-sm)' }}
          >
            {description}
          </p>
        )}
      </div>
      <a
        href={PUBLIC_BUSINESS_INFO.kakaoChannel.url}
        target="_blank"
        rel="noopener noreferrer"
        style={{
          alignItems: 'center',
          background: '#FEE500',
          borderRadius: 'var(--radius)',
          color: '#191600',
          display: 'inline-flex',
          flexShrink: 0,
          fontSize: 'var(--font-size-sm)',
          fontWeight: 'var(--fw-extrabold)',
          minHeight: 'var(--touch-target)',
          padding: '0 16px',
          textDecoration: 'none',
          whiteSpace: 'nowrap',
        }}
      >
        채널 추가
      </a>
    </section>
  );
}
