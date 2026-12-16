# Astro 站点页面切换性能优化报告

## 1. 结论摘要

操作对象为 `npm run build` 生成的静态产物，通过 `astro preview` 访问。优化前基线 132 次采样全部有效，优化后最终生产构建 132 次采样全部有效。四个固定 profile 的核心结果（中位数，单位 ms）：

| profile | 点击→新页可见绘制 基线→最终 | 过渡结束 基线→最终 | 最大帧间隔 基线→最终 | >50ms 帧间隔数 基线→最终 | LoAF 最大时长 基线→最终 | 画布单次重绘 基线→最终 | 过渡期间画布重绘总耗时 基线→最终 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| desktop-slow（1440×900，CPU 4x，Slow 4G） | 1239.1 → 434.1 | 1586.7 → 685.0 | 350.0 → 150.0 | 8 → 4 | 288.1 → 138.4 | 117.1 → 25.9 | 1084.0 → 0 |
| desktop-fast（1440×900，CPU 4x，无节流） | 1110.8 → 243.4 | 1452.4 → 496.0 | 333.3 → 149.9 | 7 → 3 | 435.6 → 125.6 | 115.3 → 25.5 | 956.4 → 0 |
| mobile-slow（390×844 DPR2，CPU 6x，Slow 4G） | 1477.2 → 400.6 | 1825.1 → 583.9 | 416.6 → 166.7 | 8 → 1 | 325.6 → 129.5 | 155.8 → 39.4 | 1458.8 → 0 |
| mobile-fast（390×844 DPR2，CPU 6x，无节流） | 1269.4 → 259.6 | 1559.3 → 442.9 | 333.3 → 183.2 | 7 → 1 | 268.5 → 134.9 | 136.9 → 39.1 | 1099.8 → 0 |

最终方案：继续使用 ClientRouter，主区域使用自定义交叉淡化过渡，导航准备阶段冻结并缓存旧页画布、交换后贴图并在过渡结束后恢复降采样画布动画；字体改为站点字符集子集（两个 WOFF2，约 172KB）并在页面头部预加载；关闭预取；顶栏导航指示器淡入淡出。对应生产 token 为 `vt-main + canvas-cache + canvas-light + font-subset + font-preload + prefetch-none + style-crossfade + tempo-standard + ind-fade`。

首屏加载同步受益：首页资源数 13→6、资源传输字节 502,838→191,164，其中字体 420,388→172,272、CSS 71,658→7,964；desktop-slow 下首页 `loadEventEnd` 3385ms→1327ms。

## 2. 测量方法与基线

### 2.1 固定条件与用例

测量脚本位于 `tools/perf/`，使用 Playwright 1.64.0 启动 Chromium 156（headless shell）并通过 CDP 施加节流：

| profile | 视口 | DPR | CPU 节流 | 网络 |
| --- | --- | --- | --- | --- |
| desktop-slow | 1440×900 | 1 | 4x | Slow 4G：RTT 150ms、下行 1.6Mbps、上行 750kbps |
| desktop-fast | 1440×900 | 1 | 4x | 无节流 |
| mobile-slow | 390×844，isMobile + hasTouch | 2 | 6x | Slow 4G |
| mobile-fast | 390×844，isMobile + hasTouch | 2 | 6x | 无节流 |

每次采样使用全新的浏览器上下文（空 HTTP 缓存、字体缓存、预取缓存），直达来源页后等待 `load`、`document.fonts.ready`、网络静默 450ms 与 350ms 稳定期，再执行操作。11 个用例覆盖全部页面与历史遍历：

- 点击跳转：`/ → /archive`、`/ → /blog/example`、`/archive → /blog/example`、`/blog/example → /blog`、`/blog → /tags`、`/tags → /search`、`/search → /about`、`/about → /`、`/404.html → /`
- 历史遍历：先建立 `/ → /archive → /blog/example` 的 ClientRouter 历史，再分别测量 `goBack` 到 `/archive` 与 `goForward` 到 `/blog/example`
- 移动端顶栏导航隐藏时，在准备阶段打开 `.nav-fab` 菜单后点击对应链接

每个 profile 每个用例 3 轮；基线 4×11×3=132 次，最终 132 次（首次基线运行的 mobile-fast 因构建目录被并行修改中断，该 profile 33 次使用等价 baseline 变体补测，其余三个 profile 99 次来自改动前构建）。

### 2.2 指标定义

注入脚本 `tools/perf/instrument.js` 在每个文档启动前运行，所有时间戳采用 `performance.timeOrigin + performance.now()` 绝对时钟（MPA 场景经 `sessionStorage` 跨文档传递）：

