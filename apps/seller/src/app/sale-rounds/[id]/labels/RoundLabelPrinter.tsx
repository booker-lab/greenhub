'use client';

import type { RoundPackingRow } from '@greenhub/shared';
import { Checkbox } from '@greenhub/ui/components/checkbox';
import { Input } from '@greenhub/ui/components/input';
import { NativeSelect } from '@greenhub/ui/components/native-select';
import { Printer } from 'lucide-react';
import { useEffect, useId, useMemo, useState } from 'react';
import { flushSync } from 'react-dom';
import { Button } from '../../../../components/Button';
import { Field, FieldLabel } from '../../../../components/Field';
import { SegmentedTabs } from '../../../../components/SegmentedTabs';
import { EmptyState } from '../../../../components/StateViews';
import {
  buildRoundLabels,
  DEFAULT_LABEL_SETTINGS,
  excludedMessage,
  isPresetSize,
  LABEL_HEIGHT_RANGE,
  LABEL_SIZE_PRESETS,
  LABEL_WIDTH_RANGE,
  type LabelKind,
  type LabelSettings,
  layoutRoundLabel,
  parseLabelSize,
  RECEIVER_NOTICE,
  readLabelSettings,
  setAllLabels,
  toggleLabel,
  writeLabelSettings,
} from '../../../../lib/round-labels';
import { LabelArt } from './LabelArt';
import { LabelPrintSheet } from './LabelPrintSheet';

const PAPER = 'block rounded-[16px] bg-card p-4';
const TEXT_SM = 'm-0 p-0 text-sm break-keep';
const SECONDARY = { color: 'var(--color-text-secondary)' };
const CUSTOM_SIZE = 'custom';

const sizeValue = ({ width, height }: { width: number; height: number }) => `${width}x${height}`;
const SIZE_OPTIONS = [
  ...LABEL_SIZE_PRESETS.map((size) => ({
    value: sizeValue(size),
    label: `${size.width} × ${size.height}mm`,
  })),
  { value: CUSTOM_SIZE, label: '직접 입력' },
];

function SizeInput({
  label,
  value,
  invalid,
  onChange,
}: {
  label: string;
  value: string;
  invalid: boolean;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <Field style={{ flex: 1 }}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        id={id}
        className="h-11"
        inputMode="decimal"
        aria-invalid={invalid}
        value={value}
        onChange={(event) => onChange(event.currentTarget.value)}
      />
    </Field>
  );
}

