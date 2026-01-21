import { useEffect, useState } from 'react'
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
  type?: string
}

type TaskStatus = {
  id: string
  prompt: string
  progress: number
  status: string
  results?: string | null
  error?: string
  failure_reason?: string
  start_time?: number
  end_time?: number
}

type ResultItem = {
  pid: string
  removeWatermark: boolean
  url: string
}

type QueryResultData = {
  callback_url: string
  end_time: number
  error: string
  failure_reason: string
  id: string
  progress: number
  results: ResultItem[] | null
  start_time: number
  status: string
}

type QueryResultInner = {
  code: number
  data: QueryResultData
  msg: string
}

type FlowStatus = 'idle' | 'submitting' | 'polling' | 'ready' | 'needHelp'
type GenerateMode = 'image' | 'text'

// 开发环境使用相对路径（通过 Vite 代理），生产环境使用环境变量
const API_BASE = import.meta.env.DEV ? '' : (import.meta.env.VITE_API_BASE ?? '').replace(/\/$/, '')
const API_PREFIX = import.meta.env.VITE_API_PREFIX ?? '/api'
const withApi = (path: string) => `${API_BASE}${API_PREFIX}${path}`

const SAMPLE_PROMPTS = [
  '展示产品在日常使用的15秒短片，突出亮点和价格优势',
  '开箱+使用场景，镜头聚焦质感和细节，结尾给购买提醒',
  '户外场景演示，强调防水防摔，最后给出优惠提示',
]

const DEFAULT_PROMPT = SAMPLE_PROMPTS[0]


