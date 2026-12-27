import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';
import ts from 'typescript';

const source = await readFile(new URL('./touch-target.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  fileName: 'touch-target.ts',
}).outputText;
const touchModule = { exports: {} };
new Function('require', 'module', 'exports', compiled)(
  () => {
    throw new Error('예상하지 못한 모듈 요청');
  },
  touchModule,
  touchModule.exports,
);
const {
  TOUCH_CHECKBOX,
  TOUCH_HEIGHT,
  TOUCH_ICON,
  TOUCH_TARGET_PX,
  touchButtonClassName,
  touchButtonHeight,
} = touchModule.exports;

const baseCss = await readFile(
  new URL('../../../../packages/ui/src/styles/base.css', import.meta.url),
  'utf8',
);

// Tailwind 간격 한 단계는 0.25rem(4px)이다.
const SPACING_PX = 4;
const stepPx = (className, prefix) => {
  const step = className.split(' ').find((part) => part.startsWith(`${prefix}-`));
  return step ? Number(step.slice(prefix.length + 1)) * SPACING_PX : null;
};

test('소비자 눌리는 영역 값은 공용 --touch-target과 같다', () => {
  const token = baseCss.match(/--touch-target:\s*(\d+)px;/);
  assert.ok(token, 'base.css에 --touch-target이 있어야 한다');
  assert.equal(TOUCH_TARGET_PX, Number(token[1]));
  assert.equal(stepPx(TOUCH_HEIGHT, 'min-h'), TOUCH_TARGET_PX);
  assert.equal(stepPx(TOUCH_ICON, 'size'), TOUCH_TARGET_PX);
});

test('44px보다 작은 공용 버튼 크기는 모두 44px로 키우고 13px 글자는 15px로 올린다', () => {
  for (const size of ['default', 'md', 'compact-sm']) {
    const className = touchButtonClassName(size);
    assert.equal(stepPx(className, 'min-h'), TOUCH_TARGET_PX, size);
    assert.equal(stepPx(className, 'min-w'), TOUCH_TARGET_PX, size);
    assert.doesNotMatch(className, /(^| )text-(xs|sm|base|lg)( |$)/, size);
    assert.equal(touchButtonHeight(size), TOUCH_TARGET_PX, size);
  }
  // 공용 xs·sm·compact-xs는 13px(text-xs)라 15px(text-sm)로 올리고, 버튼의 줄 높이 1은 유지한다.
  for (const size of ['xs', 'sm', 'compact-xs']) {
    const className = touchButtonClassName(size);
    assert.equal(stepPx(className, 'min-h'), TOUCH_TARGET_PX, size);
    assert.match(className, /(^| )text-sm( |$)/, size);
    assert.match(className, /(^| )leading-none( |$)/, size);
  }
  for (const size of ['icon', 'icon-xs', 'icon-sm', 'icon-lg']) {
    // 아이콘만 있는 버튼은 글자가 없어 줄바꿈 없이 44×44px로 고정한다.
    assert.equal(touchButtonClassName(size), TOUCH_ICON, size);
  }
  // 크기를 주지 않으면 공용 기본 크기(default)로 본다.
  assert.equal(touchButtonClassName(undefined), touchButtonClassName('default'));
});

test('이미 44px보다 큰 lg는 공용 부품과 같은 50px를 최소 높이로 쓴다', () => {
  assert.equal(stepPx(touchButtonClassName('lg'), 'min-h'), 50);
  assert.equal(touchButtonHeight('lg'), undefined);
});

test('글자 있는 버튼은 높이를 고정하지 않고 낱말 단위로 줄을 나눈다', () => {
  for (const size of ['default', 'xs', 'sm', 'md', 'lg', 'compact-xs', 'compact-sm']) {
    const names = touchButtonClassName(size).split(' ');
    for (const name of ['h-auto', 'max-w-full', 'break-keep', 'whitespace-normal']) {
      assert.ok(names.includes(name), `${size} ${name}`);
    }
    // 공용 버튼의 글자 칸은 한 줄로 자르므로 함께 푼다.
    assert.ok(names.includes('[&_[data-slot=button-label]]:whitespace-normal'), size);
  }
});

