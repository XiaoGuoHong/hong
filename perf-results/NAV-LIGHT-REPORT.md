# 导航去重与背景光效实测报告

## 1. 取证与基线

基线来自提交 90a8ef0 的生产构建，Node 22.23.4，Playwright 1.64.0（Chromium 156 headless），构建产物归档在 perf/variants/baseline-dist/dist。基线 npm run perf:verify 71 项全部通过，结果保存到 perf-results/verify-baseline.json。

### 1.1 导航基线

审计脚本 tools/perf/nav-audit.mjs 遍历 9 条路由（/、/blog、/blog/example、/archive、/tags、/projects、/about、/search、/404）× 3 个视口（1440×900、390×844 DPR2、844×390），导出每个导航区域（.topbar__nav、.book-tabs、.nav-fab、正文导航）的链接目的地、可见文本、aria-current、包围盒、ARIA 快照、Tab 顺序、重复目的地、可达性矩阵与区域重叠。原始结果：perf-results/nav-audit/baseline.json，截图：perf-results/nav-audit/shots/baseline-*.jpg。

| 视口 | 通过用例 | 重复目的地 | 区域重叠用例 | 必要目的地可达 | aria-current / 无障碍名称 |
| --- | --- | --- | --- | --- | --- |
| desktop 1440×900 | 0/9 | /blog、/archive、/about（顶栏与书签各一处） | 0 | 8/8 | 通过 |
| mobile 390×844 | 0/9 | /blog、/archive、/about（书签与移动菜单各一处），/（顶栏品牌与“主页”各一处） | 9/9，打开 .nav-fab 后与书签产生 7 对相交 | 8/8（打开菜单后） | 通过 |
| landscape 844×390 | 0/9 | /blog、/archive、/about | 0 | 8/8 | 通过 |

移动端打开菜单后，.nav-fab__menu 中“标签”“作品”“关于”与 .book-tabs 的“笔记”“归档”“关于”包围盒相交，单对最大重叠面积 1192.5px²。正文导航中，文章页“← 文章”与“目录”均指向 /blog，属于正文内重复。

各导航区域结构与 Tab 顺序已写入 JSON：桌面 skip → 顶栏 6 项 → 顶栏 RSS/搜索/主题/动效 → 书签 3 项 → 正文；移动端 skip → 顶栏 RSS/搜索/主题/动效 → 书签 3 项 → 正文 → nav-fab 开关，打开菜单后顺序为“关闭导航 → 6 个站点链接”。ARIA 快照保留在每个用例的 accessibilityTree 字段。

### 1.2 背景光效基线

旧实现的三块画布职责：.desk-art 绘制桌面背景光效，.paper-art 在纸面绘制 ASCII 字符与墨色，.book-mark 绘制 Hong 字标。生产 token canvas-light 把共用 rAF 循环限制为 200ms 间隔、.desk-art 采样约 2 万像素后 putImageData，同时每 200ms 对 ASCII 网格执行上千次 fillText。

固定 profile 为 desktop-slow（1440×900 DPR1、CPU 4x、Slow 4G）与 mobile-slow（390×844 DPR2、isMobile+hasTouch、CPU 6x、Slow 4G）。每 profile 连续采样 60 秒，1 秒间隔记录 CPU（TaskDuration 增量 / 墙钟）与 JS 堆，同时记录 rAF 帧间隔、rAF 回调耗时、Canvas/GL 调用、LoAF 与 longtask。60fps 帧预算取 16.667ms。原始结果：perf-results/light/baseline.json。

