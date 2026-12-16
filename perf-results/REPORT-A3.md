# A3 笔记本几何、持久外壳分页与仿真翻页报告

## 1. 结论摘要

本次改动在 WSL 内使用 Node 22.23.4 构建生产版本，所有测量数据来自 `npm run build` 生成的 `dist/` 与 Playwright Chromium 156。

- 产品选择：A3 纵向比例作用于纸张（纸面严格 297:420，黑色装订条附在纸面上沿，形成现实中 A3 便笺本的外形）；顶栏“文章”“归档”“标签”等互切只对内容槽做过渡；翻页触发包含右下角热区悬停加点击、整页拖动、触摸滑动、方向键与 PageUp/PageDown，未启用滚轮；分页覆盖全部笔记本内容页（首页封面单页）；显示“当前页 / 总页数”。测试中可通过 `?curl=css|webgl` 切换卷曲原型（默认 `webgl`），`?paginate=block` 用于整块分页对照实验。
- 闪动修复：顶栏、桌面画布、书壳（装订、纸张、行格、书签、纸面 ASCII 画布）共 7 个元素在站内导航间保持同一 DOM；只有 `.page-content` 带 `view-transition-name: content`，旧新快照矩形完全一致。`/blog → /archive → /tags → /blog` 逐帧探针在 desktop 与 mobile 均为 7/7 持久、纸张/内容/顶栏矩形最大偏差 0.00px、过渡期间桌面与纸面画布重绘 0 次、layout-shift 0。
- A3 几何：所有 9 个路由在 1440×900、390×844、844×390 三个视口下纸张矩形相对 `/blog` 的最大偏差 0.00px，宽高比误差最大 0.0039%，纸张、书签全部位于视口内，水平溢出 0。
- 分页：9 个路由在桌面与移动视口下，分页后 DOM 文本与无脚本 SSR 文本逐字相等（内容恰好出现一次），页面溢出 0；文章示例在三个视口分别分 2、2、3 页；31 条搜索结果的动态回流在桌面/移动/横屏分为 11/16/31 页且溢出 0。
- 翻页：比较纯 CSS 3D + clip-path 折角与 WebGL 网格弯曲后，生产默认采用 WebGL 网格方案。同一指针轨迹下 WebGL 拖拽帧间隔 p95 16.8ms、无 33ms 慢帧，CSS 折角拖拽 p95 33.4ms、17 帧中 12 帧超过 25ms；WebGL 版本提供曲面弯曲、折线高光、背面透字纹理与下层页面投影。
- 翻页 trace（1440×900）：23 帧，帧间隔 p95 33.3ms、均值 20.45ms、最大 33.4ms；本机 headless Chromium 空闲 rAF 的 p95 同为 33.3ms（周期性错过 vsync），翻页期间主线程每帧回调耗时 p95 0.2ms、最大 0.4ms，long-animation-frame 0 条，桌面/纸面画布重绘 0 次，动画时长 460.2ms。
- 验收：`npm run perf:verify` 71 项全部通过（原有 44 项全部保留并通过，新增 27 项）；`npm run perf:measure` 生产构建 132 次采样全部有效。

## 2. 闪动定位与修复

### 2.1 改动前逐帧测量

使用 `tools/perf/flicker.mjs` 在 desktop-slow（1440×900、DPR1、CPU 4×、Slow 4G）与 mobile-slow（390×844、DPR2、触摸、CPU 6×、Slow 4G）下对 `/blog → /archive → /tags → /blog` 做逐帧记录；每次切换记录 rAF 帧状态、view-transition 新旧伪元素 opacity、layout-shift、long-animation-frame、画布重绘耗时与 CDP Page screencast 截图（`perf-results/screenshots/flicker-baseline/` 与 `flicker-final/`）。基线原始数据见 `perf-results/flicker-baseline.json`，修复后见 `perf-results/flicker-final.json`，逐帧对比拼图见 `perf-results/screenshots/flicker-compare-desktop.jpg` 与 `flicker-compare-mobile.jpg`。