/** 이 파일이 소비자 버튼 부품에 주는 고정 높이(클래스·style). 같은 파일의 상수로 넘긴 값도 따라간다. */
function fixedButtonHeights(code, fileName) {
  const file = ts.createSourceFile(fileName, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const buttons = new Set();
  const constants = new Map();
  const found = [];
  const scan = (node) => {
    if (
      ts.isImportDeclaration(node) &&
      /^@\/components\/(Button|LoadingButton)$/.test(node.moduleSpecifier.text)
    ) {
      for (const { name } of node.importClause.namedBindings.elements) buttons.add(name.text);
    }
    if (ts.isVariableDeclaration(node) && node.initializer) {
      constants.set(node.name.getText(), node.initializer);
    }
    ts.forEachChild(node, scan);
  };
  scan(file);
  const texts = (node, seen = new Set()) => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node)) {
      return [node.text];
    }
    if (ts.isIdentifier(node)) {
      const value = constants.get(node.text);
      return value && !seen.has(node.text) ? texts(value, new Set([...seen, node.text])) : [];
    }
    const out = [];
    ts.forEachChild(node, (child) => void out.push(...texts(child, seen)));
    return out;
  };
  const check = (node) => {
    if (
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      buttons.has(node.tagName.getText())
    ) {
      for (const attribute of node.attributes.properties) {
        const name = attribute.name?.getText();
        if (name === 'className' && attribute.initializer) {
          for (const token of texts(attribute.initializer).join(' ').split(/\s+/)) {
            // pc: 같은 앞붙임을 떼고 본다. 최소 높이(min-h-*)와 h-auto는 괜찮다.
            if (/^!?(h|size|max-h)-(?!auto$)/.test(token.replace(/^([\w-]+:)+/, ''))) found.push(token);
          }
        }
        if (name === 'style' && attribute.initializer && /\b(height|maxHeight)\s*:/.test(attribute.initializer.getText())) {
          found.push('style height');
        }
      }
    }
    ts.forEachChild(node, check);
  };
  check(file);
  return found;
}

test('소비자 버튼 부품에 고정 높이를 주지 않는다(큰 글자가 잘린다)', async () => {
  // 찾는 방법부터 확인한다.
  const sample = (body, constant = '') =>
    fixedButtonHeights(
      `import { Button } from '@/components/Button';\n${constant}\nconst A = () => <Button ${body}>글자</Button>;`,
      'sample.tsx',
    );
  assert.deepEqual(sample('className="h-14 w-full"'), ['h-14']);
  assert.deepEqual(sample("className={cn('mt-2', WIDE)}", "const WIDE = 'pc:h-[50px] w-full';"), ['pc:h-[50px]']);
  assert.deepEqual(sample('style={{ height: 50 }}'), ['style height']);
  assert.deepEqual(sample('className="min-h-14 h-auto w-full"'), []);

  const root = new URL('../', import.meta.url);
  const files = (await readdir(root, { recursive: true })).filter((name) => name.endsWith('.tsx'));
  assert.ok(files.length > 50);
  const fixed = [];
  for (const name of files) {
    const path = name.replaceAll('\\', '/');
    const code = await readFile(new URL(path.split('/').map(encodeURIComponent).join('/'), root), 'utf8');
    for (const value of fixedButtonHeights(code, path)) fixed.push(`${path}: ${value}`);
  }
  assert.deepEqual(fixed, []);
});

test('체크박스는 네모를 키우지 않고 라벨 줄을 44px로 만든다', () => {
  // 라벨 20px + 위아래 12px씩 = 44px, 줄 전체를 12px씩 당겨 배치는 그대로 둔다.
  assert.match(TOUCH_CHECKBOX, /\[&_label\]:py-3/);
  assert.match(TOUCH_CHECKBOX, /(^| )-my-3( |$)/);
  assert.doesNotMatch(TOUCH_CHECKBOX, /size-/);
});

// 굵기 700은 2026-11-22 사용자 결정(공용 버튼 600 → 소비자 화면 700, design-standard §3)으로 더했다.
test('소비자 Button·LoadingButton 래퍼는 공용 부품에 최소 높이·줄바꿈 클래스와 굵기 700을 덧씌운다', async () => {
  const button = await readFile(new URL('../components/Button.tsx', import.meta.url), 'utf8');
  const loading = await readFile(
    new URL('../components/LoadingButton.tsx', import.meta.url),
    'utf8',
  );
  assert.match(button, /from '@greenhub\/ui\/components\/button'/);
  assert.match(
    button,
    /cn\(touchButtonClassName\(size\), 'font-bold', 'rounded-lg', className\)/,
  );
  assert.match(loading, /from '@greenhub\/ui\/components\/loading-button'/);
  assert.match(loading, /touchButtonClassName\(size\),\s*'font-bold',/);
  assert.match(loading, /buttonHeight=\{buttonHeight \?\? touchButtonHeight\(size\)\}/);
});