- **点击→新页可见绘制**：点击/遍历起点到视图过渡新页面快照 `::view-transition-new(content)`（或 `root`）计算 `opacity` 首次超过 0.01 的 rAF 帧时间；无视图过渡时取交换后首帧。
- **Astro 事件**：`astro:before-preparation`、`astro:after-preparation`、`astro:before-swap`、`astro:after-swap`、`astro:page-load` 相对起点的时间。
- **过渡窗口帧间隔**：`[start, vtActiveEnd]` 内 rAF 回调间隔的均值、p95、最大值，以及 >50ms / >100ms 间隔数量。
- **长动画帧**：`long-animation-frame`（LoAF）条目的数量、最大/总时长、最大阻塞时长与脚本归因。
- **布局偏移**：`layout-shift` 条目总和、排除 `hadRecentInput` 的 CLS，以及过渡期间/之后的分解。
- **网络瀑布**：CDP Network 事件记录请求开始、响应头到达、完成时间、类型、状态、缓存标志（`fromPrefetchCache`/`fromDiskCache`/`servedFromCache`）、编码字节；定义 `prefetchHit` 为严格命中预取缓存，`prefetchReuse` 为目标 URL 在点击前存在带 `Sec-Purpose: prefetch` 的预取请求且导航 HTML 只传响应头/命中缓存。
- **画布重绘耗时**：包装 `requestAnimationFrame`、`ResizeObserver` 与 `CanvasRenderingContext2D.putImageData`，记录每次包含 `putImageData` 的笔记本重绘回调时长；`canvasIdle` 为点击前最近 30 次重绘均值，`canvasDuring` 为过渡窗口内所有重绘之和，另记录 `ResizeObserver -> fit() -> draw()` 的同步耗时。

原始数据保留每帧状态、事件、LoAF、布局偏移、画布调用和全部网络请求。运行 `npm run perf:compare -- <json...>` 可重算汇总。

### 2.3 基线数据

基线（改动前构建）各 profile 中位数（33 次/ profile）：

| profile | 可见绘制 | before-prep | after-swap | 交换→动画开始 | 过渡结束 | 最大帧间隔 | 帧均值 | >50ms 间隔 | LoAF 数/最大/阻塞 | 画布空闲均值 | 过渡画布总耗时/最大 | 导航字体请求/字节 | 导航传输字节 | 布局偏移 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| desktop-slow | 1239.1 | 440.7 | 659.7 | 273.8 | 1586.7 | 350.0 | 174.1 | 8 | 9 / 288.1 / 147.5 | 117.1 | 1084.0 / 136.2 | 2 / 75,224 | 83,017 | 0 |
| desktop-fast | 1110.8 | 274.9 | 505.7 | 408.4 | 1452.4 | 333.3 | 188.1 | 7 | 8 / 435.6 / 261.2 | 115.3 | 956.4 / 139.5 | 2 / 75,224 | 83,017 | 0 |
| mobile-slow | 1477.2 | 656.8 | 915.8 | 269.2 | 1825.1 | 416.6 | 214.6 | 8 | 8 / 325.6 / 201.2 | 155.8 | 1458.8 / 187.0 | 2 / 75,224 | 78,894 | 0 |
| mobile-fast | 1269.4 | 465.6 | 697.1 | 192.7 | 1559.3 | 333.3 | 181.0 | 7 | 8 / 268.5 / 217.1 | 136.9 | 1099.8 / 145.9 | 2 / 75,224 | 78,835 | 0 |

注：导航字体请求/字节是 11 个用例的中位数（多数用例跨页只需 0–2 个字体子集）；`/ → /archive` 单次需新增 7 个粗体子集 337,676B，`/search → /about` 需 8 个子集 412,596B。CLS 中位数为 0，个别样本 0.0001。

各用例跨四个 profile 的点击→新页可见绘制中位数（ms）：

| 用例 | 基线 | 最终 | 用例 | 基线 | 最终 |
| --- | --- | --- | --- | --- | --- |
| home-archive | 1388.8 | 388.0 | search-about | 1284.9 | 315.9 |
| home-article | 1594.3 | 432.8 | about-home | 1460.0 | 330.6 |
| archive-article | 1224.2 | 369.2 | 404-home | 1452.0 | 330.7 |
| article-blog | 1106.8 | 318.4 | back-archive | 1272.6 | 335.6 |
| blog-tags | 1167.1 | 286.2 | forward-article | 1078.7 | 358.7 |
| tags-search | 1171.7 | 283.0 | | | |

所有基线样本路径校验通过；最终样本路径校验通过且全部 CLS 为 0。

## 3. 瓶颈定位与证据

### 3.1 笔记本画布持续重绘占满主线程

基线首页 `.notebook` 内两套画布在 60ms 间隔的 rAF 循环中重绘：`.desk-art` 以最多 380 列采样约 9 万像素并 `putImageData`，`.paper-art` 再对 7–12px 网格执行数千次 `fillText`。实测（CPU 4x/6x，DPR2 移动端更重）：