基线测量确认的闪动来源：

1. **顶栏在过渡期间消失。** 基线顶栏没有持久化，且 `backdrop-filter` 与命名指示器 `nav-indicator` 进入根快照；`flicker-baseline/desktop-slow-blog-archive` 在点击后 394.6ms、496.6ms 的帧里顶栏文字与右侧按钮整体消失，只剩一个命名图标伪元素，过渡结束后重新出现。`layout-shift` 为 0，说明该现象来自快照层构成，不是布局偏移。
2. **外壳 7 个元素全部被替换。** 基线探针记录顶栏、桌面画布、`.book-pad`、装订、纸张、书签、纸面画布沿用同一 DOM 的数量为 0/7。每次站内切换都会重建书本 DOM，触发新页 `ResizeObserver → fit() → draw()`；基线每页在过渡窗口外仍有约 120–210ms 的画布重绘，移动端在两次切换的过渡窗口内实测到 35.0ms 与 32.5ms 的画布重绘回调。
3. **纸面 ASCII 场在快照中缺失。** 基线旧快照包含 ASCII 场，新页交换后先只贴桌面画布位图，纸面 `.paper-art` 要等过渡结束后才补画，拼图中基线过渡帧的纸面没有 ASCII 字符，结束帧才出现。
4. **快照区域尺寸随页面变化。** 基线只给 `main#main` 命名过渡，快照包含整个笔记本外壳；旧内容 `main` 尺寸随页面变化（阅读页 876×576 起、关于 876×672、文章 876×1105、首页纸面 610×672），且首页与阅读页纸张宽度不同，过渡后会出现可见尺寸跳变与宽度不一致。

### 2.2 修复实现

- `Header.astro`、`Notebook.astro` 为顶栏、`.desk-art`、`.book-pad` 加 `transition:persist`；`.binding`、`.sheet`、规则背景、`.book-tabs`、纸面画布都在持久化的 `.book-pad` 内部，保持同一 DOM。
- `.page-content` 是 `.book-pad` 的兄弟覆盖层，绝对定位到纸张矩形（`top: var(--spine-h)`、`width: var(--page-w)`、`height: var(--page-h)`），设为唯一视图过渡命名区域 `content`；`root` 快照静态显示，`content` 只做 140ms 淡出 + 180ms 淡入。纸张边缘由持久外壳直接绘制，不进入任何过渡快照。
- `chrome.ts` 在 `astro:before-preparation` 获取画布暂停令牌，直到视图过渡结束且延迟 160ms 后才释放；`turn.ts` 的预览、拖拽、翻页同样持有暂停令牌，清理后延迟 160ms 释放。导航期间不再调用基线中的桌面位图贴图路径，也不触发新页 `ResizeObserver` 重画。
- `Base.astro` 把 `--page-w` / `--page-h` / `--spine-h` / `--book-h` / `--tabs-w` 写入带 `data-astro-transition-persist="geometry"` 的 `<style id="hong-geometry">`，抵消 `swapRootAttributes` 清空根内联样式导致的尺寸归零。
- 顶栏导航图标由“宽度 0 ↔ 18px”改为固定宽度、仅切换透明度与变换，避免当前导航切换时顶栏文字横向抖动；导航状态、书签 `aria-current`、主题与移动端菜单由 `chrome.ts` 在交换后同步。

### 2.3 改动前后逐帧数据

单位 ms；`canvasVt` 只统计桌面/纸面画布的 `putImageData` / `fillText` / rAF 画布回调（不含 0ms 级 `ResizeObserver` 记账）；`canvasAfter` 为过渡结束 60ms 之后到记录结束的画布总耗时。

