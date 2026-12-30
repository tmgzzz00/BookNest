# 내 서재

Calibre-Web 전자책과 Komga 만화를 읽는 Android 앱입니다.

[최신 설치 파일](https://github.com/tmgzzz00/BookNest/releases/latest)

# 내 서재 0.1.22

- 앱 이름과 화면 안내를 ‘내 서재’로 통일했습니다.
- 버전 표기와 설치 파일 이름에서 배포 구분 접미사를 제거했습니다.
- GitHub 새 버전 확인, 사용자 승인 설치, 전체 화면 진행 표시 및 만화 다음 권 이동 기능을 유지합니다.

## 설치
BookNest-0.1.22.apk를 기존 앱에 덮어 설치하세요. 패키지와 서명은 유지됩니다.
0.1.20 이상에서는 앱 상단 ‘앱 업데이트’에서 새 버전을 확인할 수 있습니다.
0.1.19 이하에는 업데이트 기능이 없으므로 이번 버전을 직접 설치해야 합니다.

## 검증
APK 빌드와 lint, 앱 이름·버전·서명·배포 파일 일치 검증을 수행했습니다.
이름과 문구를 수정한 버전이며, Android 실기기 설치는 아직 실행 검증하지 않았습니다.

## 업데이트
앱에서 새 버전을 확인한 뒤 다운로드·검증하고 Android 설치 승인 화면을 엽니다. 설치는 사용자가 승인합니다.
자동 확인은 앱 업데이트 메뉴에서 켜고 끌 수 있습니다. 독서 중에는 자동 안내를 미룹니다.
업데이트 정보: https://github.com/tmgzzz00/BookNest/releases/latest/download/update.json

## 배포와 빌드
서명 키는 로컬에 보관합니다. 로컬에서 빌드·서명한 release-input.zip을 저장소 루트에서 교체하면 GitHub Actions가 검증·소스 등록·Release 게시를 수행합니다. 자동 빌드는 아직 구성하지 않았습니다.
공개한 버전은 덮어쓰지 않고 새 버전 번호로 배포하세요.
JDK 17, Android SDK 35, Gradle 8.11.1. android 폴더에서 gradlew.bat -PpublicBuild=true assembleRelease lintRelease.
같은 서명 업데이트에는 기존 키가 필요합니다. 키와 비밀번호를 저장소에 올리지 마세요.

GPL-3.0-or-later. LICENSE와 THIRD-PARTY-NOTICES.txt를 확인하세요.
