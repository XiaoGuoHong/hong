# 页面切换性能测量与原型

本目录包含针对生产构建产物（`npm run build` 生成的 `dist/`，通过 `astro preview` 访问）的 Playwright 测量脚本、原型构建脚本、trace 分析与功能验收脚本。所有原始结果保存在仓库根目录的 `perf-results/`。

## 环境

- Node.js >= 22.23.4（Astro 7 要求）
- Playwright 1.64.0，Chromium revision 1248（`npx playwright install chromium`）
- Linux 下若无系统库 `libnspr4`、`libnss3`、`libasound2`，Chromium 无法启动，需要安装 Playwright 依赖或在本地解包这些库并通过 `LD_LIBRARY_PATH` 指向

## 固定测量条件

`tools/perf/cases.mjs` 定义四组固定 profile：

| profile | 视口 | DPR | CPU 节流 | 网络 |
| --- | --- | --- | --- | --- |
| desktop-slow | 1440×900 | 1 | 4x | Slow 4G（RTT 150ms，下行 1.6Mbps，上行 750kbps） |
| desktop-fast | 1440×900 | 1 | 4x | 无节流 |
| mobile-slow | 390×844（isMobile + hasTouch） | 2 | 6x | Slow 4G |
| mobile-fast | 390×844（isMobile + hasTouch） | 2 | 6x | 无节流 |

每组采样使用全新的浏览器上下文（空 HTTP 缓存、字体缓存、预取缓存），先直达来源页并等待 `load`、`document.fonts.ready`、网络静默 450ms 与 350ms 稳定期，再执行站内点击、`goBack` 或 `goForward`。站内跳转用例覆盖：`/ → /archive`、`/ → /blog/example`、`/archive → /blog/example`、`/blog/example → /blog`、`/blog → /tags`、`/tags → /search`、`/search → /about`、`/about → /`、`/404.html → /`，以及先建立 `/ → /archive → /blog/example` 历史后的浏览器后退与前进。移动端遇到顶栏导航隐藏时，先在准备阶段打开 `.nav-fab` 菜单再点击链接。

## 指标定义

所有时间戳用浏览器 `performance.timeOrigin + performance.now()` 取绝对时间，跨文档导航（MPA）通过 `sessionStorage` 传递起始时间。`tools/perf/instrument.js` 在每个文档启动前注入，记录：

- `firstContentRevealMs`（点击到新页面首帧可见绘制）：点击/遍历起点到新页面视图过渡伪元素 `::view-transition-new(content)`（或 `root`）的计算 `opacity` 首次超过 0.01 的 rAF 帧时间；无视图过渡时取交换后首个 rAF 帧。`revealMode` 记录检测方式。
- `astro:before-preparation`、`astro:after-preparation`、`astro:before-swap`、`astro:after-swap`、`astro:page-load` 相对起点的毫秒时间。
- `vtFirstActiveMs`、`vtAnimStartMs`、`vtEndMs`、`transitionMs`（过渡活跃期结束时间）、`swapToVtAnimStartMs`（交换完成到过渡动画真正开始的空档）。
- 过渡窗口 `[start, vtEnd]` 内 rAF 帧间隔：`frameMeanIntervalMs`、`frameP95IntervalMs`、`maxFrameGapMs`、`longFrames50`（>50ms 的帧间隔数）、`longFrames100`。
- `long-animation-frame`（LoAF）条目：`loafCountTransition`、`loafMaxDurationMs`、`loafMaxBlockingMs`、`loafTotalMsTransition`，以及原始 `scripts` 归因。
- `layout-shift` 条目：`layoutShiftSum`（全部条目）、`cls`（排除 `hadRecentInput`）、过渡期间/之后分解。
- 网络瀑布（CDP `Network`）：每个请求的 `startEpoch`、响应头到达、完成时间、状态、类型、缓存标志（`fromPrefetchCache` / `fromDiskCache` / `servedFromCache`）、传输字节；汇总 `htmlRequest`、`prefetchHit`（严格预取缓存命中）、`prefetchReuse`（目标 URL 在点击前有预取请求且导航 HTML 只传了响应头或命中缓存）、`navFontCount`、`navFontBytes`、`prefetchDuringCount`（导航期间又发出的重复预取）。
- 笔记本画布耗时：包装 `requestAnimationFrame`、`ResizeObserver` 与 `CanvasRenderingContext2D.putImageData`，记录每次包含 `putImageData` 的笔记本重绘回调总耗时与 `putImageData` 耗时；`canvasIdleMeanMs` 为点击前最近 30 次重绘的均值，`canvasDuringTotalMs`/`canvasDuringMaxMs` 为过渡窗口内耗时，`canvasDuringResizeMaxMs` 为交换后首次 `ResizeObserver -> fit() -> draw()` 的同步耗时。
- 原始数据还保留每帧 `{ts, cb, path, vt, op, old, swapped, an}`、完整 LoAF、layout-shift、画布调用、资源计时、网络请求列表。