| profile | 切换 | 版本 | 过渡帧数 | 帧间隔 p95 | 最大帧间隔 | LoAF 最大 | canvasVt | canvasAfter | 持久元素 | 纸张尺寸 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| desktop-slow | blog→archive | 基线 | 21 | 60.2 | 132.8 | 101.5 | 0 | 148.1 / 12 | 0/7 | 876.0×576.0 |
| desktop-slow | blog→archive | 修复 | 21 | 60.9 | 137.6 | 105.8 | 0 | 138.5 / 11 | 7/7 | 541.9×766.4 |
| desktop-slow | archive→tags | 基线 | 21 | 71.7 | 130.0 | 101.9 | 0 | 139.0 / 12 | 0/7 | 876.0×576.0 |
| desktop-slow | archive→tags | 修复 | 21 | 63.6 | 116.4 | 90.9 | 0 | 140.2 / 11 | 7/7 | 541.9×766.4 |
| desktop-slow | tags→blog | 基线 | 22 | 64.0 | 118.8 | 92.3 | 0 | 134.8 / 12 | 0/7 | 876.0×576.0 |
| desktop-slow | tags→blog | 修复 | 19 | 117.6 | 117.6 | 86.2 | 0 | 125.9 / 11 | 7/7 | 541.9×766.4 |
| mobile-slow | blog→archive | 基线 | 32 | 54.5 | 165.1 | 145.1 | 0 | 234.8 / 12 | 0/7 | 327.6×522.0 |
| mobile-slow | blog→archive | 修复 | 32 | 56.6 | 214.5 | 197.3 | 0 | 205.3 / 11 | 7/7 | 345.1×488.1 |
| mobile-slow | archive→tags | 基线 | 31 | 48.8 | 120.3 | 102.2 | 0 | 218.1 / 12 | 0/7 | 327.6×522.0 |
| mobile-slow | archive→tags | 修复 | 32 | 52.4 | 185.1 | 166.4 | 0 | 251.3 / 11 | 7/7 | 345.1×488.1 |
| mobile-slow | tags→blog | 基线 | 31 | 42.9 | 107.0 | 95.4 | 0 | 259.6 / 14 | 0/7 | 327.6×522.0 |
| mobile-slow | tags→blog | 修复 | 33 | 37.5 | 150.6 | 140.2 | 0 | 192.2 / 11 | 7/7 | 345.1×488.1 |

修复后两种 profile 的 layout-shift 总数均为 0；过渡期间桌面与纸面画布重绘均为 0；桌面与移动端纸张尺寸在所有路由、所有切换中固定为 541.9×766.4 与 345.1×488.1。修复后 content 快照矩形与纸张矩形相同（541.94×766.41 / 345.14×488.09），旧新快照边缘重合；顶栏在全部过渡帧保持可见（`verify.json` 中 desktop 27 帧、mobile 41 帧探针，矩形偏差 0.00px）。

取舍数据：在 CPU 节流的 flicker 探针里单次样本波动较大（同一构建前后两次运行桌面端 p95 可从 60ms 漂移到 118ms）；最新一组数据中桌面端过渡帧间隔 p95 为 60.9 / 63.6 / 117.6ms（基线 60.2 / 71.7 / 64.0ms），移动端为 56.6 / 52.4 / 37.5ms（基线 54.5 / 48.8 / 42.9ms）；移动端最大帧间隔与 LoAF 最大值为 214.5 / 197.3ms 与 185.1 / 166.4ms（基线 165.1 / 145.1ms 与 120.3 / 102.2ms），增量来自交换后同步执行的新页分页、测量容器布局与首帧样式计算。早期基线运行在移动端两次切换的过渡窗口内测得 32.5ms 与 35.0ms 的桌面/纸面画布重绘，本次基线样本该值为 0，但过渡结束后基线仍有 218–260ms 的画布重绘且外壳复用 0/7。页面可见的闪动层（顶栏消失、外壳重建、ASCII 场缺失、纸张尺寸跳变）已经消除；分页同步成本记录在此供评估。

## 3. A3 几何统一

### 3.1 单一几何来源

