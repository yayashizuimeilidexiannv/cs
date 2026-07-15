# YYKSH Web — 对齐前 5 秒音乐可视化

浏览器实时复现 TouchDesigner 教程成品预览（`yyksh.mp4` 第 0–5 秒）的视觉气质。

## 管线

```
Audio/LFO → Uniforms → Pass0 环带粒子 → Pass1 Feedback 螺旋
  → Pass2 RGBA Delay → Pass3 Mirror/Kaleido → Pass4 Bloom → Screen
```

依据：`yyksh_MusicVisualization/06_网页实现算法方案_对齐前5秒.md`

## 启动

**不要直接双击 `index.html`**（Vite 开发入口依赖本地服务器）。

| 方式 | 说明 |
|------|------|
| 双击 `双击打开-YYKSH.html` | 单文件离线版，可直接打开 |
| 双击 `启动本地服务.bat` | 开发模式 `http://localhost:5174` |
| `npm run dev` | 同上 |
| `npm run build` | 同时生成 `dist/` 与 `双击打开-YYKSH.html` |

默认 **Demo 模式（LFO）** 即可对齐开场运动；上传音频后点 DEMO 切换到 Web Audio 驱动。

## 验收对照

- 黑底 + 中心暗核/环状空洞
- 细丝螺旋外飘，非粗频谱环
- 左右 + 径向万花筒对称
- 电蓝 / 紫 / 品红 + 运动红青色差
- 强 Bloom + Feedback 拖尾