## 运行

```bash
# 完整矩阵（4 profile × 11 用例 × 3 轮，并发 3，脚本会自动启动 astro preview）
npm run perf:measure -- --run final --out perf-results/final.json --profiles all --cases all --rounds 3 --concurrency 3

# 子集与 trace
npm run perf:measure -- --run trace-baseline --out perf-results/trace-baseline.json \
  --profiles desktop-slow,mobile-slow --cases home-archive,article-blog --rounds 1 --concurrency 1 \
  --trace "desktop-slow:home-archive:1,mobile-slow:home-archive:1" --traceDir perf-results/traces/baseline

# 汇总对比与逐用例明细
npm run perf:compare -- perf-results/baseline.json perf-results/final.json --detail

# DevTools trace 分析
npm run perf:trace -- perf-results/traces/baseline/desktop-slow-home-archive-r1.json.gz --out perf-results/traces/baseline/summary.json

# 功能验收（路由、前进后退、刷新、reduced-motion、主题、移动菜单、搜索）
npm run perf:verify -- --out perf-results/verify.json

# 导航结构、重复目的地、可达性与无障碍审计（9 路由 × 3 视口）
npm run perf:nav-audit -- --tag production --out perf-results/nav-audit/production.json

# 背景光效基准（固定 profile × 60 秒 CPU/内存曲线，含行为检查）
npm run perf:light-bench -- --variant light-gl --dist perf/variants/light-gl/dist \
  --profiles desktop-slow,mobile-slow --curve-sec 60 --out perf-results/light/light-gl.json

# DPR 截图背景细节指标（PIL + numpy，仅开发分析使用）
python3 tools/perf/sharpness.py 1440 900 perf-results/light/shots/baseline-desktop-slow.png
```

`--base-url http://127.0.0.1:4321` 可复用已启动的服务，不传时脚本自行启动 `astro preview` 并在结束时关闭。

## 原型开关

构建时通过 `PUBLIC_PERF_VARIANT` 传入 `+` 分隔的 token；`tools/perf/run-variant.mjs` 把单个原型构建到 `perf/variants/<name>/dist` 并可选调用同一测量脚本：

```bash
# 仅构建
npm run perf:variant -- --variant "canvas-cache" vt-cache

# 构建并用 probe 子集测量（2 profile × 3 用例 × 2 轮）
npm run perf:variant -- --variant "canvas-cache" canvas-cache --measure \
  --profiles desktop-slow,mobile-slow --cases home-archive,article-blog,tags-search \
  --rounds 2 --concurrency 2

# 构建并运行光效基准（写入 perf-results/light/<name>.json）
npm run perf:variant -- light-gl --variant "vt-main+font-subset+font-preload+prefetch-none+style-crossfade+tempo-standard+ind-fade+light-gl+nav-chrome" \
  --light-bench --profiles desktop-slow,mobile-slow --curve-sec 60
```

token 一览：

- 预取：`prefetch-none`、`prefetch-viewport`、`prefetch-load`、`prefetch-tap`（默认 hover 由 ClientRouter 提供）
- 过渡范围：`vt-main`（自定义 CSS，main 全快照）、`vt-sheet`（仅 `.sheet` 纸面）、`vt-root`（根快照）
- 画布：`canvas-pause`（过渡期间暂停，结束后恢复）、`canvas-cache`（缓存桌面画布位图并快速贴图）、`canvas-persist`（桌面画布移出 main 持久存在）、`canvas-persist+canvas-pause`、`canvas-exclude`（快照捕获时隐藏画布）、`canvas-light`（旧版低刷新率 token，仅用于复现基线构建）
- 背景光效：`light-2d`（优化分辨率预算的 2D 像素循环，每帧 putImageData）、`light-gl`（WebGL 片元着色器，低分辨率缓冲后由 CSS 平滑放大）、`light-css`（纯 CSS 合成层渐变光斑）
- 导航结构：`nav-chrome`（顶栏主导航 + 桌面装饰书签 + 移动菜单）、`nav-tabs`（书签作为唯一主导航，移除顶栏导航与移动菜单）、`nav-merged`（桌面顶栏 + 装饰书签，移动端书签合并为导航）
- 字体：`font-subset`、`font-subset+font-preload`、`font-optional`、`font-optional+font-preload`、`font-metrics`
- 路由：`mpa-vt`（移除 ClientRouter 与预取，改用跨文档 `@view-transition`）
- 过渡样式/节奏/指示器：`style-fade` / `style-crossfade` / `style-slide` / `style-paper`；`tempo-quick` / `tempo-standard` / `tempo-gentle`；`ind-instant` / `ind-fade` / `ind-slide`，也可用环境变量 `PUBLIC_VT_STYLE`、`PUBLIC_VT_TEMPO`、`PUBLIC_NAV_INDICATOR` 覆盖。