- `Base.astro` 内联几何脚本定义 `RATIO = 297 / 420`、`SPINE = 0.062`（装订条高度 / 纸宽）、`TABS = 0.072`（书签宽度 / 纸宽），按视口一次性计算 `--page-w`、`--page-h`、`--spine-h`、`--book-h`、`--tabs-w` 并写入持久 `<style id="hong-geometry">`；窗口 resize / orientationchange 只重新计算这一组 token。
- `.sheet` 声明 `aspect-ratio: 297 / 420`，`.book-spread` 设为 `container-type: inline-size`；行高 `--row: clamp(14px, calc(100cqw * 420 / 297 / 26), 30px)`，正文字号 `clamp(11px, 2.95cqw, 16px)`，标题、页脚、代码、行格、边距、装订字号与螺钉、书签宽高与字号全部由 token 与 `cqw` 派生。首页与所有内容页共用同一外壳尺寸，正文长度只改变分页数。
- 纸张宽度按可用宽高取较小值：宽度约束为 `(vw - 2·padX) / (1 + TABS)`，高度约束为 `(vh - header - 2·padY) / (1/RATIO + SPINE)`，上限 680px；书本整体水平平移半个书签宽度以居中纸张与书签的联合占位。

### 3.2 几何测量

`tools/perf/geometry.mjs` 输出 `perf-results/geometry-baseline.json` 与 `geometry-final.json`。修复后三个视口下 9 个路由的结果：

| 视口 | 纸张矩形（x, y, w × h） | 路由间最大矩形偏差 | 最大宽高比误差 | 纸张在视口内 | 书签在视口内 | 水平溢出 |
| --- | --- | --- | --- | --- | --- | --- |
| 1440×900 | 429.52, 115.59, 541.94×766.41 | 0.00px | 0.0039% | 9/9 | 9/9 | 0 |
| 390×844 | 10.00, 216.64, 345.14×488.09 | 0.00px | 0.0027% | 9/9 | 9/9 | 0 |
| 844×390 | 307.98, 83.19, 212.72×300.81 | 0.00px | 0.0020% | 9/9 | 9/9 | 0 |

基线同一测量的问题（同一脚本、同一 9 路由）：

| 视口 | 基线典型纸张矩形 | 基线最大宽高比误差 | 基线路由间最大偏差 | 越界情况 |
| --- | --- | --- | --- | --- |
| 1440×900 | 首页 610.27×671.67；阅读页 876×576；关于 876×672；文章 876×1105 | 115.07% | 529px | 文章页纸张底部超出视口 |
| 390×844 | 首页 323.69×491.38；阅读页 327.59×522；关于 327.59×812；文章 327.59×1233 | 62.43% | 711px | 关于、文章页超出视口 |
| 844×390 | 首页 414.63×456.34；阅读页 708.95×576 | 74.06% | 294px | 首页、阅读页及文章页纸张与书签越界 |

## 4. 分页算法、重排时机与缓存

### 4.1 实现

- `paginate.ts` 在 `.page-content` 内放置隐藏测量容器 `.page.paginator-measure`（`visibility:hidden`，保留布局、相同内边距与 `.page-body` 样式类），批量克隆待测块并读取真实 DOM 高度，避免逐块强制布局；宽度取页面内容宽度，容量为内容区高度。
- 流式内容按块展平并记录祖先包装路径（`article.doc`、`section`、`ul/ol`、`.search__results` 等）：标题归为 `heading`，与下一块组成保持组（至少容纳下一块首行）；`pre`、`form`、`.tag-cloud`、`.tag-block`、`.book-turn`、`.site-footer`、`li`（含时间线条目、列表项）、`.hit` 为不可拆原子；段落为 `splittable`，放不下时在测量容器中用 Range 前缀统计行数，按 `--row` 行格找到当前页可容纳的整行字符切分，再一次性测量左右两段高度；跨页切分的段落片段在几何变化时合并后重排。列表可跨页在 `li` 之间断开，代码块、时间线条目、标签分组保持完整。
- 渲染时为每个分页重建必要的祖先包装（`id` 去重，`#results` 原节点保留给搜索脚本引用），全部内容节点只移动一次，DOM 顺序即阅读顺序；非当前页透明度 0、保留在可访问性树与 Tab 顺序中，`focusin` 进入非当前页时直接切换当前页，读屏可按顺序读取全部页面。
- 重排时机：首次初始化同步分页，保证视图过渡新快照已经分页；`document.fonts.ready` 仅在初始化时字体未加载的情况下重新分页；`hong:geometry` 与 `.page-content` 的 `ResizeObserver` 合并到单次 rAF 分页；搜索每次渲染在设置状态与结果后派发 `hong:search-updated`（冒泡自 document），分页器回收 `#results` 中的新 `.hit` 节点作为可跨页原子项重新分页，并恢复输入框焦点与选区。
- 缓存：以 `geometryKey = 内容宽 × 内容高 × 行高 × 字体就绪状态` 作为键缓存每个条目测量高度；同一几何下重复分页（搜索更新、状态变化）跳过测量容器布局；几何变化时清空过期高度、合并段落片段并重新测量。分页结果同时在 `.paginator-measure` 中保留批量测量路径，页面位图缓存独立按页索引保存并在重排/缩放时失效。

