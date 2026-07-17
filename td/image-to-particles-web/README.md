# Image / Particles

一个无第三方运行时依赖的 WebGL2 图片粒子片头生成器。它参考 TouchDesigner `particlesGPU + UV Source` 的思路，将图片像素同时作为粒子的出生坐标和颜色场，并在 GPU 顶点着色器中完成聚合、扰动、逸散与循环动画。

## 运行

### 直接双击（推荐）

直接双击项目根目录的 `index.html` 即可离线运行，不需要启动服务器，也不需要安装依赖。默认参考图已经内嵌到离线脚本中，之后上传的图片同样只在本地浏览器内处理。

### 本地服务器

```powershell
cd E:\art\mc\image-to-particles-web
npm start
```

浏览器打开 `http://127.0.0.1:4317`。

修改 `src/app.js` 或 `src/particle-engine.js` 后，执行 `npm run bundle` 重新生成可双击运行的 `src/standalone.js`。

## 使用

1. 点击左上角输入卡片，或把 JPG / PNG / WebP 拖进画布。
2. 先选择“片头聚合”，再微调背景剔除。纯色或黑底图片通常使用 12%–25%；希望保留完整画面时设为 0%。
3. 优先使用“细节还原”预设；“细节锁定”控制主体纹理稳定度，“湍流强度”和“拖尾反馈”越高，轮廓越容易扩散。
4. 点击“导出画面”保存当前 PNG。

## 与技术方案的对应关系

| TouchDesigner 模块 | 网页实现 |
| --- | --- |
| Movie File In / Level | 浏览器图片解码 + 2D Canvas 规范化 |
| UV Ramp / Reorder TOP | JS 将像素 UV、RGB、亮度打包为 GPU 顶点属性 |
| particlesGPU | WebGL2 point sprites + 顶点着色器运动场 |
| Turbulence / Wind | 正弦 curl 场、径向逸散、指针视差 |
| Feedback / Blur / Composite | 双纹理 feedback、加法辉光、色调映射与暗角 |

## 性能与兼容性

- 建议使用 Chrome / Edge 最新版并开启硬件加速。
- 默认目标约 9.6 万粒子，密度可在 24K–180K 间调节；实际数量取决于背景剔除后保留的有效像素。
- DPR 最高限制为 2，避免高分屏反馈缓冲区过大。
- 所有处理都在本地浏览器中完成，上传图片不会离开设备。