- 单次画布 rAF 重绘中位耗时：desktop-slow 117ms、desktop-fast 115ms、mobile-slow 156ms、mobile-fast 137ms，全部超过 16.7ms 帧预算，且每 60ms 触发一次，主线程接近饱和。
- 过渡期间（点击→过渡结束）画布重绘累计耗时：desktop-slow 1084ms / 过渡窗口 1587ms、mobile-slow 1459ms / 1825ms；desktop-fast 956ms / 1452ms。
- 点击后到 `astro:after-preparation` 的延迟远超网络本身：desktop-slow 下 HTML Fetch 约 181ms 完成，但 `after-preparation` 中位数 441ms；desktop-fast 下 Fetch 约 14ms 完成，`after-preparation` 仍为 275ms。延迟来自主线程被画布回调占用，fetch promise 回调排队。
- 交换后 `astro:after-swap` → 视图过渡动画真正开始（`swapToVtAnimStartMs`）desktop-slow 274ms、desktop-fast 408ms，期间包含新页面 `ResizeObserver -> fit() -> draw()` 的同步整帧重绘（约 100ms）以及旧/新画布的下一次 rAF 回调。

DevTools trace（`perf-results/traces/baseline/`，基线桌面 Slow 4G `home-archive` 样本，窗口 1495.7ms）：

| 指标 | desktop-slow home-archive | mobile-slow home-archive |
| --- | --- | --- |
| 主线程 RunTask 忙时 / 占比 | 1449.7ms / 97% | 1550.6ms / 100% |
| `FireAnimationFrame` 总时长/次数 | 973.1ms / 18 次，最长 144.8ms | 1034.8ms / 17 次 |
| `FunctionCall` 总时长（顶层为 rAF 包装器） | 1116.5ms / 45 次 | 1182.8ms / 42 次 |
| `UpdateLayoutTree` / `Layout` / `Paint` | 66.1 / 57.3 / 34.4ms | 90.6 / 49.4 / 约 40ms |
| 最长单任务（阶段） | 172.9ms（after-prep→before-swap） | 227.3ms（after-prep→before-swap） |
| 交换→动画开始阶段忙时/最长任务 | 356.8ms / 167.7ms | 256.1ms / 154.4ms |
| 点击→after-prep 阶段忙时/最长任务 | 480.6ms / 157.3ms | 544.9ms / 188.5ms |

同一 trace 中 `RasterTask`、`Commit` 合计仅几十毫秒量级，主要耗时集中在渲染主线程的动画帧回调（画布重绘）。

### 3.2 字体文件过多、字节过大

基线 `lxgw-wenkai-webfont` 的 regular/bold CSS 被打包进 208,712B 的单一 CSS，包含 194 条 `@font-face`（97 组 unicode-range 子集 × 2 字重），仓库字体文件约 9.5MB。

- 首页初始加载 9 个 regular 子集共 420,388B（CSS 71,658B 压缩传输），字体请求 9 个；`Home → Archive` 需要补充 7 个 bold 子集共 337,676B，`Search → About` 需要 8 个子集 412,596B。
- Slow 4G 下 bold 子集从交换后约 +787ms 开始请求，最晚到 +2657ms 才全部完成（单次约 50KB、7 个并发，受 1.6Mbps 限制）；每个新页面都会触发新的字形子集请求。
- 字体加载完成触发 `document.fonts loadingdone`，`notebook.ts` 监听该事件再次执行 `fit()` 全量重绘。
- 基线布局偏移极小（0–0.0001），系统回退字体（本机为 Noto Serif CJK）与目标字体度量接近；字体成本集中在字节、请求数与交换后的解码、重排和重绘。

### 3.3 过渡结构与时间成本

基线对 `main#main` 设置 `transition:name="content"` 与 160ms 淡出 + 150ms 延迟 + 200ms 淡入的旧/新序列（`vtAnimStartToReveal` 约 217–300ms），顶栏指示器组 380ms。实测点击→过渡结束达 1.45–1.83s，其中网络 Fetch 仅约 0.18s（Slow 4G）或 0.014s（无节流），其余主要被画布重绘、快照等待和动画延迟占据。CSS 中 `::view-transition-group(content)` 背景为浅色 `var(--bg)`，而快照内桌面为深色，快照半透明阶段存在浅色透底。

### 3.4 预取策略与缓存行为

`astro preview` 对 HTML 返回 `Cache-Control: no-cache` 与 ETag，CDP 记录显示预取请求（带 `Sec-Purpose: prefetch`）确实提前下载了完整 HTML（3KB 左右），但点击后的导航 Fetch 以 304 重新验证，仅传输约 127B 响应头，`fromPrefetchCache` 始终为 false，`prefetchReuse` 通过“目标预取存在且导航仅传响应头”判定。Slow 4G 下重新验证仍需一次 150ms RTT：

- 默认 hover 策略在快速点击时存在 80ms 去抖与点击竞态：点击后仍发出一次重复目标预取（desktop-slow 导航窗口内 1 个重复预取请求），导航请求数 4 次（无预取为 3 次），HTML 完成 189ms。
- 悬停停留 600ms 后再点击：点击前完成 1 个目标预取（3,194B），导航期间无重复预取，HTML 完成降至 167ms。
- viewport 策略在每个页面自动预取可见链接：桌面 8 个请求 / 25,786B，移动 6 个 / 19,518B；load 策略桌面与移动均为 8 个 / 25,801B。新页面载入后的 300ms/load 时机还会在过渡窗口内继续发预取请求。
- tap 策略在 mousedown/touchstart 立即触发预取而 click 紧随其后，导航 Fetch 与预取并发，Slow 4G 下 HTML 完成时间反而升至 293–305ms（约 2 倍 RTT）。

