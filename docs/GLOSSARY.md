<!-- Language: ko -->

# Greenhub 용어집

이 프로젝트에서만 쓰는 말과 그 뜻을 적는다. 구현 세부, 명세, 작업 상태는 적지 않는다. 그런 내용은 각 정본(`docs/PROJECT_MAP.md` §1)이 소유한다. 용어는 `grill-with-docs`(`.claude/skills/grill-with-docs`) 세션에서 정해지는 즉시 이 문서에 더한다.

## 개발 실행 역할

**오케스트레이터**:
사용자와 대화하며 일을 **워커**·**검증자**·**난제 해결자**에게 나눠 맡기고, 결과를 검토해 게시하는 주 에이전트 세션.
_Avoid_: 관제탑, control tower (예전 coordination 정책의 이름이다)

**워커**:
**오케스트레이터**가 bounded outcome 하나를 맡겨 띄운 에이전트로, 자기 worktree에서 코드를 바꾼다.
_같은 말_: executor (기존 Night Run 문서의 표현이다)

**검증자**:
코드를 고치지 않고 다른 에이전트의 diff와 proof를 따로 검토해 발견한 것만 보고하는 에이전트.
_Avoid_: verify (`main` 필수 CI 검사 이름이다), 리뷰어

**난제 해결자**:
**워커**가 같은 문제로 거듭 실패했을 때 **오케스트레이터**가 투입하는 에이전트로, 자기 worktree에서 수정까지 한다.
