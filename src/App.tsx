import { useEffect, useMemo, useRef, useState } from 'react'
import type { ChangeEvent, DragEvent, FormEvent } from 'react'

type ApiResponse<T> = {
  status: number
  message: string
  data: T
}

type GenerateResponse = {
  filename: string
  video_id: string
  prompt: string
}

type ResultResponse = Record<string, unknown>

type FlowStatus = 'idle' | 'submitting' | 'polling' | 'ready' | 'needHelp'
type GenerateMode = 'image' | 'text'

const API_BASE = (import.meta.env.VITE_API_BASE ?? '').replace(/\/$/, '')
const API_PREFIX = import.meta.env.VITE_API_PREFIX ?? '/api'
const withApi = (path: string) => `${API_BASE}${API_PREFIX}${path}`

const SAMPLE_PROMPTS = [
  '展示产品在日常使用的15秒短片，突出亮点和价格优势',
  '开箱+使用场景，镜头聚焦质感和细节，结尾给购买提醒',
  '户外场景演示，强调防水防摔，最后给出优惠提示',
]

const DEFAULT_PROMPT = SAMPLE_PROMPTS[0]
const MAX_POLLS = 40
const POLL_INTERVAL_MS = 3000

function formatTime(date = new Date()) {
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

function prettify(data: unknown) {
  return JSON.stringify(data, null, 2)
}

export default function App() {
  const [mode, setMode] = useState<GenerateMode>(() => {
    const saved = localStorage.getItem('generateMode')
    return (saved === 'text' ? 'text' : 'image') as GenerateMode
  })
  const [prompt, setPrompt] = useState(DEFAULT_PROMPT)
  const [file, setFile] = useState<File | null>(null)
  const [filePreview, setFilePreview] = useState<string | null>(null)
  const [videoId, setVideoId] = useState<string>(() => localStorage.getItem('videoId') ?? '')
  const [flowStatus, setFlowStatus] = useState<FlowStatus>('idle')
  const [statusText, setStatusText] = useState('请选择图片并写下你想要的视频。')
  const [result, setResult] = useState<ResultResponse | null>(null)
  const [lastUpdated, setLastUpdated] = useState<string | null>(null)
  const [isUploading, setIsUploading] = useState(false)

  const pollAttempts = useRef(0)
  const pollTimer = useRef<number | null>(null)

  useEffect(() => {
    localStorage.setItem('generateMode', mode)
    if (mode === 'text') {
      setFile(null)
      setFilePreview(null)
      setStatusText('请写下你想要的视频描述。')
    } else {
      setStatusText('请选择图片并写下你想要的视频。')
    }
  }, [mode])

  useEffect(() => {
    if (videoId) {
      localStorage.setItem('videoId', videoId)
    } else {
      localStorage.removeItem('videoId')
    }
  }, [videoId])

  useEffect(() => {
    if (flowStatus !== 'polling' || !videoId) {
      if (pollTimer.current) {
        window.clearInterval(pollTimer.current)
        pollTimer.current = null
      }
      return
    }

    pollAttempts.current = 0
    const run = async () => {
      const success = await fetchResult()
      if (success && pollTimer.current) {
        window.clearInterval(pollTimer.current)
        pollTimer.current = null
      }
      if (!success) {
        pollAttempts.current += 1
        if (pollAttempts.current >= MAX_POLLS) {
          if (pollTimer.current) {
            window.clearInterval(pollTimer.current)
            pollTimer.current = null
          }
          setFlowStatus('needHelp')
          setStatusText('这里好像有点小问题，我们来修复一下吧。可点击“刷新结果”再试。')
        }
      }
    }

    run()
    pollTimer.current = window.setInterval(run, POLL_INTERVAL_MS)

    return () => {
      if (pollTimer.current) {
        window.clearInterval(pollTimer.current)
        pollTimer.current = null
      }
    }
  }, [flowStatus, videoId])

  useEffect(() => {
    return () => {
      if (filePreview) URL.revokeObjectURL(filePreview)
      if (pollTimer.current) window.clearInterval(pollTimer.current)
    }
  }, [filePreview])

  const isBusy = flowStatus === 'submitting' || flowStatus === 'polling'
  const canSubmit =
    (mode === 'image' ? Boolean(file && prompt.trim().length > 0) : prompt.trim().length > 0) &&
    !isBusy

  const resultSummary = useMemo(() => {
    if (!result) return null
    const status = (result as { status?: string }).status
    const url =
      (result as { video_url?: string }).video_url ||
      (result as { url?: string }).url ||
      (result as { video?: string }).video
    return { status, url }
  }, [result])

  const handleFile = (selected: File | null) => {
    if (!selected) return
    if (!selected.type.startsWith('image/')) {
      setStatusText('需要你帮个小忙：请换一张图片试试。')
      setFlowStatus('needHelp')
      setFile(null)
      setFilePreview(null)
      return
    }
    setFile(selected)
    setFilePreview(URL.createObjectURL(selected))
    setStatusText('图片已就绪，随时可以生成视频。')
    setFlowStatus('idle')
  }

  const onFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const selected = event.target.files?.[0]
    handleFile(selected ?? null)
  }

  const onDrop = (event: DragEvent<HTMLLabelElement>) => {
    event.preventDefault()
    const selected = event.dataTransfer.files?.[0]
    handleFile(selected ?? null)
  }

  const resetForm = () => {
    setPrompt(DEFAULT_PROMPT)
    setFile(null)
    setFilePreview(null)
    setResult(null)
    setVideoId('')
    setFlowStatus('idle')
    setStatusText(mode === 'image' ? '已经为你重置，重新上传即可。' : '已经为你重置，重新填写即可。')
  }

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    if (mode === 'image' && !file) {
      setStatusText('需要你帮个小忙：请上传图片并写一句提示。')
      setFlowStatus('needHelp')
      return
    }
    if (!prompt.trim()) {
      setStatusText('需要你帮个小忙：请写一句提示词。')
      setFlowStatus('needHelp')
      return
    }
    try {
      setIsUploading(true)
      setFlowStatus('submitting')
      setStatusText('没问题，我们正在生成视频，请稍等片刻。')
      setResult(null)
      setLastUpdated(null)
      const formData = new FormData()
      formData.append('prompt', prompt.trim())
      if (mode === 'image' && file) {
        formData.append('file', file)
      }
      const res = await fetch(withApi('/generate/generate-video-from-image'), {
        method: 'POST',
        body: formData,
      })
      const payload = (await res.json()) as ApiResponse<GenerateResponse>
      if (!res.ok || payload.status !== 200) {
        throw new Error(payload.message || 'generate_failed')
      }
      setVideoId(payload.data.video_id)
      setFlowStatus('polling')
      setStatusText('任务已创建，正在生成中。你可以保持页面或最小化。')
    } catch (error) {
      console.error(error)
      setFlowStatus('needHelp')
      setStatusText(
        mode === 'image'
          ? '这里好像有点小问题，我们来修复一下吧。稍后再试或换一张图片。'
          : '这里好像有点小问题，我们来修复一下吧。稍后再试或调整提示词。',
      )
    } finally {
      setIsUploading(false)
    }
  }

  const fetchResult = async (manual = false) => {
    if (!videoId) return false
    try {
      setFlowStatus((prev) => (prev === 'ready' ? 'ready' : 'polling'))
      setStatusText(
        manual ? '我们在刷新进度，也可以稍等一下。' : '正在生成视频，请稍等片刻。',
      )
      const res = await fetch(withApi('/generate/draw/result'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: videoId }),
      })
      const payload = (await res.json()) as ApiResponse<ResultResponse>
      setLastUpdated(formatTime())
      if (res.ok && payload.status === 200) {
        setResult(payload.data)
        setFlowStatus('ready')
        setStatusText('操作成功，真棒！视频准备好了。')
        return true
      }
      return false
    } catch (error) {
      console.error(error)
      setFlowStatus('needHelp')
      setStatusText('这里好像有点小问题，我们来修复一下吧。可稍后再试。')
      return false
    }
  }

  const statusChip = (() => {
    switch (flowStatus) {
      case 'submitting':
        return { text: '正在提交', tone: 'info' }
      case 'polling':
        return { text: '生成中', tone: 'info' }
      case 'ready':
        return { text: '已生成', tone: 'success' }
      case 'needHelp':
        return { text: '需要协助', tone: 'warning' }
      default:
        return { text: '待开始', tone: 'muted' }
    }
  })()

  return (
    <div className="page">
      <header className="topbar">
        <div className="brand">
          <div className="logo-dot" />
          <div>
            <p className="brand-title">Fast Shopping Video</p>
            <p className="brand-sub">不让用户思考，也不让用户受伤。</p>
          </div>
        </div>
      </header>

      <main className="layout">
        <section className="hero-card">
          <div className="hero-text">
            <p className="eyebrow">三步完成 · 免思考</p>
            <h1>
              {mode === 'image'
                ? '上传图片，写一句提示，拿到视频进度与结果。'
                : '写一句提示，拿到视频进度与结果。'}
            </h1>
            <p className="lede">
              所有步骤放在一屏，立即反馈，出错也会被温柔接住。生成后自动轮询进度，也支持手动刷新。
            </p>
            <div className="steps">
              {mode === 'image' ? (
                <>
                  <div className="step">1 上传图片</div>
                  <div className="step">2 写提示词</div>
                  <div className="step">3 生成并查看结果</div>
                </>
              ) : (
                <>
                  <div className="step">1 选择文生视频</div>
                  <div className="step">2 写提示词</div>
                  <div className="step">3 生成并查看结果</div>
                </>
              )}
            </div>
          </div>
        </section>

        <form className="card" onSubmit={handleSubmit}>
          <div className="card-header">
            <div>
              <p className="eyebrow">当前状态</p>
              <h2>{statusText}</h2>
            </div>
            <span className={`chip ${statusChip.tone}`}>{statusChip.text}</span>
          </div>

          <div className="mode-switch">
            <button
              type="button"
              className={`mode-btn ${mode === 'image' ? 'active' : ''}`}
              onClick={() => setMode('image')}
            >
              图生视频
            </button>
            <button
              type="button"
              className={`mode-btn ${mode === 'text' ? 'active' : ''}`}
              onClick={() => setMode('text')}
            >
              文生视频
            </button>
          </div>

          <div className={`field-grid ${mode === 'text' ? 'text-only' : ''}`}>
            {mode === 'image' && (
              <label
                className="upload-area"
                onDragOver={(e) => e.preventDefault()}
                onDrop={onDrop}
              >
                <div className="upload-body">
                  <p className="upload-title">拖拽或点击上传图片</p>
                  <p className="upload-sub">支持 JPG / PNG，单张即可。</p>
                  <input type="file" accept="image/*" onChange={onFileChange} />
                  <div className="upload-actions">
                    <span className="primary-link">选择图片</span>
                    {file && <span className="file-name">{file.name}</span>}
                  </div>
                </div>
                {filePreview && (
                  <div className="preview">
                    <img src={filePreview} alt="预览" />
                  </div>
                )}
              </label>
            )}

            <div className={`prompt-area ${mode === 'text' ? 'full-width' : ''}`}>
              <div className="prompt-head">
                <p className="prompt-title">写下你想要的视频</p>
                <span className="char-count">{prompt.trim().length} / 200</span>
              </div>
              <textarea
                maxLength={200}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder={
                  mode === 'image'
                    ? '例如：展示产品在户外使用的场景短片'
                    : '例如：一个展示产品功能的15秒宣传视频，突出亮点和价格优势'
                }
              />
              <div className="chips">
                {SAMPLE_PROMPTS.map((item) => (
                  <button
                    type="button"
                    key={item}
                    className={`chip ghost ${prompt === item ? 'active' : ''}`}
                    onClick={() => setPrompt(item)}
                  >
                    {item}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="actions">
            <button className="btn primary" type="submit" disabled={!canSubmit}>
              {isUploading ? '正在上传…' : flowStatus === 'polling' ? '生成中…' : '生成视频'}
            </button>
            <button
              className="btn ghost"
              type="button"
              disabled={!videoId}
              onClick={() => fetchResult(true)}
            >
              刷新结果
            </button>
            <button className="btn plain" type="button" onClick={resetForm}>
              重置
            </button>
          </div>

          <div className="status-area">
            <div className="status-row">
              <div>
                <p className="eyebrow">任务 ID</p>
                <p className="mono">{videoId || '尚未创建任务'}</p>
              </div>
              {lastUpdated && (
                <div>
                  <p className="eyebrow">最近刷新</p>
                  <p className="mono">{lastUpdated}</p>
                </div>
              )}
            </div>

            {flowStatus === 'polling' && (
              <div className="progress">
                <div className="progress-bar" />
                <p className="progress-text">正在努力生成中，保持页面即可；你也可以手动刷新。</p>
              </div>
            )}

            {result && (
              <div className="result">
                <div className="result-head">
                  <div>
                    <p className="eyebrow">生成结果</p>
                    <p className="result-title">操作成功，真棒！以下是最新结果。</p>
                  </div>
                  {resultSummary?.url && (
                    <a className="btn secondary" href={String(resultSummary.url)} target="_blank">
                      打开/下载视频
                    </a>
                  )}
                </div>
                <div className="result-grid">
                  <div className="result-card">
                    <p className="eyebrow">状态</p>
                    <p className="mono">{resultSummary?.status || '已返回数据'}</p>
                  </div>
                  {resultSummary?.url && (
                    <div className="result-card">
                      <p className="eyebrow">视频链接</p>
                      <p className="mono wrap">{String(resultSummary.url)}</p>
                    </div>
                  )}
                </div>
                <pre className="result-raw">{prettify(result)}</pre>
              </div>
            )}
          </div>
        </form>
      </main>
    </div>
  )
}