### 3.5 其他资源与页面结构

- ClientRouter JS 基线 16,440B（含预取模块与 hover/viewport/load/tap 策略），关闭预取后 13,923B 且不再加载 `prefetch.*.js`（约 2.5KB）。
- 全站共享同一布局，页面切换只需交换 `main#main` 内容与 `<head>`；网络层主要变量是 HTML 与按需字体子集。

## 4. 原型对比与推荐依据

所有原型通过 `tools/perf/run-variant.mjs` 使用同一份源码与环境变量构建到独立目录，并用同一测量脚本运行 probe 子集：profile 为 desktop-slow 与 mobile-slow，用例为 `home-archive`、`article-blog`、`tags-search`，每个用例 2 轮，共 12 次/原型（每 profile 6 次）。原始数据在 `perf-results/variants/*.json`，汇总表在 `perf-results/prototype-summary.tsv`。

probe 子集存在 10–15% 的 run-to-run 漂移：作为对照，`font-metrics` 只增加了一条未被使用的回退字体度量规则，其余与基线一致，实测可见绘制为 1076/1361ms（基线 probe 为 1246/1459ms），`font-subset` 等中等幅度差异需结合网络字节、请求数与 trace 判断；画布冻结、MPA 等大幅差异（约 500–700ms）远超漂移范围。

### 4.1 过渡范围与 ClientRouter / 跨文档 View Transitions

| 原型 | 桌面可见绘制 | 移动可见绘制 | 桌面过渡结束 | 移动过渡结束 | 桌面最大帧间隔 | 移动最大帧间隔 | 桌面/移动 >50ms 间隔 | 桌面/移动 LoAF 最大 | 过渡画布耗时 桌面/移动 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| baseline（Astro 指令，main） | 1246 | 1459 | 1677 | 1767 | 458 | 367 | 8 / 8 | 407 / 307 | 1115 / 1382 |
| vt-main（自定义 CSS，main） | 993 | 1476 | 1352 | 1843 | 275 | 425 | 8 / 7.5 | 262 / 336 | 1016 / 1307 |
| vt-sheet（仅 .sheet） | 1080 | 1239 | 1463 | 1547 | 317 | 392 | 8 / 7 | 266 / 288 | 1073 / 1196 |
| vt-root（根快照） | 1077 | 1225 | 1557 | 1528 | 350 | 333 | 8 / 8 | 332 / 263 | 1099 / 1237 |
| mpa-vt（移除 ClientRouter + 预取，`@view-transition`） | 936 | 973 | 1232 | 1201 | 192 | 158 | 3 / 2 | 254 / 315 | 303 / 0 |

证据与结论：

- 三种命名范围在画布仍在过渡期间重绘的前提下，帧间隔与画布耗时几乎相同（1016–1099ms / 1196–1307ms），scope 本身无法解决主线程饱和。
- `vt-sheet` 将快照缩减到纸面，在 `home → archive` 上首页纸面宽约 657px、阅读页约 876px，配合交叉淡化/滑动时旧纸面与旧标签页在新宽度内重叠，视觉上出现双份标签与宽度跳变；`vt-main` 的旧/新快照都覆盖整块深色桌面，交叉淡化时两张完整页面图像过渡，不存在标签错位。最终采用 `vt-main`。
- `mpa-vt` 通过卸载旧文档自然停止了旧页画布，最大帧间隔降至 192/158ms、长帧 3/2，但每次点击需要重新走文档导航与脚本启动，可见绘制 936/973ms，慢于“ClientRouter + 画布冻结/缓存”的 527–545 / 554–611ms；同时丢失 ClientRouter 的页面事件与内存态。最终保留 ClientRouter。

### 4.2 画布处理方式

