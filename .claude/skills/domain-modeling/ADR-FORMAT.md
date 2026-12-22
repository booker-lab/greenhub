# ADR Format

<!-- greenhub 로컬 변경: ADR 위치를 docs/adr/에서 docs/CRITICAL_LOGIC.md의 #CL-NN 항목으로, 템플릿을 그 파일의 기존 형식으로, "결정이 바뀔 때"를 삭제 대신 SUPERSEDED 표시로 바꿨다. 출처와 변경 목록은 ../MATTPOCOCK-SKILLS.md -->

In this repo an ADR is an entry in `docs/CRITICAL_LOGIC.md`, which already owns "hard-to-reverse design decisions and why". Entries are numbered `#CL-NN`. Do not create `docs/adr/`.

## Template

```md
## [결정 #CL-NN] {결정 한 줄} (YYYY-MM-DD)

- **결정**: {1-3 sentences: what's the context, what did we decide}
- **이유**: {why}
```

That's it. An entry can be two bullets. The value is in recording *that* a decision was made and *why*, not in filling out sections. Write it in Korean.

## Optional bullets

Only include these when they add genuine value. Most entries won't need them.

- **검토한 안**: only when the rejected alternatives are worth remembering
- **경계** / **결과**: only when non-obvious boundaries or downstream effects need to be called out
- **실행 정본**: a link to the spec or plan that carries the details, when there is one

## When a decision changes

The code says _what_ the app does, and stays the source of truth for it. An entry adds _why_. When the code moves on from a decision, add a new entry for the new decision and list the old approach under **검토한 안** ("we did this, and dropped it, because..."). Then mark the old entry's heading `(SUPERSEDED by #CL-NN, YYYY-MM-DD)` instead of deleting it. This file keeps its history, and moves closed entries to `docs/archive/` following the rule in its header.

## Numbering

Scan `docs/CRITICAL_LOGIC.md` and `docs/archive/CRITICAL_LOGIC_archive_*.md` for the highest `#CL-NN` and increment by one.

## When to offer an ADR

All three of these must be true:

1. **Hard to reverse**: the cost of changing your mind later is meaningful
2. **Surprising without context**: a future reader will look at the code and wonder "why on earth did they do it this way?"
3. **The result of a real trade-off**: there were genuine alternatives and you picked one for specific reasons

If a decision is easy to reverse, skip it: you'll just reverse it. If it's not surprising, nobody will wonder why. If there was no real alternative, there's nothing to record beyond "we did the obvious thing."

### What qualifies

- **Architectural shape.** "We're using a monorepo." "The write model is event-sourced, the read model is projected into Postgres."
- **Integration patterns between contexts.** "Ordering and Billing communicate via domain events, not synchronous HTTP."
- **Technology choices that carry lock-in.** Database, message bus, auth provider, deployment target. Not every library: just the ones that would take a quarter to swap out.
- **Boundary and scope decisions.** "Customer data is owned by the Customer context; other contexts reference it by ID only." The explicit no-s are as valuable as the yes-s.
- **Deliberate deviations from the obvious path.** "We're using manual SQL instead of an ORM because X." Anything where a reasonable reader would assume the opposite. These stop the next engineer from "fixing" something that was deliberate.
- **Constraints not visible in the code.** "We can't use AWS because of compliance requirements." "Response times must be under 200ms because of the partner API contract."
- **Rejected alternatives when the rejection is non-obvious.** If you considered GraphQL and picked REST for subtle reasons, record it; otherwise someone will suggest GraphQL again in six months.
