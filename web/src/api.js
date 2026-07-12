export function uploadVideo(file, onProgress) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', '/api/videos')
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total)
    }
    xhr.onload = () => {
      const body = JSON.parse(xhr.responseText)
      if (xhr.status >= 200 && xhr.status < 300) resolve(body)
      else reject(new Error(body.detail || '업로드 실패'))
    }
    xhr.onerror = () => reject(new Error('서버에 연결할 수 없습니다.'))
    const form = new FormData()
    form.append('file', file)
    xhr.send(form)
  })
}

async function postJson(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const data = await res.json()
  if (!res.ok) throw new Error(data.detail || '요청 실패')
  return data
}

export async function fetchPeaks(videoId) {
  const res = await fetch(`/api/videos/${videoId}/peaks`)
  if (!res.ok) throw new Error('파형 데이터를 불러올 수 없습니다.')
  return res.json()
}

export function detect(videoId, params) {
  return postJson(`/api/videos/${videoId}/detect`, params)
}

export function exportDraft(videoId, projectName, keeps) {
  return postJson(`/api/videos/${videoId}/export`, {
    project_name: projectName,
    keeps,
  })
}

export function audioUrl(videoId) {
  return `/api/videos/${videoId}/audio`
}

export function videoStreamUrl(videoId) {
  return `/api/videos/${videoId}/video`
}

export function startTranscription(videoId) {
  return postJson(`/api/videos/${videoId}/transcribe`, {})
}

export async function transcriptStatus(videoId) {
  const res = await fetch(`/api/videos/${videoId}/transcript`)
  if (!res.ok) throw new Error('전사 상태를 확인할 수 없습니다.')
  return res.json()
}

export function detectStumbles(videoId, provider, padding = 0.05) {
  return postJson(`/api/videos/${videoId}/detect_stumbles`, {
    padding,
    provider,
  })
}

export async function fetchWords(videoId) {
  const res = await fetch(`/api/videos/${videoId}/words`)
  const data = await res.json()
  if (!res.ok) throw new Error(data.detail || '전사 단어를 불러올 수 없습니다.')
  return data.words
}

export async function fetchStumblePrompt(videoId) {
  const res = await fetch(`/api/videos/${videoId}/stumble_prompt`)
  const data = await res.json()
  if (!res.ok) throw new Error(data.detail || '프롬프트 생성 실패')
  return data.prompt
}

export async function fetchProviders() {
  const res = await fetch('/api/providers')
  if (!res.ok) throw new Error('provider 정보를 불러올 수 없습니다.')
  return res.json()
}