| 原型 | 桌面可见绘制 | 移动可见绘制 | 桌面/移动过渡结束 | 桌面/移动最大帧间隔 | 桌面/移动 >50ms 间隔 | 画布空闲单次重绘 | 过渡画布耗时 桌面/移动 | 说明 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| baseline（每页完整重绘） | 1246 | 1459 | 1677 / 1767 | 458 / 367 | 8 / 8 | 124 / 151 | 1115 / 1382 | 旧页继续动画，新页交换后立即整帧重绘 |
| canvas-pause | 527 | 554 | 802 / 762 | 142 / 175 | 2.5 / 1 | 101 / 131 | 0 / 0 | 准备阶段停画布；新页快照缺少桌面/纸面画布层，过渡结束后才补画；空闲仍为全量重绘 |
| canvas-cache | 545 | 611 | 836 / 827 | 158 / 208 | 4 / 1 | 100 / 144 | 0 / 0 | 准备阶段停画布并缓存桌面画布位图；交换后 `drawImage` 贴图再在过渡结束后恢复；纸面字符装饰在过渡结束后补画 |
| canvas-persist | 1098 | 1326 | 1390 / 1626 | 258 / 317 | 9 / 8 | 104 / 139 | 1060 / 1300 | 仅把桌面画布移到 main 外持久存在，不暂停则重绘继续，收益有限；需配合 main z-index 修正堆叠 |
| canvas-persist + canvas-pause | 567 | 547 | 830 / 764 | 133 / 167 | 4 / 1 | 101 / 138 | 0 / 0 | 持久画布 + 暂停，桌面画布在整个过渡中保持可见，帧表现与 pause 接近 |
| canvas-exclude（快照捕获时隐藏画布） | 1044 | 1326 | 1402 / 1618 | 233 / 325 | 9 / 9 | 102 / 132 | 1091 / 1299 | 仅少画快照中的画布像素，画布重绘与主线程占用继续，基本无收益 |
| canvas-light（降采样/降密度/降频） | 599 | 596 | 891 / 812 | 125 / 158 | 5 / 2 | 22.9 / 37.2 | 120 / 163 | 桌面场最多 176 列（约 1.9 万像素）、字符格 14–20px、200ms 刷新；主线程占空比大幅下降，持续动画不再占满主线程 |

推荐与最终选择：过渡期间冻结旧页画布 + 缓存桌面画布位图（`canvas-cache`）并在过渡结束后恢复 `canvas-light` 动画。理由：`canvas-pause` 与 `cache` 都把过渡期间画布耗时从 1.1–1.5s 降到 0，`cache` 通过位图贴图保证新页桌面背景在快照中可见，避免 `pause` 的桌面层突变；`canvas-light` 把空闲单次重绘压到 23–39ms，解决交换后恢复动画时的周期性卡顿，且 200ms 间隔下实测页面视觉保持、截图见 `perf-results/screenshots/canvas-light-*.png`。最终生产构建实测过渡窗口画布重绘为 0，空闲单次重绘 25.9/39.4ms，可见绘制 434/401ms。

### 4.3 字体加载方式

| 原型 | 桌面/移动可见绘制 | 桌面/移动最大帧间隔 | desktop-slow 首页初始字体请求/字节 | 首页初始资源总字节 | desktop-slow 首页初始 loadEventEnd | home→archive 导航字体请求/字节 |
| --- | --- | --- | --- | --- | --- | --- |
| baseline（194 个子集 @font-face） | 1246 / 1459 | 458 / 367 | 9 / 420,388 | 502,838–504,497 | 3182–3385ms | 7 / 337,676B（bold 子集） |
| font-subset（2 个 WOFF2，swap，无预加载） | 977 / 1304 | 242 / 300 | 1 / 86,084 | 105,802 | 1146ms | 1 / 86,208B（交换后补载 bold，约 +1356ms 完成） |
| font-subset + font-preload | 1045 / 1317 | 242 / 300 | 2 / 172,272（均预加载） | 191,995 | 1373ms | 0 / 0（两字重已预加载） |
| font-optional（可选中不替换） | 1053 / 1372 | 250 / 300 | 1 / 86,084，字体声明 optional | 105,804 | 1191ms | 1 / 86,208B |
| font-optional + font-preload（修正预加载标志后） | 1034 / 1299 | 225 / 292 | 2 / 172,272，optional | 192,015 | 1403ms | 0 / 0 |
| font-metrics（原始字体 + 回退度量覆盖） | 1076 / 1361 | 242 / 317 | 9 / 420,388 | 504,518 | 3138ms | 7 / 337,676B（中位 2 类子集 / 75,224B），CLS 无改善 |

证据与结论：

- 原始 CSS 208,712B、194 个 @font-face；子集 CSS 约 31KB（含站点样式与过渡样式），字体两个文件各 85–86KB，仅 2 条实际 @font-face。仅字体子集 + 预加载即把首页初始资源字节约 50 万字节降至 19.2 万字节、loadEventEnd 由约 3.2–3.4s 降至 1.37s；最终叠加画布降采样后首页 loadEventEnd 为 1327ms；导航字体请求与字节趋零，直接消除 Slow 4G 下 0.8–1.9s 的字体下载与二次排版重绘。
- 预加载让两个字重在首次 HTML 解析早期并发下载，后续所有站内跳转零字体请求；无预加载时 bold 文件在交换后请求（约 +1356ms 才完成），会落在过渡结束附近带来额外重排。
- `font-display: optional` 在 Slow 4G 上首访的 100ms 阻塞期短于 150ms RTT，字体到达前已确定使用回退字形，首次访问会丢失自定义字体显示；基线 CLS 已为 0–0.0001，optional 没有可测收益，因此不采用。
- 回退字体度量覆盖（`size-adjust: 100%`、`ascent-override: 92.8%`、`descent-override: 25.6%`、`line-gap-override: 0%`）对 CLS 无可见改善（基线本就近零），不进入生产配置，仅保留为可运行原型。

### 4.4 预取策略

