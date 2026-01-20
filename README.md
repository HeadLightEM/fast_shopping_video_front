# Fast Shopping Video Front

一个极简、温柔的前端，用最少步骤完成「上传图片 + 提示词 → 生成视频 → 查询进度/结果」。

## 快速开始

```bash
npm install
npm run dev
```

可选环境变量（写入 `.env`）：

```bash
VITE_API_BASE=           # 默认为空，表示同域
VITE_API_PREFIX=/api     # 后端全局前缀
```

## 调用要点
- 生成接口：`POST /api/generate/generate-video-from-image`，`multipart/form-data`，字段 `prompt` + `file`。
- 结果查询：`POST /api/generate/draw/result`，JSON `{"id": "<video_id>"}`。
- 健康检查：`GET /api/health`。

## 设计理念
- 单屏完成主要操作；实时校验与立即反馈。
- 出错也给出修复路径，不用责备性词汇。
- 高对比度、宽裕留白，适配触控与键盘操作。
