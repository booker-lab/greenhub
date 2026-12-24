import { Check, Droplets, Flower2, Sun, Thermometer } from 'lucide-react';
import type { ReactNode } from 'react';
import type { ResolvedProductDetailSections } from '../_lib/product-detail-sections';
import { RoundPurchaseNotices } from './RoundPurchasePanel';

// 회차 상품 상세의 설명 구역(ui-redesign-plan.md §3): 고르는 기준 → 이 꽃의 모습 → 품종 소개·이럴 때 좋아요 →
// 키우는 법 → 언제 받나요. 값이 비면 그 구역만 뺀다.

const LINE = { borderTop: '1px solid var(--color-border)' } as const;
const SECONDARY = { color: 'var(--color-text-secondary)' } as const;
const BOLD = { fontWeight: 'var(--fw-bold)' } as const;

const CARE_ICONS: Record<string, typeof Sun> = {
  watering: Droplets,
  light: Sun,
  temperature: Thermometer,
  repotting: Flower2,
};

export function DetailSection({
  id,
  title,
  children,
}: {
  id: string;
  title: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="pt-8">
      <h2
        id={id}
        className="m-0 mb-3 text-[21px] leading-[1.4]"
        style={{
          color: 'var(--color-text)',
          fontFamily: 'var(--font-title)',
          fontWeight: 'var(--fw-bold)',
          letterSpacing: '-0.03em',
        }}
      >
        {title}
      </h2>
      {children}
    </section>
  );
}

export function PickCriteria({ criteria }: { criteria: string[] }) {
  return (
    <DetailSection id="pick-criteria-title" title="이렇게 골라 보내드려요">
      <ul className="m-0 list-none p-0">
        {criteria.map((criterion, index) => (
          <li
            key={`${criterion}-${index}`}
            className="flex gap-3 py-[13px] text-[17px] leading-[1.5]"
            style={LINE}
          >
            <Check
              size={24}
              strokeWidth={1.9}
              aria-hidden
              className="shrink-0"
              style={{ color: 'var(--color-primary)' }}
            />
            <span className="min-w-0">{criterion}</span>
          </li>
        ))}
      </ul>
    </DetailSection>
  );
}

// 휴대폰은 이름과 값을 양 끝에 놓고, PC는 두 단으로 나눠 이름 바로 옆에 값을 놓는다.
function ValueRows({ rows }: { rows: Array<{ label: string; value: string }> }) {
  return (
    <dl className="m-0 pc:grid pc:grid-cols-2 pc:gap-x-10">
      {rows.map(({ label, value }) => (
        <div key={label} className="flex justify-between gap-4 py-[11px] pc:justify-start" style={LINE}>
          <dt className="shrink-0 pc:w-[104px]" style={SECONDARY}>
            {label}
          </dt>
          <dd className="m-0 text-right pc:text-left" style={BOLD}>
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export function RoundDetailSections({ sections }: { sections: ResolvedProductDetailSections }) {
  const { look, variety } = sections;
  return (
    <>
      {look.hasContent && (
        <DetailSection id="look-title" title="이 꽃의 모습">
          <ValueRows rows={[...look.lookRows, ...look.infoRows]} />
        </DetailSection>
      )}

      {variety.intro && (
        <DetailSection id="variety-intro-title" title="품종 소개">
          <p className="m-0 leading-[1.7] whitespace-pre-line">{variety.intro}</p>
        </DetailSection>
      )}

      {variety.occasions.length > 0 && (
        <DetailSection id="variety-occasions-title" title="이럴 때 좋아요">
          <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
            {variety.occasions.map((occasion) => (
              <li
                key={occasion}
                className="rounded-sm px-3 py-1.5 text-sm"
                style={{ background: 'var(--color-apricot)', ...BOLD }}
              >
                {occasion}
              </li>
            ))}
          </ul>
        </DetailSection>
      )}

      {variety.careGuide && (
        <DetailSection id="care-guide-title" title="키우는 법">
          {/* 칸 수가 셋이든 넷이든 하나만 둘째 줄에 남지 않게 한 줄에 하나씩 놓는다. */}
          <dl className="m-0 rounded-lg bg-card px-4">
            {variety.careGuide.rows.map((row, index) => {
              const Icon = CARE_ICONS[row.key];
              return (
                <div
                  key={row.key}
                  className="grid grid-cols-[24px_minmax(0,1fr)] gap-x-3 py-3.5"
                  style={index > 0 ? LINE : undefined}
                >
                  <dt className="contents" style={BOLD}>
                    {Icon ? (
                      <Icon
                        size={24}
                        strokeWidth={1.9}
                        aria-hidden
                        style={{ color: 'var(--color-primary)' }}
                      />
                    ) : (
                      <span />
                    )}
                    <span>{row.label}</span>
                  </dt>
                  <dd className="col-start-2 m-0" style={SECONDARY}>
                    {row.text}
                  </dd>
                </div>
              );
            })}
          </dl>
        </DetailSection>
      )}
    </>
  );
}

export function RoundArrivalSection({ deliveryEndAt }: { deliveryEndAt?: string | null }) {
  return (
    <DetailSection id="when-arrive-title" title="언제 받나요">
      <RoundPurchaseNotices deliveryEndAt={deliveryEndAt} />
    </DetailSection>
  );
}