### 4.2 实验与数据

`tools/perf/paginate-bench.mjs` 输出 `perf-results/paginate-bench.json`（同一生产构建）：

| 项目 | desktop 1440×900 | mobile 390×844 | landscape 844×390 |
| --- | --- | --- | --- |
| 行格逐行切分：页数 / 平均填充率 / 溢出 | 2 / 68.2% / 0 | 2 / 68.7% / 0 | 3 / 77.8% / 0 |
| 整块不拆段落（`?paginate=block`）：页数 / 填充率 / 溢出 | 2 / 68.2% / 0 | 2 / 68.7% / 0 | 3 / 76.0% / 0 |
| 缓存开启：6 次重复分页中位数 | 1.9ms | 1.9ms | 1.8ms |
| 缓存关闭：6 次重复分页中位数 | 3.2ms | 2.7ms | 3.3ms |
| 视口缩放重排耗时（含样式/布局/rAF） | 62ms → 390；55ms → 1440 | 67ms → 1440；52ms → 390 | 51ms → 390；51ms → 844 |
| 31 条搜索结果动态分页 | 14.6ms / 11 页 | 24.6ms / 16 页 | 16.5ms / 31 页 |
| 隐藏测量容器存在 | true | true | true |

结论：在 844×390 横屏下，整块策略因段落不能跨页使填充率从 77.8% 降到 76.0%；行格切分在同页数下更充分利用纸面，同时消除长段落导致的整页空白。缓存把重复分页耗时降低约 30–45%，保留高度缓存与按需合并片段的组合。视口重排端到端落在 1–2 帧内（52–67ms 包含浏览器 resize 事件与样式计算延迟）。

## 5. 翻页交互、参数与卷曲渲染

### 5.1 交互与物理参数

- 触发集合：右下角热区悬停显示卷边、点击完成翻页；左下角有镜像上一页热区；整页拖动（从纸面空白或文字开始，移动超过 8px 才确认为拖动，拖动后抑制链接点击）；触摸滑动（`.page-content { touch-action: none }`，滑动阈值 54px 或速度 0.55px/ms）；方向键与翻页键（`ArrowLeft/ArrowRight/PageUp/PageDown`，输入框聚焦时不拦截）；未启用滚轮。`prefers-reduced-motion: reduce` 下悬停不显示卷边，点击、按键、拖动与触摸在松手/触发瞬间直接切换页面。
- 热区与滞回：热区尺寸为纸宽 24% × 纸高 28%，1440×900 下实测 130.1×214.6px；指针离开热区后，进入外侧 12px 滞回边距仍保持卷边，超过 12px 并持续 90ms 后才回收；悬停卷曲目标进度 0.12，拖动超过 0.35 进度或向目标方向速度超过 0.55px/ms 时完成翻页。
- 弹簧参数：`stiffness=300, damping=32, mass=1`，积分步长按 60Hz 帧分 2 子步；模拟完成阈值 0.0025/0.08 时翻转从 0 到 1 需 433ms/26 帧，实测点击翻页 460.2ms/23 个 rAF 帧（末尾帧合并）。