| 指标 | desktop-slow | mobile-slow |
| --- | --- | --- |
| rAF 间隔 p50 / p95 / p99 (ms) | 16.7 / 33.4 / 33.4 | 16.7 / 50.0 / 50.0 |
| 相对 60fps 掉帧率 | 16.55% | 15.86% |
| 有效 rAF 帧率 | 50.1 fps | 50.5 fps |
| 背景实际重绘次数（60s） | 295（4.9 次/秒） | 295（4.9 次/秒） |
| rAF 主线程回调耗时 p95 / max (ms) | 28.8 / 41.3 | 44.0 / 60.5 |
| LoAF 次数 / 最大时长 (ms) | 1 / 52.0 | 39 / 60.6（排除截图前残留条目后 38 / 60.6） |
| longtask 次数 / 最大时长 (ms) | 8 / 60 | 263 / 73 |
| Canvas 调用（60s） | putImageData 295、clearRect 295、fillText 188058 | putImageData 295、clearRect 295、fillText 166794 |
| CPU 平均 / 峰值 | 23.73% / 30.06% | 31.79% / 37.53% |
| JS 堆 起始→结束 / 斜率 | 4.07→4.42MB / +0.349MB/min | 3.20→3.53MB / +0.324MB/min |
| 画布内部分辨率 | 176×110（backing scale 0.122） | 98×213（backing scale 0.251） |

行为基线：隐藏标签页与离屏时绘制停止，恢复后继续；过渡期间画布重绘为 0；reduced-motion 下基线仅更新按钮标题，画布仍继续绘制（ops=2135/700ms），属于基线缺陷。

页面切换 trace 基线（/ → /archive，perf-results/light/baseline-transition*.json 与 perf-results/traces/light-baseline/）：

| 用例 | 过渡结束 | 帧间隔均值 / p95 / 最大 | >50ms 间隔 | LoAF 最大 | 过渡期间画布重绘 | 过渡后画布单次均值 |
| --- | --- | --- | --- | --- | --- | --- |
| desktop-slow home-archive | 696.7ms | 34.1 / 50.1 / 200.1ms | 2 | 182.8ms | 0 | 27.9ms |
| mobile-slow home-archive | 760.4ms | 29.5 / 33.4 / 316.7ms | 1 | 248.0ms | 0 | 58.5ms |

## 2. 导航去重原型

导航数据统一收拢到 src/lib/nav.ts：主站点 6 项（id、href、label、tabLabel、icon、tint、current 判定、首页快捷标题）、RSS/搜索工具项、书签子集 bookmarkTabs 与首页快捷列表 homeShortcuts。服务端 Astro 组件与客户端 chrome.ts 都引用同一份数据，链接统一带 data-nav-id，当前态由 item.current(path) 计算，客户端路由同步只按 data-nav-id 更新 aria-current 与 .is-active。文章页移除了与“← 文章”重复的“目录”链接，正文导航内部重复降为 0。

三个可运行方案均通过 perf/variants/<name>/dist 构建，使用同一 PUBLIC_PERF_VARIANT 机制与单一数据源；每个方案在 27 个路由×视口用例上全部通过（通过条件：重复目的地 0、8 个必要目的地全部可达、aria-current 正确、无障碍名称非空、Tab 顺序覆盖全部导航项、区域无重叠、无水平溢出、无运行错误）。原始数据：perf-results/nav-audit/nav-chrome.json、nav-tabs.json、nav-merged.json，截图在 perf-results/nav-audit/shots/<方案>/，对比图：perf-results/nav-audit/compare/desktop-home-4up.jpg、mobile-home-4up.jpg。

| 方案 | token | 桌面 (>599px) | 移动 (≤599px) | 导航尺寸 | 27 项审计 |
| --- | --- | --- | --- | --- | --- |
| A 顶栏主导航 | nav-chrome | 顶栏 6 项 + 工具项；右侧书签成为纯装饰（aria-hidden，3 个可见色块，无链接） | 隐藏装饰书签；保留 .nav-fab 汉堡菜单（6 项）；品牌为不可点文字；顶栏保留 RSS/搜索/主题/动效 | 顶栏项 71×34；菜单项 100×48 | 27/27 |
| B 书签主导航 | nav-tabs | 移除顶栏导航；书签扩展为 6 个可点击链接（封面/笔记/归档/标签/作品/关于，粉彩六色） | 同桌面，6 个书签链接常驻右侧；移除 .nav-fab | 桌面 39×66；移动 24.8×42.1 | 27/27 |
| C 合并方案 | nav-merged | 与方案 A 相同（顶栏 6 项 + 工具项，书签纯装饰） | 隐藏 .nav-fab；右侧书签切换为 6 个可点击链接，桌面顶栏导航在窄屏隐藏 | 桌面 71×34 + 装饰书签；移动 24.8×42.1 | 27/27 |

