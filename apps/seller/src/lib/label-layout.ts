// 라벨 한 장에 글자를 놓는 계산. 화면을 재지 않고 글자 수만으로 정해, 미리보기와 종이가 똑같이 나온다.
// 길이는 모두 mm이다. 라벨 프린터(203dpi)에서 뭉개지지 않게 글자는 2.5mm보다 작게 쓰지 않는다.

export interface LabelSize {
  width: number;
  height: number;
}

export interface LabelText {
  text: string;
  /** 글자 기준점. anchor가 start면 왼쪽 끝, middle이면 가운데, end면 오른쪽 끝이다. */
  x: number;
  /** 글자 밑줄(baseline) 위치 */
  y: number;
  size: number;
  anchor: 'start' | 'middle' | 'end';
}

export interface LabelLayout {
  texts: LabelText[];
  /** 가장 작은 글자로도 다 들어가지 않아 뒤를 "…"로 줄였다. */
  clipped: boolean;
  /** 자리가 없어 아래 안내 한 줄을 넣지 못했다. */
  noticeDropped: boolean;
}

export interface ReceiverLabelContent {
  address: string;
  recipient: string;
  productName: string;
  options: string;
  /** 이 화분에 달 문구 택의 글. 없으면 빈 문자열 */
  tag: string;
  /** 이 주문의 화분 가운데 몇 번째인지(예: 1/2) */
  potText: string;
  orderTail: string;
  /** 아래 안내 한 줄. 넣지 않으면 null */
  notice: string | null;
}

export const LABEL_MIN_FONT_MM = 2.5;
/** 라벨 프린터(ZD421)가 찍을 수 있는 폭. 이보다 넓은 라벨은 양옆에 찍히지 않는 자리가 있다. */
const PRINTABLE_WIDTH_MM = 104;
const LINE_HEIGHT = 1.2;
const SIZE_STEP_MM = 0.25;
/** 낱말 가운데서 끊으면 글자가 이 배보다 커질 때만 낱말을 끊는다. */
const BREAK_WORD_GAIN = 1.5;

const segmenter = new Intl.Segmenter('ko', { granularity: 'grapheme' });

function graphemes(text: string): string[] {
  return Array.from(segmenter.segment(text), (part) => part.segment);
}

