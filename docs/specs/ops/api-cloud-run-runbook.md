<!-- Language: ko -->

# 운영 API Cloud Run 구축·전환 절차서

> 작성: 2026-10-23. 계획·결정의 정본은 [`api-hosting-cloud-run-plan.md`](api-hosting-cloud-run-plan.md)이고, 이 문서는 그 계획의 **실행 명령**만 소유한다.
> 각 단계(R1~R11)는 **사용자 승인을 받은 뒤에만** 실행한다. 승인은 단계 단위이고 다음 단계로 이어지지 않는다(AGENTS.md §3).
> 비밀값(JWT·PortOne·SMS 등)은 사용자가 자기 터미널에서 직접 넣는다. Claude는 값을 보거나 채팅에 옮기지 않는다.

## 고정값

| 항목 | 값 |
|---|---|
| 운영 프로젝트 | `green-e4fe3` (번호 `988412563635`) |
| 시험 프로젝트 | `greenhub-round-direct-e2e` |
| 리전 | `asia-northeast3`(서울, Firestore와 같음) |
| 운영 서비스 | `greenhub-api` |
| 시험 서비스 | `greenhub-api-staging` (`greenhub-api-<해시>` 형태와 겹치지 않게 반드시 이 이름) |
| 이미지 저장소 | `asia-northeast3-docker.pkg.dev/green-e4fe3/greenhub/api` |
| 런타임 서비스 계정 | `greenhub-api-runtime@green-e4fe3.iam.gserviceaccount.com` |
| 배포 서비스 계정 | `greenhub-api-deployer@green-e4fe3.iam.gserviceaccount.com` |
| Cloud Run 기본 주소 | `https://greenhub-api-988412563635.asia-northeast3.run.app` |
| 고정 주소 | `https://api.greenlove.co.kr` (구글 외부 애플리케이션 부하분산기, 2026-10-23 사용자 확정: 전환 때 바로, 11/10 첫 회차 전 완료) |

이 값은 `scripts/release/api-hosts.mjs`·`.github/workflows/production-deploy.yml`과 같아야 한다.

## 예상 월 비용(2026-10-23 추정, R1 직후 가격 계산기로 확인해 고친다)

| 항목 | 추정 |
|---|---|
| Cloud Run 1대 상시(1 vCPU·1 GiB, CPU 항상 할당, 서울은 2등급 요금) | 약 55달러 |
| 외부 부하분산기(전달 규칙 1개) | 약 18달러 + 트래픽 |
| Cloud NAT + 고정 IP 2개(송신·부하분산기) | 약 5~8달러 |
| Artifact Registry·Secret Manager | 1달러 안팎 |
| **합계** | **약 80달러(약 11만 원)** |

## 진행 기록