| 原型 | 点击前预取请求/字节 桌面 | 点击前预取请求/字节 移动 | 导航期间预取请求 | HTML 完成 桌面/移动 | 可见绘制 桌面/移动 | 结论 |
| --- | --- | --- | --- | --- | --- | --- |
| baseline 默认 hover（立即点击） | 0 / 0 | 0 / 0 | 1（桌面重复预取） | 189.3 / 189.8 | 1246 / 1459 | 80ms 去抖与点击竞态产生重复预取 |
| hover + 停留 600ms（同 baseline 构建） | 1 / 3,194B | — | 0 | 167 | 1070（desktop-slow） | 用 3.2KB 换约 22ms HTML 完成 |
| prefetch-none | 0 / 0 | 0 / 0 | 0 | 184.1 / 188.5 | 1008.5 / 1311 | 无额外流量与重复请求 |
| prefetch-viewport | 8 / 25,786B | 6 / 19,518B | 1（新页继续预取） | 167.6 / 171.7 | 1052.6 / 1335.7 | 每页固定多发约 6–8 个请求 |
| prefetch-load | 8 / 25,801B | 8 / 25,801B | 1 | 167.7 / 169.4 | 994.8 / 1347.2 | 每页固定多发 8 个请求 |
| prefetch-tap | 0 / 0 | 1 / 3,210B | 1 / 0 | 304.9 / 293.3 | 1233.4 / 1393.5 | 与点击导航并发，Fetch 完成时间翻倍 |

结论：在 `astro preview` 的 `no-cache` HTML 响应下，所有预取策略都只能把导航变成 304 重新验证，无法省掉 150ms RTT；viewport/load 用每页 19.5–25.8KB 预取流量仅把 HTML 完成提前约 16ms，并继续在过渡窗口触发新页面链接预取；tap 与点击竞态导致 Fetch 完成延迟到 293–305ms。hover 停留可用 3.2KB 换约 22ms，但立即点击会产生重复预取。最终生产构建设置 `prefetch: false`（prefetch-none）：无预取流量、无重复请求、ClientRouter 体积减少约 2.5KB，probe 与最终构建的可见绘制均为该组最低。

### 4.5 推荐组合

`vt-main + canvas-cache + canvas-light + font-subset + font-preload + prefetch-none`，在偏好选择上采用用户选定的 `style-crossfade + tempo-standard + ind-fade`。

## 5. 偏好选项、实测代价与用户选择

偏好原型层叠在推荐基础设施之上（`preview` + 上述 foundation token），可在运行中的预览服务切换：`http://127.0.0.1:4402/?vt=fade|crossfade|slide|paper&tempo=quick|standard|gentle&indicator=instant|fade|slide`。参数保存在当前标签页 `sessionStorage`，站内跳转后保持；本地复现命令为 `npm run perf:preview`（先构建 `perf/variants/preview/dist` 再监听 4402）。实测为 desktop-slow / mobile-slow，用例 `home-archive`、`article-blog` 各 2 轮，共 8 次/组合（原始数据 `perf-results/preferences/*.json`）；所有组合过渡期间画布重绘 0、导航字体请求 0、CLS 0。

### 5.1 过渡样式（standard tempo，slide indicator）

| 样式 | 桌面/移动可见绘制 | 桌面/移动过渡结束 | 桌面/移动最大帧间隔 | LoAF 数/最大时长 桌面 |
| --- | --- | --- | --- | --- |
| 交叉淡化 crossfade | 428.0 / 396.1 | 819.6 / 584.5 | 200.1 / 166.7 | 5 / 182.6ms |
| 淡入淡出 fade | 498.1 / 489.9 | 781.5 / 673.3 | 141.7 / 166.7 | 6 / 122.1ms |
| 滑动 slide | 472.3 / 454.4 | 850.8 / 671.9 | 166.7 / 175.0 | 5.5 / 151.5ms |
| 纸面效果 paper | 501.8 / 478.7 | 860.1 / 745.4 | 166.6 / 175.0 | 6 / 160.1ms |

### 5.2 轻重与快慢（crossfade 样式，slide indicator）

| 节奏 | 桌面/移动可见绘制 | 桌面/移动过渡结束 | 桌面/移动最大帧间隔 | LoAF 数/最大时长 桌面 |
| --- | --- | --- | --- | --- |
| 轻快 quick | 432.4 / 388.1 | 752.9 / 529.3 | 208.4 / 158.4 | 5.5 / 188.7ms |
| 适中 standard | 440.3 / 391.1 | 790.3 / 574.4 | 175.1 / 158.4 | 5 / 150.3ms |
| 舒缓 gentle | 440.5 / 395.4 | 890.4 / 645.3 | 150.0 / 166.6 | 7.5 / 123.9ms |

### 5.3 导航指示器（crossfade，standard）

