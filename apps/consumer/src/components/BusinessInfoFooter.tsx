import Image from 'next/image';
import Link from 'next/link';
import PolicyChangeNotice from '@/components/PolicyChangeNotice';
import { isFeatureOn } from '@/lib/features';
import { PUBLIC_BUSINESS_INFO } from '@/lib/publicBusinessInfo';

// 쇼핑앱 footer 문법: 고객센터를 크게 위에, 약관 링크 한 줄, 법정 사업자 정보는 작은 회색 글로 아래에.
// PC 넓은 화면은 왼쪽 고객센터, 오른쪽 약관 링크·사업자 정보의 두 단이다. 글자·순서·항목은 폭과 상관없이 같다.
// 사업자 정보 13px은 consumer AGENTS.md 글꼴 크기 예외(법정 고지 footer)다.

const infoTextStyle = {
  color: 'var(--color-text-secondary)',
  fontSize: 13,
  lineHeight: 1.7,
} as const;

const itemStyle = {
  display: 'inline-flex',
  gap: 4,
  minWidth: 0,
} as const;

const termStyle = {
  ...infoTextStyle,
  fontWeight: 'var(--fw-bold)',
  whiteSpace: 'nowrap',
} as const;

const detailStyle = {
  ...infoTextStyle,
  margin: 0,
  minWidth: 0,
  overflowWrap: 'anywhere',
} as const;

const contactButtonStyle = {
  alignItems: 'center',
  background: 'var(--color-bg)',
  border: 'var(--border)',
  borderRadius: 'var(--radius)',
  color: 'var(--color-text)',
  display: 'inline-flex',
  fontSize: 'var(--font-size-sm)',
  fontWeight: 'var(--fw-bold)',
  justifyContent: 'center',
  minHeight: 'var(--touch-target)',
  textDecoration: 'none',
} as const;

// 휴대폰은 두 버튼이 한 줄을 나눠 쓰고, PC는 내용에 맞는 폭이다.
const CONTACT_BUTTON_WIDTH = 'flex-1 pc:w-[168px] pc:flex-none';

const ESCROW_NOTICE =
  '고객님은 안전거래를 위해 현금 등으로 결제 시 저희 쇼핑몰에서 가입한 KB국민은행의 구매안전서비스를 이용하실 수 있습니다.';

// 마크 링크는 그림 크기(60px)가 곧 터치 영역이라 --touch-target(44px)보다 크다.
const escrowMarkLinkStyle = {
  display: 'inline-flex',
  flexShrink: 0,
  minHeight: 'var(--touch-target)',
  minWidth: 'var(--touch-target)',
} as const;

// 글자 줄(약 22px) 안에 두되 눌리는 높이만 44px로 늘리고, 늘어난 만큼 위아래를 당겨 줄 간격은 그대로 둔다.
const ftcLinkStyle = {
  alignItems: 'center',
  color: 'var(--color-text)',
  display: 'inline-flex',
  margin: '-11px 0',
  minHeight: 'var(--touch-target)',
  textDecoration: 'underline',
  textUnderlineOffset: 3,
  verticalAlign: 'middle',
} as const;

const legalLinkStyle = {
  alignItems: 'center',
  color: 'var(--color-text-secondary)',
  display: 'inline-flex',
  fontSize: 'var(--font-size-sm)',
  minHeight: 'var(--touch-target)',
  textDecoration: 'none',
} as const;