| 단계 | 상태 | 날짜 | 비고 |
|---|---|---|---|
| R0 | 완료 | 2026-10-23 | 아래 R0 |
| R1 | 완료 | 2026-10-24 | API 7개 켬. 기본 VPC `default`·서울 서브넷 `10.178.0.0/20` 있음. Compute API를 켜며 생긴 기본 Compute 서비스 계정에 `roles/editor`가 붙어 있다(R9 Cloud Build 전에 빌드 계정 지정 또는 권한 축소를 정한다) |
| R2 | 완료 | 2026-10-24 | 저장소 `greenhub`(정리 정책 최근 20개 유지·30일 지난 것 삭제). 저장소는 2026-10-23 17:07 UTC 같은 계정으로 먼저 만들어져 있었다(비어 있었음, 만든 세션 미확인) |
| R3 | 완료 | 2026-10-24 | `greenhub-api-runtime`(위와 같이 먼저 만들어져 있었고 권한은 없었음). 운영 버킷은 `green-e4fe3.firebasestorage.app`(`appspot.com` 버킷 없음) |
| R4 | 완료 | 2026-10-24 | `greenhub-api-deployer` |
| R5 | 완료 | 2026-10-24 | 풀 `github`·공급자 `greenhub-deploy`, GitHub `Production` 환경 변수 2개. 환경 이름이 `Production`이라 조건은 `production`·`Production`을 모두 받는다. 실제 토큰 교환은 첫 workflow 실행 때 확인한다. 이 변수가 생겨 이후 Railway 운영 배포마다 Cloud Run 예비 배포 3단계가 돈다(R9 전에는 마지막 단계 실패 표시, 운영 배포는 계속) |
| R6 | 완료 | 2026-10-24 | `scripts/deploy/cloud-run-env.mjs from-railway`로 운영 비밀값 10개를 Secret Manager에, 일반 값을 저장소 밖 YAML(`%USERPROFILE%\.greenhub\cloud-run-green-e4fe3.env.yaml`)에 옮겼다 |
| R7 | 완료 | 2026-10-24 | 송신 고정 IP `greenhub-api-egress` = `34.64.250.181`, 라우터 `greenhub-api-router`, NAT `greenhub-api-nat`(서브넷 `default` 기본 범위, 수동 IP). 알리고 발송 서버 IP에 추가(Fixie IP 2개는 전환 전까지 유지) |
| R8 | 일부 | 2026-10-24 | 시험 서비스 `greenhub-api-staging`(최소 0대·정기 작업 끔) 배포, **run.app 직접 = 1홉** 실측. 회차 E2E는 아직(아래 R8). 2026-10-29 장애 대피 리허설 때 이미지를 운영 예비 서버와 같은 `747808af`(digest `sha256:7ecdbb40…`, 리비전 `00004`)로 올리고 그대로 둠(사용자 결정) |
| R9 | 완료 | 2026-10-24 | 운영 서비스 `greenhub-api`(상시 1대·최대 1대·CPU 상시, 정기 작업 끔, `TRUST_PROXY_HOPS=1`, 송신은 고정 IP) 생성. 이미지 `756348854d…`(R5 첫 배포 때 올라간 digest `sha256:5a3a26cd…`라 Cloud Build 불필요). `/health` 200·commit 일치, CORS(운영 화면 허용·낯선 주소 헤더 없음), 위조 `X-Forwarded-For`로 한도가 갈리지 않음, 정기 작업 모듈 미적재를 확인. `ALIGO_OUTBOUND_PROXY_URL`(Fixie)은 넣지 않아 알리고 호출이 고정 IP로 바로 나간다. 고정 IP에서 알리고 읽기 조회는 아직 |
| R9 비용 | 변경 | 2026-10-29 | 전환 전까지 비용을 줄이려고(사용자 승인) 예비 서버를 **최소 0대·요청 때만 CPU 사용**(`--min-instances=0 --cpu-throttling`)으로 바꿨다. 정기 작업은 계속 끔. 트래픽은 최신 리비전 `00008`(`747808af`)로 옮겼다. 10/24 운영 배포 3회의 예비 배포가 트래픽을 옮기지 못한 원인은 배포 도구가 새 리비전 Ready를 기다리지 않은 경합이었고 #672로 고쳤다. **전환(C7) 직전에 `--min-instances=1 --no-cpu-throttling`으로 되돌린다**(정기 작업이 서버 안에서 돌기 때문) |
| R10 | 보류 | 2026-10-29 | 10/24에 만든 부하분산기 7개 자원(전달 규칙·HTTPS 프록시·인증서·URL 맵·백엔드·NEG·전역 IP `34.98.68.111`)을 사용자 승인으로 지웠다. 가비아 DNS는 넣지 않았다. 전환 직전에 아래 R10 명령으로 다시 만들거나, 고정 주소를 다른 방식(예: Firebase Hosting 경유)으로 정한다. 다시 만들면 IP가 바뀐다 |

## R0. 읽기 전용 점검 — 승인 불필요, 2026-10-23 실행

- 결제 연결: `billingEnabled=True`
- 켜져 있지 않은 API: `run`, `artifactregistry`, `secretmanager`, `compute`, `iamcredentials`, `sts`, `cloudbuild` (R1에서 켠다)
- `compute` API가 꺼져 있어 기본 VPC(`default`) 존재 여부는 R1 뒤에 다시 본다.

## R1. API 켜기 — 승인 필요

```bash
gcloud services enable run.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com compute.googleapis.com iamcredentials.googleapis.com sts.googleapis.com cloudbuild.googleapis.com --project=green-e4fe3
```

- 확인: `gcloud services list --enabled --project=green-e4fe3`에 7개가 보인다. `gcloud compute networks list --project=green-e4fe3`로 `default` VPC와 `asia-northeast3` 서브넷을 확인한다(없으면 R7 전에 만든다).
- 비용: 켜는 것만으로는 들지 않는다.
- 되돌리기: `gcloud services disable <API> --project=green-e4fe3`

## R2. 이미지 저장소 — 승인 필요

```bash
gcloud artifacts repositories create greenhub --repository-format=docker --location=asia-northeast3 --project=green-e4fe3 --description="greenhub API 이미지"
```

오래된 이미지는 최근 20개만 남긴다(정리 정책 파일은 이 단계에서 같이 만든다).

## R3. 런타임 서비스 계정 — 승인 필요

API가 쓰는 권한만 준다: Firestore 읽기·쓰기, Storage 객체(상품·배송 사진), Firebase 사용자 지정 토큰 서명(`createCustomToken`)·토큰 폐기(`revokeRefreshTokens`).

```bash
gcloud iam service-accounts create greenhub-api-runtime --project=green-e4fe3 --display-name="greenhub API 런타임"
SA=greenhub-api-runtime@green-e4fe3.iam.gserviceaccount.com
gcloud projects add-iam-policy-binding green-e4fe3 --member="serviceAccount:$SA" --role=roles/datastore.user
gcloud projects add-iam-policy-binding green-e4fe3 --member="serviceAccount:$SA" --role=roles/firebaseauth.admin
gcloud storage buckets add-iam-policy-binding gs://<운영 FIREBASE_STORAGE_BUCKET> --member="serviceAccount:$SA" --role=roles/storage.objectAdmin
# createCustomToken은 키 파일 없이 자기 자신에게 signBlob을 요청한다.
gcloud iam service-accounts add-iam-policy-binding $SA --project=green-e4fe3 --member="serviceAccount:$SA" --role=roles/iam.serviceAccountTokenCreator
```