export default function App() {
  const [mode, setMode] = useState<GenerateMode>(() => {
    const saved = localStorage.getItem('generateMode')
    return (saved === 'text' ? 'text' : 'image') as GenerateMode
  })
  const [prompt, setPrompt] = useState(DEFAULT_PROMPT)
  const [file, setFile] = useState<File | null>(null)
  const [filePreview, setFilePreview] = useState<string | null>(null)
  const [tasks, setTasks] = useState<TaskStatus[]>(() => {
    const saved = localStorage.getItem('tasks')
    return saved ? JSON.parse(saved) : []
  })
  const [flowStatus, setFlowStatus] = useState<FlowStatus>('idle')
  const [statusText, setStatusText] = useState('请选择图片并写下你想要的视频。')
  const [isUploading, setIsUploading] = useState(false)
  const [videoModal, setVideoModal] = useState<{ url: string; isOpen: boolean }>({
    url: '',
    isOpen: false,
  })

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
    localStorage.setItem('tasks', JSON.stringify(tasks))
  }, [tasks])

  useEffect(() => {
    // 自动刷新未完成的任务，每10秒一次
    const activeTasks = tasks.filter(
      (task) =>
        task.status !== 'completed' &&
        task.status !== 'succeeded' &&
        task.progress !== 100 &&
        task.status !== 'error',
    )
    if (activeTasks.length === 0) return

    const refreshAllActiveTasks = async () => {
      for (const task of activeTasks) {
        try {
          await fetchTaskStatus(task.id)
        } catch (error) {
          console.error(`刷新任务 ${task.id} 失败:`, error)
        }
      }
    }

    // 立即执行一次
    refreshAllActiveTasks()

    const intervalId = setInterval(refreshAllActiveTasks, 10000)

    return () => {
      clearInterval(intervalId)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tasks])

  useEffect(() => {
    return () => {
      if (filePreview) URL.revokeObjectURL(filePreview)
    }
  }, [filePreview])

  const isBusy = flowStatus === 'submitting' || flowStatus === 'polling'
  const canSubmit =
    (mode === 'image' ? Boolean(file && prompt.trim().length > 0) : prompt.trim().length > 0) &&
    !isBusy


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
        if (payload.status === 400) {
          setFlowStatus('needHelp')
          setStatusText(
            mode === 'image'
              ? '需要你帮个小忙：请确保上传的是图片文件（JPG/PNG），然后重试。'
              : '需要你帮个小忙：请检查提示词格式，然后重试。',
          )
          return
        }
        throw new Error(payload.message || 'generate_failed')
      }
      if (!payload.data || !payload.data.video_id) {
        throw new Error('返回数据格式不正确：缺少 video_id')
      }
      const newTask: TaskStatus = {
        id: payload.data.video_id,
        prompt: payload.data.prompt,
        progress: 0,
        status: 'pending',
      }
      setTasks((prev) => [newTask, ...prev])
      setFlowStatus('idle')
      setStatusText('任务已创建，已添加到任务列表。')
      console.log('生成任务成功:', {
        video_id: payload.data.video_id,
        type: payload.data.type,
        filename: payload.data.filename,
      })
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

  const fetchTaskStatus = async (taskId: string): Promise<boolean> => {
    try {
      const res = await fetch(withApi('/generate/draw/result'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: taskId }),
      })
      const payload = (await res.json()) as ApiResponse<QueryResultInner>
      if (res.ok && payload.status === 200 && payload.data) {
        const innerData = payload.data
        if (innerData.code === 0 && innerData.data) {
          const taskData = innerData.data
          // 从 results 数组中提取第一个 url
          const videoUrl =
            taskData.results && taskData.results.length > 0 ? taskData.results[0].url : null
          setTasks((prev) =>
            prev.map((task) =>
              task.id === taskId
                ? {
                    ...task,
                    progress: taskData.progress,
                    status: taskData.status,
                    results: videoUrl,
                    error: taskData.error,
                    failure_reason: taskData.failure_reason,
                  }
                : task,
            ),
          )
          return true
        }
        // 如果 code === 400，不更新状态，只记录日志
        if (innerData.code === 400) {
          console.error(`任务 ${taskId} 查询失败: code 400`)
          return false
        }
      }
      // 如果 status === 400，不更新状态，只记录日志
      if (payload.status === 400) {
        console.error(`任务 ${taskId} 查询失败: status 400`)
        return false
      }
      return false
    } catch (error) {
      // 如果发生异常，不更新状态，只记录日志
      console.error(`任务 ${taskId} 查询异常:`, error)
      return false
    }
  }

  const refreshTask = async (taskId: string) => {
    await fetchTaskStatus(taskId)
  }

  // 截断任务ID，只显示到第三个连字符之前的部分
  const truncateTaskId = (taskId: string): string => {
    const parts = taskId.split('-')
    if (parts.length >= 3) {
      return `${parts[0]}-${parts[1]}-${parts[2]}`
    }
    return taskId
  }

  // 截断提示词，只显示前20个字符
  const truncatePrompt = (prompt: string): string => {
    if (prompt.length <= 20) {
      return prompt
    }
    return prompt.substring(0, 20) + '...'
  }

  // 通过URL下载视频
  const downloadVideo = async (url: string) => {
    try {
      const response = await fetch(url)
      if (!response.ok) {
        throw new Error('下载失败')
      }
      const blob = await response.blob()
      const blobUrl = window.URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = blobUrl
      // 从URL中提取文件名，如果没有则使用默认名称
      const urlParts = url.split('/')
      const filename = urlParts[urlParts.length - 1] || 'video.mp4'
      link.download = filename
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)
      window.URL.revokeObjectURL(blobUrl)
    } catch (error) {
      console.error('下载视频失败:', error)
      alert('下载失败，请稍后重试')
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
                <span className="char-count">{prompt.trim().length} / 2000</span>
              </div>
              <textarea
                maxLength={2000}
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
              {isUploading ? '正在上传…' : '生成视频'}
            </button>
            <button className="btn plain" type="button" onClick={resetForm}>
              重置
            </button>
          </div>

          <div className="status-area">
            <div className="status-row">
              <div>
                <p className="eyebrow">任务列表</p>
              </div>
            </div>

            {tasks.length > 0 && (
              <div className="task-table-wrapper">
                <table className="task-table">
                  <thead>
                    <tr>
                      <th>任务 ID</th>
                      <th>提示词</th>
                      <th>状态</th>
                      <th>进度</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {tasks.map((task) => {
                      const isCompleted =
                        task.progress === 100 || task.status === 'completed' || task.status === 'succeeded'
                      const hasUrl = task.results && task.results !== '-1' && task.results !== null
                      return (
                        <tr key={task.id}>
                          <td className="task-id-cell">
                            <span className="task-id-value" title={task.id} style={{ cursor: 'help' }}>
                              {truncateTaskId(task.id)}
                            </span>
                          </td>
                          <td className="task-prompt-cell">
                            <span className="task-prompt-value" title={task.prompt} style={{ cursor: 'help' }}>
                              {truncatePrompt(task.prompt)}
                            </span>
                          </td>
                          <td className="task-status-cell">
                            <span className={`status-badge ${task.status === 'succeeded' ? 'completed' : task.status}`}>
                              {task.status === 'running'
                                ? '生成中'
                                : task.status === 'completed' || task.status === 'succeeded'
                                  ? '已完成'
                                  : task.status === 'error'
                                    ? '失败'
                                    : '待处理'}
                            </span>
                            {task.error && <div className="task-error-inline">{task.error}</div>}
                          </td>
                          <td className="task-progress-cell">
                            <span className="progress-text">{task.progress}%</span>
                          </td>
                          <td className="task-actions-cell">
                            {isCompleted && hasUrl ? (
                              <button
                                className="btn secondary"
                                type="button"
                                onClick={() => setVideoModal({ url: String(task.results), isOpen: true })}
                              >
                                查看视频
                              </button>
                            ) : (
                              <button
                                className="btn ghost"
                                type="button"
                                onClick={() => refreshTask(task.id)}
                              >
                                刷新状态
                              </button>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {tasks.length === 0 && (
              <div className="empty-tasks">
                <p>还没有创建任务，请在上方填写提示词并生成视频。</p>
              </div>
            )}
          </div>
        </form>
      </main>

      {videoModal.isOpen && (
        <div className="video-modal-overlay" onClick={() => setVideoModal({ url: '', isOpen: false })}>
          <div className="video-modal-content" onClick={(e) => e.stopPropagation()}>
            <div className="video-modal-header">
              <h3>视频预览</h3>
              <button
                className="video-modal-close"
                type="button"
                onClick={() => setVideoModal({ url: '', isOpen: false })}
                aria-label="关闭"
              >
                ×
              </button>
            </div>
            <div className="video-modal-body">
              <video controls autoPlay className="video-player">
                <source src={videoModal.url} type="video/mp4" />
                你的浏览器不支持视频播放。
              </video>
            </div>
            <div className="video-modal-footer">
              <button
                className="btn secondary"
                type="button"
                onClick={() => downloadVideo(videoModal.url)}
              >
                下载视频
              </button>
              <button
                className="btn plain"
                type="button"
                onClick={() => setVideoModal({ url: '', isOpen: false })}
              >
                关闭
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
