'use client';

import { Input } from '@greenhub/ui/components/input';
import type { Dispatch, SetStateAction } from 'react';
import type { AdminBanner } from '@/hooks/useAdmin';
import { Field, FieldLabel } from '../../../../components/Field';
import { WorkCard } from '../../../../components/WorkCard';

interface BannerCtaSectionProps {
  form: AdminBanner;
  setForm: Dispatch<SetStateAction<AdminBanner>>;
}

// Group grow(gap md): 칸마다 flex-grow 1, 최대 폭 = 100% ÷ 2 - (16px - 16px ÷ 2).
const GROW =
  'flex flex-row flex-wrap items-center justify-start gap-4 [&>*]:max-w-[calc(50%-8px)] [&>*]:grow';

export function BannerCtaSection({ form, setForm }: BannerCtaSectionProps) {
  return (
    <WorkCard title="버튼">
      <div className="mt-3">
        <div className="flex flex-col gap-3">
          <div className={GROW}>
            <Field>
              <FieldLabel htmlFor="banner-cta1-label">버튼1 텍스트</FieldLabel>
              <Input
                id="banner-cta1-label"
                placeholder="지금 인기상품 보기"
                value={form.cta1?.label ?? ''}
                onChange={(e) =>
                  // biome-ignore lint/style/noNonNullAssertion: cta1 undefined 시 spread는 빈 객체로 안전하게 처리됨
                  setForm((f) => ({ ...f, cta1: { ...f.cta1!, label: e.target.value } }))
                }
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="banner-cta1-href">버튼1 링크</FieldLabel>
              <Input
                id="banner-cta1-href"
                placeholder="/products"
                value={form.cta1?.href ?? ''}
                onChange={(e) =>
                  // biome-ignore lint/style/noNonNullAssertion: cta1 undefined 시 spread는 빈 객체로 안전하게 처리됨
                  setForm((f) => ({ ...f, cta1: { ...f.cta1!, href: e.target.value } }))
                }
              />
            </Field>
          </div>
          <div className={GROW}>
            <Field>
              <FieldLabel htmlFor="banner-cta2-label">버튼2 텍스트</FieldLabel>
              <Input
                id="banner-cta2-label"
                placeholder="공구 참여하기"
                value={form.cta2?.label ?? ''}
                onChange={(e) =>
                  // biome-ignore lint/style/noNonNullAssertion: cta2 undefined 시 spread는 빈 객체로 안전하게 처리됨
                  setForm((f) => ({ ...f, cta2: { ...f.cta2!, label: e.target.value } }))
                }
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="banner-cta2-href">버튼2 링크</FieldLabel>
              <Input
                id="banner-cta2-href"
                placeholder="/groupbuy"
                value={form.cta2?.href ?? ''}
                onChange={(e) =>
                  // biome-ignore lint/style/noNonNullAssertion: cta2 undefined 시 spread는 빈 객체로 안전하게 처리됨
                  setForm((f) => ({ ...f, cta2: { ...f.cta2!, href: e.target.value } }))
                }
              />
            </Field>
          </div>
        </div>
      </div>
    </WorkCard>
  );
}
