'use client';

import type { OptionStock } from '@greenhub/shared';
import { Input } from '@greenhub/ui/components/input';
import { useSession } from 'next-auth/react';
import { useEffect, useId, useState } from 'react';
import { notify } from '@/components/AppToaster';
import { CARD_BUTTON, ERROR_TEXT, FIELD_INPUT, HINT, SUB_BUTTON } from '@/components/form-parts';
import { PageHeader } from '@/components/PageHeader';
import { PageShell } from '@/components/PageShell';
import { LoadingState } from '@/components/StateViews';
import { WorkCard } from '@/components/WorkCard';
import { apiJson } from '@/lib/api';
import { LoadingButton } from '../../../components/Button';
import { Field, FieldLabel } from '../../../components/Field';
import {
  describeStockCounts,
  OPTION_STOCK_NAME_MAX_LENGTH,
  readOptionStock,
  readOptionStocks,
  toAddBody,
  toCreateBody,
  toRemainingBody,
  upsertStock,
} from './_lib';

// 옵션 재고(직접 출력한 화분 등). 상품 옵션 선택지에 연결하면 주문할 때마다 줄고, 결제 전 취소·환불이면
// 돌아온다. 남은 개수가 모자라면 손님 주문을 받지 않는다.

const onlyDigits = (value: string) => value.replace(/[^0-9]/g, '');

const ROW = 'flex items-end gap-2.5';

/** 라벨 → 입력칸. */
function LabeledInput({
  label,
  style,
  ...props
}: { label: string } & React.ComponentProps<typeof Input>) {
  const id = useId();
  return (
    <Field style={style}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input id={id} className={`${FIELD_INPUT} tabular-nums`} {...props} />
    </Field>
  );
}

function StockRow({
  stock,
  onSave,
}: {
  stock: OptionStock;
  onSave: (body: Record<string, number>) => Promise<boolean>;
}) {
  const [add, setAdd] = useState('');
  const [remaining, setRemaining] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'add' | 'remaining' | null>(null);

  const submit = async (kind: 'add' | 'remaining') => {
    const body = kind === 'add' ? toAddBody(add) : toRemainingBody(remaining);
    if (typeof body === 'string') {
      setError(body);
      return;
    }
    setBusy(kind);
    setError(null);
    const ok = await onSave(body);
    setBusy(null);
    if (ok) {
      setAdd('');
      setRemaining('');
    }
  };

  // describeStockCounts의 첫 조각이 "남은 n개"다. 나머지(결제 중·판매)는 있을 때만 붙는다.
  const [remainingText, ...otherCounts] = describeStockCounts(stock).split(' · ');

  return (
    <WorkCard title={<span className="break-keep [overflow-wrap:anywhere]">{stock.name}</span>}>
      <p className="m-0 mt-0.5 text-sm text-muted-foreground tabular-nums">
        <span
          className={`text-[22px] font-extrabold tracking-[-0.02em] ${stock.remainingQuantity === 0 ? '' : 'text-foreground'}`}
        >
          {remainingText}
        </span>
        {otherCounts.length > 0 && ` · ${otherCounts.join(' · ')}`}
      </p>
      <div className="mt-3 flex flex-col gap-3">
        <div className={ROW}>
          <LabeledInput
            label="새로 출력한 개수"
            placeholder="예: 5"
            inputMode="numeric"
            value={add}
            onChange={(event) => setAdd(onlyDigits(event.currentTarget.value))}
            style={{ flex: 1 }}
          />
          <LoadingButton
            measured
            variant="light"
            className={`${SUB_BUTTON} min-w-[88px]`}
            buttonHeight={48}
            loading={busy === 'add'}
            onClick={() => submit('add')}
          >
            더하기
          </LoadingButton>
        </div>
        <div className={ROW}>
          <LabeledInput
            label="실제 남은 개수"
            placeholder={String(stock.remainingQuantity)}
            inputMode="numeric"
            value={remaining}
            onChange={(event) => setRemaining(onlyDigits(event.currentTarget.value))}
            style={{ flex: 1 }}
          />
          <LoadingButton
            measured
            variant="secondary"
            className={`${SUB_BUTTON} min-w-[88px]`}
            buttonHeight={48}
            loading={busy === 'remaining'}
            onClick={() => submit('remaining')}
          >
            맞추기
          </LoadingButton>
        </div>
        {error && (
          <p role="alert" className={ERROR_TEXT}>
            {error}
          </p>
        )}
      </div>
    </WorkCard>
  );
}

