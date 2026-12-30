# BookNest

Calibre-Web 전자책과 Komga 만화를 읽는 Android 앱입니다.

[최신 설치 파일](https://github.com/tmgzzz00/BookNest/releases/latest)

# BookNest 0.1.20

- GitHub 새 버전 자동 확인과 수동 ‘앱 업데이트’ 메뉴를 추가했습니다.
- 다운로드 후 파일 크기·SHA256·패키지·버전·기존 APK 서명을 확인한 뒤 Android 설치 승인 화면을 엽니다.
- 첫 업데이트에는 ‘이 출처 허용’ 설정이 필요할 수 있습니다. 허용 후 앱으로 돌아와 설치 버튼을 다시 누르세요.
- 자동 확인은 켜고 끌 수 있으며, 6시간 이내 중복 확인을 줄입니다. 독서 중에는 자동 안내를 미룹니다.
- 책·PDF·만화 전체 화면 진행 표시와 다음 만화 권 이동을 유지합니다.

## 설치
기존 개인용은 personal.apk, 공용은 public.apk를 선택해 앱을 삭제하지 않고 덮어 설치하세요.
개인용 배포 APK도 기본 서버 주소를 비워 공개할 수 있게 했습니다. 기존에 저장된 연결과 독서 기록은 유지됩니다. 새 설치에서는 서버 주소를 직접 입력하세요.
0.1.19 이하에는 업데이트 확인 기능이 없으므로 이번 0.1.20은 직접 설치해야 합니다. 이후 버전부터 앱에서 안내합니다.

## 검증 범위
단위 검사 37개, 업데이트 UI·책·만화 브라우저 회귀, 두 APK 빌드/lint 통과. lint는 각각 0 errors / 11 warnings.
브라우저는 모의 서버 환경입니다. Android 실기기 설치 승인 흐름은 아직 실행 검증하지 않았습니다.


## 다음 버전 배포
서명 키는 로컬에만 보관합니다. 이 저장소에는 서명된 APK와 공개 소스만 올립니다.
로컬에서 새 버전/높은 versionCode로 빌드하고 release-input.zip( source/ 및 dist/ )을 생성한 뒤 저장소 루트의 같은 파일을 교체하면 GitHub Actions가 서명/해시를 검증하고 소스를 반영한 후 Release를 공개합니다.
이미 공개한 버전은 덮어쓰지 않습니다. 버전 번호를 올려 새 릴리스를 만드세요.
앱이 읽는 주소: https://github.com/tmgzzz00/BookNest/releases/latest/download/update.json
개인용/공용 패키지를 구분하므로 서로 다른 앱으로 업데이트하지 않습니다.
자동 빌드는 아직 구성하지 않았습니다. 현재 자동화 범위는 로컬에서 서명한 배포 묶음의 검증·소스 등록·Release 게시입니다.

## 소스 빌드
JDK 17, Android SDK 35, Gradle 8.11.1. Android 폴더에서 gradlew.bat -PpublicBuild=true assembleRelease lintRelease 또는 gradlew.bat assembleDebug lintDebug.
같은 서명 업데이트에는 기존 키가 필요합니다. 다른 키로 만든 APK는 기존 앱 위에 설치되지 않습니다. 키/비밀번호/개인 서버 주소는 저장소에 올리지 마세요.

GPL-3.0-or-later. LICENSE와 THIRD-PARTY-NOTICES.txt를 확인하세요.
