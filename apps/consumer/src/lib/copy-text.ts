interface CopyTextDeps {
  clipboard: Pick<Clipboard, 'writeText'> | undefined;
  legacyCopy: (text: string) => boolean;
}

// 앱 안 브라우저는 navigator.clipboard를 막는 일이 있어, 막히면 선택한 글자를 복사하는 예전 방식을 쓴다.
function legacyCopy(text: string): boolean {
  const field = document.createElement('textarea');
  field.value = text;
  field.readOnly = true;
  field.style.position = 'fixed';
  field.style.opacity = '0';
  const focused = document.activeElement;
  document.body.append(field);
  try {
    field.select();
    return document.execCommand('copy');
  } finally {
    field.remove();
    if (focused instanceof HTMLElement) focused.focus();
  }
}

function browserDeps(): CopyTextDeps {
  return { clipboard: navigator.clipboard, legacyCopy };
}

/** 글자를 복사한다. 못 하면 던지지 않고 false를 돌려준다. */
export async function copyText(text: string, deps: CopyTextDeps = browserDeps()): Promise<boolean> {
  try {
    if (deps.clipboard) {
      await deps.clipboard.writeText(text);
      return true;
    }
  } catch {
    // 아래 예전 방식으로 다시 해 본다.
  }
  try {
    return deps.legacyCopy(text);
  } catch {
    return false;
  }
}