- 지금 Railway는 `FIREBASE_SERVICE_ACCOUNT_JSON`(키 파일)을 쓴다. Cloud Run은 이 키를 옮기지 않고 런타임 서비스 계정(ADC)으로 접속한다. 코드는 키가 없으면 ADC를 쓰므로 바꿀 것이 없다.
- 버킷 이름은 Railway 운영 변수 `FIREBASE_STORAGE_BUCKET` 값이다(비밀값 아님).

## R4. 배포 서비스 계정 — 승인 필요

```bash
gcloud iam service-accounts create greenhub-api-deployer --project=green-e4fe3 --display-name="greenhub API 배포(GitHub Actions)"
D=greenhub-api-deployer@green-e4fe3.iam.gserviceaccount.com
gcloud projects add-iam-policy-binding green-e4fe3 --member="serviceAccount:$D" --role=roles/run.developer
gcloud artifacts repositories add-iam-policy-binding greenhub --location=asia-northeast3 --project=green-e4fe3 --member="serviceAccount:$D" --role=roles/artifactregistry.writer
gcloud iam service-accounts add-iam-policy-binding greenhub-api-runtime@green-e4fe3.iam.gserviceaccount.com --project=green-e4fe3 --member="serviceAccount:$D" --role=roles/iam.serviceAccountUser
```

## R5. GitHub Actions 키 없는 인증(Workload Identity Federation) — 승인 필요

`main`에서 `production-deploy.yml`을 `production` Environment로 실행한 job만 배포 계정을 쓸 수 있게 한다.

```bash
gcloud iam workload-identity-pools create github --project=green-e4fe3 --location=global --display-name="GitHub Actions"
gcloud iam workload-identity-pools providers create-oidc greenhub-deploy --project=green-e4fe3 --location=global --workload-identity-pool=github \
  --issuer-uri="https://token.actions.githubusercontent.com" \
  --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.ref=assertion.ref,attribute.workflow_ref=assertion.workflow_ref,attribute.environment=assertion.environment" \
  --attribute-condition="assertion.repository=='booker-lab/greenhub' && assertion.ref=='refs/heads/main' && assertion.environment in ['production','Production'] && assertion.workflow_ref.startsWith('booker-lab/greenhub/.github/workflows/production-deploy.yml@refs/heads/main')"
gcloud iam service-accounts add-iam-policy-binding greenhub-api-deployer@green-e4fe3.iam.gserviceaccount.com --project=green-e4fe3 \
  --role=roles/iam.workloadIdentityUser \
  --member="principalSet://iam.googleapis.com/projects/988412563635/locations/global/workloadIdentityPools/github/attribute.repository/booker-lab/greenhub"
```

GitHub `production` Environment 변수(비밀값 아님)를 넣는다. GitHub 설정 변경이라 따로 승인받는다.

```bash
gh variable set GCP_WORKLOAD_IDENTITY_PROVIDER --env production --body "projects/988412563635/locations/global/workloadIdentityPools/github/providers/greenhub-deploy"
gh variable set GCP_DEPLOY_SERVICE_ACCOUNT --env production --body "greenhub-api-deployer@green-e4fe3.iam.gserviceaccount.com"
```

## R6. 비밀값·일반 값 옮기기 — 사용자가 직접, 승인 필요

옮길 이름과 옮기지 않는 이름(이유 포함)은 도구가 정본이다. API 코드가 새 환경 변수를 읽기 시작하면 도구의 분류 테스트가 실패해 분류를 추가하게 한다.

```bash
node scripts/deploy/cloud-run-env.mjs list
```

- **비밀값 10개 → Secret Manager**: `JWT_SECRET`, `JWT_REFRESH_SECRET`, `PORTONE_V2_SECRET`, `PORTONE_WEBHOOK_SECRET`, `KAKAO_ADMIN_KEY`, `ALIGO_API_KEY`, `ALIGO_SENDER_KEY`, `ALIGO_OUTBOUND_PROXY_URL`(Fixie, C8에서 정리), `GEMINI_API_KEY`, `OPS_TELEGRAM_BOT_TOKEN`
- **일반 값 → Cloud Run 환경 변수(R9의 `--env-vars-file`)**: 고정값 `NODE_ENV=production`, `GREENHUB_ENVIRONMENT_NAME`(프로젝트에 따라 production·staging), `GREENHUB_SCHEDULES_ENABLED=false`(전환 전까지)와 Railway에서 옮기는 `CORS_ORIGIN`, `FIREBASE_*`, `KAKAO_APP_ID`, `ALIGO_USER_ID`·`ALIGO_SENDER_PHONE`·`ALIGO_TEMPLATE_CODES_JSON`, `OPS_TELEGRAM_CHAT_ID`, `PORTONE_STORE_ID`, `TRUST_PROXY_HOPS`(R8 실측) 등
- **옮기지 않음**: `RAILWAY_*`, `PORT`, `FIREBASE_SERVICE_ACCOUNT_JSON`·`GOOGLE_APPLICATION_CREDENTIALS`(ADC로 대체), 로컬·단위 테스트·비운영 E2E 전용 값