export default function OptionStocksSettingsPage() {
  const { data: session } = useSession();
  const storeId = session?.user.storeId;
  const token = session?.user.accessToken;
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [stocks, setStocks] = useState<OptionStock[]>([]);
  const [form, setForm] = useState({ name: '', quantity: '' });
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  useEffect(() => {
    if (!storeId || !token) return;
    apiJson(`/stores/${storeId}/option-stocks`, token)
      .then((body) => {
        setStocks(readOptionStocks(body));
        setLoadError(null);
      })
      .catch(() => setLoadError('재고를 불러오지 못했어요. 잠시 후 다시 열어 주세요.'))
      .finally(() => setLoaded(true));
  }, [storeId, token]);

  const create = async () => {
    if (!storeId || !token) return;
    const body = toCreateBody(form);
    if (typeof body === 'string') {
      setCreateError(body);
      return;
    }
    setCreating(true);
    setCreateError(null);
    try {
      const stock = readOptionStock(
        await apiJson(`/stores/${storeId}/option-stocks`, token, {
          method: 'POST',
          body: JSON.stringify(body),
        }),
      );
      if (stock) setStocks((current) => upsertStock(current, stock));
      setForm({ name: '', quantity: '' });
      notify({ message: '재고를 추가했어요' });
    } catch (e) {
      setCreateError(e instanceof Error ? e.message : '추가하지 못했어요.');
    } finally {
      setCreating(false);
    }
  };

  const update = async (stockId: string, body: Record<string, number>) => {
    if (!storeId || !token) return false;
    try {
      const stock = readOptionStock(
        await apiJson(`/stores/${storeId}/option-stocks/${encodeURIComponent(stockId)}`, token, {
          method: 'PATCH',
          body: JSON.stringify(body),
        }),
      );
      if (stock) setStocks((current) => upsertStock(current, stock));
      notify({ message: '재고를 저장했어요' });
      return true;
    } catch (e) {
      notify({
        color: 'red',
        message: e instanceof Error ? e.message : '저장하지 못했어요.',
      });
      return false;
    }
  };

  return (
    <PageShell>
      <PageHeader title="옵션 재고 (화분)" backHref="/settings" containerSize="lg" />
      <div className="mx-auto max-w-[1140px] px-3.5 pt-1 pb-6 break-keep [overflow-wrap:anywhere]">
        {!loaded ? (
          <LoadingState />
        ) : (
          <div className="flex flex-col items-stretch justify-start gap-3">
            <p className={HINT}>
              직접 출력한 화분처럼 개수가 정해진 옵션을 관리해요. 상품 옵션 선택지에 연결하면 주문할
              때마다 줄고, 결제 전 취소·환불이면 다시 늘어요. 남은 개수가 모자라면 그 옵션으로는
              주문을 받지 않아요.
            </p>
            {loadError && (
              <p role="alert" className={ERROR_TEXT}>
                {loadError}
              </p>
            )}

            {stocks.length > 0 && (
              <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-2 lg:gap-5">
                {stocks.map((stock) => (
                  <StockRow
                    key={stock.id}
                    stock={stock}
                    onSave={(body) => update(stock.id, body)}
                  />
                ))}
              </div>
            )}
            {!loadError && stocks.length === 0 && (
              <p className={HINT}>아직 재고가 없어요. 아래에서 추가해 주세요.</p>
            )}

            <WorkCard title="재고 추가">
              <div className="mt-3 flex flex-col gap-4">
                <LabeledInput
                  label="이름"
                  placeholder="예: 흰색 출력 화분"
                  maxLength={OPTION_STOCK_NAME_MAX_LENGTH}
                  value={form.name}
                  onChange={(event) => {
                    const name = event.currentTarget.value;
                    setForm((current) => ({ ...current, name }));
                  }}
                />
                <LabeledInput
                  label="지금 있는 개수"
                  placeholder="예: 10"
                  inputMode="numeric"
                  value={form.quantity}
                  onChange={(event) => {
                    const quantity = onlyDigits(event.currentTarget.value);
                    setForm((current) => ({ ...current, quantity }));
                  }}
                />
                {createError && (
                  <p role="alert" className={ERROR_TEXT}>
                    {createError}
                  </p>
                )}
                <LoadingButton
                  measured
                  className={CARD_BUTTON}
                  buttonHeight={54}
                  loading={creating}
                  onClick={create}
                >
                  추가
                </LoadingButton>
              </div>
            </WorkCard>
          </div>
        )}
      </div>
    </PageShell>
  );
}