/** 글자 하나의 폭(글자 크기 = 1). 넘치지 않도록 실제 글꼴(Pretendard 굵은 글자)보다 조금 넓게 잡는다. */
function graphemeWidth(char: string): number {
  if (char === ' ') return 0.3;
  if (/^[\p{Extended_Pictographic}\p{Regional_Indicator}]/u.test(char)) return 1.4;
  if (/^[0-9]$/.test(char)) return 0.7;
  if (/^[.,:;'"!|()[\]/·-]$/.test(char)) return 0.5;
  if (/^[mwMW@%&]$/.test(char)) return 1;
  if (/^[a-z]$/.test(char)) return 0.66;
  if (/^[A-Z]$/.test(char)) return 0.8;
  return 1;
}

export function textWidth(text: string): number {
  return graphemes(text).reduce((sum, char) => sum + graphemeWidth(char), 0);
}

/**
 * 글자를 폭(글자 크기 = 1)에 맞춰 줄로 나눈다. 띄어쓰기에서 나누고, breakWords면 긴 낱말도 끊는다.
 * 끊지 않고는 들어가지 않는 낱말이 있으면 null이다.
 */
export function wrapText(text: string, width: number, breakWords: boolean): string[] | null {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const joined = line ? `${line} ${word}` : word;
    if (textWidth(joined) <= width) {
      line = joined;
      continue;
    }
    if (textWidth(word) <= width) {
      lines.push(line);
      line = word;
      continue;
    }
    if (!breakWords) return null;
    let rest = line ? `${line} ` : '';
    for (const char of graphemes(word)) {
      if (rest && textWidth(rest + char) > width) {
        lines.push(rest.trimEnd());
        rest = '';
      }
      rest += char;
    }
    line = rest;
  }
  if (line) lines.push(line);
  return lines;
}

interface FittedText {
  lines: string[];
  size: number;
}

function fitWith(
  text: string,
  width: number,
  height: number,
  maxSize: number,
  maxLines: number,
  breakWords: boolean,
): FittedText | null {
  for (let size = maxSize; ; size = Math.max(LABEL_MIN_FONT_MM, size - SIZE_STEP_MM)) {
    const lines = wrapText(text, width / size, breakWords);
    if (lines && lines.length <= maxLines && lines.length * size * LINE_HEIGHT <= height) {
      return { lines, size };
    }
    if (size <= LABEL_MIN_FONT_MM) return null;
  }
}

/** 폭과 높이에 들어가는 가장 큰 글자. 먼저 줄을 나누고, 그래도 넘치면 줄인다. 들어가지 않으면 null이다. */
export function fitText(
  text: string,
  box: { width: number; height: number; maxSize: number; maxLines: number },
): FittedText | null {
  const maxSize = Math.max(box.maxSize, LABEL_MIN_FONT_MM);
  const whole = fitWith(text, box.width, box.height, maxSize, box.maxLines, false);
  const broken = fitWith(text, box.width, box.height, maxSize, box.maxLines, true);
  if (whole && broken) return broken.size >= whole.size * BREAK_WORD_GAIN ? broken : whole;
  return whole ?? broken;
}

/** 가장 작은 글자로 maxLines 줄까지만 쓴다. 넘치면 마지막 줄 끝을 "…"로 줄인다. */
function clampText(text: string, width: number, maxLines: number): FittedText & { cut: boolean } {
  const size = LABEL_MIN_FONT_MM;
  const lines = wrapText(text, width / size, true) ?? [];
  if (lines.length <= maxLines) return { lines, size, cut: false };
  const kept = lines.slice(0, maxLines);
  const last = graphemes(kept[maxLines - 1]);
  while (last.length > 0 && textWidth(`${last.join('')}…`) > width / size) last.pop();
  kept[maxLines - 1] = `${last.join('')}…`;
  return { lines: kept, size, cut: true };
}

function labelMargins({ width, height }: LabelSize): { x: number; y: number } {
  const base = Math.min(width, height) < 30 ? 1.5 : 2;
  return { x: Math.max(base, (width - PRINTABLE_WIDTH_MM) / 2 + 1), y: base };
}

const linesHeight = (block: FittedText) => block.lines.length * block.size * LINE_HEIGHT;
/** 줄 위쪽 위치에서 글자 밑줄 위치를 구한다(글자를 줄 가운데에 둔다). */
const baselineOf = (lineTop: number, size: number) =>
  lineTop + (size * LINE_HEIGHT) / 2 + size * 0.36;

/** 문구 라벨: 문구만 가운데에 크게, 두 줄까지. */
export function layoutPhraseLabel(phrase: string, size: LabelSize): LabelLayout {
  const margin = labelMargins(size);
  const width = size.width - margin.x * 2;
  const height = size.height - margin.y * 2;
  const fitted = fitText(phrase, { width, height, maxSize: height * 0.45, maxLines: 2 });
  const block =
    fitted ??
    clampText(phrase, width, Math.max(1, Math.floor(height / (LABEL_MIN_FONT_MM * LINE_HEIGHT))));
  const lines = balanceLines(phrase, block, width);
  const top = (size.height - linesHeight(block)) / 2;
  return {
    texts: lines.map((text, index) => ({
      text,
      x: size.width / 2,
      y: baselineOf(top + index * block.size * LINE_HEIGHT, block.size),
      size: block.size,
      anchor: 'middle',
    })),
    clipped: 'cut' in block && block.cut === true,
    noticeDropped: false,
  };
}

/** 줄 수를 그대로 두고 줄 길이를 고르게 한다(가운데 맞춘 글에서 끝줄에 한 낱말만 남지 않게). */
function balanceLines(text: string, block: FittedText, width: number): string[] {
  let best = block.lines;
  if (best.length < 2) return best;
  for (let limit = width / block.size - 0.25; limit > 0; limit -= 0.25) {
    const lines = wrapText(text, limit, false);
    if (!lines || lines.length > block.lines.length) break;
    best = lines;
  }
  return best;
}

const SHRINK_STEPS = 20;

/** 받는 집 라벨: 위에서부터 동·호수(가장 크게), 받는 분, 상품과 옵션, 택 문구, 맨 아래에 안내와 주문번호·몇 번째 화분. */
export function layoutReceiverLabel(content: ReceiverLabelContent, size: LabelSize): LabelLayout {
  const margin = labelMargins(size);
  const width = size.width - margin.x * 2;
  const height = size.height - margin.y * 2;
  // 높은 라벨에서 글자가 폭에 견줘 지나치게 커지지 않게 높이를 폭으로도 묶는다.
  const base = Math.min(size.height, size.width * 0.8);

  const compose = (share: number, notice: string | null): FittedText[] | null => {
    const fitBlock = (text: string, ratio: number, maxLines: number) =>
      fitText(text, {
        width,
        height,
        maxSize: LABEL_MIN_FONT_MM + Math.max(0, base * ratio - LABEL_MIN_FONT_MM) * share,
        maxLines,
      });
    const blocks = [
      fitBlock(content.address, 0.26, 2),
      fitBlock(content.recipient, 0.12, 2),
      fitBlock(content.productName, 0.1, 3),
      fitBlock(content.options, 0.1, 3),
      fitBlock(content.tag, 0.1, 2),
      fitBlock(notice ?? '', 0.08, 2),
      fitBlock(footerText(content), 0.09, 1),
    ];
    const fitted = blocks.filter((block) => block !== null);
    if (fitted.length < blocks.length) return null;
    return fitted.reduce((sum, block) => sum + linesHeight(block), 0) <= height ? fitted : null;
  };
  const shrink = (notice: string | null): FittedText[] | null => {
    for (let step = SHRINK_STEPS; step >= 0; step -= 1) {
      const blocks = compose(step / SHRINK_STEPS, notice);
      if (blocks) return blocks;
    }
    return null;
  };

  let clipped = false;
  let blocks = shrink(content.notice);
  const noticeDropped = !blocks && content.notice !== null;
  if (!blocks && noticeDropped) blocks = shrink(null);
  if (!blocks) {
    // 가장 작은 글자로도 넘친다. 동·호수와 받는 분을 먼저 넣고 남은 줄만큼 상품, 택 문구, 옵션을 쓴다.
    let left = Math.max(4, Math.floor(height / (LABEL_MIN_FONT_MM * LINE_HEIGHT))) - 1;
    const take = (text: string, maxLines: number): FittedText => {
      const block = clampText(text, width, Math.max(1, maxLines));
      if (block.cut) clipped = true;
      left -= block.lines.length;
      return block;
    };
    const address = take(content.address, Math.min(3, left - 2));
    const recipient = take(content.recipient, 1);
    const product = take(
      [content.productName, content.tag, content.options].filter(Boolean).join(' '),
      Math.max(1, left),
    );
    const none: FittedText = { lines: [], size: LABEL_MIN_FONT_MM };
    const footer: FittedText = { lines: [footerText(content)], size: LABEL_MIN_FONT_MM };
    blocks = [address, recipient, product, none, none, none, footer];
  }

  const texts: LabelText[] = [];
  const place = (block: FittedText, top: number) => {
    block.lines.forEach((text, index) => {
      texts.push({
        text,
        x: margin.x,
        y: baselineOf(top + index * block.size * LINE_HEIGHT, block.size),
        size: block.size,
        anchor: 'start',
      });
    });
    return top + linesHeight(block);
  };
  const [address, recipient, productName, options, tag, notice, footer] = blocks;
  let top = margin.y;
  for (const block of [address, recipient, productName, options, tag]) top = place(block, top);
  const footerTop = size.height - margin.y - linesHeight(footer);
  place(notice, footerTop - linesHeight(notice));
  const footerY = baselineOf(footerTop, footer.size);
  texts.push(
    { text: content.orderTail, x: margin.x, y: footerY, size: footer.size, anchor: 'start' },
    {
      text: content.potText,
      x: size.width - margin.x,
      y: footerY,
      size: footer.size,
      anchor: 'end',
    },
  );
  return { texts, clipped, noticeDropped };
}

/** 맨 아랫줄은 왼쪽 주문번호와 오른쪽 몇 번째 화분이다. 둘이 겹치지 않는지 한 줄로 이어 재 본다. */
function footerText(content: ReceiverLabelContent): string {
  return `${content.orderTail}  ${content.potText}`;
}