差异与取舍：A 保留现有移动菜单与最大的触控目标（100×48），桌面书签仅作装饰；B 将全部主导航集中到书签，顶栏桌面无左侧导航；C 在桌面保留现有顶栏 + 装饰书签，在移动端把 fab 合并进书签。B/C 的移动书签目标尺寸为 24.8×42.1px（满足 24×24 AA，小于 44×44 推荐值），A 的移动菜单项为 100×48px。

最终生产构建默认采用方案 A（nav-chrome）：`chrome.ts` 只按 `data-nav-id` 同步当前态；`NavFab` 仅在 `nav-chrome` 下渲染；桌面书签改为 `aria-hidden` 的纯装饰色块；移动端隐藏装饰书签、保留 `.nav-fab` 菜单与顶栏工具入口；品牌文字不再作为链接。生产构建的 `nav-audit final` 结果 27/27 通过，重复目的地 0、移动端重叠 0、必要目的地 8/8、无障碍名称与 Tab 顺序全部正确（`perf-results/nav-audit/final.json`）。方案 B/C 保留在同一份代码的 token 分支中，可随时切换后重跑 `nav-audit`。

## 3. 背景光效原型与验收阈值

所有原型已从生产代码移除 .paper-art 画布、ASCII 字符表 ' .:-=+*#%@'、墨色 inks、网格单元格 cells/updateCells 与相关绘制代码，保留 .book-mark Hong 字标绘制与背景光效。背景光效通过 light-* token 切换实现，并共用：隐藏标签页/离屏/过渡/暂停/动效关闭状态控制、ResizeObserver 重设尺寸、reduced-motion 暂停。

三个原型均通过 tools/perf/run-variant.mjs 构建到 perf/variants/<name>/dist，固定 profile 与基线一致，60 秒 CPU/内存曲线及行为检查由 tools/perf/light-bench.mjs 采集，结果在 perf-results/light/<name>.json。

三个原型与基线的 60 秒固定 profile 结果如下（数值取自 perf-results/light/summary.json 与各原始 JSON）：

| 指标 | 基线 canvas-light | light-2d（2D 优化） | light-gl（WebGL 片元着色器） | light-css（CSS 合成层） |
| --- | --- | --- | --- | --- |
| 实现 | 200ms 循环 + ASCII 画布 | 6000px 面积预算，逐帧 putImageData | 25000px 缓冲，片元着色器每帧重绘 | 3 个渐变层，transform 关键帧 |
| 桌面内部分辨率 | 176×110（19,360px） | 97×61（5,917px） | 200×125（25,000px） | 矢量，无画布 |
| 移动内部分辨率 | 98×213（20,874px） | 52×113（5,876px） | 107×233（24,931px） | 矢量，无画布 |
| desktop p50 / p95 / p99 (ms) | 16.7 / 33.4 / 33.4 | 16.7 / 33.4 / 33.4 | 16.7 / 33.4 / 33.4 | 33.3 / 33.4 / 50.0 |
| desktop 掉帧率 | 16.6% | 18.2% | 20.2% | 37.5% |
| desktop 主线程回调 p95 (ms) | 28.8 | 4.1 | 0.8 | 无 rAF 回调 |
| desktop rAF 实际重绘 / 等效帧率 | 295 次 / 4.9次/秒 | 2,957 次 / 49.1次/秒 | 2,885 次 / 47.9次/秒 | 无画布调用 / 约30fps |
| desktop LoAF 次数/最大 (ms) | 1 / 52.0 | 0 / 0 | 0 / 0 | 14 / 97.2 |
| desktop longtask 次数/最大 (ms) | 8 / 60 | 0 / 0 | 0 / 0 | 0 / 0 |
| desktop CPU 均值 | 23.73% | 24.88% | 21.33% | 6.78% |
| desktop JS 堆斜率 | +0.349MB/min | -0.279MB/min | -0.878MB/min | -1.151MB/min |
| mobile p50 / p95 / p99 (ms) | 16.7 / 50.0 / 50.0 | 16.7 / 16.7 / 16.8 | 16.7 / 16.7 / 16.8 | 16.7 / 16.8 / 16.8 |
| mobile 掉帧率 | 15.9% | 0% | 0% | 0% |
| mobile 主线程回调 p95 (ms) | 44.0 | 5.5 | 1.0 | 无 rAF 回调 |
| mobile rAF 实际重绘 / 等效帧率 | 295 次 / 4.9次/秒 | 3,615 次 / 60次/秒 | 3,618 次 / 60次/秒 | 无画布调用 / 60fps |
| mobile LoAF 次数/最大 (ms) | 38 / 60.6 | 0 / 0 | 0 / 0 | 0 / 0 |
| mobile longtask 次数/最大 (ms) | 263 / 73 | 0 / 0 | 0 / 0 | 0 / 0 |
| mobile CPU 均值 | 31.79% | 41.98% | 32.28% | 14.13% |
| mobile JS 堆斜率 | +0.324MB/min | -0.107MB/min | -0.606MB/min | -1.078MB/min |

