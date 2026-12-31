import { describe, expect, it } from 'vitest';
import {
  fitText,
  LABEL_MIN_FONT_MM,
  type LabelLayout,
  type LabelSize,
  layoutPhraseLabel,
  layoutReceiverLabel,
  type ReceiverLabelContent,
  textWidth,
  wrapText,
} from './label-layout';
import { LABEL_SIZE_PRESETS, RECEIVER_NOTICE } from './round-labels';

const SMALLEST: LabelSize = { width: 30, height: 20 };
const SIZES = [...LABEL_SIZE_PRESETS, SMALLEST, { width: 110, height: 160 }];

const content: ReceiverLabelContent = {
  address: '101동 1203호',
  recipient: '김하늘 님',
  productName: '만천홍 호접란',
  options: '화분: 백자',
  tag: '',
  potText: '1/2',
  orderTail: '주문 0012',
  notice: RECEIVER_NOTICE,
};
const longContent: ReceiverLabelContent = {
  ...content,
  address: '힐스테이트이천역2단지 1203동 2501호',
  recipient: '주식회사그린로지스 이준호 님',
  productName: '대만에서 온 큰 꽃 호접란 만천홍 두 줄기',
  options: '화분: 손으로 빚은 백자, 축하 토퍼: 개업을 축하합니다',
};

/** 라벨 밖으로 나가거나 줄이 서로 겹치는 글자. */
function problems(layout: LabelLayout, size: LabelSize): string[] {
  const boxes = layout.texts.map(({ text, x, y, size: font, anchor }) => {
    const width = textWidth(text) * font;
    const left = anchor === 'start' ? x : anchor === 'end' ? x - width : x - width / 2;
    return { text, font, left, right: left + width, top: y - font * 0.86, bottom: y + font * 0.24 };
  });
  return boxes.flatMap((box, index) => {
    const found: string[] = [];
    if (box.font < LABEL_MIN_FONT_MM) found.push(`작음: ${box.text}`);
    if (box.left < 0 || box.top < 0 || box.right > size.width || box.bottom > size.height) {
      found.push(`넘침: ${box.text}`);
    }
    for (const other of boxes.slice(index + 1)) {
      if (
        box.left < other.right &&
        other.left < box.right &&
        box.top < other.bottom &&
        other.top < box.bottom
      ) {
        found.push(`겹침: ${box.text} / ${other.text}`);
      }
    }
    return found;
  });
}
const joined = (layout: LabelLayout) =>
  layout.texts
    .map((item) => item.text)
    .join('')
    .replace(/\s/g, '');

describe('글자 폭과 줄 나누기', () => {
  it('한글은 글자 크기만큼, 숫자와 띄어쓰기는 그보다 좁게 센다', () => {
    expect(textWidth('가나다')).toBe(3);
    expect(textWidth('123')).toBeLessThan(3);
    expect(textWidth(' ')).toBeLessThan(0.5);
  });

  it('띄어쓰기에서 나누고, 끊어도 될 때만 긴 낱말을 끊는다', () => {
    expect(wrapText('생일 축하해요', 4, false)).toEqual(['생일', '축하해요']);
    expect(wrapText('생일축하해요', 4, false)).toBeNull();
    expect(wrapText('생일축하해요', 4, true)).toEqual(['생일축하', '해요']);
  });

  it('줄이기 전에 두 줄로 먼저 나눈다', () => {
    const box = { width: 40, height: 40, maxSize: 10, maxLines: 2 };
    expect(fitText('생일 축하해요', box)).toEqual({ lines: ['생일', '축하해요'], size: 10 });
    expect(fitText('생일 축하합니다요', box)?.size).toBeLessThan(10);
  });
});

