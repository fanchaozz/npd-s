# npd-s

零配置文档工作台：打开任意文件即可查看与编辑，不需要"项目/文件夹"概念，也不用装插件、配环境；一个安装包覆盖文本 / 代码、Markdown、Excalidraw 画板与 draw.io 图表。Rust 内核 + Tauri 2 + React + CodeMirror 6，语法高亮由 tree-sitter 完成。

> 关于"轻"：安装包约 33MB（内嵌 draw.io 编辑器与 Excalidraw 字体），这里的轻指的是使用方式——免配置、即开即用、单实例、会话恢复——而不是安装体量或内存占用。

## 功能

- **打开方式**：系统文件对话框（`Ctrl+O`）、从资源管理器把文件拖进窗口、或命令行参数 `npd-s.exe <路径>`（启动时打开，可传多个）。
- **单实例**：应用已运行时再执行 `npd-s <文件>` 不会另起窗口，文件转发给已运行的实例并在其中打开，同时把窗口从最小化恢复到前台。
- **`npds://` 协议与深链**：应用每次启动都会把自己注册为 `npds://` 协议处理器（`HKCU\Software\Classes\npds`，免管理员，exe 挪位置后下次启动自动指向新路径）。链接格式 `npds://file/<完整路径>:<行号>`（可选再跟 `:<列号>`），支持 `/` 与 `\` 混写、路径里的空格与 `%XX` 转义、相对路径（按发起进程的工作目录解析）；打开后切到该标签并定位到行，目标若是 Markdown 且正处于阅读视图，会自动切回源码视图。也支持把链接当命令行参数传给 `npd-s.exe`。
  - lazygit 示例：`lazygit --hyperlinks-file-link-format="npds://file/{path}:{line}"`，点文件即在本应用对应行打开。
- **快速打开（`Ctrl+P`）**：窗口顶部居中弹出搜索框，实时模糊检索「已打开标签 + 分组收藏 + 最近文件」（去重合并，命中名称优先级高于路径），上下键选择、回车打开、`Esc` 关闭；每行带文件图标、目录与来源徽标（当前标签 / 分组名 / 最近），侧边栏隐藏时也能秒开文件。
- **会话恢复**：关闭应用时记住所有已打开的标签、标签顺序、当前活动标签、每个文件的光标行列，以及手动选定的高亮语言，重开时静默还原现场（文件被外部删除的标签自动跳过）；偏好设置里可关掉「启动时自动恢复」。同时传了命令行文件参数时以参数为准，不恢复会话。
- **新建文件**：`Ctrl+N` 建空白标签；未保存前没有路径，`Ctrl+S` 弹另存为对话框，写到指定路径后自动转为普通文件标签并记入最近文件。
- **偏好设置（主题/字体/字号，二栏式现代界面）**：顶栏右侧齿轮按钮或快捷键 `Ctrl+,` 呼出全新现代二栏式偏好设置面板，改动即时生效并自动持久化：
  - **主题配色**：跟随系统（默认）、浅色模式、深色模式三档切换，配备高拟真迷你窗口缩略图预览卡片。
  - **界面字体与字号**：UI 默认基准字号从 13px 调至 14px（可自由调节 12px~18px 紧凑/标准/默认/舒适/大字），支持选择系统默认、微软雅黑、苹方、Segoe UI 或自定义字体；顶栏、侧边栏、状态栏及中文字体全面饱满易读。
  - **编辑器字体与字号**：编辑器字号默认从 13.5px 调至 15px（可自由调节 12px~24px），支持 Cascadia Code、JetBrains Mono、Fira Code、Consolas 等高品质等宽编程字体，配备语法高亮即时预览盒。
  - **键盘快捷键速查**：内置常用快捷键卡片矩阵。
- **类似 VS Code 的查找与替换面板**：
  - `Ctrl+F` 呼出查找栏，默认单行紧凑呈现；
  - 点击左侧折叠箭头 `>` 或按快捷键 **`Ctrl+R`** 直接呼出并聚焦第二行“替换”输入框；
  - 查找框内嵌 `Aa`（区分大小写 `Alt+C`）、`ab`（全字匹配 `Alt+W`）、`.*`（正则表达式 `Alt+R`）修饰符开关；
  - 按钮与提示全面中文化（`上一个匹配`、`下一个匹配`、`替换`、`全部替换`、`无结果`）；
  - **当前第几个 / 共几个**：光标停在某处命中上时计数显示为 `2/7`，按 `Enter` / `Shift+Enter` 或直接点选命中后实时更新；不在命中上时退回 `共 7 处`；
  - **带选区呼出即搜**：编辑器里选中一段文本后按 `Ctrl+F`（或已经开着查找栏时重新选中另一段再按），关键字自动换成该选区并重新计数——选区正好是第 2 处命中就直接显示 `2/7`；
  - 与 VS Code 对齐的 **“在选区内查找”**（`Alt+L`）：选中一段文本后点击该按钮，计数与上一个/下一个都限制在选区范围内，再点一次恢复全文档；
  - 搜索栏已显示时再次按 `Ctrl+F` 仍会把焦点交回搜索框，不会弹出 WebView2 原生查找条；
  - **转到行**：`Ctrl+G` 在编辑区顶部弹出单行输入，填行号（或 `行号:列号`）回车即跳转并居中显示，超出范围自动夹到首/末行，非法输入不跳转，`Esc` 关闭并把焦点交还编辑器；
  - 搜索栏层级低于弹窗与右键菜单，打开设置时不会浮在最上层遮挡内容。
- **自动换行**：状态栏「自动换行」一键开关（也同步在偏好设置里），开启时编辑器长行软换行、Markdown 阅读视图的段落与代码块都按宽度折行；关闭时长行横向滚动。
- **编辑器能力**：括号匹配高亮、输入时自动闭合括号/引号、按缩进折叠代码块（行号区悬停出现折叠箭头，或 `Ctrl+Shift+[` 折叠、`Ctrl+Shift+]` 展开、`Ctrl+Alt+[` 全部折叠）；自动换行与制表符宽度（2 / 4 空格）在偏好设置「代码与字体 → 编辑行为」里可即时切换，无需重开标签。
- **在文件夹中查找**：`Ctrl+Shift+H` 弹出搜索面板，默认范围是当前文件所在目录（也可点“选择文件夹”换范围）。按关键字扫目录下所有纯文本文件，结果按文件分组、命中处高亮，`↑↓` 选、`Enter` 打开并定位到该行该列、`Esc` 关闭；`Aa` 切换区分大小写。扫描时跳过 `node_modules` / `target` / `dist` / `.git` 等目录与二进制文件，单文件上限 2 MB，命中超过 500 处会标记“结果已截断”。
- **Markdown 双视图**：`.md` / `.markdown` 文件默认以阅读视图打开（顶栏「源码 | 阅读」切换，或 `Ctrl+/`；深链带行号、文件夹搜索命中会自动切回源码视图）；状态栏「语法」手动选为 Markdown 的其他文本文件同样支持阅读视图。阅读视图渲染标题层级、引用块、有序/无序列表、表格、任务列表、围栏代码块、图片与链接；原始 HTML 一律按文本显示（不解析，避免本地文件里的脚本被执行）。相对路径的图片按当前文件所在目录解析，点相对链接直接用同一窗口打开；外部链接（http/https/mailto）用系统默认浏览器打开。
- **Markdown 属性区**：文档开头的 YAML front matter（`---` 包裹的 `key: value`）在阅读视图渲染成顶部「属性」卡片，不再当成两条分隔线加一堆段落；源码视图里这段整体淡底，与正文区分。带嵌套缩进的写法也能识别，不符合 `key: value` 形态时按普通正文处理。
- **Markdown 阅读视图查找**：阅读视图下按 `Ctrl+F` 呼出视图内查找栏（输入框 + `1/3` 计数 + `↑`/`↓`）；若阅读视图里已选中文字，会直接用选中内容作为关键字，栏已打开时重新选中另一段再按也会换成新词。命中用 CSS Highlight 着色、当前命中单独加亮并自动滚入视野，`Enter` / `Shift+Enter` 上下跳，`Esc` 关闭并清除高亮。
- **Markdown 大纲**：右侧大纲面板按标题层级列出全文（`H1`–`H6` 淡色标记 + 逐级缩进），可搜索筛选、可拖动分栏宽度、可整栏隐藏（`Ctrl+Shift+O`）；源码视图点条目跳到对应行，阅读视图点条目平滑滚动到该标题，手动滚动时高亮自动跟随视口位置。
- **Markdown 源码提示**：源码视图里 `#` 标题按层级放大加粗、`>` 引用整行加引导底色、围栏代码块整段淡底、列表行轻量标记，写文档时结构一眼可辨。
- **语言切换**：状态栏右侧下拉框可手动指定语法高亮语言（自动 / 纯文本 / 各内置语言），与文件扩展名无关，便于给 `.txt`、`.conf` 之类套用 Java、JSON 等配色。
- **自动识别**：选“自动”时先按扩展名判断；扩展名不认识（未命名标签、`.txt` 等）则按内容嗅探，识别 JSON / XML / HTML / JSP / Java / Python / JavaScript / SQL / Markdown / properties。以 `<` 开头的文本会用 XML 语法试解析，无错误即当作 XML，所以 `<ttroot>…</ttroot>` 这类无声明片段也能识别。
- **一键格式化**：编辑器内右键“格式化文档”（或 `Ctrl+Shift+F`）。支持 JSON、XML、HTML、YAML、SQL、properties 六类：JSON 只重排空白、保留数字与字符串转义原文；XML 整篇重建、纯文本元素保持单行；HTML 只重排标签行、正文与 `script`/`pre` 内容不动；YAML 只调缩进、跨行标量与块标量原样保留；SQL 按子句断行并做括号缩进；properties 归一成 `key=value`、注释与续行原样保留。Java、JSP 等暂无实现，菜单项会置灰。
  - JSON：重排缩进且不改变任何字面量（数字写法、转义、键顺序原样保留），空对象/空数组保持紧凑。
  - XML：整篇重建，每个元素一行；只含文本的元素保持单行，`<x/>` 原样保留；标签不匹配会报错而不是强行排版。
  - HTML：只重排标签行的缩进，文本节点、`<script>`/`<pre>` 内容不动。
  - 编辑器右键另有「删除当前行」「转为大写」「转为小写」「排序选中行」，大小写与排序作用于选区，排序按 `zh-CN` 排序规则。
- **画板文件**：`.excalidraw` 文件用 Excalidraw 画板打开（`Ctrl+Shift+N` 新建画板），编辑、保存、另存为、草稿恢复与文本文件走同一套流程。
- **draw.io 图表**：`.drawio` 文件在应用内嵌的 **draw.io 编辑器**里打开，可在线画图；`+` 新建菜单里的「新建 draw.io 图表」新建空白图表。完整编辑器能力与 draw.io 网页版一致（图形库、连线、样式面板、多页标签、撤销/重做、导出图片等）；改动即标脏，画布内按 `Ctrl+S` 或应用「保存」写回磁盘；外部修改有提示并可重新加载；中文界面、随应用主题切换深浅色；未保存的新建图表走草稿恢复。
- **草稿恢复**：新建未保存的标签会以 300ms 防抖持续落盘，关闭应用后重开自动恢复（含内容、语言选择、未保存标记）；显式关闭标签或另存成功后草稿即删除。
- **语法高亮**：tree-sitter 解析，token 以 `Decoration.mark` 叠加到编辑器，配色走 CSS 变量，跟随系统明暗主题。
- **日志分级**：`.log` 文件不走语法解析，改为逐行识别级别关键字并分级着色（`ERROR`/`FATAL` 红、`WARN` 琥珀、`INFO` 蓝、`DEBUG` 灰、`TRACE` 淡），行首 `YYYY-MM-DD HH:MM:SS(.mmm)` 时间戳淡显；级别按整词匹配，`WARNING` 不会被当成 `WARN`。
- **界面与布局**：现代一体化顶栏（高度 38px），整合品牌、侧栏开关、多标签页与右侧保存胶囊；彻底消除旧版双层标题栏和重复的“打开文件”按钮。标签栏带文件类型专属色彩图标、关闭微按钮与 `+` 新建按钮（左键点击弹出选择菜单：新建文本文件 `Ctrl+N` / 新建画板 `Ctrl+Shift+N` / 新建 draw.io 图表，快捷键默认触发仍保持独立）。
- **侧边栏**：近期文件（按最近打开时间倒序）+ 自定义分组，两个分区各自滚动、标题可分别折叠（折叠状态记在本地），近期文件最多占半屏高度，再多就出现内部滚动条而不是把分组挤出视野；头部集成轻量动作组（新建、打开、平铺/树级切换，其中新建按钮同样左键弹菜单）；文件可拖入分组，或右键"添加到分组"；分组内文件可上下拖拽调整顺序（顺序持久化）；分组可折叠、重命名、删除，拖动分组标题可调整分组先后顺序；侧边栏可整体隐藏（`Ctrl+B`）且宽度可拖拽。
- **侧边栏视图**：顶部按钮在“平铺 / 树级”之间切换。
  - 平铺视图：每个文件一行，右侧附带精炼目录。
  - 树级视图：以公共目录为根，深层单链长路径智能收敛为精炼目录名（保留关键末端目录），鼠标悬停（tooltip）始终呈现完整绝对路径，彻底消除生硬折行；配备平滑动画的展开 Chevron、文件夹状态图标与各类编程语言的彩色矢量图标。
  - 层级只用**缩进**表达（每层 18px，无装饰线）：文件图标与同级目录图标对齐，分组内容整体比分组名深一级，平铺视图同样缩进，因此“分组 → 目录 → 文件”的从属关系一眼可辨；近期文件与各分组各自成树、折叠状态互不影响，切换结果记在本地。
- **近期文件置顶**：右键近期文件「在近期文件中置顶」后，该条目前移并带图钉标记，之后打开别的文件也不会把它挤下去；再次右键可取消置顶。
- **失效文件标注与清空**：磁盘上已删除的近期文件在侧栏淡显并划掉（悬停提示“文件已不存在”），标题栏的垃圾桶按钮可一键清空近期记录（分组内容不受影响，清空前二次确认）。
- **在资源管理器中显示**：侧边栏文件、顶栏标签页与编辑器右键菜单均支持“在资源管理器中显示”，一键唤起 Windows 资源管理器并定位选中该文件。
- **复制路径**：侧边栏文件、标签页及编辑器右键“复制完整路径”，得到解析后的绝对路径（去掉 Windows `\?\` 前缀，可直接粘进资源管理器或命令行）。
- **标签页**：打开多个文件、切换、关闭（`Ctrl+W`，中键点击亦可），未保存的标签带圆点标记；按住标签左右拖动可调整标签顺序（顺序随会话一起保存）；标签总宽度超出顶栏时显示 ‹ › 滚动箭头与「所有标签」下拉列表，并自动横向滚动让当前标签始终可见，鼠标滚轮在标签栏上也可直接左右翻动；拖动排序时其余标签平滑让位、拖近标签栏边缘自动滚屏，落点带滞回带避免在边界来回闪；支持标签右键菜单（关闭当前、关闭其他、关闭右侧、关闭已保存、复制路径、在资源管理器中显示）。
- **状态栏**：左侧是「文件名 + 精炼目录」（点击复制完整路径，右键可复制或定位）；右侧依次为光标行列与选区字数（点击呼出 `Ctrl+G`）、语言、`CRLF / LF` 与编码三个可点击按钮、语法高亮状态与语言下拉：
  - 点击换行符按钮立即在 `CRLF` / `LF` 间切换（标记未保存，下次保存按新换行符写入）；
  - 点击编码按钮弹出菜单：可选「以 UTF-8 / GB18030 重新读取」（用于误识别编码的文件），也可直接把保存编码改为 UTF-8 / UTF-8 BOM / GB18030；
  - 普通纯文本、日志不再显示黄色告警，只有真正降级（超大文件关闭高亮、span 被截断、解析失败）才提示。
- **欢迎页**：无打开文件时展示品牌、四个快捷入口（新建文本 / 快速打开 / 打开文件 / 新建画板）与双栏快捷键速查卡片，便于新用户快速上手。
- **编辑与保存**：`Ctrl+S` 保存；保留原文件的编码（UTF-8 / UTF-8 BOM / GB18030）与换行符（LF / CRLF）；磁盘文件被外部修改时顶部出现提示，可重新加载或忽略。编辑器内右键集成常用编辑、搜索替换、转到行与格式化。
- **持久化**：近期文件、分组与会话（`session`）写入系统 AppConfig 目录的 `state.json`（原子写：临时文件 + rename）；JSON 损坏时自动改名为 `state.json.broken` 并以空状态启动。
- **草稿**：未保存的新建文件写在 AppConfig 目录的 `drafts/` 下，`index.json` 存元信息，每份内容单独一个 `<id>.txt`，避免每次输入都重写整个索引。

## 快捷键

| 按键 | 行为 |
| --- | --- |
| `Ctrl+P` | 快速打开（模糊检索标签 / 分组 / 最近文件） |
| `Ctrl+O` | 打开文件 |
| `Ctrl+S` | 保存当前标签 |
| `Ctrl+B` | 显示/隐藏侧边栏 |
| `Ctrl+N` | 新建文件 |
| `Ctrl+Shift+N` | 新建画板 |
| `Ctrl+Shift+S` | 另存为 |
| `Ctrl+Shift+F` | 格式化当前文档 |
| `Ctrl+Shift+H` | 在文件夹中查找（范围内所有文件） |
| `Ctrl+W` | 关闭当前标签 |
| `Ctrl+F` | 查找文本（默认单行，带 `Aa` / `ab` / `.*` 修饰符）；阅读视图下则在视图内查找 |
| `Ctrl+R` | 呼出/切换替换栏，并聚焦替换输入框 |
| `Ctrl+G` | 转到行（支持 `行号` 与 `行号:列号`，回车跳转、Esc 关闭） |
| `Ctrl+Shift+K` | 删除光标所在行 |
| `Ctrl+/` | Markdown 源码 / 阅读视图切换（打开 `.md` 默认阅读视图） |
| `Ctrl+Shift+O` | 显示/隐藏 Markdown 大纲 |
| `Ctrl+Shift+[` / `]` | 折叠 / 展开光标所在代码块 |
| `Ctrl+Alt+[` / `]` | 折叠 / 展开全部代码块 |
| `Ctrl+,` | 打开现代化偏好设置（主题/字体/字号/会话恢复/快捷键速查） |
| `Esc` | 关闭右键菜单 / 搜索栏 / 设置弹窗 |

## 支持的语言

| 语言 | 扩展名 | 实现 |
| --- | --- | --- |
| JSON | `.json` | tree-sitter-json |
| HTML | `.html` `.htm` | tree-sitter-html；`<script>` 正文另用 JavaScript 语法着色 |
| JavaScript | `.js` `.mjs` `.cjs` `.jsx` | tree-sitter-javascript（含 JSX） |
| Java | `.java` | tree-sitter-java |
| XML | `.xml` `.xsl` `.xslt` `.pom` | tree-sitter-xml |
| JSP | `.jsp` | HTML 掩码 + 脚本块送 Java 语法（`<% %>` / `<%= %>` / `<%! %>` / `<%-- --%>`），`<script>` 正文再送 JavaScript 语法（`src=` 外链脚本跳过） |
| Properties | `.properties` `.conf` `.cfg` `.ini` `.env` | tree-sitter-properties |
| Markdown | `.md` `.markdown` | tree-sitter-md（block + inline 双 grammar） |
| Python | `.py` `.pyw` | tree-sitter-python |
| YAML | `.yaml` `.yml` | tree-sitter-yaml |
| 日志 | `.log` | 行内关键字分级 + 时间戳识别（不做语法解析） |
| SQL | `.sql` `.ddl` `.dml` | tree-sitter-sequel（通用 SQL；T-SQL 的 `GO` / `SET ANSI_NULLS` 之类会产生解析错误节点，但关键字仍着色） |

未识别的扩展名按纯文本打开，状态栏会提示"该文件类型暂无语法高亮"。

## 画板

`.excalidraw` 走 Excalidraw 0.18（MIT）画布，而不是代码编辑器：

- 场景以标准 `.excalidraw` JSON 保存，与 excalidraw.com 互通
- 只有元素变化才标记未保存（平移/缩放不算），保存时从画布取当前场景，无需等待防抖
- 手绘字体离线可用：构建时把 `node_modules/@excalidraw/excalidraw/dist/prod/fonts`（14MB）复制到 `public/excalidraw/fonts`，并设置 `window.EXCALIDRAW_ASSET_PATH`，`public/excalidraw/` 不入库
- 画板组件懒加载，只在打开画板标签时下载对应 chunk，文本编辑不受影响

## draw.io 编辑器

`.drawio` 走真实的 draw.io webapp（v32.0.2，Apache-2.0），而不是自研渲染：

- 构建前由 `scripts/fetch-drawio-assets.mjs` 把 draw.io 编辑器子集（约 46MB：`index.html`、`js/app.min.js`、图形库、模板、样式、资源）准备到 `public/drawio/`（不入库）。来源优先级：`DRAWIO_WEBAPP_DIR` → 本机已装的 `@next-ai-drawio/mcp-server` 副本 → 缓存的 `draw.war` → 从 GitHub releases 下载并校验 SHA-256（许可证见 `scripts/drawio-license.txt`）
- 标签页里是一个同源 iframe（`/drawio/index.html?embed=1&proto=json&spin=1&libraries=1&noSaveBtn=1&noExitBtn=1&saveAndExit=0&themes=1&lang=zh&dark=0|1`），走 draw.io 的 embed 协议：编辑器发 `init` 后宿主回 `load`（`autosave:1`）；编辑器改动回 `autosave` / `save` 事件，宿主据此标脏、防抖回写文本；保存时从最新 `autosave` 的 XML 取内容（复用画板的 `boardGetters` 通道）
- **性能**：整个应用只用一个 drawio iframe（不是每个标签一个）。第一次打开 drawio 文件才加载 drawio webapp（约 19MB JS，实测约 1–1.7s），之后新建/打开/切换 drawio 标签只给同一编辑器发 `load`（实测 8–112ms），切换回已打开过的 drawio 标签不重新 load；切到文本等其它标签时 iframe 只是隐藏不卸载，内容保留。近期文件或分组里存在 `.drawio` 时，启动 1.2 秒后会在后台预热 drawio，第一次打开也几乎秒开；每个标签的最新 XML 记在内存里（`xmlById`），只有磁盘重载（banner「重新加载」）才用磁盘内容覆盖，主题切换导致 iframe 重挂载后也会把当前内容灌回。
- iframe 里按 `Ctrl+S` 会发 `save` 事件，宿主直接保存到磁盘；应用侧的保存按钮、`Ctrl+S`、另存为、会话恢复、草稿恢复与文本/画板一致
- 主题：`settings.theme`（含跟随系统）换算成 `dark=1/0` 传给编辑器，切换主题时 iframe 重载并把当前内容灌回
- 外部文件变化提示「重新加载」时，把磁盘内容重新 `load` 进编辑器

**为什么 JSP 要单独处理**：直接用 HTML grammar 解析 JSP 会产生大量 error node（`<% %>` 破坏标签结构）。做法是把脚本块原地替换成空格（保留字节偏移与换行），HTML 解析结果因此仍对齐原文，脚本块内部再用 Java grammar 单独解析，两套 span 合并。

## 限制

- 文件超过 **256KB** 不做高亮（状态栏提示）；高亮 span 上限 **150,000** 条，超出截断。阈值在 `crates/core/src/highlight.rs` 顶部的常量里。
- `.conf` / `.cfg` 复用 properties 语法，键与注释准确，但花括号式的配置（如 nginx）里 `{`/`};` 会被并入值，属于近似高亮。
- 只支持 UTF-8 系与 GB18030 文本；含 NUL 字节的文件按二进制拒绝打开。
- 手动切换的语法语言只对当前会话有效，重启后文件标签回到按扩展名自动识别。
- 界面渲染出现异常时不会整窗白屏：会显示「界面出了点问题」提示，可重试或重新加载界面（文件内容不受影响）。
- draw.io 标签的焦点在 iframe 内时，快捷键由 draw.io 自己处理（`Ctrl+S` 会触发保存；`Ctrl+P` 等应用快捷键需先点回标签栏或侧栏）；`public/drawio/` 约 46MB，会让发布 exe 增大约 15MB。
- 格式化覆盖 JSON / XML / HTML / YAML / SQL / properties；Java、JSP 等暂无实现，菜单项会置灰。
- SQL 格式化按关键字断行并重排空格，不做语义改写：`CASE WHEN` 等多行结构会收拢到一行，特殊方言的关键字可能不会被识别为子句。YAML 格式化遇到语法错误会直接报错，不做强制重排。
- 在文件夹中查找不做索引，每次都实时扫盘：范围过大时结果会慢一些，命中数超限只返回前 500 处。
- 忽略大小写只对 ASCII 生效；关键字含中文等非 ASCII 字符时按原样精确匹配（避免小写化改变字节偏移）。
- Markdown 阅读视图不解析原始 HTML，也不支持脚注、数学公式等扩展语法；渲染与大纲共用 markdown-it 的解析结果。
- YAML 高亮时会把 `@` 替换成等长空格再送语法解析：Maven/Spring 的 `@project.version@` 是 YAML 保留字符，一个占位符就会让整段解析失败。着色仍落在原文上，只是含 `@` 的行解析语境略有偏差。
- 草稿只覆盖“新建且未保存”的文件；对已存在文件的未保存修改不会跨进程保留（会话恢复还原标签、顺序、活动标签、光标位置与手动选定的高亮语言，不还原未保存的编辑内容）。
- 快速打开的检索范围限于“已打开标签 + 分组收藏 + 近期文件”，不做全盘文件名索引。
- 单实例转发只在同一用户会话内有效；第二个进程只做转发，不读文件，因此不会因为首个实例已打开同名文件而重复打开标签。
- 命令行传入的相对路径会在启动时补成绝对路径（按进程工作目录），否则它会以相对形式进入近期文件，把树级视图拆成两个根。
- `npds://` 深链的文件不存在时仍会打开一个报错标签（显示具体路径），不像命令行文件参数那样被静默忽略；未知 host（不是 `file`）或空路径的链接直接丢弃。
- 侧边栏内部的“拖文件进分组”用指针事件实现，不走 HTML5 拖拽：Windows 上启用系统拖放目标（`dragDropEnabled: true`）会让 WebView 的 HTML5 拖拽失效，两者无法共存，因此内部拖拽换成了自定义实现。

## 开发

前置：Rust 1.77+（MSVC 工具链）、Node 20+、Windows 上需要 WebView2 运行时（Win11 自带）。

```bash
pnpm install
pnpm dev          # 仅前端，浏览器里跑（IPC 走 src/lib/mock.ts 的假数据）
pnpm tauri dev    # 完整应用
pnpm build        # 类型检查 + 前端产物
pnpm tauri build  # 打包安装程序（NSIS）
```

### Windows：从 Git Bash 构建会失败

Git Bash 的 `PATH` 里 `/usr/bin/link.exe` 会抢在 MSVC 链接器前面，报 `LNK1181` 或 `extra operand`。用仓库内的包装脚本构建：

```bash
cmd //c "scripts\cargo-msvc.bat" test -p npd-core   # 任意 cargo 子命令
cmd //c "scripts\tauri.bat" dev                     # tauri 子命令
```

脚本内部通过 `vswhere` 定位 Visual Studio 并调用 `vcvars64.bat`，因此装在 BuildTools / Community / Professional 任意一种布局下都能用。从 PowerShell/CMD 直接运行 `pnpm tauri dev` 不受 `link.exe` 抢占的影响。若所在网络访问 crates.io 需要代理，自行设置 `CARGO_HTTP_PROXY`。

直接 `cargo build --release` 得到的是开发态二进制（仍连 `devUrl`）；只有 `pnpm tauri build` 会启用 `custom-protocol`，把前端资源打进 exe。

### Windows 安装包（NSIS）

`pnpm tauri build`（或 `cmd //c "scripts\tauri.bat" build`）在 `target/release/bundle/nsis/` 下产出 `npd-s_1.0.0_x64-setup.exe`（约 33MB）：

- 按用户安装（`currentUser`，装到 `%LOCALAPPDATA%\npd-s`，不弹 UAC），自带卸载程序、开始菜单与桌面快捷方式、HKCU 卸载项
- 安装包语言简体中文 / English（跟随系统自动选，无语言选择框）；配置见 `tauri.conf.json` 的 `bundle.windows.nsis`
- 首次打包会从 GitHub 下载 NSIS 与 `nsis_tauri_utils`（缓存在 `%LOCALAPPDATA%\tauri`），网络受限时在命令前加 `HTTPS_PROXY=http://127.0.0.1:18888`
- 静默安装 `npd-s_1.0.0_x64-setup.exe /S`，静默卸载 `%LOCALAPPDATA%\npd-s\uninstall.exe /S`
- 未做代码签名，首次运行安装包 SmartScreen 会提示「更多信息 → 仍要运行」
- 只要单文件便携版（不生成安装包）：`pnpm tauri build --no-bundle` → `target/release/npd-s.exe`

## 图标

`assets/app-icon.png` 是图标源文件（50×50、透明背景）。改图标后重新生成并打包：

```bash
pnpm tauri icon assets/app-icon.png
pnpm tauri build
```

`src-tauri/icons/` 下所有尺寸（含 `.ico`/`.icns`）由该命令生成，不要手改。去掉 `android/`、`ios/` 两个目录（本项目不做移动端）。

源图只有 50×50，256 及以上的帧由放大得到，边缘偏软；换成更大的正方形源图重新生成即可变清晰。

## 结构

```
crates/core/          纯逻辑，无 GUI 依赖，可直接 cargo test
  src/highlight.rs    tree-sitter 注册表 + 语言检测 + JSP/Markdown 特例 + span 归一化
  src/files.rs        读写文件，编码/换行/BOM 处理，冲突检测
  src/drafts.rs       未保存新文件的草稿索引与内容
  src/store.rs        近期文件 + 分组，JSON 原子写
src-tauri/            Tauri 外壳：13 个 command，参数按 camelCase 约定
  src/lib.rs          命令定义、启动参数/深链接收、协议注册（HKCU）、状态注入
src/                  React 前端
  editor/index.ts     CodeMirror 6 装配 + 高亮 StateField/Decoration
  components/         Sidebar / TabBar / EditorHost / BoardHost / DrawioHost / ContextMenu
  components/board/   画板模块入口（含 Excalidraw CSS，单独切 chunk）
  lib/drawio.ts       新建 draw.io 图表的空白文档模板
scripts/fetch-drawio-assets.mjs  draw.io 编辑器资源准备（public/drawio，不入库）
  lib/ipc.ts          IPC 封装；非 Tauri 环境下自动切到 lib/mock.ts
  types.ts            跨前后端的数据契约
```

### IPC 命令

`app_state` `read_file` `save_file` `save_file_as` `highlight_text` `languages` `mtimes` `record_open` `forget_recent` `create_group` `rename_group` `delete_group` `add_to_group` `remove_from_group` `initial_files` `filter_files` `abs_path` `draft_list` `draft_save` `draft_delete`

除 `read_file` / `save_file` / `highlight_text` / `mtimes` / `initial_files` / `abs_path` 外，其余命令都返回最新的 `AppData`，前端直接以返回值覆盖状态。

`highlight_text` 返回扁平三元组 `spans: [start, end, captureId, ...]` + `captures: string[]`。
偏移量是 **UTF-16 码元**（tree-sitter 的字节偏移在返回前已转换），可直接当作编辑器文本位置使用。capture 名沿用 tree-sitter 约定（`string.special.key`），前端把点号层级翻译成 CSS 类：`ts-string ts-string-special ts-string-special-key`。

## 扩展语言

当前语言表在编译期注册（`crates/core/src/highlight.rs` 的 `builtin()`）。加一门语言 = 加一个 grammar crate 依赖 + 一条 `spec(...)` 注册，外加 CSS 配色。

运行时插件（拖入 `.wasm` grammar，无需重编译）可行：`tree-sitter` 0.25 带 `wasm` feature（`WasmStore`），代价是引入 wasmtime 依赖与 grammar 的 wasm 构建链，尚未实现。