行为检查（固定 desktop-slow 上下文）：

| 行为 | 基线 | light-2d | light-gl | light-css |
| --- | --- | --- | --- | --- |
| 隐藏标签页 700ms 画布调用（活动→隐藏→恢复） | 2135→0→1708（旧探针含 fillText） | 36→0→31 | 34→0→34 | 动画 running→paused→running |
| 离屏 700ms 画布调用（离屏→恢复） | 0→1830 | 0→34 | 0→35 | 动画 paused→running |
| prefers-reduced-motion 800ms | 2135（基线缺陷，画布仍绘制） | 0，按钮标题“播放渐变” | 0，按钮标题“播放渐变” | 动画停止，data-paused 设置 |
| 暗色主题 | 透明度 0.26，继续绘制 | 0.26，继续绘制 | 0.26，继续绘制 | 0.26，动画继续 |
| resize 1440×900→1000×700→390×844 | 176×110→176×124 | 97×61→92×65→52×113 | 200×125→189×132→107×233 | 图层自适应，无水平溢出 |
| 路由切换过渡期间画布调用 | 0（由 verify 断言） | 0 | 0 | 无画布；动画暂停 |
| 运行错误数 | 0 | 0 | 0 | 0 |

DPR 清晰度：桌面 DPR2 截图的画布 backing 仍受像素预算约束。基线为 176×110（CSS 比例 0.122），light-2d 为 97×61（0.067），light-gl 为 200×125（0.139），light-css 无画布；移动 DPR2 下基线 98×213（0.251），light-2d 52×113（0.133），light-gl 107×233（0.274）。截图细节指标（Laplacian 均值/方差、梯度均值）保存在 perf-results/light/sharpness.json，截图在 perf-results/light/shots/，4 联对比图：perf-results/light/compare/desktop-4up.jpg、mobile-4up.jpg（基线、2D、WebGL、CSS）。light-2d 与 light-gl 在两种 DPR 下都使用固定像素预算，DPR2 不增加画布内部像素；light-css 由浏览器按设备像素直接栅格化。

按上述阈值逐项判定（perf-results/light/summary.json）：

| 实现 | desktop 未通过项 | mobile 未通过项 | 结论 |
| --- | --- | --- | --- |
| 基线 canvas-light | 主线程帧工作、LoAF | p95、主线程帧工作、LoAF | 不满足 |
| light-2d | DPR 清晰度 | DPR 清晰度 | 帧节奏/CPU/内存达标，内部分辨率低于基线 |
| light-gl | 无 | 无 | 全部通过 |
| light-css | p50、掉帧率、LoAF | 无 | 桌面软件合成下帧节奏与长帧不达标 |

按数据推荐 light-gl：它是唯一通过全部阈值且 backing 像素数高于基线的原型；桌面主线程 rAF 回调 p95 从 28.8ms 降到 0.8ms，移动从 44.0ms 降到 1.0ms；两端 LoAF 与 longtask 为 0；JS 堆无增长；移动端锁定 60fps；桌面端相对基线的 rAF 掉帧率 20.2% 对 16.6%，但实际背景重绘从 4.9 次/秒提高到 47.9 次/秒，p95 帧间隔保持 33.4ms，CPU 均值 21.33% 低于基线 23.73%。light-gl 延续原片元颜色公式与状态行为，不新增运行时依赖。headless Chromium 下 WebGL 由软件光栅执行，桌面端未达到零掉帧；移动端达到 60fps。