describe('문구 라벨', () => {
  it.each([
    '축하해요',
    '(주)그린로지스 대표이사 이준호',
    '가나다라마바사아자차카타파하가나다라마바',
    'WWWWWWWWWWWWWWWWWWWW',
    '사랑해요 엄마 🌸💐🌷',
  ])('어느 크기에서도 넘치지 않는다: %s', (phrase) => {
    for (const size of SIZES) {
      const layout = layoutPhraseLabel(phrase, size);
      expect(problems(layout, size)).toEqual([]);
      expect(layout.clipped).toBe(false);
      expect(joined(layout)).toBe(phrase.replace(/\s/g, ''));
    }
  });

  it('짧은 글은 크게, 20자 글은 두 줄로 쓴다', () => {
    const size = { width: 100, height: 50 };
    const short = layoutPhraseLabel('축하해요', size).texts;
    const long = layoutPhraseLabel('가나다라마바사아자차카타파하가나다라마바', size).texts;
    expect(short).toHaveLength(1);
    expect(short[0].size).toBeGreaterThan(15);
    expect(long).toHaveLength(2);
    expect(long[0].size).toBeGreaterThan(8);
  });
});

describe('받는 집 라벨', () => {
  it('동·호수를 가장 크게 쓴다', () => {
    for (const size of LABEL_SIZE_PRESETS) {
      const { texts } = layoutReceiverLabel(content, size);
      const address = texts.find((item) => item.text === content.address);
      expect(address).toBeDefined();
      for (const other of texts) {
        if (other !== address) expect(other.size).toBeLessThan(address?.size ?? 0);
      }
    }
  });

  it('자주 쓰는 크기에서는 보통 글이 안내까지 모두 들어간다', () => {
    for (const size of LABEL_SIZE_PRESETS) {
      const layout = layoutReceiverLabel(content, size);
      expect(problems(layout, size)).toEqual([]);
      expect(layout).toMatchObject({ clipped: false, noticeDropped: false });
      expect(joined(layout)).toContain(RECEIVER_NOTICE.replace(/\s/g, ''));
    }
  });

  it('긴 동·호수와 긴 상품 이름도 자주 쓰는 크기에서 잘리지 않는다', () => {
    for (const size of LABEL_SIZE_PRESETS) {
      const layout = layoutReceiverLabel(longContent, size);
      expect(problems(layout, size)).toEqual([]);
      expect(layout.clipped).toBe(false);
      for (const value of [longContent.address, longContent.productName, longContent.options]) {
        expect(joined(layout)).toContain(value.replace(/\s/g, ''));
      }
    }
  });

  it('택 문구는 어느 크기에서도 넘치지 않고, 자주 쓰는 크기에서는 큰 줄이 남는다', () => {
    const main = '생신을 축하드려요';
    const tag = `택 문구: ${main} / 사랑하는 딸 지은이와 사위 민호 드림`;
    for (const size of SIZES) {
      expect(problems(layoutReceiverLabel({ ...longContent, tag }, size), size)).toEqual([]);
    }
    for (const size of LABEL_SIZE_PRESETS) {
      const normal = layoutReceiverLabel({ ...content, tag }, size);
      expect(problems(normal, size)).toEqual([]);
      expect(normal.clipped).toBe(false);
      expect(joined(normal)).toContain(tag.replace(/\s/g, ''));
      const long = joined(layoutReceiverLabel({ ...longContent, tag }, size));
      expect(long).toContain(main.replace(/\s/g, ''));
    }
  });

  it('자리가 없으면 안내를 먼저 빼고, 그래도 넘치면 상품 뒤를 줄였다고 알린다', () => {
    expect(layoutReceiverLabel(content, SMALLEST)).toMatchObject({
      noticeDropped: true,
      clipped: false,
    });
    const layout = layoutReceiverLabel(longContent, SMALLEST);
    expect(problems(layout, SMALLEST)).toEqual([]);
    expect(layout.clipped).toBe(true);
    expect(joined(layout)).toContain('…');
  });

  it('안내를 끄면 안내를 쓰지 않고 뺐다고 하지도 않는다', () => {
    const layout = layoutReceiverLabel({ ...content, notice: null }, SMALLEST);
    expect(layout.noticeDropped).toBe(false);
    expect(joined(layout)).not.toContain('안으로');
  });

  it('프린터 폭(104mm)보다 넓은 라벨은 찍히는 자리 안에만 쓴다', () => {
    const size = { width: 110, height: 50 };
    for (const { x } of layoutReceiverLabel(content, size).texts) {
      expect(x).toBeGreaterThanOrEqual(3);
      expect(x).toBeLessThanOrEqual(107);
    }
  });
});
