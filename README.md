# BookNest

휴대폰 설치 이름은 **내 서재**입니다. Calibre-Web 전자책과 Komga 만화를 읽는 Android 앱입니다.

[최신 설치 파일](https://github.com/tmgzzz00/BookNest/releases/latest)

# BookNest 1.0

- 정식 버전 1.0을 시작합니다. 이후 1.1 → 1.2 → 1.3 순서로 업데이트합니다.
- 설치 화면과 홈 화면의 앱 이름은 ‘내 서재’입니다.
- GitHub 새 버전 확인과 사용자 승인 설치를 지원합니다.
- 책·PDF·만화 전체 화면 진행 표시와 표시 켜기·끄기 옵션, 만화 다음 권 이동 기능을 포함합니다.

## 설치
BookNest-1.0.apk를 기존 앱에 덮어 설치하세요. 패키지와 서명은 유지됩니다.
0.1.20 이상에서는 앱 상단 ‘앱 업데이트’에서 확인할 수 있습니다. 이전 버전은 이 파일을 직접 설치하세요.
업데이트 호환용 APK 내부 버전은 1.0.0입니다. 앱의 업데이트 안내에는 1.0으로 표시합니다.

## 검증
APK 빌드/lint, 앱·실행 화면 이름, 버전·서명 및 배포 파일 일치를 검증했습니다.
Android 실기기 설치는 아직 실행 검증하지 않았습니다.

## 버전 규칙
정식 최초 버전은 1.0입니다. 이후 1.1, 1.2, 1.3 순서로 올립니다.
GitHub 릴리스·파일명·앱 업데이트 안내에는 이 번호를 사용합니다.
기존 업데이트 기능과 호환하기 위해 APK 내부 버전은 1.0.0, 1.1.0, 1.2.0처럼 대응하며 versionCode는 매번 증가시킵니다.
자세한 기록은 VERSIONING.md를 참고하세요.

## 업데이트와 배포
앱에서 다운로드 파일을 검증한 뒤 Android 설치 승인 화면을 엽니다. 설치는 사용자가 승인합니다.
서명 키는 로컬에 보관합니다. 로컬에서 빌드·서명한 release-input.zip을 저장소 루트에서 교체하면 GitHub Actions가 검증·소스 등록·Release 게시를 수행합니다. 자동 빌드는 아직 구성하지 않았습니다.
이미 공개한 버전은 덮어쓰지 않습니다.
JDK 17, Android SDK 35, Gradle 8.11.1. android 폴더에서 gradlew.bat -PpublicBuild=true assembleRelease lintRelease.
서명 키와 비밀번호를 저장소에 올리지 마세요.

GPL-3.0-or-later. LICENSE와 THIRD-PARTY-NOTICES.txt를 확인하세요.