/** 라벨 종류·크기를 고르고, 미리 보고, 고른 라벨을 브라우저 인쇄 창으로 보낸다. */
export function RoundLabelPrinter({ rows }: { rows: readonly RoundPackingRow[] }) {
  const sizeId = useId();
  const [kind, setKind] = useState<LabelKind>('receiver');
  const [settings, setSettings] = useState<LabelSettings>(DEFAULT_LABEL_SETTINGS);
  /** 직접 입력 칸의 글. null이면 정해진 크기를 골랐다. */
  const [custom, setCustom] = useState<{ width: string; height: string } | null>(null);
  const [unselected, setUnselected] = useState<ReadonlySet<string>>(new Set());
  /** 지금 인쇄 창에 보낼 라벨. null이면 고른 라벨 모두다. */
  const [printingKey, setPrintingKey] = useState<string | null>(null);

  useEffect(() => {
    const saved = readLabelSettings(window.localStorage);
    setSettings(saved);
    if (!isPresetSize(saved.size)) {
      setCustom({ width: String(saved.size.width), height: String(saved.size.height) });
    }
  }, []);

  const save = (next: LabelSettings) => {
    setSettings(next);
    writeLabelSettings(window.localStorage, next);
  };
  const changeCustom = (next: { width: string; height: string }) => {
    setCustom(next);
    const size = parseLabelSize(next.width, next.height);
    if (size) save({ ...settings, size });
  };
  const changeSize = (value: string) => {
    const preset = LABEL_SIZE_PRESETS.find((size) => sizeValue(size) === value);
    if (preset) {
      setCustom(null);
      save({ ...settings, size: preset });
    } else {
      setCustom({ width: String(settings.size.width), height: String(settings.size.height) });
    }
  };

  const { size, notice } = settings;
  const sizeInvalid = custom !== null && parseLabelSize(custom.width, custom.height) === null;
  const all = useMemo(
    () => ({
      receiver: buildRoundLabels(rows, 'receiver'),
      phrase: buildRoundLabels(rows, 'phrase'),
    }),
    [rows],
  );
  const { labels } = all[kind];
  const excluded = excludedMessage(all[kind]);
  const cards = useMemo(
    () => labels.map((label) => ({ ...label, layout: layoutRoundLabel(label, size, notice) })),
    [labels, size, notice],
  );
  const selected = cards.filter((card) => !unselected.has(card.key));
  const testLabel = selected[0] ?? cards[0];
  const clippedCount = cards.filter((card) => card.layout.clipped).length;
  const noticeDropped = cards.some((card) => card.layout.noticeDropped);

  const print = async (key: string | null) => {
    // 인쇄 창은 지금 그려진 것을 찍으므로 보낼 라벨을 먼저 그린다.
    flushSync(() => setPrintingKey(key));
    await document.fonts.ready;
    window.addEventListener('afterprint', () => setPrintingKey(null), { once: true });
    window.print();
  };

  return (
    <>
      <SegmentedTabs
        ariaLabel="라벨 종류"
        variant="underline"
        value={kind}
        onChange={setKind}
        tabs={[
          { key: 'receiver', label: '받는 집 라벨', count: all.receiver.labels.length },
          { key: 'phrase', label: '문구 라벨', count: all.phrase.labels.length },
        ]}
      />
      <div className="mx-auto flex max-w-[720px] flex-col gap-4 px-4 py-4">
        {excluded && (
          <p role="status" className={TEXT_SM} style={SECONDARY}>
            {excluded}
          </p>
        )}
        {cards.length === 0 ? (
          <EmptyState
            icon={<Printer size={48} strokeWidth={1.5} />}
            text={
              kind === 'receiver' ? '인쇄할 라벨이 없어요.' : '포장 라벨 문구를 넣은 주문이 없어요.'
            }
          />
        ) : (
          <>
            <div className={PAPER}>
              <div className="flex flex-col gap-4">
                <Field>
                  <FieldLabel htmlFor={sizeId}>라벨 크기 (가로 × 세로)</FieldLabel>
                  <NativeSelect
                    id={sizeId}
                    className="h-11"
                    data={SIZE_OPTIONS}
                    value={custom ? CUSTOM_SIZE : sizeValue(size)}
                    onChange={(event) => changeSize(event.currentTarget.value)}
                  />
                </Field>
                {custom && (
                  <div>
                    <div className="flex flex-row gap-2.5">
                      <SizeInput
                        label="가로 (mm)"
                        value={custom.width}
                        invalid={sizeInvalid}
                        onChange={(width) => changeCustom({ ...custom, width })}
                      />
                      <SizeInput
                        label="세로 (mm)"
                        value={custom.height}
                        invalid={sizeInvalid}
                        onChange={(height) => changeCustom({ ...custom, height })}
                      />
                    </div>
                    {sizeInvalid && (
                      <p
                        role="alert"
                        className={`${TEXT_SM} mt-2`}
                        style={{ color: 'var(--color-danger)' }}
                      >
                        가로는 {LABEL_WIDTH_RANGE.min}~{LABEL_WIDTH_RANGE.max}, 세로는{' '}
                        {LABEL_HEIGHT_RANGE.min}~{LABEL_HEIGHT_RANGE.max} 사이로 넣어 주세요.
                      </p>
                    )}
                  </div>
                )}
                {kind === 'receiver' && (
                  <Checkbox
                    className="min-h-11 items-center"
                    checked={notice}
                    onCheckedChange={(next) => save({ ...settings, notice: next })}
                    label={`"${RECEIVER_NOTICE}" 넣기`}
                  />
                )}
                {noticeDropped && (
                  <p role="status" className={TEXT_SM} style={SECONDARY}>
                    라벨이 작아서 안내 글을 넣지 못한 라벨이 있어요.
                  </p>
                )}
                {clippedCount > 0 && (
                  <p role="alert" className={TEXT_SM} style={{ color: 'var(--color-danger)' }}>
                    글자가 다 들어가지 않는 라벨이 {clippedCount}장 있어요. 더 큰 라벨을 골라
                    주세요.
                  </p>
                )}
                <div className="flex flex-col gap-2.5">
                  <Button
                    className="h-11"
                    disabled={selected.length === 0 || sizeInvalid}
                    onClick={() => void print(null)}
                  >
                    <Printer className="size-4" data-icon="inline-start" />
                    라벨 {selected.length}장 인쇄
                  </Button>
                  <Button
                    className="h-11"
                    variant="outline-gray"
                    disabled={sizeInvalid}
                    onClick={() => void print(testLabel.key)}
                  >
                    첫 장만 시험 인쇄
                  </Button>
                  <p className={TEXT_SM} style={SECONDARY}>
                    인쇄 창에서 라벨 프린터를 고르고, 여백은 없음, 배율은 100%로 해 주세요.
                  </p>
                </div>
              </div>
            </div>
            <div className="flex flex-row gap-2.5">
              <Button
                className="h-11 flex-1"
                variant="outline-gray"
                onClick={() => setUnselected(setAllLabels(unselected, labels, true))}
              >
                모두 고르기
              </Button>
              <Button
                className="h-11 flex-1"
                variant="outline-gray"
                onClick={() => setUnselected(setAllLabels(unselected, labels, false))}
              >
                모두 빼기
              </Button>
            </div>
            <ul className="m-0 grid list-none grid-cols-2 gap-3 p-0">
              {cards.map((card) => (
                <li key={card.key} className="min-w-0">
                  <LabelCard
                    caption={card.caption}
                    checked={!unselected.has(card.key)}
                    onCheckedChange={(checked) =>
                      setUnselected(toggleLabel(unselected, card.key, checked))
                    }
                    art={<LabelArt layout={card.layout} size={size} />}
                    aspectRatio={`${size.width} / ${size.height}`}
                  />
                </li>
              ))}
            </ul>
            <LabelPrintSheet
              size={size}
              labels={printingKey ? cards.filter((card) => card.key === printingKey) : selected}
            />
          </>
        )}
      </div>
    </>
  );
}

function LabelCard({
  caption,
  checked,
  onCheckedChange,
  art,
  aspectRatio,
}: {
  caption: string;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  art: React.ReactNode;
  aspectRatio: string;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-2">
      {/* 미리보기를 눌러도 고르고 뺄 수 있다. 이름은 아래 체크 칸의 글이 읽어 준다. */}
      <label
        htmlFor={id}
        aria-hidden="true"
        className="block cursor-pointer overflow-hidden rounded-[4px] border border-solid border-border"
        style={{ aspectRatio, opacity: checked ? 1 : 0.4 }}
      >
        {art}
      </label>
      <Checkbox
        id={id}
        checked={checked}
        onCheckedChange={onCheckedChange}
        label={<span className="break-keep [overflow-wrap:anywhere]">{caption}</span>}
      />
    </div>
  );
}
