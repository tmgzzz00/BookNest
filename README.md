# BookNest

Calibre-Web 전자책과 Komga 만화를 읽는 Android 앱입니다.

[최신 설치 파일](https://github.com/tmgzzz00/BookNest/releases/latest)

# BookNest 0.1.21

- GitHub 새 버전 확인과 사용자 승인 설치를 지원합니다.
- 앱 실행 시 새 버전을 자동 확인하고, 상단 ‘앱 업데이트’에서 수동으로 확인할 수 있습니다.
- 파일 크기·SHA256·패키지·버전·서명을 검증한 뒤 Android 설치 승인 화면을 엽니다.
- 전체 화면 진행 표시와 표시 켜기·끄기 옵션, 만화 다음 권 이동 기능을 유지합니다.

## 설치
BookNest-0.1.21-public.apk를 기존 앱에 덮어 설치하세요. 패키지: org.booknest.reader.community.
0.1.19 이하에는 업데이트 기능이 없으므로 이번 버전은 직접 설치해야 합니다.
첫 업데이트 시 ‘이 출처 허용’ 설정이 필요할 수 있습니다. 허용 후 앱으로 돌아와 설치 버튼을 다시 누르세요.

## 검증
단위 검사 37개, 업데이트 UI·책·만화 브라우저 회귀, APK 빌드/lint 통과. lint 0 errors / 11 warnings.
브라우저는 모의 서버 환경입니다. Android 실기기 설치 승인 흐름은 아직 실행 검증하지 않았습니다.

## 배포
이 저장소에는 공용 APK, 소스, NAS 확장과 업데이트 정보만 게시합니다.
서명 키는 로컬에 보관합니다. 로컬에서 버전과 versionCode를 올리고 서명한 release-input.zip을 저장소 루트에서 교체하면 GitHub Actions가 검증·소스 등록·Release 게시를 수행합니다.
공개한 버전은 덮어쓰지 않습니다. 새 버전 번호로 배포하세요.
앱 업데이트 정보: https://github.com/tmgzzz00/BookNest/releases/latest/download/update.json
자동 빌드는 아직 구성하지 않았습니다. 현재 자동화는 로컬에서 빌드·서명한 파일의 검증과 배포입니다.

## 빌드
JDK 17, Android SDK 35, Gradle 8.11.1. android 폴더에서 gradlew.bat -PpublicBuild=true assembleRelease lintRelease.
같은 서명 업데이트에는 기존 키가 필요합니다. 키와 비밀번호는 저장소에 올리지 마세요.

GPL-3.0-or-later. LICENSE와 THIRD-PARTY-NOTICES.txt를 확인하세요.
