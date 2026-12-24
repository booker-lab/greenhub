import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

// 테스트에서 앱 소스를 실제 코드 그대로 읽는다. `@/`와 상대 경로는 소스 파일을, 그 밖은 앱의 패키지를 읽고,
// stubs에 있는 이름만 대역으로 바꾼다. 모듈은 로더마다 따로 두므로 테스트끼리 상태가 섞이지 않는다.

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const compiled = new Map();

function compile(file) {
  if (!compiled.has(file)) {
    const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), {
      compilerOptions: {
        esModuleInterop: true,
        jsx: ts.JsxEmit.ReactJSX,
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
      },
      fileName: file,
    });
    compiled.set(file, outputText);
  }
  return compiled.get(file);
}

function resolveSource(specifier, from) {
  const base = specifier.startsWith('@/')
    ? path.join(SRC, specifier.slice(2))
    : specifier.startsWith('.')
      ? path.resolve(path.dirname(from), specifier)
      : null;
  if (!base) return null;
  const file = [base, `${base}.ts`, `${base}.tsx`].find(
    (candidate) => path.extname(candidate) !== '' && existsSync(candidate),
  );
  if (!file) throw new Error(`소스를 찾지 못했어요: ${specifier}`);
  return file;
}

export function createSourceLoader(stubs = {}) {
  const modules = new Map();
  const loadFrom = (from) => (specifier) => {
    if (Object.hasOwn(stubs, specifier)) return stubs[specifier];
    const file = resolveSource(specifier, from);
    if (!file) return createRequire(from)(specifier);
    if (!modules.has(file)) {
      const module = { exports: {} };
      modules.set(file, module);
      new Function('require', 'module', 'exports', compile(file))(
        loadFrom(file),
        module,
        module.exports,
      );
    }
    return modules.get(file).exports;
  };
  return loadFrom(path.join(SRC, 'index.ts'));
}
