---
name: domain-modeling
description: Build and sharpen a project's domain model. Use when discussing codebase terminology, writing or editing docs/GLOSSARY.md, or recording or editing a decision entry (ADR) in docs/CRITICAL_LOGIC.md.
---

<!-- greenhub 로컬 변경: 용어집 위치를 docs/GLOSSARY.md로, ADR을 docs/CRITICAL_LOGIC.md의 #CL-NN 항목으로 바꿨다(2026-12-22 결정). 출처와 변경 목록은 ../MATTPOCOCK-SKILLS.md -->

# Domain Modeling

Actively build and sharpen the project's domain model as you design. This is the *active* discipline: challenging terms, inventing edge-case scenarios, and writing the glossary and decisions down the moment they crystallise. (Merely *reading* `docs/GLOSSARY.md` for vocabulary is not this skill: that's a one-line habit any skill can do. This skill is for when you're changing the model, not just consuming it.)

## File structure

This repo has a single [bounded context](https://martinfowler.com/bliki/BoundedContext.html), in the DDD sense, and keeps its domain docs in existing canonical owners:

```
/
├── docs/
│   ├── GLOSSARY.md        ← the glossary, grouped by subheadings
│   └── CRITICAL_LOGIC.md  ← decision records: one `## [결정 #CL-NN]` entry per ADR
├── apps/
└── packages/
```

Do not create a root `GLOSSARY.md`, a `GLOSSARY-MAP.md` or a `docs/adr/` directory. If a second context ever seems to need its own glossary, raise it as a grilling question first.

Write entries lazily: only when you have something to write. Write them in Korean (the repo's document language) and keep code identifiers as they are.

## During the session

### Challenge against the glossary

When the user uses a term that conflicts with the existing language in `docs/GLOSSARY.md`, call it out immediately. "Your glossary defines 'cancellation' as X, but you seem to mean Y. Which is it?"

### Sharpen fuzzy language

When the user uses vague or overloaded terms, propose a precise canonical term. "You're saying 'account': do you mean the Customer or the User? Those are different things."

### Discuss concrete scenarios

When domain relationships are being discussed, stress-test them with specific scenarios. Invent scenarios that probe edge cases and force the user to be precise about the boundaries between concepts.

### Cross-reference with code

When the user states how something works, check whether the code agrees. If you find a contradiction, surface it: "Your code cancels entire Orders, but you just said partial cancellation is possible. Which is right?"

### Update docs/GLOSSARY.md inline

When a term is resolved, update `docs/GLOSSARY.md` right there. Don't batch these up: capture them as they happen. Use the format in [GLOSSARY-FORMAT.md](./GLOSSARY-FORMAT.md).

`docs/GLOSSARY.md` should be totally devoid of implementation details. Do not treat it as a spec, a scratch pad, or a repository for implementation decisions. It is a glossary and nothing else.

### Offer ADRs sparingly

Only offer to record a decision entry (ADR) when all three are true:

1. **Hard to reverse**: the cost of changing your mind later is meaningful
2. **Surprising without context**: a future reader will wonder "why did they do it this way?"
3. **The result of a real trade-off**: there were genuine alternatives and you picked one for specific reasons

If any of the three is missing, skip the ADR. Use the format in [ADR-FORMAT.md](./ADR-FORMAT.md).
