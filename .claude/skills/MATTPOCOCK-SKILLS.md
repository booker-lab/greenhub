# mattpocock/skills 사본

`grill-with-docs`, `grilling`, `domain-modeling` 세 스킬은 Matt Pocock의 [mattpocock/skills](https://github.com/mattpocock/skills)에서 가져왔다. `grill-with-docs`는 나머지 두 스킬에 일을 넘기기만 하므로 셋이 함께 있어야 동작한다.

- 출처 커밋: `6634aff3416b6cd9cc6ac825ab68349096ff35eb` (2026-12-22 가져옴)
- 가져온 파일
  - `skills/engineering/grill-with-docs/SKILL.md` → `grill-with-docs/SKILL.md` (원문 그대로)
  - `skills/productivity/grilling/SKILL.md` → `grilling/SKILL.md`
  - `skills/engineering/domain-modeling/{SKILL.md,ADR-FORMAT.md,GLOSSARY-FORMAT.md}` → `domain-modeling/`
- 로컬 변경 (각 파일 머리의 `greenhub 로컬 변경` 주석과 같다)
  - `grilling`: 질문을 한국어로 쓰고 `recommend-decision` 형식을 함께 적는다는 단락 하나를 더했다.
  - `domain-modeling`: 용어집을 루트 `GLOSSARY.md` 대신 `docs/GLOSSARY.md`에, ADR을 `docs/adr/` 대신 `docs/CRITICAL_LOGIC.md`의 `#CL-NN` 항목에 쓴다. 결정이 바뀌면 지우지 않고 SUPERSEDED로 표시한다. 용어집에 `_같은 말_` 줄을 더했고 다중 context 절을 뺐다.
  - 이유: 두 파일이 이미 같은 역할의 정본이라 정본을 둘로 나누지 않는다(`AGENTS.md` §4). 2026-12-22 사용자 결정.
- 쓰는 법: 계획이나 설계가 흐릿할 때 사용자가 `/grill-with-docs`로 부른다. 모델이 스스로 부르지 않는다. OpenCode 워커에서는 루트 `opencode.json`이 세 스킬과 `question` 도구를 막는다.
- 업데이트: 자동 업데이트는 없다. 출처 저장소의 같은 경로를 새 커밋으로 받아 diff를 보고, 위 로컬 변경을 다시 적용한 뒤 출처 커밋을 고친다.

## License

```text
MIT License

Copyright (c) 2026 Matt Pocock

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