## 偏好预览

```bash
npm run perf:preview            # 构建含 preview 开关与推荐基础设施的 dist，监听 127.0.0.1:4402
```

打开 `http://127.0.0.1:4402/` 后通过 URL 参数组合切换：`?vt=fade|crossfade|slide|paper&tempo=quick|standard|gentle&indicator=instant|fade|slide`。参数写入 `sessionStorage`，之后站内跳转保持同一套选择；不带参数的默认值来自当前构建配置。

## 字体子集

`src/assets/fonts/` 下的两个 WOFF2 由 `tools/fonts/build-subset.py` 从官方 LXGW WenKai v1.530（Regular + Medium，对应原 700 字重槽位）生成，字符集取 `src/` 与 `dist/` 中出现的全部字符（当前 477 个）：

```bash
python3 tools/fonts/build-subset.py /path/LXGWWenKai-Regular.ttf /path/LXGWWenKai-Medium.ttf
```

新增文章或界面文案后需要重新生成，避免新字符回退到系统字体。`font-subset` 通过 `astro.config.mjs` 的 Vite alias 替换原始 `lxgw-wenkai-webfont` 的两份 CSS，因此构建产物不再包含 194 个 `@font-face`。

## 生产默认配置

不设置 `PUBLIC_PERF_VARIANT` 时，`src/lib/production-tokens.mjs` 决定生产构建特性：`vt-main`、`canvas-cache`、`font-subset`、`font-preload`、`prefetch-none`、`style-crossfade`、`tempo-standard`、`ind-fade`、`light-gl`、`nav-chrome`。对应实现：

- `Base.astro` / `Notebook.astro`：顶栏、装订、纸张、行格、右侧书签、桌面光效通过 `transition:persist` 保持同一 DOM；只有 `.page-content` 作为视图过渡命名区域（`src/styles/transitions.css`）。几何 token 写入带 `data-astro-transition-persist="geometry"` 的 `<style>`，纸张按 `aspect-ratio: 297 / 420` 在 `Base.astro` 内按视口计算一次。
- `chrome.ts` / `notebook.ts` / `paginate.ts` / `turn.ts` / `curl.ts` / `bitmap.ts`：导航准备阶段暂停背景光效，过渡期间零画布重绘；交换后在动画之外恢复并重排分页。背景光效在 `notebook.ts` 中按 token 选择 2D/WebGL/CSS 实现，纸面 ASCII 画布已移除。分页用隐藏测量容器按行格切分，标题与后文、代码块、列表项、时间线条目、标签分组保持完整；翻页使用预渲染位图与持久 WebGL 网格卷曲，热区悬停滞回 12px / 90ms，弹簧 300/32/1，支持点击、拖动、触摸滑动与方向键 / PageUp / PageDown，`prefers-reduced-motion` 直接切页。
- `astro.config.mjs`：生产与 `font-subset` 变体通过 Vite alias 用两份 `src/styles/fonts-subset-*.css` 替换原始 194 个 `@font-face` 的包 CSS；生产设置 `prefetch: false`。
- 偏好原型开关 `preview-switches.ts` 仅当 token 含 `preview` 时加载，生产构建不包含该脚本。

完整对比数据与结论见 `perf-results/REPORT.md`。

## A3 几何、分页与翻页测量

新增脚本与用途：

```bash
# 全路由 A3 纸张矩形、宽高比与视口适配（1440x900 / 390x844 / 844x390）
node tools/perf/geometry.mjs --out perf-results/geometry-final.json

# /blog、/archive、/tags 互切逐帧记录（desktop-slow、mobile-slow）：rAF 帧、layout-shift、LoAF、画布耗时、screencast 截图
node tools/perf/flicker.mjs --profiles desktop-slow,mobile-slow --out perf-results/flicker-final.json --shots-dir perf-results/screenshots/flicker-final

# 分页算法（行切分 vs 整块）与缓存基准
node tools/perf/paginate-bench.mjs --out perf-results/paginate-bench.json

# 卷曲渲染对比（?curl=css 与 ?curl=webgl，同一指针轨迹）
node tools/perf/curl-compare.mjs --out perf-results/curl-compare.json --shots-dir perf-results/screenshots/curl-compare

# 弹簧参数与热区滞回实测
node tools/perf/controls-bench.mjs --out perf-results/controls.json
```

`perf:verify` 现包含 71 项断言：保留原有 44 项，新增持久外壳 DOM 同一性与矩形稳定、过渡期间零画布重绘、三视口全路由几何偏差 ≤1px 且宽高比误差 <0.1%、分页内容恰好一次且无溢出、缩放重排、搜索动态重排、键盘可达末页与焦点切页、reduced-motion 无卷曲、翻转帧间隔 p95 / 主线程帧回调 / 长任务 / 零画布重绘、触摸滑动翻页。完整数据与结论见 `perf-results/REPORT-A3.md`。
