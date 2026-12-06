• logfmt 형식(ts=2026-12-06T10:00:00Z level=info msg="user \"kim\" logged in" latency=42)의 로그 한 줄을 파싱하는 parseLogLine의 버그를 수정하세요.
• 따옴표 및 이스케이프 처리: 큰따옴표("...") 안의 공백, =, 이스케이프된 따옴표(\"), 백슬래시(\\)를 정확히 파싱해야 합니다.
• 안전한 에러 처리: 닫히지 않은 따옴표, 빈 키(=value), 잘못된 형식의 줄이 들어와도 예외로 크래시하지 않고 { ok: false, error: string } 형태의 결과 객체를 반환하세요.
• 필수 필드 검증: ts(유효한 ISO 날짜)와 level(debug | info | warn | error)이 없거나 유효하지 않으면 실패로 처리합니다.
• 보안: **proto**=polluted 같은 키가 들어와도 프로토타입 오염이 발생하지 않아야 합니다.