`tools/perf/controls-bench.mjs` 输出 `perf-results/controls.json`：

| 弹簧（k, c, m=1） | 翻转 0→1 收敛时间 / 帧数 | 过冲 | 预览 0→0.12 收敛时间 |
| --- | --- | --- | --- |
| 180, 25 | 567ms / 34 | -0.20% | 517ms |
| 220, 27 | 483ms / 29 | -0.19% | 450ms |
| 260, 30 | 467ms / 28 | -0.25% | 450ms |
| **300, 32（采用）** | **433ms / 26** | **-0.23%** | **400ms** |
| 340, 34 | 417ms / 25 | -0.20% | 383ms |

热区实测：热区中心进入后卷边层激活、进度 0.117；移动到热区边缘外 8px 时仍保持激活、进度 0.12；移动到边缘外 24px 并等待 760ms 后卷边层关闭、进度回到 0。候选尺寸对比：18%×22%（98×169px）热区偏小，进入后卷边显示面积不足；30%×34%（163×261px）会覆盖正文页脚区域较多；24%×28%（130×215px）在可见卷边与正文可点击范围间取得平衡，采用该值。

### 5.2 两种卷曲实现对比

两种实现位于 `src/scripts/curl.ts`：`CssCurlRenderer` 用 CSS 3D `perspective` + `clip-path` 多边形折角与 `matrix3d` 反射平面；`WebglCurlRenderer` 用 20×26 网格（21×27=567 顶点）在 JS 中做半平面折叠、反射与非线性的 z 抬升，透视投影后经两个 GLSL 着色器绘制下层页面（折线阴影）与叶片网格（正面/背面纹理按有符号距离切换、折线高光、背面压暗）。两者使用同一套预渲染页面位图（`bitmap.ts` 在空闲时按页生成正面与背面透字纹理）与同一组指针轨迹。

`tools/perf/curl-compare.mjs` 在 1440×900 下对比（同一轨迹：悬停 430ms；纸面按下后 14 步×15px、每步 18ms 拖动；松手完成翻页）：

| 指标 | 纯 CSS 折角 | WebGL 网格 | 说明 |
| --- | --- | --- | --- |
| 悬停预览帧数 / 帧间隔 p95 / >25ms 帧 | 18 / 33.4ms / 10 | 22 / 33.4ms / 3 | 两者都受环境偶发 vsync 丢失影响 |
| 拖动帧数 / 帧间隔 p95 / 均值 / >25ms 帧 | 17 / 33.4ms / 29.16ms / 12 | 29 / 16.8ms / 16.66ms / 0 | 同一轨迹下 WebGL 每帧更新轻，CSS clip-path 重绘慢 |
| 翻页完成帧数 / p95 / 时长 | 23 / 16.7ms / 374.5ms | 23 / 16.8ms / 373.6ms | 从拖动进度 0.705 开始的收尾段 |
| 每帧回调耗时 p95（翻页） | 0.4ms | 0.3ms | 主线程 JavaScript 开销均很低 |
| LoAF | 0 | 0 | 均无长任务 |
| TypeScript 行数 / CSS 规则行数 / 着色器行数 | 160 / 49 / 0 | 244 / 49（共用容器样式）/ 77 | WebGL 代码量多约 40% |
| GPU 着色器 / 外部依赖 | 0 / 0 | 2 / 0 | 均无第三方库 |
| 视觉还原度 | 平面三角形折角，折线僵硬，翻起后大幅超出纸张边界并覆盖顶栏区域，下层阴影为径向渐变 | 曲面卷边有透视鼓起与折线高光，背面透字纹理跟随弯曲，下层页面有折线阴影与压暗，卷曲区域限制在纸面矩形内 | 见截图 |

