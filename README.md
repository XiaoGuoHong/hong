# Hong

个人站点。静态页面，用 [Astro](https://astro.build) 构建，文案为简体中文。

首页由 `src/components/Notebook.astro` 生成。`src/pages/index.astro` 只向 `src/layouts/Base.astro` 传入标题、描述和 JSON-LD，没有正文插槽。首页显示笔记本封面区：品牌字、最新文章年份（没有文章时用当前年份）、说明文字「写代码，做工具，偶尔写点东西。」，以及最多 5 条入口。入口先取最近 5 篇文章，不足 5 条时补站内快捷入口（文章归档、标签索引、个人作品、关于 Hong、站内搜索），末尾链接本页的全部笔记与文章总数。作品、文章、归档、标签、关于各有自己的页面。文章用内容集合，目前只有一篇标明「示例」的占位文章。作品目录目前是空的。

全站笔记本布局固定为 A 黄纸目录（`Base.astro` 的 `data-notebook="A"`）。纸张按 A3 纵向比例 297:420 由 `Base.astro` 在视口变化时写入 `--page-w` / `--page-h` / `--spine-h` 等 token，行格、字号、装订、边距与右侧书签均由 token 和容器查询单位派生；所有携带笔记本外壳的路由共用同一纸张尺寸。顶栏、装订、纸张、行格、书签、桌面与纸面画布使用 `transition:persist` 保持同一 DOM，站内导航只对内容槽做淡入淡出。正文在隐藏测量容器中按行格分页，全部内容保留在页面 DOM 中按顺序可访问；文章、归档、标签、搜索、关于、作品、404 等所有内容页共用固定纸面分页，首页封面单页。鼠标悬停右下角热区显示卷边，点击或拖动、触摸滑动、方向键 / PageUp / PageDown 均可翻页，右下角显示“当前页 / 总页数”。翻页使用预渲染页面位图的 WebGL 网格卷曲（也可用 `?curl=css` 切换纯 CSS 折角原型），动画期间暂停桌面与纸面画布；`prefers-reduced-motion` 下直接切页。右上角提供 RSS、搜索、浅色与深色切换、暂停与播放渐变按钮。深浅配色保存在当前浏览器的 `localStorage`（键 `hong:theme`）；没有手动选择时跟随系统 `prefer-color-scheme` 的深浅设置。

页面上没有邮箱、电话或其他社交账号。外部链接只指向已经公开的 GitHub：<https://github.com/XiaoGuoHong>，以及同样已经公开的个人仓库。

仓库里另有未接入发布的源文件。`src/components/Welcome.astro`、`src/styles/welcome.css` 与 `src/assets/welcome/` 的 8 张图片当前没有被页面或布局引用。`src/pages/_notebook-prototype.html` 以下划线命名，不进入 Astro 发布路由，文件内含 A、B、C 三个笔记本方案的预览（`?variant=A`、`?variant=B`、`?variant=C`）。

## 本地开发

需要 **Node.js 22.23.4 或更高**（Astro 7 的要求）。仓库里的 `.nvmrc` 和 `.node-version` 写的是 `22`。

```bash
npm install
npm run dev
```

浏览器打开 <http://localhost:4321>。

```bash
npm run build      # 输出到 dist/
npm run preview    # 本地预览构建结果
```

`npm run build` 成功后，整个站点都在 `dist/` 里，是纯静态文件。没有服务端适配器，不要把 `output` 改成 `server`，否则就不能按下面的方式零配置部署。

## 部署到 Cloudflare Pages

用 Pages 的 **Astro** 框架预设即可，不需要 `wrangler.toml` 或其他配置文件。

| 项 | 值 |
| --- | --- |
| 框架预设 | Astro |
| 构建命令 | `npm run build` |
| 输出目录 | `dist` |
| Node.js | 22（必须 ≥ 22.23.4） |
| 环境变量 | 无必需项 |

Node 版本请在 Pages 项目里设为 22。如果该环境自带的 Node 22 低于 22.23.4，把环境变量 `NODE_VERSION` 设为 `22.23.4` 或更新的 22.x。`package.json` 的 `engines.node` 也是 `>=22.23.4`。

可选：设置环境变量 `SITE` 为站点的完整地址，例如 `https://example.com`。构建时会把它写进 canonical、`og:url`，以及 `/rss.xml` 里的绝对链接。不设也可以正常打开；这时订阅源里的链接是站内路径，不会指向别的域名。

`public/_headers` 会被 Pages 读走，用来加几个基础响应头，并给 `/_astro/*` 较长的缓存。GitHub Pages 会忽略这个文件。

## GitHub Pages

当前仓库的发布地址是 <https://xiaoguohong.github.io/hong/>。Pages 来源设置为 GitHub Actions，构建流程为 `.github/workflows/pages.yml`，运行于 `main` 分支。推送到 `main` 后，工作流自动执行依赖安装与构建，并发布构建产物；也可以在 Actions 页面手动触发 `workflow_dispatch`。仓库不再保留 `gh-pages` 发布分支，`dist/` 构建产物不提交到仓库。

工作流使用 Node.js `22.23.4`，执行 `npm ci` 与 `npm run build -- --base /hong/`，环境变量 `SITE` 为 `https://xiaoguohong.github.io`。

- 用户站点或自定义域名，站点在域名根上：将工作流中的 `SITE` 换成对应地址，并去掉构建命令中的 `--base`。
- 项目站点将 `SITE` 和 `--base` 换成对应域名和项目路径。站内链接已经走 `import.meta.env.BASE_URL`。

## 加一个项目

在 `src/content/projects/` 新建一个 Markdown 文件。文件名会变成路径：`example.md` → `/projects/example`。

只放已经公开的个人作品。不要写入雇主、公司项目、内部资料，或其他不宜公开的个人信息。`kind: company` 或 `repoPrivate: true` 的条目不会生成页面，也不会出现在首页。

| 字段 | 说明 |
| --- | --- |
| `title` | 标题 |
| `summary` | 卡片和详情页顶部的短介绍 |
| `order` | 数字，小的排在前面 |
| `kind` | 公开作品写 `personal` |
| `stack` | 技术栈，字符串数组 |
| `label` | 可选，副标题 |
| `github` | 可选，已公开仓库的 URL |
| `demo` | 可选，演示 URL |
| `repoPrivate` | 可选。未公开的仓库写 `true`，这样的条目不会出现在站点上 |
| `image` | 可选。文件放在 `public/`，路径写成 `/images/shot.png`。不要放不宜公开的截图 |
| `imageAlt` | 有图片时必填 |
| `imageWidth` / `imageHeight` | 有图片时必填，单位像素 |
| `imageCaption` | 可选，图注 |

正文用 Markdown，显示在详情页截图下面。

## 加一篇文章

在 `src/content/blog/` 新建 Markdown，例如 `hello.md`，对应 `/blog/hello`。

```yaml
title: 标题
description: 一两句摘要
date: 2026-11-03
```

`example: true` 会在列表和文首标成「示例」。正式文章不要加。现在的 `example.md` 是占位，可以删，也可以改。

可选字段 `tags` 是字符串数组。写了之后会出现在「标签」页，也能被站内搜索找到。不写就当没有标签。

## 归档、搜索和 RSS

- 归档页按文章日期的年份分组，地址是 `/archive`。
- 搜索页 `/search` 在浏览器里过滤已经构建进页面的文章，没有后端。
- `/rss.xml` 列出现有文章。右上角的订阅图标指向它。示例文章在订阅源里也会标成示例。条目的绝对地址只用构建时的 `SITE`；没设 `SITE` 时写成站内路径。

## 目录

```
src/content/projects/          作品
src/content/blog/              文章
src/pages/                     页面；_notebook-prototype.html 为未发布路由的预览稿
src/components/                页面组件和笔记本；Welcome.astro 当前未被引用
src/assets/welcome/            Welcome 组件图片，当前未被页面引用
src/lib/                       站点配置、导航、路径、日期工具
src/scripts/                   顶栏与笔记本绘制脚本
src/styles/notebook.css        笔记本布局样式
src/styles/global.css          全局样式与字体栈
src/styles/welcome.css         Welcome 组件样式，当前未被页面引用
public/                        图标、图片、LXGW WenKai 字体许可证，以及 Cloudflare 的 _headers
```

颜色默认跟随系统的 `prefers-color-scheme`。右上角可以手动切到浅色或深色，选择以 `hong:theme` 保存在这台浏览器里；没有选过时仍跟随系统。右上角的渐变按钮控制笔记本纸面绘制动画的暂停与播放，系统设置 `prefers-reduced-motion` 时默认暂停。

字体由 `lxgw-wenkai-webfont` 提供：`Base.astro` 引入该包的常规体与粗体样式，`src/styles/global.css` 的 `--font-sans` 依次为 `"LXGW WenKai"`、`SimSun`、`宋体`、`Songti SC`、`Noto Serif CJK SC`、`serif`，正文、标题、导航和表单都用这套。代码使用 `--font-mono` 等宽字体栈。霞鹜文楷的许可证文件放在 `public/LXGW-WenKai-OFL.txt`。

## 以后可能接上的东西

下面只是备忘，这个仓库里没有实现。

- **Cloudflare Workers + D1 / KV**：需要登录或要存数据的小接口，可以用 Workers。D1 放关系数据，KV 放配置或缓存。静态站继续放在 Pages 上。
- **Go 后端**：独立的 Go 服务可以放到 Render 或 Fly.io，和这个静态站分开部署。
- **模型演示**：可交互演示适合放在独立的演示环境，站点上以后只加链接，不把模型塞进 Pages 构建。