**권장: Railway에서 바로 옮기기** — Railway 값을 먼저 최신으로 바꾼 뒤 실행한다. 원본 Railway 프로젝트 ID(Railway 프로젝트 설정 → General)를 `--railway-project-id`로 꼭 지정한다. Railway project token(운영 환경용)을 가려서 입력받아 토큰의 프로젝트가 그 ID와 같고 환경이 `production`인지 확인하고, 읽은 `FIREBASE_PROJECT_ID`가 대상 GCP 프로젝트(`green-e4fe3`)와 다르면 아무것도 쓰지 않고 멈춘다(2026-10-24 보완, 다른 프로젝트 토큰으로 운영 비밀값을 덮어쓰지 않게). API 서비스 변수(공유 변수 포함)를 읽어 비밀값은 Secret Manager 새 버전으로, 일반 값은 아래 YAML로 쓴다. 붙여 넣기가 없어 Railway와 같은 값이 들어가고, Railway가 직접 만든 값(화면에 나오지 않는 무작위 값)도 옮길 수 있다. `TRUST_PROXY_HOPS`는 앞단 구성이 달라 옮기지 않는다. 이름 목록을 보여 준 뒤 프로젝트 이름을 입력해야 쓴다.

```bash
node scripts/deploy/cloud-run-env.mjs from-railway --railway-project-id=<Railway 프로젝트 ID>
```

새 버전을 넣으면 그보다 번호가 낮은 켜진 버전만 끈다(삭제 아님, `gcloud secrets versions enable`로 되돌릴 수 있음). 두 실행이 겹쳐도 가장 새 버전은 끄지 않아 켜진 버전이 0개가 되지 않는다. 그래도 같은 비밀값을 두 터미널에서 동시에 바꾸지 않는다. 아래 `secrets`·`env`는 Railway에 없는 값을 따로 넣거나 하나만 고칠 때 쓴다.

**비밀값** — 사용자가 자기 터미널(PowerShell)에서 실행한다. 이름마다 값을 화면에 보이지 않게 입력받아 gcloud 표준 입력으로만 Secret Manager에 넣고, 런타임 서비스 계정에 그 비밀값 읽기 권한을 준다. 이미 값이 있으면 묻고(기본은 건너뜀), 비우고 Enter면 건너뛴다. 값은 파일·명령 인자·로그에 남지 않는다.

```bash
node scripts/deploy/cloud-run-env.mjs secrets
```

일부만 넣을 때는 `--only=JWT_SECRET,JWT_REFRESH_SECRET`, 시험 프로젝트는 `--project=greenhub-round-direct-e2e`.

**일반 값** — 같은 방식으로 입력받아 저장소 밖 `%USERPROFILE%\.greenhub\cloud-run-green-e4fe3.env.yaml`에 쓴다(비밀값은 넣지 않는다).

```bash
node scripts/deploy/cloud-run-env.mjs env
```

- 확인(Claude, 값 없이 이름만): `gcloud secrets list --project=green-e4fe3 --format="value(name)"`, 각 비밀값의 런타임 계정 읽기 권한

## R7. 고정 송신 IP(Cloud NAT) — 승인 필요

ALIGO는 허용 IP에서 온 호출만 받는다. Cloud Run의 모든 송신을 VPC로 보내 NAT 고정 IP로 나가게 한다.

```bash
gcloud compute addresses create greenhub-api-egress --region=asia-northeast3 --project=green-e4fe3
gcloud compute routers create greenhub-api-router --network=default --region=asia-northeast3 --project=green-e4fe3
gcloud compute routers nats create greenhub-api-nat --router=greenhub-api-router --region=asia-northeast3 --project=green-e4fe3 \
  --nat-custom-subnet-ip-ranges=default --nat-external-ip-pool=greenhub-api-egress
gcloud compute addresses describe greenhub-api-egress --region=asia-northeast3 --project=green-e4fe3 --format="value(address)"
```

- 사용자: ALIGO 콘솔 허용 IP에 위 주소를 **추가**한다(Fixie IP는 그대로 둔다).

## R8. 시험 서비스(계획서 C3) — 승인 필요

`greenhub-round-direct-e2e` 프로젝트에 R1~R7과 같은 구성을 만들고(프로젝트·서비스 이름만 바꿈) `greenhub-api-staging`을 띄운다. 이 단계에서 정한다.

