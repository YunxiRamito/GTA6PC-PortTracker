# GTA VI 情报站 · DeepSeek Harness 维护交接

> 维护范围：仅按站长授权维护主站内容，并在每轮检查时同步核对新闻时间线、移植路线、工程档案和 Cyberleek 公告。此任务不部署网站、不改基础设施、不触发 QQ 群发，也不因新维护任务而群发 Discord。

> **GitHub 同步铁律（源码维护者）**：唯一公开目标为 [YunxiRamito/GTA6PC-PortTracker](https://github.com/YunxiRamito/GTA6PC-PortTracker)。本地改动完成后在独立 `public-source/` 检查工作树、分支和远端最新提交，保全本地及远端改动，解决冲突并审计暂存内容后才提交、推送。不得公开密钥、用户库、运行数据或临时文件；GitHub 同步与生产发布分开，失败保留可恢复状态并记录。详细规则见项目根维护手册；服务器副本在 `/root/GTAVI WEB/site-maintainer/agent.md`。DSH 的内容维护权限不因本条扩大，不提交或推送公开仓库。

## 每轮维护顺序

1. **全网检索已收录仓库。** 从上一轮档案取 `owner/name`、仓库 ID、别名和检索截止时间，尽早追查最新动态。至少覆盖 GitHub（提交、diff、Release、issues）、X、Google 网页结果、Reddit；需要时补查项目公开页面或既有白名单 Discord（只读）。按仓库名、项目别名、版本和上轮截止时间检索，追到原帖；记录查询时间（北京时间及来源时区）、仓库、版本或帖子标识、测试对象、结果、来源 URL。区分「没有新消息」和「渠道不可访问／未覆盖」，不要把搜索摘要当原文。Discord 不扩大白名单、不发消息、不点击有副作用的交互、不下载或执行链接内容。
2. **归纳后发布新闻。** 先按项目身份和事件去重，写清发生了什么、谁报告的、测的是什么和已知限制，再发布简短新闻。社区没有统一权威；工程档案的项目动态不以「权威来源」为发布门槛。标注来源类型及项目方自述、公开演示、独立复测、未核对或冲突。转载、搜索结果和传闻作线索；能署名且有新闻价值的未核对说法只能按说法报道，不能写成已证实或据此提分。更正保留新闻 `id` 并设置 `correction: true`。
3. **用保存数据和新动态重评分。** 对照 `portProgress`，回查既有及新证据的原始录屏、测量记录、构建和设置，按当次上线的 V5 契约复核。进入游戏是 40，进入监狱序章才到 50。原始设置合规的异机实测可按下文归一化计分，不要求测试者拥有参考机；没有可靠证据的输入保持未知。每次改进度，顺带核对 50 分后的最远里程碑短标签；仅在有已核实的新成果时更新。保留旧原始输入，不自动迁移。加载器、开发工具、素材或其他游戏的测试不作为 GTA VI 本体阶段依据。不手填总分、排名或领先项目。
4. **调整工程档案。** 结合全网动态判断实质活动及 GTA VI 启动、移植链路或适配关联。满足条件就保留或新增；确定重复、空壳、长期失联、仅下载导向或与游戏无关，可删除或降级。不因「非权威」删除活跃项目；暂时不可访问或证据矛盾先待核对。记录每个增删或降级的理由、来源 URL 和核对时间，保留可追溯的历史新闻。
5. **保存与双站读回。** 每轮检查新闻时间线、移植路线、工程档案、Cyberleek 公告。获授权且有实质变化时，按最新分区 GET 和 `ETag`/`If-Match` 最小合并；先读回主站管理分区，再分别 GET 主站和镜像的 `/api/content`、`/api/dashboard`，核对发布新闻、总进度、榜首与排名、项目数和镜像是否同步。不向镜像重复写入。GitHub 数字取不到沿用上次成功值，未曾取得保持缺失；统计刷新不改新闻或项目简介。无变化不写、不刷新评估日期。

### 同批维护英文和日文

- 新增中文新闻、路线说明、档案或公告时，在同一记录的 `translations.en` 与 `translations.ja` 添加对应文字。译文保留来源归属、证据级别、数值、推测和限定语。日期、新闻 ID、仓库、来源 URL 和评分输入各用一份。
- 更正原文时同步检查两个译文。只删除可选字段时也删除该字段的译文，删除整条记录时译文随之移除。分区保存冲突时重新读取，将他人新增的译文一起纳入合并。
- 读回 `?lang=en` 和 `?lang=ja`，检查主站与镜像的新闻、路线、档案、公告及 RSS。缺译文会回退到中文。将待译项目记入交接，按[多语言内容接口](api.md#维护英文和日文译文)核对字段。

## 站点当前行为与数据边界

主站在 2026-11-24 上线评分接口。每轮维护以当前接口响应为准。

- 内容由 `/api/content` 公共读取、`/api/admin/content` 或其分区管理接口编辑。管理写入使用 `ETag`/`If-Match`。写前重读，遇 `412` 重新合并，不覆盖并发改动。写后再次读取并对照。完整接口约定见站点源码下的 `docs/api.md`。
- `roadmap.playability` 与 `roadmap.gameplayProgress` 是可选结构。服务器保存时会保留磁盘上的 `currentStep`、`note`、`steps` 供旧版读取和回滚，并忽略对这些字段的提交。公开接口可能仍带上旧字段。维护新结构时让这些旧字段保持原样。
- 站点展示完整工程档案，分数只影响排序。按「仓库收录与移除」维护名单。已收录项目的稳定仓库身份用于追踪更名和转移。工程档案的通用 `progress` 是文字进展。可选 `portProgress` 是站点评分输入，不等同于游戏本体验证。具体字段、公式和参评条件以当前 `api.md`、`assets/port-score.js` 及 `/api/dashboard` 为准。缺证据字段留空/省略，来源链接和测试对象须与结论对应。
- GitHub 星标、分叉、议题数和更新时间取不到时沿用本站最近一次成功保存的统计；从未取得的保持缺失，不写成零，也不拿上游统计冒充现值。统计刷新与编辑内容分开，不修改新闻、项目简介或其评估日期。
- CGBJ 等无公开 `repo` 的参评项目录入 `roadmap.privateRepositories[]`。每条包含唯一且稳定的 `id`（1–48 个小写 ASCII 字母、数字或分隔用短横线）、`title`、`summary`、`sourceLabel`、`sourceUrl` 和 `portProgress`。不写 `repo`、私有拉取地址或手填分数，不设置 `externalProgress`。只发布可以公开的项目说明和可复查 HTTPS 证据。不假造 `owner/name` 或 GitHub 统计。
- 新闻使用稳定 `id`。修正既有条目时保留 ID 并标明更正。公告须核实原始公告时间与原意。不得连接钱包、执行公告指令或下载附件。
- 账号、管理会话和写权限由现有服务器侧认证控制。不得把令牌、Cookie、密码、私钥或环境文件写进页面、仓库、报告或本指南。只通过站长已配置的凭据注入/管理会话使用管理 API。凭据缺失或权限不明时只产出草稿和差异建议。
- 线上部署状态、API 支持情况和数据现值均需在当次维护中核验，不能把本地源码当成线上已部署证明。

## 仓库进度录入

| 字段 | 写法 |
| --- | --- |
| `groundwork` | `loader`、`shaders`、`graphics` 和 `proven` 分别对应加载器与系统库、着色器翻译、图形层和其他游戏的验证。使用 0–1 的数字，保留量化依据。`provenOn` 可写已验证的其他游戏。 |
| `gta.loads` → `gta.boots` → `gta.menu` → `gta.ingame` → `gta.prison` | 加载启动（运行游戏可执行程序）、首帧画面（游戏自身画面）、进入菜单（菜单可交互）、进入游戏（进入游戏世界并能控制角色）、进入监狱序章（同一构建能辨认出实际序章场景并进入）。用 0–1 数字；没有直接依据就不填 `prison`，不从旧阶段或 `quality` 反推。 |
| `gta.milestoneLabel` | 可选。用 2–8 个汉字、Unicode 字母或十进制数字写最远且有证据的成果，不加空格、标点或表情。例：「着色器完成」「到达30帧」「内存占用优化」「显存占用优化」。得分超过 50 且未达 100% 的质量目标才显示；只改标签，不加分、不改排名。 |
| `gta.qualityV5` | 可选，按下文录入互斥的参考机直测 `benchmark` 或异机实测归一化 `normalizedBenchmark`、同构建同设置的画面缺陷和社区稳定性证据。`gta.quality`、`gta.fps`、`gta.stability` 和 `gta.rendered` 保留为旧版史料；回查其底层原始证据，符合 V5 条件才另录，不直接转换旧字段。 |
| `works` 和 `blocking` | 各最多六条纯文本，写清结果和卡点。单条最多 160 字。 |
| `verification` 和 `assessedAt` | 选 `verified`、`self-reported` 或 `unverified`，记录实际评估日期。用同项目的 `evidence.tested`、`evidence.level` 和 `evidence.sourceUrl` 记录测试对象、证据级别和原始链接。 |

评分由站点计算，工程档案按分数降序显示，同分沿用原有项目顺序。未评分的项目和参考项目仍可在档案查看。拿不到相应证据时保留该字段，首次录入时省略未知项。不要以星标、更新次数或其他游戏的运行情况推断 GTA VI 的运行阶段。

### 第 5 版评分与取证

1. **0–50 不变。** 基础值 `15 × (0.20×loader + 0.28×shaders + 0.32×graphics + 0.20×proven)`，启动以后在相邻锚点线性插值，到首个未满阶段停止。锚点是基础工程 0、加载启动 15、首帧画面 30、进入菜单 35、进入游戏 40、进入监狱序章 50。前三项完成、`ingame: 0.8` 时为 39。不得把旧 `ingame: 1` 视为已到序章。
2. **参考机和测试设置。** V5 固定归一化目标 `i7-12700-rtx-4060-v1`：Core i7-12700、桌面 RTX 4060（8 GB 显存）、双通道 16 GB DDR4-3200、SSD、Windows 11 64 位。直测 `benchmark` 与异机实测 `normalizedBenchmark` 二选一，不得混合成同一份样本。两者均须锁定 Series X 画质档、内部原生 1920×1080，关闭动态分辨率、超分、补帧、DLSS 5；注明游戏版本、运行构建、驱动、实际硬件和开关。1080p 视频轨或输出分辨率不能证明内部原生 1080p；设置不明或证据不足的样本留档，相关评分项标为未知。
3. **帧率 P。** 优先采用可信参考机直测；已有其他机器上的真实原生实测，也应主动回查并在可证条件下归一化，不因缺少参考机而拒绝计分。两种路径都按帧率曲线 `0/5/10/15/30/60/90 → 0/10/25/35/60/80/100` 线性插值，90 帧起封顶。

   - **直测 `benchmark`：** 同一存档/路线 `prison-v1`，逐段固定机位和操作：序章可控室内（`interior`）、走廊或有遮挡的过渡（`corridor`）、室外高负载点（`yard`）。注明每段固定起止点；每段三遍，录游戏原生渲染帧数与秒数；先取三次 FPS 的中位值，再按各段的时长中位值加权。不要删整个重场景；偶发低值不会主导，重复低帧仍计。加载、菜单、预渲染视频与闪退前半截不计；异常中断进稳定性。
   - **异机 `normalizedBenchmark`：** 使用与直测相同的 `profileId`、`preset`、分辨率及四个关闭开关（详见 [API 字段约定](api.md#v5-原始取证对象)）。`hardware` 写实测机器的 `cpu`、`gpu`、`ram`，可选 `details` 记录型号、TGP、驱动等。`routeId: prison-v1` 必须有三个上述路段各一次；若原始证据只支持充分覆盖的连续实机游玩，使用 `routeId: observed-gameplay-v1`、唯一 `gameplay` 段，不能臆造三个分段。每段保存实测代表性原生 `fps`（0–1000）、实际覆盖 `seconds`（10–600）、原始测量 HTTPS `sourceUrl`，以及 `ratio: { low, high, method, sourceUrl, basis }`。`low/high` 是同段参考机相对实测机器的性能倍率区间，`0 < low ≤ high`；`basis` 必须为非空说明，记录同构建、路线及设置一致的依据、原机与参考机的对比成绩或明确瓶颈及组件对比分数。不得把硬件跑分直接当成游戏 FPS。
   - **证据优先级：** 先找原始连续录屏及可信的持续原生帧率测量（原始帧数/时长、可核验计数器或日志）；单张截图、孤立瞬时读数、录像帧率、单次峰值和转述不能代替代表性实测。对于 `observed-gameplay-v1`，同一运行内有时间戳或可核对采样间隔的重复、规律采样原生 FPS 计数器记录，可在确认计数器语义、实际覆盖和采样代表性后，以中位数或保守截尾均值等统计量形成代表性 `fps`。记录样本数、采样间隔、实际起止时间、统计方法和持续低帧区间；不得将真实持续低帧作为异常值剔除，不得以抽样点数虚构覆盖秒数。多分钟日志同样可用；游戏标题栏数值必须先证实是游戏原生渲染 FPS，而非输出、补帧或其他计数，不能仅凭标题栏写有 FPS 即认定。回查历史记录的底层证据，不自动把 V4 数字映射为 V5 样本。倍率优先用同构建、同路线、同设置的可复查双机实测配对（`paired`）；没有配对时，只有能证明存在明确的 GPU 或 CPU 瓶颈才可用任务相关组件对比（`gpu-bound` / `cpu-bound`）。交叉核对可复查的基准测试机构/原始结果，确保对比机器的组件准确对应型号（含桌面/移动版、GPU TGP 等）及适合该瓶颈的测试项目；同一倍率的两端使用可比的测试版本、设置、指标与量纲，不混除不同机构的不可比成绩；记录原机和参考机各自的分数、来源、倍率区间与不确定性。不能用泛用综合分、不相干任务、未知瓶颈或不明设置强行推算；无法建立有依据区间就标未知。
   - **归一化计算：** 每段分别保留原始 FPS 和倍率的低、高界。`benchmarkFps = Σ(fps × low × seconds) / Σ(seconds)` 用保守下界计 P；`benchmarkFpsUpper = Σ(fps × high × seconds) / Σ(seconds)` 仅展示不计分。`benchmarkFpsMethod` 区分 `normalized`、`direct` 或 `null`。两端都是估算而非参考机实测，首页及档案不得混淆。
4. **画面 R。** 和对应直测或异机实测帧率用同一构建、实际机器、设置和路线；不拿另一台机器、另一构建或另一画质的截图补 R。逐段看道路和地面、近处物件、人物与载具、阴影和光照是否正确；能核对时用同场景主机实录对照。三个 `prison-v1` 路段各选最重的可复现问题，取三段基础分平均，再应用最严重一段的画面上限。`observed-gameplay-v1` 可用唯一 `gameplay` 的总体等级，仅限实际连续游玩覆盖足以判断主要画面缺陷；以该等级的段分及画面上限计，不猜缺失场景，不给未观察区域判 `clean`。仅有静态截图，或无法排除正常雾效、远景细节降级、视频压缩时先不判。社区公开复测证明缺陷已修复后重判等级，不按热度加分。

   | 等级 | 可持续或复现的表现 | 段分／画面上限 |
   | --- | --- | ---: |
   | `critical` | 大片漏绘、反复黑屏，以至于不能辨认可走区域。 | 10／30 |
   | `major` | 可以走，但近景核心模型持续粗模或缺材质，大面积光照错误。 | 40／55 |
   | `localized` | 局部贴图、模型、阴影或反射反复出错，仍可辨认场景。 | 70／85 |
   | `minor` | 少量不影响路线的可复现瑕疵。 | 92／95 |
   | `clean` | 主要画面正常。偶发一次阴影错、立刻恢复且复跑不出现，只记录。 | 100／100 |

5. **稳定性 S。** 未知为 50。只纳入同构建可复查、来源去重的玩家会话，最多 6 条。干净会话每条最多累计 30 分钟，干净总时长最多累计 90 分钟；每次闪退、死机或设备丢失扣 25。`S = clamp(50 + 50 × 干净分钟 / 90 − 25 × 失败次数, 0, 100)`。不计旧版本反响、无法复现的吐槽或人气；不要只挑成功会话。稳定性反馈不必来自评分机，但不能替代画面和帧率取证。
6. **后半段及证据上限。** 两项都确认后按 `50 + 0.45 × (0.80 × min(P,R) + 0.15 × R + 0.05 × P) + 0.05 × S`；缺一项总分保持 50，已有一项仍单独展示。取消完整性计分。沿用证据上限待核实 50、自述 75、公开演示 95、独立复测 100。归一化另有限制：三段均为 `paired` 时总分最高 95；任一段用 `gpu-bound` 或 `cpu-bound`，或使用 `observed-gameplay-v1` 总体路线，最高 85。方法/路线与普通证据上限取最低值，任何归一化估算都不能得 100。总分显示一位小数；只有直测且画面、帧率、稳定性实际满分并有独立复测才到「画面与帧率达标」。该里程碑不代表通关或官方认证。

### V5 数据复核与写入门槛

**先只读。** 确认主备 `/api/dashboard` 均为 `progress.modelVersion: 5`，并确认已部署支持 `normalizedBenchmark` 的 V5 契约；未上线的旧校验器不接收新字段。按最新分区 `ETag` 更新已取证的对应项目，写后读回 `benchmarkFps`、`benchmarkFpsUpper`、`benchmarkFpsMethod`、`factors`、`qualityCap`、`leaderReachedLabel`、`furthestMilestoneLabel` 和 `ranked`。旧证据保留，不自动迁移、不编造帧率或倍率；优先回查原始证据并对满足条件的异机数据实施归一化计分。部分旧版总结有 181 个规律采集的游戏标题栏样本及多分钟日志，应核查原记录的计数器语义、时序与实际覆盖、构建和设置、代表值统计及倍率依据，而不是一概判为不可用。证据符合 V5 就正式计分，不因硬件不同或曾用于 V4 而退回未评分；不符合时注明具体缺项。缺少合规直测或可证归一化样本时，真实到达序章的项目仍可达到 50%，不隐藏已确认的里程碑；换模型不是项目倒退。新标签仍要能从同版本证据核查；归一化 FPS 不得写成已实测的里程碑。撤回时删除 `milestoneLabel`，不要写空字符串。

在网站项目目录中，下列只读命令可用公开 Dashboard 原始字段重算，并列出相对接口中当时分数或排名变化的条目。不读取凭据、不写文件、不发管理请求：

```powershell
$audit = @'
const { overall } = require('./assets/port-score');
const input = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
const before = new Map(input.progress.ranked.map((row, i) => [row.id, { score: row.score, rank: i + 1 }]));
const resolvedPrivate = Array.isArray(input.privateRepositories) ? input.privateRepositories : (input.communityBuild ? [input.communityBuild] : []);
const projects = [...input.projects, ...resolvedPrivate];
const next = overall(projects);
const changed = next.ranked.map(({ project, score }, i) => ({ id: project.id, before: before.get(project.id), score, rank: i + 1 }))
  .filter(row => row.before?.score !== row.score || row.before?.rank !== row.rank);
console.log(JSON.stringify({ repoCount: input.projects.length, rankedCount: next.rankedCount, leader: next.leader?.project.id, score: next.score, changed }, null, 2));
'@
$dashboard = curl.exe -fsS --max-time 15 'https://vi.ramirinko.top/api/dashboard'
if ($LASTEXITCODE -ne 0) { throw '读取公开 Dashboard 失败' }
$dashboard | node -e $audit
```

后续确有新证据且获授权时，保存分区 `{ etag, content }` 的写前副本，只改已核实字段；用目标版本的 `validateContent` 校验完整候选并重算，再以最新 `If-Match` 写入。管理端与双站公开接口读回比对。回滚前确认旧校验器是否接受已写入的 `prison`、`milestoneLabel` 和 `quality`，优先选择保留兼容性的回退版本，不用种子或旧快照覆盖运行数据。

## 仓库收录与移除

有已核对的公开 GitHub 仓库时，用 `projects` 管理真实 `owner/name`。项目确认没有公开仓库且有可公开证据时，用 `roadmap` 的 `privateRepositories` 清单管理，不因 GitHub 无结果就把私有项目降级。

修改私有清单先用 `tracker-content.py get roadmap` 读取整个分区与当前 `ETag`，只修改目标短 ID，再带 `If-Match` 保存。第一次创建数组时，若现值还只有 `communityBuild`，先保留它的原始字段并补稳定短 ID（CGBJ 用 `cgbj`），再追加其余记录；不同时提交旧单条对象。漏传列表不会清空已有数组，显式 `[]` 才清空。公开只读核对 `/api/dashboard` 的 `privateRepositories`、排名及 GitHub 仓库数，再核对备用站。

若先前曾临时按公开样式登记某私有项目，先核对原记录确为同一项目，保留已有评分原始输入和可公开证据；将其移到私有清单并移除确认过的临时公开条目，不动近似名称的真实仓库。能用同一个最新版本安全提交两处分区时一起合并；否则先写入、读回私有项目，再用新版本只删除已确认的临时项。不要在两边永久保留重复记录。

每轮按实际核查结果维护工程档案名单。判断时看近期提交的具体改动、发布记录、维护者回应和明确的适配活动，并记录核对日期与原始链接。

| 决定 | 依据 |
| --- | --- |
| 收录 | 有实质开发活动，且直接参与 GTA VI 的加载、启动、图形兼容、重编译或游戏适配。与启动链路有关的实验和工具也可收录，进度按已展示的能力登记。 |
| 保留或调整 | 保留仍有实际依赖关系、独特技术价值或可复查历史成果的项目。按实际情况调整开发状态或改为参考。仓库更名、转移或合并时核对 GitHub 仓库 ID，将现有记录归到已确认的项目身份。 |
| 删除或降级 | 确认重复、空壳、长期失联、仅下载导向或与游戏无关。仍有独特技术价值或历史成果的可降级为参考；记录原仓库、决定、证据链接和核对日期，保留可追溯的历史新闻与独立成果。不因来源非权威就删除仍有实质活动并与启动、移植或适配相关的项目。 |

看到仓库暂时不可访问、来源冲突或尚不能确定适配关联时，将其列为待复核。按 `GET`、带 `If-Match` 的分区保存、再读回的顺序提交已确认的增删。同一轮报告列出新增、更新、移除和待复核的项目，注明对应证据。

## 写入与报告规程

1. 先记录检查截止时间（北京时间及来源原始时区）、目标仓库/社区范围和不可访问来源。
2. 读取管理分区及 `ETag`，按稳定新闻 `id`、仓库 `owner/name` 和公告原始 URL 对比。只修改有依据的字段。向同一个分区路径提交完整 `content` 值，保留其余字段和条目。跨分区各自重新读取版本。
3. 成功后重读主站管理对象并核对未改字段，再分别 GET 主站和镜像的 `/api/content` 和 `/api/dashboard`，核对相关新闻、`progress.modelVersion`、`progress.score`、`progress.leaderId`、`progress.ranked` 和 `stats.total`。镜像未跟上时记录差异，等自动同步后再读，不重复写；必要时用实际页面补验。没有授权的部署则明确写“未部署”。
4. 报告按“结论—证据—影响字段—复核—未核对项”组织。每个结论链接原始来源，标注事实与推断。不声称未执行的测试、写入或部署已完成。
5. 本维护任务不得触发 QQ 群发。任何主动发布/广播均须另有明确授权。本交接不包含该授权。

### 服务器维护命令

在服务器维护会话中，通过现有服务环境的凭据注入读取指定分区。程序返回 `etag`、`content`、`updatedAt`。

```bash
systemd-run --user --quiet --wait --pipe --collect \
  -p EnvironmentFile=/etc/port-tracker.env \
  /usr/bin/python3 '/root/GTAVI WEB/tracker-content.py' get projects
```

将本轮修改好的 `{ "etag": …, "content": … }` JSON 通过标准输入交给同一命令，把末尾的 `get projects` 改为 `put projects`。支持 `home`、`news`、`roadmap`、`projects`、`announcements`。退出码 `3` 表示并发冲突，重新读取并合并。其他错误按提示处理，再凭证据决定是否写入。成功后再次 `get` 并核对公开接口。工具获取存量凭据，无需打开环境文件或将凭据传入会话。

Discord 沿用站长此前批准的 `rexeds stuff` 和 GTA 6 综合社区，只读取相关频道的更新。工具或社区无法访问时记录原因，继续核对其他来源。

## PortWatch VI 来源与评分复核

### 公开观察

- 固定参考提交 `98f78dde8ed87ccb9bb67588e160d1aab7ca814d` 的 [评分代码][portwatch-v3-reference] 和 [公开数据快照][portwatch-nov25-data]。本站只借鉴分段和证据组织方法，不照搬阈值、公式、分数、排名或星标排序；快照中的线索须回到原帖和运行证据，用本站 V5 自算。

- 2026-11-24 核对时，线上 `tracker.json` 和 `pinned.json` 的字节均与 GitHub `main` 的 `13f73357bf3bb2a95156c1bac8cfe13e84133813` 一致。`tracker.json` 最后更新时间为 `2026-11-24T13:29:54.857Z`。每轮重新读取线上 JSON 与当前提交，并记录 UTC 核对时间、完整提交 ID 和两边文件摘要。有差异时分别记录线上快照和仓库快照。[部署站点][portwatch-site] · [线上 tracker][portwatch-live] · [线上 pin][portwatch-live-pin] · [已核对提交][portwatch-commit]
- Scout workflow 配置 `17 */3 * * *`（每三小时的第 17 分钟，UTC）和手动触发。脚本刷新 GitHub 仓库信息和 README，再搜索 GitHub、Hacker News、4chan、Bluesky、Mastodon、Lemmy、GitLab、Google News 与 Bing News RSS，并查看 GitHub DMCA 公告。Reddit 和 X 有凭据条件。配置了模型凭据时，脚本也可评估部分条目及候选，新闻搜索另有约 11 小时的判断门槛。工作流在数据有变化时提交。[工作流][portwatch-workflow] · [入口脚本][portwatch-scout] · [来源流水线][portwatch-pipeline]
- `EDITOR.md` 记载独立的每日编辑审阅。编辑在约 48 小时的线索范围内检查项目原始材料和可靠报道，处理候选及评分，保留测试对象、证据强度和限制。该快照记录 `lastRun` 为 `13:29:54Z`、`lastEditorRun` 为 `10:32:41Z`。运行成效以实际运行记录为准，来源可用性须逐轮核对。[编辑规则][portwatch-editor] · [固定 tracker][portwatch-pinned-data]

### DSH 用法与推断边界

1. 每轮用 DSH 的现有维护频率读取 PortWatch 快照，作为工程档案及新闻交叉核对的补充。记录公开看到的 `lastRun` 和 `lastEditorRun`，并把预计下一次运行时间标成按 cron 推算。来源启用条件、工作流计划和编辑日程属于配置或维护说明，实际调用成功需另有记录。
2. 按不区分大小写的 `owner/name`、GitHub 的 `full_name` 或仓库 ID 合并。先核对重命名跳转及历史转移。`efforts[].tier` 的 `tracked` 和 `watchlist` 是发布条目。`tools[]` 需核实为公开仓库。`candidates[]` 只进入线索队列。私有仓库、404 和无法确认的仓库进入人工复核。
3. PortWatch 只参考分段和证据组织。按固定提交回查原始来源；获授权时只录入本站 V5 所需且可核对的原始输入，不能把上游 FPS、稳定性枚举或评分直接转换成 `gta.qualityV5`；如其底层原始证据符合直测或归一化契约，可据实另录。保留上游原评估日期、固定链接和 DSH 核对日期；不明或冲突项写入审阅稿。工具与资料保留用途说明。
4. 编辑前以 DSH 当前 `/api/dashboard` 对照，并按管理员现有授权流程从管理端读取最新区段及 `ETag`。只读刷新、归并与校验的示例保存在本次预览手册。工程档案差异与新闻、移植路线和 Cyberleek 公告分别举证后再处理。[DSH Dashboard][portwatch-dsh] · [预览手册](../.preview/portwatch-import-20261124/README.md)

### 首次导入核对

北京时间 2026-11-24 23:50，从上述固定提交导入 23 个公开项目，为 6 个既有项目写入有据可查的基础工程评分。主站复读共 67 个项目，其中 22 个带评分，VIctory 居首（62.5%）。VIctory、xcl、Xbox2Windows、TuxBox、PercyScarlett 的差异留待下一次有原始证据时复评。`portProgress` 中的依据级别与项目测试记录同时保留。

复核采集节奏时，可先读线上快照及当前 GitHub 引用，再从对应提交打开 `data/tracker.json` 和 Scout 工作流。

```bash
curl --fail --silent --show-error --max-time 20 https://portwatch-vi.xyz/data/tracker.json |
  python3 -c 'import hashlib,json,sys; raw=sys.stdin.buffer.read(); data=json.loads(raw); print(data.get("scout")); print(hashlib.sha256(raw).hexdigest())'
git ls-remote https://github.com/4lwayz/portwatch-vi.git refs/heads/main
```

[portwatch-site]: https://portwatch-vi.xyz/
[portwatch-live]: https://portwatch-vi.xyz/data/tracker.json
[portwatch-live-pin]: https://portwatch-vi.xyz/data/pinned.json
[portwatch-commit]: https://github.com/4lwayz/portwatch-vi/tree/13f73357bf3bb2a95156c1bac8cfe13e84133813
[portwatch-workflow]: https://github.com/4lwayz/portwatch-vi/blob/13f73357bf3bb2a95156c1bac8cfe13e84133813/.github/workflows/scout.yml
[portwatch-scout]: https://github.com/4lwayz/portwatch-vi/blob/13f73357bf3bb2a95156c1bac8cfe13e84133813/scripts/scout.mjs
[portwatch-pipeline]: https://github.com/4lwayz/portwatch-vi/blob/13f73357bf3bb2a95156c1bac8cfe13e84133813/scripts/lib/pipeline.mjs
[portwatch-editor]: https://github.com/4lwayz/portwatch-vi/blob/13f73357bf3bb2a95156c1bac8cfe13e84133813/EDITOR.md
[portwatch-pinned-data]: https://github.com/4lwayz/portwatch-vi/blob/13f73357bf3bb2a95156c1bac8cfe13e84133813/data/tracker.json
[portwatch-dsh]: https://vi.ramirinko.top/api/dashboard

## 后端记录与线上复核

1. 公开首页的总进度取 `/api/dashboard` 中 `progress.score`，它等于排名第一项目的分数。用 `progress.leaderId`、`progress.leaderName`、`progress.ranked[0]` 和项目卡片交叉核对。`projects` 和 `stats.total` 只算 GitHub 仓库；顶层 `privateRepositories` 是独立的私有仓库清单，参与排名和工程档案展示，不计入 GitHub 仓库数。旧 `communityBuild` 兼容别名与私有清单中的旧项是同一条，不重复统计。同分按原有顺序。先核对主站再确认镜像自动同步，不在镜像重复写入。
2. 导入或更新单个项目时，调用本手册的 `tracker-content.py get projects`，保留完整项目列表及 `etag`。按验证过的仓库身份修改少量字段，项目简介和新闻各自独立维护。用 `put projects` 带版本写入，再从后台和公开 Dashboard 读回。看到 `412` 时重读后再合并。
3. VIctory 的历史 `ingame: 0.8` 来自 [核对快照][portwatch-nov25-data] 和 [项目方记录][victory-readme]；保留原档案值，按 V5 重算，不作为独立复测。首页「现在能玩吗？」结论另行取证。
4. 鸣谢只在站长明确授权时维护。控制台按确认的账号逐项匹配，按捐赠顺序从晚到早显示。同账号合并，采用较晚的捐赠位置。管理接口 `/api/admin/sponsors` 使用控制台账号会话和 `ETag`。公开验收读取 `/api/sponsors` 的数组顺序及鸣谢页。小时任务也可只读核对。
5. 若首页灰度或维护期间返回故障页，从备用站及公开 JSON 交叉确认读取情况。主站授权分区写入使用本机管理命令。报告注明北京时间、来源和可复查的响应结果。
6. CGBJ 的[固定运行记录][portwatch-cgbj]保留旧阶段和约 4 FPS。只据明确原始材料填写 `prison` 或 `qualityV5`；重查原有实测的构建、设置、测量覆盖及倍率证据，满足归一化条件才另录，不把约 4 FPS 直接映射或当作本站独立复测，不据此宣称可畅玩。

[portwatch-nov25-data]: https://github.com/4lwayz/portwatch-vi/blob/98f78dde8ed87ccb9bb67588e160d1aab7ca814d/data/tracker.json
[portwatch-v3-reference]: https://github.com/4lwayz/portwatch-vi/blob/98f78dde8ed87ccb9bb67588e160d1aab7ca814d/assets/js/scoring.js
[portwatch-cgbj]: https://github.com/4lwayz/portwatch-vi/blob/98f78dde8ed87ccb9bb67588e160d1aab7ca814d/data/tracker.json#L593
[victory-readme]: https://github.com/Marvisak/VIctory/blob/d2a4bae1f49533ef5cb512fd1b1ba1513f2e1989/README.md
[victory-branch]: https://github.com/fxceless/victory-gta6

## 四项维护的来源与复核

| 检查项 | 维护依据 | 发布后核对 |
| --- | --- | --- |
| 新闻时间线 `news` | 采用来源实际日期精度。更正原条目时保留 `id` 并设置 `correction: true`。 | `/api/dashboard` 的 `timeline` 及首页新闻锚点。 |
| 移植路线 `roadmap` | 用 `playability.summary` 写结论，`sourceUrl` 放 HTTPS 依据。`gameplayProgress.milestones` 使用稳定 ID。`reported` 和 `completed` 都需要证据和 HTTPS 链接。无公开 `repo` 的项目另写 `privateRepositories[]` 的原始证据。 | `/api/content` 的 `roadmap`、首屏「现在能玩吗？」、游戏内阶段及 Dashboard 对私有仓库的评分。 |
| 工程档案 `projects` | 按 `owner/name` 更新文字进展和实际测试对象。使用 `evidence.level` 区分待核实、自述、演示和独立复测。 | `/api/dashboard` 的 `projects`、`progress` 及首页工程档案。 |
| Cyberleek 公告 `announcements` | 依站点源码 `docs/announcements.md` 核对原文，保存来源 UTC 时间与简明中文摘要。 | `/api/content` 的 `announcements` 及首页显示时间。 |

## DeepSeek 会话交接文案

维护流程变更后向现有会话交接。交接消息只要求确认收到；下一次正常触发才使用计划提示词，不因交接补跑任务。

### 会话消息

```text
下次正常维护先确认双站 `progress.modelVersion: 5` 且支持新版 `normalizedBenchmark`，再按 agent.md 核对。固定锚点 0/15/30/35/40/50；进入游戏是 40，到监狱序章才是 50。V5 允许合规异机原生 1080p 实测归一化计分：参考机 `i7-12700-rtx-4060-v1`，直测与归一化互斥，画面和帧率须同构建、同设置、同路线；回查旧档案底层原始证据（包括已有的 181 个规律标题栏样本及多分钟日志）；同一运行规律采样、计数器原生 FPS 语义已确认且覆盖已知时，可用中位数或保守截尾均值作为总体路线代表值，保留持续低帧；标题栏语义未知、单张截图或虚构时长不可用。不直接迁移旧字段，不虚构 FPS 或倍率。归一化按时长加权下界计分、上界仅展示，配对三段最高 95，组件代理或总体路线最高 85，且受证据上限限制，不可能估算到 100。设置、测量或归一化依据不足即标未知，不因未使用参考机而拒绝合规异机证据。更新 50 分以上项目时按证据复核 `gta.milestoneLabel`，2–8 字，不加分。PortWatch 只参考分段和取证组织。

本条只交接，不触发维护，不立即写站、不改计划、不对外发消息。请回复「维护流程 v5 交接已确认」，并复述 40、50、异机归一化的证据/上下界及 95/85 上限、短标签的用法。
```

### 计划提示词

```text
执行本轮站点维护检查，并把报告留在当前会话。

先读本工作区 agent.md，严格按「每轮维护顺序」执行：
1. 全网检索已收录仓库的最新动态：GitHub（提交、diff、Release、issues）、X、Google 网页结果、Reddit；按需补查项目公开页面和既有白名单 Discord（只读）。记录查询时间、仓库、版本或帖子、测试对象、结果、来源 URL 及未覆盖渠道。
2. 先归纳去重，再写新闻。新闻和工程档案不设「权威来源」门槛；标注来源类型、自述、演示、复测、未核对与冲突。不把传闻写成事实，不据此提分。
3. 回查保存数据和新动态的原始证据，按本站 V5 重算全部公开和私有参评项目：0 基础工程、15 加载启动、30 首帧画面、35 进入菜单、40 进入游戏、50 进入监狱序章。仅有直接证据才填 `gta.prison`，不从旧 `ingame` 或 `quality` 推断；保留旧 `fps/stability/rendered/quality` 与历史。50 之后按本手册 V5 公式（质量 90%、稳定性 10%；质量中较低项 80%、画面 15%、帧率 5%），缺 P 或 R 不超过 50。参考机 `i7-12700-rtx-4060-v1`，Series X 档、内部原生 1080p，关闭动态分辨率、超分、补帧、DLSS 5。符合契约的参考机实测填 `benchmark`，其他机器的可靠持续原生实测应按 `normalizedBenchmark` 契约复评并归一化；两者互斥，画面须同构建、同实际硬件、同路线和设置，三段 `prison-v1` 或充分覆盖的单段 `observed-gameplay-v1`。逐段保存原始 FPS、实测覆盖时长、硬件及来源，配对优先；组件对比须证实瓶颈、准确型号/TGP、任务相关基准成绩及倍率区间。按实测时长加权下界计 P，上界仅展示；全配对三段总分上限 95，任一组件代理或总体路线 85，并与证据上限取低，估算不为 100。重点回查已有 181 个规律游戏标题栏样本及多分钟日志：同一运行内重复规律采样、计数器原生渲染 FPS 语义已确认且实际覆盖可复查时，允许用中位数或保守截尾均值作为 `observed-gameplay-v1` 的代表性 `fps`，保留持续低帧区间并记录统计方法，不凭样本数虚构时长。旧数字、孤立截图、未知计数器语义、未知设置或无依据倍率不能补样本；不足标未知并说明原因，符合契约的异机实测必须正式计分，不因硬件不同或曾用于 V4 而拒绝。报告全项目分数、排名、方法、上下界与缺测项；改进度时同时复核有证据的 `gta.milestoneLabel`，2–8 字、只作展示，不把估算当实测。内存、显存不独立计分。PortWatch VI 只参考分段与证据组织，不照搬阈值、公式或排名。
4. 按实质活动和 GTA VI 启动/移植/适配关联调整工程档案。记录保留、收录、删除或降级理由；重复、空壳、长期失联、仅下载导向或无关可删除/降级，不能因来源非权威移除活跃项目。
5. 检查新闻时间线、移植路线、工程档案、Cyberleek 公告及简中、繁中、English、日本語与 RSS。确认主备 `progress.modelVersion: 5` 且支持新版归一化契约、授权和实质变化后，按最新 `If-Match` 最小合并，读回管理分区，再分别 GET 主站和镜像核对新闻、总进度、榜首、最远里程碑标签、排名、项目数、`benchmarkFps`、`benchmarkFpsUpper`、`benchmarkFpsMethod`、`factors` 和 `qualityCap`。对照旧版与新版评分，核对四语文案、档案及原始证据，不将模型分差写成开发倒退；保留旧评分输入及历史。GitHub 数字取不到沿用上次成功值，统计刷新不改新闻或项目简介。

无证据、权限不清、版本未确认或有冲突时只报告或提交草稿。保留旧路线字段，不改评估日期来制造更新。禁止查看、输出或复制凭据、部署、修改基础设施、触发 QQ/Discord 或任何其他广播。
```