light-2d 在桌面与移动均满足帧节奏、主线程工作与内存阈值，失败点是内部像素预算仅 5,917/5,876px，低于基线 19,360/20,874px，且移动 CPU 均值 41.98% 高于基线 31.79%。light-css 在移动端 60fps、CPU 14.13%、无画布调用，桌面端受软件合成影响 p50 33.3ms、掉帧率 37.5%、LoAF 最大 97.2ms，外观为三团径向渐变光斑。

## 4. 最终实现与验证

生产 token 更新为：`vt-main`、`canvas-cache`、`font-subset`、`font-preload`、`prefetch-none`、`style-crossfade`、`tempo-standard`、`ind-fade`、`light-gl`、`nav-chrome`，移除 `canvas-light`。`src/lib/nav.ts` 为唯一导航数据源；`src/scripts/notebook.ts` 移除 ASCII 画布、字符表、墨色、单元格与绘制代码，保留 Hong 字标与背景光效，并实现 light-2d/light-gl/light-css 三种由 token 选择的渲染器及统一的隐藏、离屏、暂停、reduced-motion、resize 控制器。`.paper-art` 标记与 CSS 已删除。

最终生产构建验证结果：

- `npm run perf:verify`：71/71 通过，结果 perf-results/verify-final.json。
- `nav-audit final`：27/27 通过，重复目的地 0、重叠 0、必要目的地 8/8，结果 perf-results/nav-audit/final.json。
- 最终 light-bench（dist，60 秒）：desktop-slow p95 33.4ms、掉帧 19.51%、主线程回调 p95 0.7ms、LoAF 0、CPU 均值 20.94%、堆斜率 -0.899MB/min；mobile-slow p95 16.7ms、掉帧 0.03%、主线程回调 p95 0.9ms、LoAF 0、CPU 均值 31.71%、堆斜率 -0.114MB/min；两项全部验收阈值通过，结果 perf-results/light/final.json。
- 行为：隐藏标签页与离屏画布调用 0，恢复后恢复绘制；reduced-motion 画布调用 0；暗色主题透明度 0.26 且继续绘制；resize 后画布尺寸更新；路由切换期间画布重绘 0；无运行错误。

页面切换指标对比（/ → /archive，单轮固定 profile，perf-results/light/final-transition.json 与基线文件）：

| profile | 指标 | 基线 | 最终 | 变化 |
| --- | --- | --- | --- | --- |
| desktop-slow | 过渡结束 | 696.7ms | 547.6ms | -149.1ms |
| desktop-slow | 帧间隔均值 / p95 / 最大 | 34.1 / 50.1 / 200.1ms | 24.3 / 33.4 / 116.6ms | 下降 |
| desktop-slow | >50ms 帧间隔 / LoAF 最大 | 2 / 182.8ms | 1 / 101.2ms | 下降 |
| desktop-slow | 过渡期间画布重绘 | 0 | 0 | 持平 |
| mobile-slow | 过渡结束 | 760.4ms | 597.9ms | -162.5ms |
| mobile-slow | 帧间隔均值 / p95 / 最大 | 29.5 / 33.4 / 316.7ms | 22.8 / 16.8 / 183.4ms | 下降 |
| mobile-slow | >50ms 帧间隔 / LoAF 最大 | 1 / 248.0ms | 1 / 161.6ms | LoAF 下降 |
| mobile-slow | 过渡期间画布重绘 | 0 | 0 | 持平 |

A3 几何、分页与翻页帧率与基线一致或改善（verify JSON 对比）：三个视口 A3 纸张矩形 maxRectDev=0px、比例误差 ≤0.0039%、纸张与书签全部在视口内、水平溢出 0；所有路由分页内容与无 JS 源一致，文章仍为 2 页，缩放重排 2→2→2 页且文本一致；翻页 p95 帧间隔从 33.4ms 降到 16.8ms、均值 20.45→16.67ms、最大 33.4→16.8ms，主线程帧工作 p95 0.3ms、LoAF 0、画布重绘 0。