- **프록시 홉 수 실측**: 2026-10-18 Railway 실측과 같은 기준(접속자마다 다른 요청 한도 버킷, 클라이언트가 보낸 `X-Forwarded-For` 무시). **부하분산기 경유와 run.app 직접은 홉 수가 다를 수 있다.** 운영은 부하분산기 경유 값을 쓴다.
- 회차 E2E 1회(회차 68 + 세션 12), 원격 E2E 예산 규칙(`development-authority.md` §4.1)을 따른다.
- **배포 방법**: 시험 서비스는 수동으로 배포한다. 시험용 배포 workflow나 Workload Identity Federation은 두지 않는다(배포가 드물고, 운영 공급자 R5는 `production-deploy.yml`·`production` Environment 전용이다). 이미지는 운영 저장소에 이미 올라간 것을 digest로 그대로 쓴다. 이를 위해 시험 프로젝트 Cloud Run 서비스 에이전트(`service-1066622638505@serverless-robot-prod.iam.gserviceaccount.com`)에 운영 저장소 `greenhub` 읽기(`artifactregistry.reader`)만 준다(2026-10-24 사용자 승인). 시험이 끝나면 지울 수 있다.
- **실행 기록(2026-10-23, 이 절차서가 `main`에 오르기 전 다른 세션 안내로 만든 것)**: 시험 프로젝트에 다음이 이미 있다.
  - 켠 API: `run`·`artifactregistry`·`secretmanager`·`compute`·`iamcredentials`·`sts`
  - 저장소 `greenhub`(`asia-northeast3`)
  - 런타임 서비스 계정 `greenhub-api-runtime`(역할 없음)
  - 배포 서비스 계정 `greenhub-api-deployer`: 프로젝트 역할 `run.admin`·`artifactregistry.writer`·`secretmanager.viewer`, 런타임 계정에 대한 `serviceAccountUser`
  - Workload Identity 풀 `github`과 공급자 `greenhub`: 조건은 `main`의 `cloud-run-deploy.yml`인데, 이 workflow는 저장소에 없다.
  - 위 배포 방법에 따라 공급자 `greenhub`와 배포 서비스 계정은 쓰지 않으므로 지운다(아래 정리 명령). 빈 풀 `github`은 남겨 둔다(아무 권한도 주지 않는다). **2026-10-23 정리 완료**(공급자·배포 계정 없음을 읽기로 확인).

```bash
P=greenhub-round-direct-e2e
D=greenhub-api-deployer@$P.iam.gserviceaccount.com
gcloud iam workload-identity-pools providers delete greenhub --location=global --workload-identity-pool=github --project=$P --quiet
for R in roles/run.admin roles/artifactregistry.writer roles/secretmanager.viewer; do
  gcloud projects remove-iam-policy-binding $P --member="serviceAccount:$D" --role=$R --condition=None --quiet >/dev/null && echo "removed $R"
done
gcloud iam service-accounts remove-iam-policy-binding greenhub-api-runtime@$P.iam.gserviceaccount.com --project=$P \
  --member="serviceAccount:$D" --role=roles/iam.serviceAccountUser --quiet >/dev/null && echo "removed serviceAccountUser"
gcloud iam service-accounts delete $D --project=$P --quiet
```

- **2026-10-24 실행 기록**
  - 런타임 계정 `greenhub-api-runtime` 권한: `datastore.user`·`firebaseauth.admin`(프로젝트), 버킷 `greenhub-round-direct-e2e.firebasestorage.app` `storage.objectAdmin`, 자기 자신 `serviceAccountTokenCreator`
  - 비밀값: `JWT_SECRET`·`JWT_REFRESH_SECRET`만 시험 전용 무작위 값으로 만들었다(운영 값과 무관, 화면 비표시). API는 `JWT_SECRET`이 없으면 기동하지 않는다.
  - 서비스 `greenhub-api-staging`(`https://greenhub-api-staging-1066622638505.asia-northeast3.run.app`): 운영 이미지 `756348854d…`(digest `sha256:5a3a26cd…`), 최소 0대·최대 1대, `GREENHUB_ENVIRONMENT_NAME=staging`, `GREENHUB_SCHEDULES_ENABLED=false`, 시작 검사 `/health` 통과(키 파일 없이 ADC로 Firestore 읽기 확인)
- **홉 수 실측(run.app 직접, `/health`의 `X-RateLimit-Remaining`)**
  - `TRUST_PROXY_HOPS=1`: 새 연결 5번 99→95, 매번 다른 위조 `X-Forwarded-For` 5번 94→90, 위조 2개 이어 붙임 89→87. 접속자 하나가 한 버킷이고 위조로 바뀌지 않는다.
  - `TRUST_PROXY_HOPS=2`(반례): 위조 값을 바꿀 때마다 99로 새 버킷 → 위조로 요청 한도를 피할 수 있다.
  - 결론: **run.app 직접 접속은 1홉.** 부하분산기 경유 값은 R10에서 같은 방법으로 다시 잰다. 시험 서비스는 1로 되돌려 두었다.
- **남은 것**: 회차 E2E 1회. 시험 서비스에 회차 E2E용 설정(`ROUND_DIRECT_E2E_*`·공유 secret·CORS)과 세 앱 Preview의 API 주소를 바꿔야 해서, 원격 E2E 예산과 함께 따로 정한다.

## R9. 운영 서비스 만들기(트래픽 없음, 계획서 C5) — 승인 필요

첫 이미지는 Cloud Build로 만든다(로컬 Docker 불필요). 깨끗한 checkout에서 실행한다.

```bash
SHA=<배포할 40자리 SHA>
git -C <깨끗한 checkout> checkout $SHA
gcloud builds submit <깨끗한 checkout> --project=green-e4fe3 --region=asia-northeast3 --tag=asia-northeast3-docker.pkg.dev/green-e4fe3/greenhub/api:$SHA
```

