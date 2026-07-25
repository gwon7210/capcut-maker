# capcup maker

영상을 업로드하면 **무음 구간**(규칙 기반, ffmpeg `silencedetect`)과 **버벅이는 장면**
(로컬 Whisper 전사 + Claude 판정)을 자동 감지해 파형 위에서 검토·수정하고,
**컷이 이미 적용된 CapCut 드래프트(프로젝트)**로 내보내는 로컬 웹앱.
두 감지 모드는 각각 토글로 켜고 끌 수 있고, 병행하면 합쳐서 내보낸다.

영상을 재인코딩하지 않는다 — 컷은 세그먼트 타임레인지로 표현되고 원본 파일은
드래프트 폴더 안으로 복사(재인코딩 아님)될 뿐이라, 20분 영상도 업로드 후
수십 초 안에 처리된다 (버벅임 감지는 로컬 전사 때문에 수 분 추가). 미디어를
드래프트 안에 넣는 이유는 CapCut이 샌드박스 앱이라 자기 프로젝트 폴더 밖의
임의 경로는 열지 못하기 때문이다(아래 "동작 원리" 참고).

## 요구사항

- macOS + CapCut 데스크톱 (드래프트 포맷 기준: 175.x, `draft_info.json`)
- ffmpeg / ffprobe (`brew install ffmpeg`)
- Python 3.12+, Node 20+
- CapCut에 **영상이 들어있는 기존 프로젝트가 최소 1개** 필요 (드래프트 구조
  템플릿으로 사용됨)
- 버벅임 컷 사용 시: **Anthropic 또는 Gemini API 키** (UI에서 판정 AI 선택 가능) —
  프로젝트 루트 또는 `server/`의 `.env`에 저장. 무음 컷만 쓰면 필요 없음.
  ```
  ANTHROPIC_API_KEY=sk-ant-...   # Claude 판정용 (console.anthropic.com)
  GEMINI_API_KEY=...             # Gemini 판정용 (aistudio.google.com, 무료 티어 있음)
  ```

## 실행

```bash
# 최초 1회
python3 -m venv .venv
.venv/bin/pip install fastapi 'uvicorn[standard]' python-multipart faster-whisper anthropic
cd web && npm install && npm run build && cd ..

# 서버 시작 (빌드된 프론트 포함, http://localhost:8000)
.venv/bin/uvicorn app.main:app --app-dir server --port 8000
```

개발 모드: 위 서버 + `cd web && npm run dev` (Vite가 `/api`를 8000으로 프록시).

## 사용 흐름

1. 영상 드래그앤드롭 → 파형과 함께 감지된 무음(빨간 구간)이 표시됨
2. "버벅임 컷 (AI)" 토글을 켜면 로컬 Whisper 전사(진행률 표시) 후 Claude가
   필러(음/어)·반복/재시작·NG 재녹음·말더듬 구간을 찾아 보라 구간으로 표시
3. API 비용 없이 쓰려면: [판정 프롬프트 복사] → claude.ai/Gemini 웹챗에 붙여넣기 →
   응답(JSON `{"cuts":[...]}` 또는 SRT)을 [컷 목록 가져오기]로 붙여넣으면
   청록 구간으로 표시됨
4. 구간 조정: 가장자리 드래그로 경계 이동, 빈 곳 드래그로 컷 추가(주황),
   구간 클릭 후 `Del`로 해제, 더블클릭으로 미리듣기, `Space` 재생/정지,
   `⌘Z`/`⌘⇧Z`(또는 ↩/↪ 버튼)로 편집 되돌리기/다시하기.
   **"컷 적용 재생"**(기본 켜짐)이면 재생 시 컷 구간을 건너뛰어
   최종 결과물처럼 들을 수 있음. 배속(0.5×~2×) 선택 가능, 시간 눈금자를
   클릭하면 컷 안이라도 그 지점부터 재생. **"자막"** 토글을 켜면 전사
   텍스트가 재생 위치에 맞춰 표시됨(최초 1회 전사 필요).
   **"영상"** 토글(기본 켜짐)로 편집 화면 위에 영상 미리보기가 재생과
   동기화되어 표시됨. 타임라인 위에서 트랙패드 핀치로 확대/축소 가능
5. 무음 슬라이더(임계값 dB / 최소 무음 길이 / 컷 여유) 조절 후 "다시 감지"
6. "CapCut 드래프트 만들기" → 켜져 있는 모든 컷의 합집합이 적용됨 →
   CapCut을 (재)시작하면 프로젝트 목록에 나타남

드래프트는 미디어를 자기 폴더(`<draft>/Resources/`)로 복사해 담으므로
자체 완결적이다 — 내보낸 뒤 `server/data/uploads/`를 지워도 CapCut 드래프트는
멀쩡하다.

## 동작 원리

- **무음 감지**: 업로드 시 mono mp3와 파형 피크를 추출하고, `silencedetect`의
  stderr를 파싱해 무음 구간을 얻는다. 무음을 "유지 구간"으로 반전하고 앞뒤
  padding을 준 뒤 병합한다 (`server/app/silence.py`).
- **버벅임 감지**: faster-whisper(기본 모델 `small`, env `WHISPER_MODEL`로 변경)로
  단어별 타임스탬프 전사를 만들고(`server/app/transcribe.py`, 백그라운드 스레드 +
  폴링), 전사를 선택한 판정 AI — Claude(`claude-opus-4-8`) 또는
  Gemini(기본 `gemini-2.5-flash`, env `GEMINI_MODEL`로 변경) — 에 보내 잘라낼
  구간을 구조화 출력으로 받는다(`server/app/stumble.py`). 영상/오디오는 외부로
  나가지 않고 텍스트 전사만 전송된다.
- **내보내기**: CapCut의 기존 드래프트 중 하나를 구조 템플릿으로 골라
  (`~/Movies/CapCut/User Data/Projects/com.lveditor.draft/`에서 자동 선택)
  `draft_info.json` / `draft_meta_info.json`을 재작성한다. 유지 구간마다
  세그먼트를 만들고 `source_timerange`(원본 위치)와 `target_timerange`(타임라인
  위치, 마이크로초)를 채운다 (`server/app/capcut.py`). 업로드 원본은 드래프트의
  `Resources/` 폴더로 복사하고 소재 경로를 그 사본으로 지정하며, 소재 목록은
  항상 깨끗한 비디오 소재 1개로 재구성한다. CapCut이 시작될 때 새 폴더를
  자동 발견해 등록하므로 레지스트리는 건드리지 않는다.
- **CapCut은 샌드박스 앱**이라 자기가 UI로 임포트해 보안 스코프 북마크가 생긴
  파일이나 자기 프로젝트 폴더 안의 파일만 연다. 그래서 미디어를 드래프트
  폴더로 복사해 넣는다 — 임의 경로(`~/Desktop` 등)를 참조하면 북마크가 없어
  "미디어를 찾을 수 없음 / unsupported media"로 뜬다. (macOS 업데이트가 예전
  북마크·폴더 접근을 무효화하면 과거 방식이 갑자기 깨지는 이유이기도 하다.)
- 비공식 포맷이므로 CapCut 메이저 업데이트 후에는 새 드래프트로 다시 검증할 것.

## 테스트

```bash
.venv/bin/python -m pytest          # 서버 (silence/capcut/media/transcribe/stumble/API)
cd web && npx vitest run            # 프론트 구간 변환 로직
```
