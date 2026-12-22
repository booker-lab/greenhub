import type { ReactNode } from 'react';
import type { ResolvedProductDetailSections } from '../_lib/product-detail-sections';
import { RoundPurchaseNotices } from './RoundPurchasePanel';

// 상품 상세 새 구성(계획 §2): 이렇게 골라 보내드려요 → 이번 회차 한마디 → 이 꽃의 모습 →
// 품종 소개·키우는 법·이럴 때 좋아요 → 언제 받나요. 값이 비면 그 구역만 뺀다.

const sectionTitle = {
  color: 'var(--color-text)',
  fontSize: 'var(--font-size-lg)',
  fontWeight: 'var(--fw-extrabold)',
  margin: 0,
} as const;

function Section({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="px-4 pt-5" style={{ borderTop: 'var(--border)' }}>
      <h2 id={id} style={sectionTitle}>
        {title}
      </h2>
      <div className="mt-3">{children}</div>
    </section>
  );
}

export default function RestructuredDetailSections({
  sections,
  deliveryEndAt,
}: {
  sections: ResolvedProductDetailSections;
  deliveryEndAt?: string | null;
}) {
  const { pickCriteria, roundNote, look, variety } = sections;

  return (
    <>
      {pickCriteria.length > 0 && (
        <Section id="pick-criteria-title" title="이렇게 골라 보내드려요">
          <ul
            className="m-0 flex flex-col gap-2 p-4"
            style={{
              background: 'var(--color-surface-muted)',
              borderRadius: 'var(--radius)',
              listStyle: 'none',
            }}
          >
            {pickCriteria.map((criterion, index) => (
              <li
                key={`${criterion}-${index}`}
                className="flex flex-row items-start gap-2 leading-[1.55]"
                style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-text)' }}
              >
                <span aria-hidden style={{ color: 'var(--color-primary-dark)' }}>
                  ✓
                </span>
                <span>{criterion}</span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {roundNote && (
        <Section id="round-note-title" title="이번 회차 한마디">
          <p
            className="m-0 p-4 leading-[1.6] whitespace-pre-line"
            style={{
              background: 'var(--color-surface-muted)',
              borderRadius: 'var(--radius)',
              color: 'var(--color-text)',
              fontSize: 'var(--font-size-sm)',
            }}
          >
            {roundNote}
          </p>
        </Section>
      )}

      {look.hasContent && (
        <Section id="look-title" title="이 꽃의 모습">
          <div className="flex flex-col gap-4">
            {look.lookRows.length > 0 && (
              <dl
                className="m-0 grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1.5 p-4"
                style={{
                  background: 'var(--color-surface-muted)',
                  borderRadius: 'var(--radius)',
                }}
              >
                {look.lookRows.map(({ label, value }) => (
                  <div key={label} className="contents">
                    <dt
                      className="m-0 leading-[1.55]"
                      style={{
                        fontSize: 'var(--font-size-sm)',
                        color: 'var(--color-text-secondary)',
                      }}
                    >
                      {label}
                    </dt>
                    <dd
                      className="m-0 leading-[1.55]"
                      style={{
                        fontSize: 'var(--font-size-sm)',
                        fontWeight: 'var(--fw-bold)',
                        color: 'var(--color-text)',
                      }}
                    >
                      {value}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
            {look.infoRows.length > 0 && (
              <div className="flex flex-col gap-1.5">
                <p
                  className="m-0 mb-1.5 leading-[1.55]"
                  style={{
                    fontSize: 'var(--font-size-sm)',
                    fontWeight: 'var(--fw-bold)',
                    color: 'var(--color-text)',
                  }}
                >
                  상품 정보
                </p>
                {look.infoRows.map(({ label, value }) => (
                  <div
                    key={label}
                    className="flex flex-wrap items-center justify-between gap-4"
                    style={{
                      borderBottom: '1px solid var(--color-surface-muted)',
                      paddingBottom: 6,
                    }}
                  >
                    <p
                      className="m-0 leading-[1.55]"
                      style={{
                        fontSize: 'var(--font-size-sm)',
                        color: 'var(--color-text-secondary)',
                      }}
                    >
                      {label}
                    </p>
                    <p
                      className="m-0 leading-[1.55]"
                      style={{
                        fontSize: 'var(--font-size-sm)',
                        fontWeight: 'var(--fw-bold)',
                        color: 'var(--color-text)',
                      }}
                    >
                      {value}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Section>
      )}

      {variety.intro && (
        <Section id="variety-intro-title" title="품종 소개">
          <p
            className="m-0 leading-[1.7] whitespace-pre-line"
            style={{
              color: 'var(--color-text-secondary)',
              fontSize: 'var(--font-size-sm)',
            }}
          >
            {variety.intro}
          </p>
        </Section>
      )}

      {variety.careGuide && (
        <Section id="care-guide-title" title="키우는 법">
          <div
            style={{ display: 'grid', gap: 8, gridTemplateColumns: 'repeat(2, minmax(0, 1fr))' }}
          >
            {variety.careGuide.rows.map((row) => (
              <div
                key={row.key}
                className="p-3"
                style={{
                  background: 'var(--color-surface-muted)',
                  borderRadius: 'var(--radius-sm)',
                }}
              >
                <p className="m-0 p-0 text-sm" style={{ fontWeight: 'var(--fw-extrabold)' }}>
                  <span aria-hidden>{row.icon}</span> {row.label}
                </p>
                <p
                  className="m-0 mt-1 p-0 text-sm font-normal"
                  style={{ color: 'var(--color-text-secondary)' }}
                >
                  {row.text}
                </p>
              </div>
            ))}
          </div>
        </Section>
      )}

      {variety.occasions.length > 0 && (
        <Section id="variety-occasions-title" title="이럴 때 좋아요">
          <div className="flex flex-wrap items-center gap-2">
            {variety.occasions.map((occasion) => (
              <span
                key={occasion}
                style={{
                  background: 'var(--color-surface-muted)',
                  borderRadius: 'var(--radius-tag)',
                  color: 'var(--color-text)',
                  display: 'inline-block',
                  fontSize: 'var(--font-size-xs)',
                  fontWeight: 'var(--fw-bold)',
                  lineHeight: '20px',
                  padding: '2px 7px',
                }}
              >
                {occasion}
              </span>
            ))}
          </div>
        </Section>
      )}

      <div className="pt-5" style={{ borderTop: 'var(--border)' }}>
        <h2 id="when-arrive-title" className="m-0 px-4" style={sectionTitle}>
          언제 받나요
        </h2>
        <div className="mt-3">
          <RoundPurchaseNotices deliveryEndAt={deliveryEndAt} />
        </div>
      </div>
    </>
  );
}