截图存于 `perf-results/screenshots/curl-compare/`：CSS `css-hover.jpg`、`css-drag-25.jpg`、`css-drag-50.jpg`；WebGL `webgl-hover.jpg`、`webgl-drag-25.jpg`、`webgl-drag-50.jpg`。WebGL 方案在曲面、高光、背面纹理和投影四项上都有实际像素效果，同时在同一指针轨迹下拖拽帧间隔达到本机 60Hz 的 16.7ms 稳定节奏，CSS 纯折角在早期预览与拖拽阶段频繁重绘到 33–50ms 帧间隔。生产默认选择 WebGL；CSS 折角作为无障碍降级（WebGL 不可用时自动回退）与对照原型保留，可通过 `?curl=css` 复现对比。

### 5.3 翻页动画与帧预算

- 翻页开始前由 `paginate.ts` 的空闲预热把当前页与相邻页渲染到离屏 Canvas（每次空闲回调只渲染 1 页）；`turn.ts` 在 `warmTurn` 中复用同一个 WebGL 上下文、着色器程序、缓冲区与纹理对象，仅在新的一对页面位图变化时通过 `texImage2D` 更新纹理。首次进入页面后约 1 秒内完成预热；翻页、悬停预览、拖拽期间 `notebook.ts` 处于暂停计数状态，桌面画布与纸面 ASCII 场不执行 rAF 或 `putImageData`。
- 翻页期间显示的是预渲染位图，实时正文 DOM 留在原位（保持可访问性），翻页完成时一次性切换 `.page.is-current` 与页码指示。

`perf-results/flip-trace.json`（来源 `perf-results/verify.json#flip`，1440×900，悬停后点击下一页）：

| 指标 | 实测值 |
| --- | --- |
| 渲染器 | `curl-gl`（WebGL） |
| 翻页动画帧数 / 时长 | 23 帧 / 460.2ms |
| 帧间隔 p95 / 均值 / 最大 | 33.3 / 20.45 / 33.4ms |
| 同页空闲 rAF p95 | 33.3ms |
| 每帧主线程回调耗时 p95 / 最大 | 0.2 / 0.4ms |
| long-animation-frame 条数 / 最大 | 0 / 0ms |
| 桌面与纸面画布重绘次数 | 0 |
| 页码结果 | 2 / 2 |

本机 headless Chromium 在空闲状态下每约 10–12 帧出现一次 33.3ms 的 rAF 间隔（空闲探针 40 帧内出现 3 次），翻页期间帧间隔分布与空闲节奏一致；主线程每帧渲染工作 p95 为 0.2ms，低于 16.7ms 预算，长任务为 0。CSS 方案在同一测试中拖动与预览阶段产生 33–50ms 重绘帧，WebGL 方案在相同指针轨迹的拖动阶段无慢帧。

## 6. 验收与交付数据

### 6.1 验证结果

- 构建：WSL 内 Node `v22.23.4`，`astro build` 生成 9 个页面到 `dist/`。
- `npm run perf:verify -- --out perf-results/verify.json`：**71 项通过，0 项失败**。原有 44 项全部通过；新增 27 项：
  - 导航：desktop/mobile 各自 7/7 外壳 DOM 持久、纸张/内容/书签/顶栏矩形偏差 0.00px、过渡帧顶栏可见且无 layout-shift、过渡期间画布重绘 0 次、探针无运行时错误。
  - 几何：三个视口全路由纸张偏差 0.00px、宽高比误差 0.0039% / 0.0027% / 0.0020%（阈值 1px、0.1%）、纸张与书签均在视口内、水平溢出 0。
  - 分页：桌面与移动全部 9 路由内容恰好出现一次、无溢出、文章页数 >1；视口缩放 1440→390→1440 内容一致且重排；搜索过滤、清空、31 条结果动态分页 11 页无溢出且输入焦点保持在 `#q`；键盘 PageDown/ArrowRight 到达末页；DOM 焦点跨页时当前页跟随切换。
  - 翻页：悬停预览显示 `curl-gl`、离开后卷边关闭；慢速拖动取消回到原页；帧间隔 p95 33.3ms / 均值 20.45ms / 最大 33.4ms（空闲 p95 33.3ms）；每帧主线程耗时 p95 0.2ms、LoAF 0；画布重绘 0；触摸滑动 390×844 下进度 0.44 显示 `curl-gl` 并翻到 2/2；`prefers-reduced-motion` 悬停无卷边且点击/按键直接切页（无 `.curl-css` / `.curl-gl` / 活动翻转层）。