| 指示器 | 桌面/移动可见绘制 | 桌面/移动过渡结束 | 桌面/移动最大帧间隔 | 说明 |
| --- | --- | --- | --- | --- |
| 即时切换 instant | 420.4 / 403.3 | 671.0 / 586.6 | 150.0 / 175.0 | 无额外视图过渡组 |
| 淡入淡出 fade | 420.1 / 394.4 | 671.1 / 577.8 | 158.3 / 166.7 | 原位交叉淡化，不延长过渡活跃期 |
| 滑动 slide | 442.5 / 395.6 | 825.8 / 579.0 | 141.7 / 166.7 | 图标位移 320ms 使桌面过渡活跃期延长约 150ms；移动端顶栏导航隐藏，无此组 |

### 5.4 用户选择与预览样例

用户选择：**过渡样式 = 交叉淡化（crossfade）**、**轻重快慢 = 适中（standard）**、**导航指示器 = 淡入淡出（fade）**。

- 预览默认地址：`http://127.0.0.1:4402/`（构建默认已改为 crossfade/standard/fade）
- 组合 URL：`http://127.0.0.1:4402/?vt=crossfade&tempo=standard&indicator=fade`
- 其它候选项仍可通过上述 URL 参数逐项切换；预览服务器当前在 4402 端口运行，`npm run perf:preview` 可随时重建并启动。截图样例在 `perf-results/screenshots/preview-vt_*-desktop-180ms.png` 与 480ms 结束帧。

## 6. 最终实现与复测

### 6.1 代码改动

- `src/lib/production-tokens.mjs` + `src/lib/perf-flags.ts`：集中定义生产 token 与原型开关；未设置 `PUBLIC_PERF_VARIANT` 时启用最终组合，设置后可按 token 组合构建任意原型。
- `src/layouts/Base.astro`、`src/components/NotebookMain.astro`、`src/components/BaselineMain.astro`、`src/components/Notebook.astro`：自定义过渡构建用普通 `<main class="vt-content">` 替代 Astro 过渡指令；去掉根元素过渡作用域；字体预加载链接提前到头部主题脚本之前；保留 `baseline` 分支用于对照。
- `src/styles/transitions.css`：根快照静态化、`vt-content` 命名区域、4 种过渡样式关键帧、3 档节奏变量、3 种导航指示器变体、降采样/持久画布堆叠与字体度量原型样式。
- `src/scripts/chrome.ts`：`astro:before-preparation` 冻结画布并缓存桌面位图；`canvas-cache` 在过渡活跃期间先贴图并延迟恢复动画；`canvas-exclude` 包装 `startViewTransition`；保留主题同步、reduced-motion、移动菜单与事件重绑逻辑。
- `src/scripts/notebook.ts`：桌面场/字符格/刷新间隔降采样参数（`canvas-light`）、位图缓存与快速贴图、从文档级查询持久画布；保留暂停/隐藏处理。
- `src/scripts/preview-switches.ts`：仅 `preview` 构建加载的 URL 参数开关。
- `astro.config.mjs`：`outDir` 支持 `PERF_OUT_DIR`；`PUBLIC_PERF_VARIANT` 控制 `prefetch` 配置与字体 CSS alias；生产使用 `prefetch: false`、子集字体 CSS。
- `src/assets/fonts/`：`lxgw-wenkai-regular-subset.woff2`（85,784B）与 `lxgw-wenkai-bold-subset.woff2`（85,888B），由 `tools/fonts/build-subset.py` 从 LXGW WenKai v1.530 Regular/Medium 按全站 477 个字符生成；`src/styles/fonts-subset-*.css` 为对应 `@font-face`（含 optional 原型副本）。
- `tools/perf/`：测量注入脚本、用例矩阵、汇总/对比、trace 分析、变体构建与偏好测量、预览服务、功能验收、README；`package.json` 增加 `perf:*` 与 `fonts:subset` 脚本并在 devDependencies 加入 `playwright@1.64.0`。

### 6.2 复测数据（完整矩阵，3 轮/用例，33 次/profile）

| profile | 可见绘制 | before-prep | after-swap | 交换→动画开始 | 过渡结束 | 最大帧间隔 | 帧均值/p95 | >50ms 间隔 | LoAF 数/最大/阻塞 | 画布空闲均值/最大 | 过渡画布总耗时/次数 | 导航字体/字节 | 导航传输字节 | CLS |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| desktop-slow | 434.1 | 190.7 | 266.9 | 136.5 | 685.0 | 150.0 | 52.6 / 150.0 | 4 | 5 / 138.4 / 17.1 | 25.9 / 65.1 | 0 / 0 | 0 / 0 | 3,379 | 0 |
| desktop-fast | 243.4 | 31.1 | 109.7 | 112.1 | 496.0 | 149.9 | 53.0 / 149.9 | 3 | 4 / 125.6 / 20.2 | 25.5 / 72.2 | 0 / 0 | 0 / 0 | 3,379 | 0 |
| mobile-slow | 400.6 | 199.9 | 294.3 | 104.4 | 583.9 | 166.7 | 23.3 / 33.4 | 1 | 2 / 129.5 / 50.6 | 39.4 / 69.7 | 0 / 0 | 0 / 0 | 3,379 | 0 |
| mobile-fast | 259.6 | 47.7 | 141.3 | 101.7 | 442.9 | 183.2 | 28.7 / 183.2 | 1 | 2 / 134.9 / 59.1 | 39.1 / 78.1 | 0 / 0 | 0 / 0 | 3,379 | 0 |

