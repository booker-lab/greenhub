# docs/GLOSSARY.md Format

<!-- greenhub 로컬 변경: 위치를 docs/GLOSSARY.md 하나로 고정하고, 한국어 예시와 `_같은 말_` 규칙(2026-12-22 결정)을 더하고, 다중 context 절을 뺐다. 출처와 변경 목록은 ../MATTPOCOCK-SKILLS.md -->

## Structure

```md
# Greenhub 용어집

{One or two sentence description of what this glossary is for.}

## {영역 소제목}

**{용어 A}**:
{A one or two sentence description of the term}
_같은 말_: {an existing word for exactly the same concept that may stay in use}
_Avoid_: {words that would mislead}

**{용어 B}**:
{A definition that mentions **{용어 A}** in bold and says how the two relate}
_Avoid_: {words that would mislead}
```

(The headwords above are placeholders, not definitions. Real terms live only in `docs/GLOSSARY.md`.)

## Rules

- **Be opinionated.** When multiple words exist for the same concept, pick the best one as the headword.
- **`_같은 말_` vs `_Avoid_`.** Put a word under `_같은 말_` when existing docs already use it for exactly the same concept and both may keep being used; new writing still prefers the headword. Put a word under `_Avoid_` when it would mislead, usually because it means something else in this repo. Omit either line when it has nothing in it.
- **Keep definitions tight.** One or two sentences max. Define what it IS, not what it does.
- **Bold other glossary terms inside a definition.** When a definition mentions another term, write it as `**주문**`, and let the sentence around it say how the two relate.
- **Only include terms specific to this project's context.** General programming concepts (timeouts, error types, utility patterns) don't belong even if the project uses them extensively. Before adding a term, ask: is this a concept unique to this context, or a general programming concept? Only the former belongs.
- **Group terms under subheadings** (for example 제품 도메인, 개발 실행 역할) as natural clusters emerge.
- **Write in Korean.** Keep code identifiers (`SaleRound`, `salesMode`) as they are, in backticks.

## One glossary

This repo has one glossary, `docs/GLOSSARY.md`. Create a term's entry when the term is resolved, not in advance.
