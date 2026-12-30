# 버전 규칙

사용자 결정: 정식 최초 버전 1.0. 이후 1.1 → 1.2 → 1.3 순서로 업데이트한다.
GitHub 이름은 BookNest, Android 설치·홈 화면 이름은 내 서재로 유지한다.

GitHub 태그: v1.0, v1.1, v1.2.
설치 파일: BookNest-1.0.apk, BookNest-1.1.apk.
업데이트 호환을 위한 APK versionName과 update.json packages 버전은 1.0.0, 1.1.0, 1.2.0을 사용한다.
업데이트 정보의 displayVersion은 1.0, 1.1, 1.2를 사용한다.
versionCode는 1.0에서 25이고 매번 증가시킨다. 다음 1.1은 versionName 1.1.0, versionCode 26 이상이다.

패키지 org.booknest.reader.community와 기존 서명 키를 유지한다.
배포는 하나의 앱만 포함한다. 이전 별도 설치본·서버 기본값·서명 키·비밀번호는 GitHub에 올리지 않는다.
이미 공개한 버전은 새 버전으로 교체하며, 과거 Git 이력은 재작성하지 않는다.