对既有 verify 断言的修改逐条说明（总数保持 71 项，其余断言未改）：

1. nav desktop persists shell DOM：持久外壳身份检查移除 paperArt 一项（.paper-art 画布已按需求删除），保留 header、desk-art、book-pad、binding、sheet、book-tabs 共 6 项，详情显示 6/6 persistent。
2. nav desktop/mobile no canvas redraw during transition：探针目标改为只匹配 .desk-art，并新增 WebGL drawArrays/drawElements/clear 包装；最终实现使用 WebGL 背景光效，断言阈值保持零重绘不变。
3. flip no desk/paper canvas redraw 重命名为 flip no desk canvas redraw：原因同上，移除 paper-art 名称与 2D 单一名，新增 WebGL 调用计数，阈值保持 canvasDraws===0。
4. geometry desktop/mobile/landscape all routes A3 and inside viewport：书签包围盒查询从 .book-tabs a 扩展为 .book-tabs a, .book-tabs .book-tab，并过滤 display:none、visibility:hidden 与零尺寸项；默认方案的书签为装饰 span，需要同样检查其在视口内的几何位置；阈值与纸张几何检查未变。

新增依赖：无。新增开发脚本：tools/perf/nav-audit.mjs、tools/perf/light-bench.mjs、tools/perf/sharpness.py；package.json 增加 perf:nav-audit、perf:light-bench；run-variant.mjs 增加 --light-bench 转发。

## 5. 产品与偏好事项（已确认）

已确认选择：导航结构 A（nav-chrome）、书签保留三色/六色粉彩造型、背景光效保持原配色与节奏（light-gl）。最终生产构建与下列默认值一致。备选记录如下：

1. 导航结构方案（默认已实现方案 A nav-chrome）
   - 选项 A ▸ 顶栏主导航 + 桌面纯装饰书签 + 移动 hamburger 菜单（.nav-fab，100×48 触控目标，移动端隐藏书签）。截图：perf-results/nav-audit/shots/nav-chrome/。
   - 选项 B ▸ 书签成为唯一主导航（桌面 6 个 39×66 书签，移动 6 个 24.8×42.1 书签，移除顶栏导航与 .nav-fab，笔记本隐喻最强，桌面顶栏左侧无导航）。截图：perf-results/nav-audit/shots/nav-tabs/。
   - 选项 C ▸ 桌面同 A，移动端隐藏 .nav-fab，右侧书签切换为 6 个可点击导航（融合移动端 fab 与书签）。截图：perf-results/nav-audit/shots/nav-merged/。
   - 四联对比：perf-results/nav-audit/compare/desktop-home-4up.jpg、mobile-home-4up.jpg（基线 / A / B / C）。选择 B 或 C 时需要同步切换生产 token，并把移动端导航断言从 .nav-fab 改为 .book-tabs 可点击项（逐条理由在修改记录中补充）。

2. 书签视觉造型
   - 当前保留原三色（橙 / 蓝 / 绿）与竖排贴纸造型；交互方案 B/C 使用六色粉彩（琥珀、橙、蓝、黄、粉、绿）。
   - 可选：统一暖纸色书签配圆点与加粗文字区分当前项；或保留粉彩并加墨色描边与投影增强实体索引贴质感。

3. 背景光效审美取舍（推荐 light-gl，截图 perf-results/light/compare/desktop-4up.jpg、mobile-4up.jpg 与 perf-results/light/shots/light-gl-*.png）
   - 当前默认：沿用原色带色相与时间系数 0.48、指针平滑 0.12、暗色透明度 0.26。
   - 可选：柔和低强度（光带亮度/对比度降低约 25%，运动放慢约 25%）；明亮高强度（亮度提高约 20%，运动加快约 15%）；或改用 light-css 的柔和径向光斑配色（该原型桌面端性能验收未通过）。修改只需调整片元着色器/时间系数或 CSS 参数后重新构建并跑最终基准。