```bash
gcloud run deploy greenhub-api --project=green-e4fe3 --region=asia-northeast3 \
  --image=asia-northeast3-docker.pkg.dev/green-e4fe3/greenhub/api:$SHA \
  --service-account=greenhub-api-runtime@green-e4fe3.iam.gserviceaccount.com \
  --allow-unauthenticated --ingress=all \
  --min-instances=1 --max-instances=1 --no-cpu-throttling --cpu=1 --memory=1Gi --concurrency=80 --timeout=60 \
  --network=default --subnet=default --vpc-egress=all-traffic \
  --startup-probe=httpGet.path=/health,periodSeconds=5,timeoutSeconds=5,failureThreshold=12 \
  --env-vars-file=<R6 env로 만든 YAML> \
  --set-secrets=JWT_SECRET=JWT_SECRET:latest,<R6에서 넣은 비밀값 이름=이름:latest ...>
```

```bash
# --env-vars-file과 --update-env-vars는 한 명령에 함께 쓸 수 없어, 커밋 SHA는 만든 뒤 따로 넣는다.
gcloud run services update greenhub-api --project=green-e4fe3 --region=asia-northeast3 --update-env-vars=GREENHUB_COMMIT_SHA=$SHA
```

- **정기 작업은 끈 채로**(`GREENHUB_SCHEDULES_ENABLED=false`) 둔다. 두 서버가 함께 매분 작업을 돌리지 않게 한다.
- 시작 검사(`/health`, Firestore 한 건 읽기)를 통과해야 리비전이 Ready가 된다. 이후 배포 도구(`production-deploy.mjs cloudrun`)도 이 검사를 통과한 리비전에만 트래픽을 옮긴다.
- 확인: `curl https://greenhub-api-988412563635.asia-northeast3.run.app/health` 200·commit 일치, CORS preflight, 고정 IP에서 ALIGO 읽기 전용 조회 `code=0`(발송 없음).
- 이후 배포는 GitHub Actions `Production deploy`를 `api_platform=cloudrun`, `scope=api`로 실행한다.
- 전환 전에는 Railway 운영 배포(`api_platform=railway`)가 끝날 때마다 같은 workflow가 이 서비스에도 같은 SHA를 예비로 배포한다(R5의 GitHub 변수가 있을 때만, 실패해도 운영 배포는 계속. 2026-10-23 사용자 결정, [`railway-outage-failover.md`](railway-outage-failover.md)).

## R10. 고정 주소 `api.greenlove.co.kr`(부하분산기) — 승인 필요

```bash
P="--project=green-e4fe3"
gcloud compute network-endpoint-groups create greenhub-api-neg --region=asia-northeast3 --network-endpoint-type=serverless --cloud-run-service=greenhub-api $P
gcloud compute backend-services create greenhub-api-backend --global --load-balancing-scheme=EXTERNAL_MANAGED $P
gcloud compute backend-services add-backend greenhub-api-backend --global --network-endpoint-group=greenhub-api-neg --network-endpoint-group-region=asia-northeast3 $P
gcloud compute url-maps create greenhub-api-urlmap --default-service=greenhub-api-backend --global $P
gcloud compute ssl-certificates create greenhub-api-cert --domains=api.greenlove.co.kr --global $P
gcloud compute target-https-proxies create greenhub-api-https --url-map=greenhub-api-urlmap --ssl-certificates=greenhub-api-cert --global $P
gcloud compute addresses create greenhub-api-ip --global $P
gcloud compute forwarding-rules create greenhub-api-https-rule --global --load-balancing-scheme=EXTERNAL_MANAGED --target-https-proxy=greenhub-api-https --address=greenhub-api-ip --ports=443 $P
gcloud compute addresses describe greenhub-api-ip --global $P --format="value(address)"
```

- 사용자: 가비아 DNS에 `A api → <위 주소>`를 추가한다. 관리형 인증서는 DNS가 퍼진 뒤 ACTIVE가 된다(보통 15~60분, `gcloud compute ssl-certificates describe greenhub-api-cert --global $P`).
- 확인: `curl https://api.greenlove.co.kr/health` 200·commit 일치.
- **홉 수 재확인**: 부하분산기 경유로 R8과 같은 실측을 하고 `TRUST_PROXY_HOPS`를 맞춘다.
- 전환 전에는 `api.greenlove.co.kr`이 정기 작업이 꺼진 Cloud Run을 가리키며, 아무 앱도 아직 이 주소를 쓰지 않는다.

## R11. 전환(계획서 C7) — 승인 필요, 계획서 C7 순서를 따른다

계획서 C7의 주소를 `api.greenlove.co.kr`로 읽는다. 추가로 다음을 같은 날 한다.