- `npm run perf:measure` 生产构建 4 profile × 11 用例 × 3 轮共 132 次采样全部有效（`perf-results/final-a3.json`），详细对比见第 6.2 节。

### 6.2 导航性能采样（perf:measure）

`npm run perf:measure` 132 次采样全部有效（`perf-results/final-a3.json`，Node 22.23.4）；作为改动前对照列出本仓库上一版生产构建的 `perf-results/final.json`（同为 132 次采样，中位数，单位 ms）：

| profile | 版本 | 可见绘制 reveal | after-swap | 过渡结束 vtEnd | 最大帧间隔 | >50ms 帧 | LoAF 最大 | 画布空闲单次重绘 | 过渡画布总耗时 | CLS | 路径校验 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| desktop-slow | 上一版 | 434.1 | 266.9 | 685.0 | 150.0 | 4 | 138.4 | 25.9 | 0 | 0 | 33/33 |
| desktop-slow | 本次 | 511.9 | 294.5 | 723.1 | 200.0 | 5 | 177.6 | 32.1 | 0 | 0 | 33/33 |
| desktop-fast | 上一版 | 243.4 | 109.7 | 496.0 | 149.9 | 3 | 125.6 | 25.5 | 0 | 0 | 33/33 |
| desktop-fast | 本次 | 306.4 | 139.2 | 514.9 | 166.6 | 3 | 135.5 | 31.7 | 0 | 0 | 33/33 |
| mobile-slow | 上一版 | 400.6 | 294.3 | 583.9 | 166.7 | 1 | 129.5 | 39.4 | 0 | 0 | 33/33 |
| mobile-slow | 本次 | 484.6 | 343.0 | 667.9 | 250.0 | 1 | 191.4 | 48.2 | 0 | 0 | 33/33 |
| mobile-fast | 上一版 | 259.6 | 141.3 | 442.9 | 183.2 | 1 | 134.9 | 39.1 | 0 | 0 | 33/33 |
| mobile-fast | 本次 | 366.9 | 205.8 | 543.8 | 250.0 | 1 | 204.3 | 48.9 | 0 | 0 | 33/33 |

本次生产构建全部 132 次采样 `OK`、路径校验通过、CLS 均为 0；过渡期间画布重绘总耗时的中位数为 0，132 个样本中 128 个为 0，4 个 `mobile-slow/mobile-fast back-archive` 样本各有 1 次 45.3–47.6ms 的旧页 rAF 画布回调（上一版生产构建有 24 个样本在过渡窗口内出现 20.4–98.3ms 的画布重绘，集中在 back/forward 用例）。可见绘制时间比上一版增加约 46–107ms，交换后任务增加约 27–64ms，来源是交换后同步完成隐藏测量容器分页与内容槽 DOM 重组，使新页快照与最终分页布局保持一致；画布空闲单次重绘增加约 4–11ms，来源是 A3 纸张更高、纸面 ASCII 网格单元数增加。

### 6.3 数据文件

- 闪动：`perf-results/flicker-baseline.json`、`flicker-final.json`，截图 `perf-results/screenshots/flicker-baseline/`、`flicker-final/`、对比拼图 `flicker-compare-desktop.jpg`、`flicker-compare-mobile.jpg`。
- 几何：`perf-results/geometry-baseline.json`、`geometry-final.json`。
- 分页：`perf-results/paginate-bench.json`、`perf-results/verify.json#pagination`。
- 翻页：`perf-results/controls.json`、`perf-results/curl-compare.json`、`perf-results/screenshots/curl-compare/`、`perf-results/flip-trace.json`、`perf-results/verify.json#flip`。
- 生产测量：`perf-results/final-a3.json`、`perf-results/verify.json`（71 项）。