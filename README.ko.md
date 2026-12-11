# Support CRM

[English](README.md)

고객은 텔레그램 봇으로 문의하고, 매니저는 실시간 웹 패널에서 답변하는 고객 지원 시스템입니다.

![CI](https://github.com/Genius2029/support-crm/actions/workflows/ci.yml/badge.svg)

![매니저 패널](docs/panel.png)

## 주요 기능

- 고객은 별도의 앱 설치나 가입 없이 텔레그램 봇으로 문의
- 대화 하나가 티켓 하나. 열린 티켓이 있으면 같은 티켓에 이어지고, 닫은 뒤에 온 메시지는 새 티켓으로 생성
- 매니저는 웹 패널에서 티켓 목록(열림/닫힘 필터)과 대화 내용을 확인하고, 답변하고, 티켓을 종료
- 패널에서 보낸 답변은 텔레그램으로 고객에게 전달
- 새 메시지와 티켓 변경이 새로고침 없이 즉시 패널에 반영(WebSocket)
- 처음 답변한 매니저가 담당자로 기록
- 매니저 계정은 관리자가 생성하며, 공개 회원가입은 막혀 있음

## 구조

```mermaid
flowchart LR
    Client["고객(텔레그램)"] <--> Bot["텔레그램 봇(aiogram)"]
    Bot --> App["FastAPI 앱"]
    App --> DB[("PostgreSQL")]
    Panel["매니저 패널(HTML/JS)"] <-->|"REST + WebSocket"| App
```

## 설계 결정

- **답변은 텔레그램 전송이 먼저, DB 저장이 나중.** 텔레그램이 메시지를 거부하면(예: 고객이 봇을 차단) API가 오류를 반환하고 DB에는 아무것도 기록되지 않습니다. 고객이 받지 못한 답변이 패널에 "보냄"으로 표시되는 일이 없습니다. (테스트로 검증)
- **WebSocket은 신호만 전달.** "티켓 5가 변경됨"만 알리고, 패널은 인증된 REST 엔드포인트로 실제 데이터를 다시 불러옵니다. 권한 검사가 한곳에 모이고, 연결이 끊겼다 복구돼도 DB의 현재 상태를 다시 읽기 때문에 메시지가 유실되지 않습니다.
- **토큰을 URL에 넣지 않는 WebSocket 인증.** 연결 후 첫 메시지로 토큰을 보내며 10초 안에 도착해야 합니다. URL은 로그에 남지만 메시지는 남지 않습니다. 소켓이 연결되어 있는 동안 DB 연결을 붙잡고 있지도 않습니다.
- **고객 메시지는 신뢰하지 않는 입력으로 취급.** 봇에는 누구나 글을 쓸 수 있으므로 이름과 본문은 `innerHTML`이 아닌 `textContent`로 출력합니다. HTML이나 JavaScript가 들어 있는 메시지가 매니저의 브라우저에서 실행되지 않습니다.
- **티켓은 삭제하지 않고 종료만 합니다.** 이력이 그대로 남습니다.
- **빠른 Docker 재빌드.** 소스 코드를 복사하기 전에 의존성을 먼저 설치하므로, 코드를 수정하면 마지막 레이어만 다시 빌드됩니다(몇 분이 아닌 몇 초). `.env`는 이미지에 포함하지 않고 실행할 때 전달합니다.
- **격리된 테스트.** 매 테스트 전에 초기화되는 별도의 PostgreSQL DB를 사용하며, DB 이름이 `_test`로 끝나지 않으면 실행을 거부합니다. 텔레그램 API는 모킹하므로 테스트가 빠르고 실제 사람에게 메시지를 보내지 않습니다.
- **푸시마다 CI 실행.** GitHub Actions가 실제 PostgreSQL 컨테이너로 테스트를 돌리고, 통과한 경우에만 Docker 이미지를 빌드합니다.

## 기술 스택

FastAPI(비동기), SQLModel / SQLAlchemy, PostgreSQL, aiogram 3, WebSocket, JWT + bcrypt, 순수 HTML/CSS/JS, Docker Compose, pytest, GitHub Actions

## 실행 방법

```bash
cp .env.example .env          # 값을 채워 넣습니다
docker compose up --build -d
docker compose exec app python -m app.create_manager you@example.com "Your Name"
```

http://localhost:8000/login 에 접속합니다. (`create_manager`는 비밀번호를 두 번 묻습니다. 입력 중에는 화면에 아무것도 표시되지 않는 것이 정상입니다.)

## 테스트

```bash
pip install -r requirements-dev.txt
pytest
```

별도의 `support_test` 데이터베이스가 필요합니다(`.env.example`의 `TEST_DATABASE_URL` 참고).
