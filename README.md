# capcup maker

영상을 업로드하면 무음 구간을 자동 감지해(규칙 기반, ffmpeg `silencedetect`) 파형 위에서
검토·수정하고, **컷이 이미 적용된 CapCut 드래프트(프로젝트)**로 내보내는 로컬 웹앱.

영상을 재인코딩하지 않는다 — 드래프트가 원본 파일을 참조하고 컷은 세그먼트
타임레인지로 표현되므로, 20분 영상도 업로드 후 수십 초 안에 처리된다.

## 요구사항

- macOS + CapCut 데스크톱 (드래프트 포맷 기준: 175.x, `draft_info.json`)
- ffmpeg / ffprobe (`brew install ffmpeg`)
- Python 3.12+, Node 20+
- CapCut에 **영상이 들어있는 기존 프로젝트가 최소 1개** 필요 (드래프트 구조
  템플릿으로 사용됨)

## 실행

```bash
# 최초 1회
python3 -m venv .venv
.venv/bin/pip install fastapi 'uvicorn[standard]' python-multipart
cd web && npm install && npm run build && cd ..

# 서버 시작 (빌드된 프론트 포함, http://localhost:8000)
.venv/bin/uvicorn app.main:app --app-dir server --port 8000
```

개발 모드: 위 서버 + `cd web && npm run dev` (Vite가 `/api`를 8000으로 프록시).

## 사용 흐름

1. 영상 드래그앤드롭 → 파형과 함께 감지된 무음(빨간 구간)이 표시됨
2. 구간 조정: 가장자리 드래그로 경계 이동, 빈 곳 드래그로 컷 추가,
   구간 클릭 후 `Del`로 해제, 더블클릭으로 미리듣기, `Space` 재생/정지
3. 슬라이더(임계값 dB / 최소 무음 길이 / 컷 여유) 조절 후 "다시 감지"
4. "CapCut 드래프트 만들기" → CapCut을 (재)시작하면 프로젝트 목록에 나타남

⚠️ 드래프트는 `server/data/uploads/`의 업로드 원본을 참조한다. 해당 드래프트를
계속 쓸 거라면 업로드 폴더를 지우지 말 것 (지우면 CapCut에서 미디어 유실).

## 동작 원리

- **감지**: 업로드 시 mono mp3와 파형 피크를 추출하고, `silencedetect`의 stderr를
  파싱해 무음 구간을 얻는다. 무음을 "유지 구간"으로 반전하고 앞뒤 padding을 준 뒤
  병합한다 (`server/app/silence.py`).
- **내보내기**: CapCut의 기존 드래프트 중 하나를 구조 템플릿으로 골라
  (`~/Movies/CapCut/User Data/Projects/com.lveditor.draft/`에서 자동 선택)
  `draft_info.json` / `draft_meta_info.json`을 재작성한다. 유지 구간마다
  세그먼트를 만들고 `source_timerange`(원본 위치)와 `target_timerange`(타임라인
  위치, 마이크로초)를 채운다 (`server/app/capcut.py`). CapCut이 시작될 때 새
  폴더를 자동 발견해 등록하므로 레지스트리는 건드리지 않는다.
- 비공식 포맷이므로 CapCut 메이저 업데이트 후에는 새 드래프트로 다시 검증할 것.

## 테스트

```bash
.venv/bin/python -m pytest          # 서버 (silence/capcut/media/API)
cd web && npx vitest run            # 프론트 구간 변환 로직
```
# capcut-maker