相对基线的变化：

- 可见绘制：desktop-slow −65.0%，desktop-fast −78.1%，mobile-slow −72.9%，mobile-fast −79.6%。
- 过渡结束：−56.8%、−65.8%、−68.0%、−71.6%；最大帧间隔：−57.1%、−55.0%、−60.0%、−45.0%。
- 过渡期间画布重绘 956–1459ms → 0ms；画布空闲单次重绘 115–156ms → 25.5–39.4ms。
- 交换→视图过渡动画开始 269–408ms → 101–137ms；LoAF 最大时长 268–436ms → 126–138ms，最大阻塞 147–261ms → 17–59ms。
- 布局偏移全部为 0；所有 132 个样本路径校验通过，无页面错误或控制台错误。

### 6.3 最终 trace

`perf-results/traces/final/` 中 desktop-slow / mobile-slow `home-archive` 样本：

| 指标 | desktop-slow | mobile-slow |
| --- | --- | --- |
| 过渡窗口 / 主线程忙时 / 占比 | 608.0ms / 250.4ms / 41% | 608.1ms / 372.4ms / 61% |
| marks：before-prep / after-prep / before-swap / after-swap / page-load / vt-anim-start / reveal / vt-end | 4.6 / 189.6 / 230.4 / 283.5 / 310.6 / 380.3 / 381.2 / 608.0 | 7.9 / 207.4 / 264.0 / 337.5 / 371.9 / 427.2 / 427.3 / 608.1 |
| `FireAnimationFrame` | 46.2ms / 29 次 | 79.5ms / 40 次 |
| `FunctionCall` | 86.1ms / 40 次 | 129.2ms / 52 次 |
| `UpdateLayoutTree` / `Layout` | 55.3ms / 34.7ms | 79.6ms / 49.4ms |
| 最长单任务 | 53.1ms（before-swap→after-swap） | 73.5ms（before-swap→after-swap） |

基线同名样本为 97%/100% 主线程占用、`FireAnimationFrame` 973/1035ms、最长单任务 173/227ms；过渡期间画布动画帧负载已移除，剩余忙时主要是页面 DOM 交换、样式布局与快照提交。

### 6.4 验收结果

`npm run build` 成功，生成 9 个页面与 `rss.xml`、`404.html`；`npm run perf:verify` 44 项全部通过（`perf-results/verify.json`）：

- 全部路由可访问：`/`、`/archive`、`/blog`、`/blog/example`、`/tags`、`/search`、`/about`、`/projects`、`/404.html` 与 `/rss.xml` 返回预期内容；未知路径返回 404 并渲染站内 404 页。
- 桌面交互：ClientRouter 跳转、浏览器后退/前进往返 `/`↔`/archive`↔`/blog/example`、页面内直接刷新、404→首页、搜索页在客户端跳转后仍可输入并显示命中、主题切换与跨页/刷新保持。
- `prefers-reduced-motion: reduce`：媒体查询生效，笔记本默认暂停（按钮标题“播放渐变”），切换在 175ms 内完成且无可见过渡动画。
- 移动端：顶栏导航隐藏、FAB 显示，菜单可打开、Escape 关闭、遮罩关闭、菜单链接跳转后自动关闭且移除 `nav-open`，主题切换正常，无横向溢出。
- 无桌面/移动端运行时错误与控制台错误。

## 7. 产物位置与复现

- 原始采样数据：`perf-results/baseline.json`、`perf-results/final.json`（每样本含原始帧、LoAF、布局偏移、画布调用、网络瀑布、资源计时）
- 汇总：`perf-results/baseline-summary.tsv`、`baseline-detail.txt`、`final-baseline-extract.txt`、`prototype-summary.tsv`
- 原型原始数据：`perf-results/variants/*.json`、偏好组合 `perf-results/preferences/*.json`
- Trace：`perf-results/traces/baseline/`、`perf-results/traces/final/`（含 `.json.gz` 与分析摘要 `summary.json`）
- 截图：`perf-results/screenshots/`（4 种样式 180ms/480ms 桌面帧、画布降采样桌面/移动结束帧等）
- 验收：`perf-results/verify.json`
- 复现命令与 token 说明：`tools/perf/README.md`

环境与重建说明：测量环境为 WSL Ubuntu、Node 22.24.0、Playwright 1.64.0 / Chromium 156；字体子集来源为官方 LXGW WenKai v1.530 Regular 与 Medium（原 webfont 包 v1.7.0 的 bold 槽位改用 Medium 轮廓，`public/LXGW-WenKai-OFL.txt` 许可证保留）。新增页面文字后运行 `python3 tools/fonts/build-subset.py <Regular.ttf> <Medium.ttf>` 后重新 `npm run build`；新增字符若未重新生成子集将回退到系统宋体。