export default function BusinessInfoFooter() {
  return (
    <footer
      role="contentinfo"
      className="rounded-lg px-4 pt-7 pb-8 pc:grid pc:grid-cols-[344px_minmax(0,1fr)] pc:gap-x-14 pc:p-8"
      style={{ background: 'var(--color-surface-muted)', marginTop: 40 }}
      aria-labelledby="business-info-title"
    >
      <div>
        <p style={{ ...infoTextStyle, fontWeight: 'var(--fw-bold)', margin: 0 }}>고객센터</p>
        {/* 전화번호 링크: 글자 크기는 그대로 두고 눌리는 줄 높이만 44px로 올린다(design-standard §4, 줄 34px + 위아래 5px).
            늘어난 높이만큼 위아래 여백을 당겨(위 2 - 5, 아래 -5) 앞뒤 줄 위치는 그대로 둔다. */}
        <a
          href={PUBLIC_BUSINESS_INFO.phoneHref}
          style={{
            color: 'var(--color-text)',
            display: 'inline-block',
            fontSize: 22,
            fontVariantNumeric: 'tabular-nums',
            fontWeight: 'var(--fw-extrabold)',
            marginBottom: -5,
            marginTop: -3,
            padding: '5px 0',
            textDecoration: 'none',
          }}
        >
          {PUBLIC_BUSINESS_INFO.phone}
        </a>
        <p style={{ ...infoTextStyle, margin: '2px 0 0' }}>
          상담가능시간 {PUBLIC_BUSINESS_INFO.supportHours}
        </p>
        <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
          <a
            href={PUBLIC_BUSINESS_INFO.phoneHref}
            className={CONTACT_BUTTON_WIDTH}
            style={contactButtonStyle}
          >
            전화 문의
          </a>
          <a
            href={PUBLIC_BUSINESS_INFO.emailHref}
            className={CONTACT_BUTTON_WIDTH}
            style={contactButtonStyle}
          >
            이메일 문의
          </a>
        </div>
      </div>

      <div>
        <nav
          aria-label="법적 고지"
          // PC에서는 44px 터치 줄의 글자를 왼쪽 단 첫 줄에 맞추려고 위로 당긴다.
          className="mt-6 border-0 border-t border-solid border-border pc:-mt-3 pc:border-t-0"
          style={{ alignItems: 'center', display: 'flex', flexWrap: 'wrap', gap: '0 12px' }}
        >
          <Link href="/terms" style={legalLinkStyle}>
            이용약관
          </Link>
          <span aria-hidden style={{ background: 'var(--color-border)', height: 12, width: 1 }} />
          <Link
            href="/privacy"
            style={{ ...legalLinkStyle, color: 'var(--color-text)', fontWeight: 'var(--fw-bold)' }}
          >
            개인정보처리방침
          </Link>
          <span aria-hidden style={{ background: 'var(--color-border)', height: 12, width: 1 }} />
          {/* 환불 규정은 이용약관 본문에 있어 따로 페이지를 두지 않고 해당 조(제8조 소비자 취소와 환급)로 바로 보낸다. */}
          <Link href="/terms#refund" style={legalLinkStyle}>
            취소·환불 안내
          </Link>
          {/* 입점 문의(partner-inquiry, 벤치마킹 비교 기능) */}
          {isFeatureOn('partner-inquiry') && (
            <>
              <span aria-hidden style={{ background: 'var(--color-border)', height: 12, width: 1 }} />
              <Link href="/partner" style={legalLinkStyle}>
                입점 문의
              </Link>
            </>
          )}
        </nav>
        {/* 방침 개정 시행 전에만 보이는 한 줄(브라우저 시각 기준, 시행일은 lib/privacyPolicyRevision.ts). */}
        <PolicyChangeNotice />

        <h2
          id="business-info-title"
          style={{ ...infoTextStyle, fontWeight: 'var(--fw-bold)', margin: '4px 0 2px' }}
        >
          {PUBLIC_BUSINESS_INFO.brand} 사업자 정보
        </h2>
        <dl style={{ columnGap: 10, display: 'flex', flexWrap: 'wrap', margin: 0, rowGap: 0 }}>
          <div style={itemStyle}>
            <dt style={termStyle}>상호</dt>
            <dd style={detailStyle}>{PUBLIC_BUSINESS_INFO.businessName}</dd>
          </div>
          <div style={itemStyle}>
            <dt style={termStyle}>대표</dt>
            <dd style={detailStyle}>{PUBLIC_BUSINESS_INFO.representative}</dd>
          </div>
          <div style={itemStyle}>
            <dt style={termStyle}>사업자등록번호</dt>
            <dd style={detailStyle}>
              {PUBLIC_BUSINESS_INFO.registrationNumber}{' '}
              <a
                href={PUBLIC_BUSINESS_INFO.ftcVerifyUrl}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="공정거래위원회 사업자정보 확인(새 창)"
                style={ftcLinkStyle}
              >
                사업자정보 확인
              </a>
            </dd>
          </div>
          {PUBLIC_BUSINESS_INFO.mailOrderRegistrationNumber ? (
            <div style={itemStyle}>
              <dt style={termStyle}>통신판매업 신고번호</dt>
              <dd style={detailStyle}>{PUBLIC_BUSINESS_INFO.mailOrderRegistrationNumber}</dd>
            </div>
          ) : null}
          <div style={itemStyle}>
            <dt style={termStyle}>주소</dt>
            <dd style={detailStyle}>{PUBLIC_BUSINESS_INFO.address}</dd>
          </div>
          <div style={itemStyle}>
            <dt style={termStyle}>이메일</dt>
            <dd style={detailStyle}>{PUBLIC_BUSINESS_INFO.email}</dd>
          </div>
          <div style={itemStyle}>
            <dt style={termStyle}>호스팅서비스 제공자</dt>
            <dd style={detailStyle}>{PUBLIC_BUSINESS_INFO.hostingProvider}</dd>
          </div>
        </dl>

        {/* 구매안전서비스 가입 사실 표시. GIF는 최적화 이득이 없어 unoptimized로 원본을 그대로 내보낸다. */}
        <div style={{ alignItems: 'center', display: 'flex', gap: 12, marginTop: 16 }}>
          <a
            href={PUBLIC_BUSINESS_INFO.escrow.verifyUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="KB에스크로이체 구매안전서비스 가입 사실 확인(새 창)"
            style={escrowMarkLinkStyle}
          >
            <Image
              src={PUBLIC_BUSINESS_INFO.escrow.markImage}
              alt="KB에스크로이체 인증마크"
              width={60}
              height={60}
              unoptimized
            />
          </a>
          <p style={{ ...detailStyle, flex: 1 }}>{ESCROW_NOTICE}</p>
        </div>

        <p
          style={{
            color: 'var(--color-text-secondary)',
            fontFamily: 'var(--font-brand)',
            fontSize: 13,
            fontWeight: 800,
            margin: '16px 0 0',
          }}
        >
          © Green Love
        </p>
      </div>
    </footer>
  );
}