0. **전환 전 확인 — 앱 서버의 IPv6 접속**: Railway 운영 주소는 AAAA가 없어 Vercel 앱 서버가 IPv4로만 붙었지만(2026-12-06 확인), `run.app`은 AAAA가 있고 부하분산기도 IPv6를 받을 수 있다. 앱 서버(Vercel 함수)가 IPv6로 붙으면 요청 한도가 IPv6를 /64로 묶어 세므로(#901), 서버가 중계하는 `POST /auth/kakao-login`(접속 IP 버킷 1분 120회)이 여러 손님에게 한 버킷으로 묶일 수 있다. 전환 전에 `api.greenlove.co.kr`의 AAAA 여부와, Preview 앱 서버에서 그 주소로 붙을 때 API가 보는 접속 IP 종류를 확인한다. IPv6면 중계 경로의 IP 집계를 다시 정한 뒤 전환한다(BACKLOG `NIGHT-AUDIT-20261128-FOLLOWUPS` #901 후속).
1. 세 앱 운영 `NEXT_PUBLIC_API_URL`, PortOne 웹훅 주소, `uptime.yml`, `scripts/release/post-deploy-smoke.mjs`의 `PRODUCTION_TARGETS.api`를 `https://api.greenlove.co.kr`로 바꾼다.
   - **주의**: 같은 SHA로 Vercel 운영을 다시 배포하면 빌드 생략 규칙(`scripts/vercel/ignore-build.mjs`)이 "바뀐 것 없음"으로 보고 CANCELED한다. 그러면 바꾼 `NEXT_PUBLIC_API_URL`이 반영되지 않는다. 빌드를 실제로 일으키는 방법은 2026-10-29 Preview 리허설(`railway-outage-failover.md` "P5 리허설 결과")로 확인했다.
     - Vercel 화면: 배포 `…` → Redeploy → "Use project's Ignore Build Step" 체크 해제(기본은 켜짐, 켠 채로는 CANCELED). 이메일 코드 재인증을 요구할 수 있다.
     - API: `POST /v13/deployments?forceNew=1&skipIgnoreBuildStep=1`. 기존 배포를 다시 배포할 때는 본문 `{"deploymentId","name","meta":{"action":"redeploy"}}`, 지정 SHA로 새로 만들 때는 `gitSource`와 같은 쿼리. 빌드 로그에 "Ignore Build Step was explicitly skipped for this deployment."가 찍힌다.
     - 배포 도구: `production-deploy.mjs vercel --require-build=true`는 `gitSource` 생성 요청에 이 쿼리를 붙여 생략 규칙을 건너뛰고, 그래도 생략되면 실패로 멈춘다. `Production deploy` workflow에서는 `rebuild` 입력을 켠다. 운영에서는 아직 이 도구 경로로 실행해 보지 않았으니 결과가 READY이고 빌드 로그에 위 문구가 있는지 확인한다.
2. `production-deploy.yml`의 `api_platform` 기본값을 `cloudrun`으로, `CLOUD_RUN_API_BASE`를 `https://api.greenlove.co.kr`로 바꾼다.
3. **run.app 직접 접속을 막는다**: `gcloud run services update greenhub-api --ingress=internal-and-cloud-load-balancing --project=green-e4fe3 --region=asia-northeast3`. 열어 두면 run.app으로 들어온 요청이 `X-Forwarded-For`를 꾸며 요청 한도를 피할 수 있다(홉 수를 부하분산기 기준으로 맞췄기 때문).

**되돌리기**: 계획서 C7의 되돌리기와 같다. ingress를 `all`로 되돌리면 run.app 주소도 다시 쓸 수 있다.

## R12. 정기 작업 예약 호출(Cloud Scheduler) — 승인 필요

Cloud Run은 서버 안 정기 작업(`@Cron`)을 쓰지 않는다. Cloud Scheduler가 정해진 서비스 계정의 OIDC token으로 `POST /internal/scheduled-jobs/<작업>`을 부른다. API는 token의 서명·수신자(`GREENHUB_SCHEDULER_AUDIENCE`)·호출 계정(`GREENHUB_SCHEDULER_INVOKER_EMAIL`)을 확인하고, 작업이 끝난 뒤 204로 답한다. 실패하면 2xx가 아니므로 Cloud Scheduler 기록에 실패로 남는다.

작업 목록. 시각은 서버 안 `@Cron`과 같아야 한다(코드: `apps/api/src/scheduled-jobs/scheduled-jobs.service.ts`). 아래 표·만들기·다시 켜기 목록과 다른 문서의 작업 개수는 `scheduled-jobs.spec.ts`가 코드와 대조한다.

| 작업 이름 | 예약(Asia/Seoul) | 원래 `@Cron` |
|---|---|---|
| `payments-cleanup-pending-orders` | `* * * * *` | `PaymentsService.cleanupPendingOrders` |
| `payments-reconcile-pending-charges` | `* * * * *` | `OrderChargePaymentService.reconcilePendingCharges` |
| `payments-reconcile-cancelled-orders` | `*/10 * * * *` | `PaymentsService.reconcileCancelledOrderPayments` |
| `group-buy-deadlines` | `* * * * *` | `NotificationsService.processGroupBuyDeadlines` |
| `group-buy-deadline-soon` | `*/10 * * * *` | `NotificationsService.notifyDeadlineSoon` |
| `retention-purge` | `0 3 * * *` | `RetentionService.runScheduledPurge` |
| `partner-inquiry-purge` | `20 3 * * *` | `EngagementService.runScheduledPartnerInquiryPurge` |
| `settlements-confirm-due` | `0 4 * * *` | `SettlementsService.confirmDueSettlements` |
| `ops-daily-digest` | `30 8 * * *` | `OpsDigestService.sendDailyDigest` |
| `ops-watch` | `*/10 * * * *` | `OpsWatchService.run` |
| `market-prices-ingest` | `10 21 * * *` | `MarketPricesService.runScheduledIngest` |

1. **미리 만들어 멈춰 둔다**(전환 전 아무 때나). 이때 Cloud Run에는 두 변수를 넣지 않으므로 호출해도 404다.

```bash
P="--project=green-e4fe3"
BASE=https://greenhub-api-988412563635.asia-northeast3.run.app
SA=greenhub-scheduler@green-e4fe3.iam.gserviceaccount.com
gcloud services enable cloudscheduler.googleapis.com $P
gcloud iam service-accounts create greenhub-scheduler --display-name="Greenhub 정기 작업 호출" $P
job() {
  gcloud scheduler jobs create http "greenhub-$1" --location=asia-northeast3 $P \
    --schedule="$2" --time-zone=Asia/Seoul --http-method=POST \
    --uri="$BASE/internal/scheduled-jobs/$1" \
    --oidc-service-account-email=$SA --oidc-token-audience=$BASE --attempt-deadline=60s
  gcloud scheduler jobs pause "greenhub-$1" --location=asia-northeast3 $P
}
job payments-cleanup-pending-orders '* * * * *'
job payments-reconcile-pending-charges '* * * * *'
job payments-reconcile-cancelled-orders '*/10 * * * *'
job group-buy-deadlines '* * * * *'
job group-buy-deadline-soon '*/10 * * * *'
job retention-purge '0 3 * * *'
job partner-inquiry-purge '20 3 * * *'
job settlements-confirm-due '0 4 * * *'
job ops-daily-digest '30 8 * * *'
job ops-watch '*/10 * * * *'
job market-prices-ingest '10 21 * * *'
```

- 서비스는 `--allow-unauthenticated`라 Cloud Run IAM 호출 권한은 따로 주지 않는다. 호출자 확인은 API가 한다.
- 수신자는 작업마다 달리하지 않고 run.app 기본 주소 하나로 둔다. 서비스 주소가 바뀌면 `--oidc-token-audience`와 `GREENHUB_SCHEDULER_AUDIENCE`를 함께 바꾼다.
- Cloud Run 요청 시간 한도는 60초(R9 `--timeout=60`)다. 하루 1회 파기·확정 작업이 60초를 넘기면 응답 전에 끊기므로, 첫 실행 뒤 Cloud Scheduler 기록과 Cloud Run 로그에서 소요 시간을 확인한다.

2. **전환 때(계획서 C7 3단계)** Railway 정기 작업을 끈 뒤에 연다.

```bash
gcloud run services update greenhub-api $P --region=asia-northeast3 \
  --update-env-vars=GREENHUB_SCHEDULER_INVOKER_EMAIL=$SA,GREENHUB_SCHEDULER_AUDIENCE=$BASE
for j in payments-cleanup-pending-orders payments-reconcile-pending-charges payments-reconcile-cancelled-orders group-buy-deadlines group-buy-deadline-soon retention-purge partner-inquiry-purge settlements-confirm-due ops-daily-digest ops-watch market-prices-ingest; do
  gcloud scheduler jobs resume "greenhub-$j" --location=asia-northeast3 $P
done
```

- 서버 안 정기 작업이 켜진 채(`GREENHUB_SCHEDULES_ENABLED`가 `false`가 아님) 두 변수를 넣으면 API가 기동하지 않는다. 같은 작업이 두 번 돌지 않게 하는 장치다.
- 확인: 매분 작업이 204로 끝나는지 `gcloud scheduler jobs describe greenhub-payments-cleanup-pending-orders --location=asia-northeast3 $P`의 `status`와 Cloud Run 요청 로그로 본다. 다음 날 03:00·04:00·08:30 작업 뒤 `jobLeases`와 아침 요약 도착을 본다.
- **R11 3단계와의 관계(확인 필요)**: ingress를 `internal-and-cloud-load-balancing`으로 바꾼 뒤에도 같은 프로젝트의 Cloud Scheduler 호출이 run.app에 닿는지 R11 전에 확인한다. 막히면 예약 주소를 `https://api.greenlove.co.kr`로 바꾸고 수신자도 맞춘다.

**되돌리기**: 작업을 모두 `pause`하고 Railway 정기 작업을 켠다(계획서 C7 되돌리기). Cloud Run 두 변수는 지워도 되고 남겨도 된다(멈춘 작업은 호출하지 않는다).

## 배포 중 겹침

- Cloud Run 배포는 새 리비전이 시작 검사를 통과한 뒤 트래픽을 옮긴다. 그사이 잠깐 이전·새 리비전이 함께 떠 있을 수 있고, 정기 작업이 켜진 뒤라면 두 리비전에서 같은 작업이 겹칠 수 있다(Railway 배포 겹침과 같은 성격). 하루 1회 작업은 job lease가 막고, lease 없는 매분 작업(결제 대기 정리 등)은 계획서 "여러 대 자동 확장" 항목의 확인 대상이다.
