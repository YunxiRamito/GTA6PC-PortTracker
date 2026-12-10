# 站点的读写接口

## 人工编辑

打开后台的 `/admin/`，登录后选择左侧分区，在表单或原始 JSON 中编辑并保存。后台进程只监听回环地址。VPS 通过单独的管理域名、HTTPS 和管理密码提供界面；`10001` 不直接向公网暴露。本机仍可用 SSH 隧道。

## AI 或脚本更新

后台支持 `GET /api/admin/content` 读取全文，或在末尾加分区名，只读取该分区。查询返回 `{ "content": …, "updatedAt": "UTC 时间" }` 和响应头 `ETag`。改完后向同一路径发 `PUT`，请求体是 `content` 本身，**不要再包一层**。`If-Match` 原样使用刚读取的 ETag；多人或多个 Agent 同时维护时，`412` 表示先重新读取、合并后再提交。不要盲目重试旧稿。

本机后台启动后，可用 PowerShell 一次更新首页的三语说明。

```powershell
$url = 'http://127.0.0.1:10001/api/admin/content/home'
$current = Invoke-WebRequest -Uri $url
$body = ($current.Content | ConvertFrom-Json).content
$body.latestUpdate = '社区仍在核实能否运行 GTA VI。'
$body | Add-Member NoteProperty translations @{
  en = @{ latestUpdate = 'The community is still checking whether GTA VI can run.' }
  ja = @{ latestUpdate = 'コミュニティでは、GTA VI を実行できるか確認を続けています。' }
} -Force
Invoke-RestMethod -Uri $url -Method Put -ContentType 'application/json; charset=utf-8' `
  -Headers @{ 'If-Match' = [string]$current.Headers.ETag } `
  -Body ($body | ConvertTo-Json -Depth 30)
```

如果使用本地转发端口 `11001`，把示例中的 `10001` 改为 `11001`。若服务启用了 `ADMIN_TOKEN`（公网必需），给读写请求都加上 `Authorization: Bearer …`，令牌应由维护环境注入，不写进源代码。

| 分区 | 可维护内容 |
| --- | --- |
| `home` | `latestUpdate` 是首页的一句话。省略 `newsIds` 时自动显示最新新闻，`autoNewsCount` 可设为 `1` 或 `2`，默认 `2`。也可以用 `newsIds` 手选一到两条，填 `[]` 隐藏入口。 |
| `countdown` | `enabled`（布尔值）、`label`、带 UTC 偏移的 `target`、`source`。`buttons` 最多三项，每项含 `label`（最多 25 字）和 HTTPS `url`。填 `[]` 隐藏按钮，省略 `buttons` 则使用旧 `officialUrl`。关掉倒计时时，可玩情况仍会显示。 |
| `roadmap` | `playability`、`gameplayProgress` 为可选对象，`privateRepositories` 为可选数组。`communityBuild` 与 `externalProgress` 是历史格式，不用于新记录。旧路线的 `currentStep`、`note`、`steps` 仅用于兼容读取和回滚，保存时忽略对这三个字段的改动。 |
| `news` | 每条含 `date`、`title`，可选 `repo`、`sourceUrl`、稳定的 `id` 与布尔值 `correction`。 |
| `announcements` | `source`、`checkedOn` 与 `items`；每条含 `datetime`、`title` 和 `summary`。可用 `buttons` 添加 0–3 个跳转按钮，每个含 `label`（最多 35 字）和 `url`。支持站内锚点（如 `#downloads`）、以 `/` 开头的站内路径和 HTTP(S) 网址。 |
| `downloads` | `note` 和 `items`。每个下载项含 `title`、可选 `description` 及 1–12 个 `channels` 按钮。按钮含 `label`（最多 35 字）和 `url`（HTTPS 或有效磁力链接）。省略 `channels` 则使用旧 `url`。条目与渠道均按数组顺序显示，可在后台上移或下移。 |
| `projects` | 每条含 `repo`、`type`、`status`、`title`、`summary`、`progress`（最新进展），可选 `evidence` 和 `portProgress`。 |
| `community` | `groups`，每条含 `name`、`number`、`url` 和兼容旧版的 `full`。可选 `capacity` 为 1 到 100000 的整数。可选 `avatar` 由表单上传图片后生成，保存为最多 24 KiB 的 WebP 数据。删除 `avatar` 可恢复按群号获取头像。 |

公开 `/api/content` 的群组可能包含 `occupancy: { memberCount, observedAt }`。主站后台从腾讯邀请页读取人数并核对群号，备用站随公开内容同步。人数快照在 20 分钟后过期。首页仅按最新人数与容量显示标签，低于 20% 为「空」，达到 75% 为「爆」，达到 98% 为「满」，达到容量时关闭加入按钮。没有有效人数时保留加入入口。`occupancy` 是只读字段，后台保存不接收它。公开响应头 `ETag` 随快照更新，响应体 `revision` 仍是内容版本，管理保存使用管理接口自己的 `ETag`。

### 维护英文和日文译文

公开页面、`GET /api/content`、`GET /api/dashboard` 和 `GET /rss.xml` 支持 `?lang=zh-CN`、`?lang=zh-Hant`、`?lang=en` 与 `?lang=ja`。省略语言或传入未支持的语言时，接口返回简体中文。访客页面支持浏览器语言自动检测，并在请求数据时传入检测出的语言。简体中文的公开 JSON 保留可用的译文映射，供镜像同步。英文与日文响应把译文写入原有的显示字段，缺译文字段回退到中文。繁體中文响应转换简体中文显示字段。编辑始终使用管理接口读取原文和译文。公开接口的语言版本或人数快照 `ETag` 用于缓存，保存使用最新的管理 `ETag`。

译文用条目自身的 `translations` 对象保存，子条目分别带自己的映射。例如一条新闻可保存为：

```json
{
  "id": "sample-runtime-check",
  "date": "2026-11-25",
  "title": "社区正在核实游戏启动记录",
  "translations": {
    "en": { "title": "The community is checking the game boot report" },
    "ja": { "title": "コミュニティがゲームの起動報告を確認中" }
  }
}
```

| 记录 | `translations.en`、`translations.ja` 支持的字段 |
| --- | --- |
| `home`、`countdown` | 分别为 `latestUpdate`、`label` / `source`。`countdown.buttons[]` 各自支持 `label`。 |
| `roadmap` | `playability.summary`，`gameplayProgress` 的 `title` / `note`，`milestones[]` 的 `label` / `evidence`。私有仓库和历史项目格式支持 `title` / `summary` / `sourceLabel`。 |
| `news[]`、`announcements.items[]` | 新闻支持 `title`。公告支持 `title` / `summary`，`buttons[]` 各自支持 `label`。 |
| `projects[]` | `title` / `summary` / `progress` / `game` / `state` / `approach` / `highlight`。项目的 `evidence` 对象支持 `tested` / `blocker`。 |
| `downloads`、`community` | 下载分区为 `note`，各下载项为 `title` / `description`，各渠道为 `label`。QQ 群各组支持 `name`。 |

译文字段接受非空纯文本。清空译文时移除该键，删除整条记录时其译文一起移除。URL、标识、日期、证据等级和经计算的数值由各语言共用。原文字段新增、删除或改义时检查两个译文。纯译文更新也按同一内容版本保存。

### 更新结论、项目记录和新闻

- `roadmap.playability.summary` 是「现在能玩吗？」卡片的结论，最多 110 字。`status` 可选，值为 `unplayable`（红·不能玩）、`unstable`（黄·能进入游戏，运行不稳定）或 `playable`（绿·可以畅玩）；省略时继续使用旧版默认判断。`sourceUrl` 可选，使用可复查的 HTTPS 链接。
- 没有公开 `repo` 但有可复查运行证据的项目，使用 `roadmap.privateRepositories`（0–32 条）。每条包含唯一稳定的 `id`（1–48 个小写 ASCII 字母、数字及分隔用短横线）、`title`（1–120 字）、`summary`（1–800 字）、`sourceLabel`（1–80 字）、`sourceUrl`（可公开的 HTTPS 证据）和同一模型的 `portProgress`。不得给条目加 `repo`、私有克隆地址、凭据、用户数据或计算后的分数。参与本站排名，不增加 `projects` 或 `stats.total`。
- 有 `privateRepositories` 数组就以它为准（包括空数组）；没有数组时，旧 `communityBuild` 仍按一条私有仓库读取。第一次保存数组时，应包含所有保留的旧条目，并去掉 `communityBuild`，不要双写。旧客户端省略数组时保留已保存的列表，显式 `[]` 才清空。历史 `externalProgress` 不用于新记录，不参与本站评分。
- `roadmap.gameplayProgress` 单独记录游戏内阶段，可填写 `title`（最多 24 字）、`note`（最多 240 字）及 1–12 条 `milestones`。每条阶段包含唯一的 `id`（最多 48 个字符，使用小写字母、数字和分隔用的连字符）、`label`（最多 24 字）及 `status`（`planned`、`unknown`、`reported`、`completed` 或 `blocked`）。`evidence`（最多 160 字）和 HTTPS `sourceUrl` 在 `reported` 或 `completed` 时必填。
- `projects[].portProgress` 可选，记录该仓库的 PC 移植进度评分数据，供首页总进度和工程卡片进度条使用。顶层字段：
  - `groundwork`（可选对象）：基础工程各项进度，各值为 0–1 的数字：`loader`（加载器与系统库，权重 0.20）、`shaders`（着色器翻译，权重 0.28）、`graphics`（图形层，权重 0.32）、`proven`（其他游戏已验证，权重 0.20）。
  - `gta`（可选对象）：`loads`、`boots`、`menu`、`ingame`、`prison` 对应加载启动、首帧画面、进入菜单、进入游戏、进入监狱序章，均为 0–1 的有限数字。只有直接证据表明达到监狱序章才填写 `prison: 1`，不从旧 `ingame` 或 `quality` 推断。旧 `rendered`、`fps`、`stability` 和 `gta.quality` 仍可保存和读回，不参与 V5 后半段。`gta.qualityV5` 是可选的 V5 取证对象。
  - `gta.milestoneLabel`（可选）：2–8 个汉字、Unicode 字母或十进制数字，不含空白、标点、表情或不可见控制字符，如 `到达30帧`。只在站点评分超过 50 且未达「画面与帧率达标」时公开展示；不改变分数、固定阶段键或排名。管理接口可读回预填值。要清除就在最新完整分区记录中省略该字段，不提交空字符串。
  - `provenOn`（可选字符串或 null）：在哪款其他游戏上验证过，最多 80 字纯文本。
  - `works`（可选列表，最多 6 条）：已经能做到的事，每条最多 160 字纯文本。
  - `blocking`（可选列表，最多 6 条）：当前卡在哪里，每条最多 160 字纯文本。
  - `verification`：`verified`（已独立复测）、`self-reported`（项目方自述）或 `unverified`（待核实）。
  - `assessedAt`：评估日期，`YYYY-MM-DD` 格式。
  
  纯文本字段不接受 Markdown、控制字符或双向控制字符。`status` 为 `reference` 的项目不计入排名得分。

- `projects[].evidence` 包含 `tested`（最多 80 字）和 `level`，可加 `blocker`（最多 150 字）与 HTTPS `sourceUrl`。`level` 可选 `unverified`（待核实）、`self-reported`（项目方自述）、`demonstrated`（有公开演示）、`reproduced`（有独立复测）。后两种需要来源链接。
- 新新闻可省略 `id`，后台会补上。自定义 ID 使用最多 64 个小写字母、数字和连接线。改标题或修正文案时保留原 ID，分享地址是 `/#news-<id>`。需要标出更正时填写 `correction: true`。首页手动选中的新闻被移除后，入口会自动隐藏。

首次启动用 `api/content.json` 初始化；管理接口写入运行目录。只有写入不同的有效内容才改变 `updatedAt`，无需修改 HTML。`428` 表示缺少 `If-Match`，`422` 附具体检查错误，`401` 表示令牌缺失或不匹配。

### V5 原始取证对象

在 `projects`、`roadmap.privateRepositories` 或旧 `roadmap.communityBuild` 的 `portProgress.gta.qualityV5` 写入证据。`benchmark`（参考机直测）与 `normalizedBenchmark`（异机实测归一化）互斥。数据缺失时省略对应对象，不填替代分数；不得提供计算后的子分、总分或权重。无效字段返回 `422`，不更新内容版本。

| 字段 | 数据约定 |
| --- | --- |
| `evidence` | 必填，沿用历史证据字段 `level/sourceUrl/build/setup/observedOn`。链接指向同一构建的原始测试或附有原始链接的公开汇总；写明实际机器、游戏版本、存档/路线及设置。 |
| `benchmark` | 参考机直测：`profileId: "i7-12700-rtx-4060-v1"`（i7-12700、桌面 RTX 4060（8 GB 显存）、双通道 16 GB DDR4-3200、SSD、Windows 11 64 位）、`routeId: "prison-v1"`、`preset: "series-x"`、内部 `width: 1920`、`height: 1080`；布尔字段 `dynamicResolution/upscaling/frameGeneration/dlss5` 必须全部为 `false`。旧参考机标识不可等价替换。 |
| `benchmark.segments` | 可省略（没有可复查帧率时）。如提供，三个 `{ id, runs }` 各一次，每段恰好三次 `{ frames, seconds }`；原生渲染帧数为非负整数，每次 10–600 秒、至多 1000 FPS。不能用录像帧率或单次峰值。 |
| `normalizedBenchmark` | 异机实测归一化：`profileId: "i7-12700-rtx-4060-v1"`（归一化目标，并非原机）、`routeId: "prison-v1"` 或 `"observed-gameplay-v1"`、`preset: "series-x"`、内部 `width: 1920`、`height: 1080`；`dynamicResolution/upscaling/frameGeneration/dlss5` 均为 `false`。必填 `hardware` 和 `segments`。 |
| `normalizedBenchmark.hardware` | `{ cpu, gpu, ram, details? }`，实测机器的 CPU、GPU、内存及可选配置补充说明；不是参考机的配置。GPU 型号及 TGP 等归一化相关细节应可核对。 |
| `normalizedBenchmark.segments` | 每段 `{ id, fps, seconds, sourceUrl, ratio }`。`prison-v1` 必须包含 `interior`、`corridor`、`yard` 三段各一次；`observed-gameplay-v1` 只能有唯一 `gameplay` 段，且需足够连续实际游戏覆盖。`fps` 为原始代表性原生实测帧率（有限数 0–1000），`seconds` 为实际测量覆盖时长（10–600 秒），`sourceUrl` 为 HTTPS 原始测量链接。`observed-gameplay-v1` 的 `fps` 可来自同一运行规律采样且语义已核实的原生 FPS 计数器或日志，经中位数或保守截尾均值等统计得到；保留持续低帧，记录实际采样覆盖和统计方法。`seconds` 取实际有效测量覆盖，不按样本量虚构时长。标题栏 FPS 须核实计数器语义，不接受单张截图、孤立瞬时数值、视频轨帧率或峰值冒充代表性实测。 |
| `normalizedBenchmark.segments[].ratio` | `{ low, high, method, sourceUrl, basis }`。`low`、`high` 是正有限数且 `low <= high`，表示参考机相对原机倍率的保守下界与上界。`method` 为 `paired`（同构建、同路线、同设置的双机实测配对）、`gpu-bound` 或 `cpu-bound`（有对应瓶颈证据的组件代理）。`sourceUrl` 为 HTTPS 配对测试或组件基准对比链接；`basis` 为非空纯文本，说明同构建、路线、设置及原机/参考机对比成绩或已证实瓶颈及相关组件对比分数、倍率区间依据。跨机构核对需对应准确型号/TGP 及任务相关基准，倍率两端使用可比测试版本、设置、指标与量纲，不盲目使用综合跑分。 |
| `rendering.segments` | 可省略。与对应直测或归一化的同一构建、实际机器、路线与画质相匹配：`prison-v1` 有三个 `{ id, severity }`，各取最严重可复现问题；归一化 `observed-gameplay-v1` 仅一个 `gameplay` 段，需要实际覆盖足以判断整体画面，不猜未覆盖场景。等级 `critical/major/localized/minor/clean`，按 [维护手册](deepseek-maintenance.md#第-5-版评分与取证)判定。 |
| `stability.sessions` | 可省略，1–6 次同构建会话，每条 `{ minutes, outcome, sourceUrl }`。每次 0–240 分钟，`clean` 至少 1 分钟；结果 `clean/crash/freeze/device-loss`。各条需不同的公开 HTTPS 来源；同一链接不同锚点不算不同来源。 |

两个帧率路径都要求证据证明真正内部原生 1080p、Series X 档、四个开关关闭；不能以输出分辨率代替内部设置。历史异机实测可在回查实际录屏、测量记录、构建和设置后据实归一化；不自动转换 V4 字段，不把估算填入 `benchmark`，符合契约的异机测量应正式参与评分，不因未使用参考机或曾用于 V4 而拒绝。原始测量、计数器语义、实际覆盖、设置、瓶颈或倍率依据不足则保持未知并注明缺项。

前五个阶段仍按 0／15／30／35／40／50 插值，未达到 `prison=1` 不计算后半段。归一化以 `Σ(fps × low × seconds) / Σ(seconds)` 作为 `benchmarkFps` 计 P；`Σ(fps × high × seconds) / Σ(seconds)` 作为 `benchmarkFpsUpper` 仅展示，不计分。设 P 为帧率、R 为画面、S 为稳定性，范围 0–100，`总分 = min(证据上限, 方法/路线适用上限, 50 + 0.45 × (0.80 × min(P,R) + 0.15 × R + 0.05 × P) + 0.05 × S)`。P 或 R 缺失时总分停在 50，已确认的另一项仍可以展示。稳定性默认 50；证据上限为待核实 50、自述 75、公开演示 95、独立复测 100。归一化三段均为 `paired` 时方法上限 95；任一段为 `gpu-bound` / `cpu-bound` 或采用 `observed-gameplay-v1` 时上限 85；取最低适用上限。直测无额外归一化上限，100 分必须是实际满分且有独立复测，不可能由估算得出，不是打通剧情或官方可玩认证。历史排行榜分模型保存，不重跑旧算法。

回滚前保留已有 `quality` 和 `qualityV5`。如果已在线写入 V5 字段，应先使用**继续接受全部已保存 `qualityV5` 字段（含 `normalizedBenchmark`）的兼容回退版本**。若需切回未支持相关字段的旧校验器，按最新 ETag 把不兼容字段单独备份并从生产记录移除；不要以种子数据覆盖运行内容。

### v4 原始取证对象（兼容存档）

`projects`、`roadmap.privateRepositories` 及旧 `roadmap.communityBuild` 使用同一评分输入校验。缺 `quality` 仍可读取与保存；如果提供，必须有 `evidence`，其他四项可省略。对象不接收手填总分、权重或未知键；类型、范围或枚举不合法返回 `422`，不改变内容版本。

| `gta.quality` 字段 | 数据约定 |
| --- | --- |
| `evidence` | `level` 为 `unverified`、`self-reported`、`demonstrated`、`reproduced`；`sourceUrl` 为 HTTPS；`build` 与 `setup` 为 1–120、1–240 字纯文本，`observedOn` 为日期 `YYYY-MM-DD`。所有子项须对应同一构建、配置和证据集合。 |
| `performance` | `{ fps, minutes }`：原生实机平均 FPS `0–240`；连续采样 `1–120` 分钟。|
| `rendering` | 可选键 `scenes`、`characters`、`vehicles`，值为 `unknown`、`missing`、`partial` 或 `complete`。|
| `stability` | `{ sessions: [{ minutes, outcome }] }`，1–3 次测试、每次 0–240 分钟（`clean` 最少 1 分钟）；结果 `clean`、`crash`、`freeze`、`device-loss` 或 `mission-blocked`。|
| `completeness` | 可选键 `interaction`、`mission`、`saveReload`、`progression`，值为 `unknown`、`fail` 或 `pass`。|

V4 历史权重为性能 30%、画面 30%、稳定性 20%、完整性 20%。V5 校验器保留上述字段供读回和兼容回退，不自动将 V4 样本转换为 V5 证据。

上线不迁移旧记录。写入 `prison` 或 `milestoneLabel` 后，不直接切回会拒绝新字段的旧版本。优先制作保留字段兼容性的回退版本；确需恢复旧校验器时，先备份，用新版管理接口按最新 `ETag` 与授权处理不兼容字段，保留其它更改并复核。

写入新小数前，先更新使用内容校验器的服务，并备份当前项目数据。旧版只接受 `0`、`0.5`、`1`，会拒绝包含其他小数的保存请求；若运行内容已含这些小数，旧版主站可能无法启动。需要回滚时，先用新版管理接口和最新 `ETag` 将所有不兼容的梯级值恢复为变更前的值（原本未填写的就移除），保留其他内容变更。复读确认全站梯级值与旧版兼容后，再切换旧版代码并检查服务与首页。不要用种子内容覆盖运行数据。

## 鸣谢名单管理

在主站控制台登录所有者或管理员账号，从「鸣谢管理」按 UID、昵称或用户名搜索账号。添加、编辑短句或移除后，点击「保存全部更改」。移除后账号仍可正常使用。

- `GET /api/admin/sponsors` 返回 `{ sponsors: [...] }` 和名单的 `ETag`。
- `GET /api/admin/sponsors/accounts?q=<关键词>` 按 UID 精确查询，或按昵称、用户名查找，最多返回 12 个匹配项。结果显示 UID、用户名、昵称和头像。
- `PUT /api/admin/sponsors` 接收 `{ "sponsors": [{ "accountId": "账号内部 ID", "message": "可选鸣谢短句" }] }`。在 `If-Match` 中附上刚读取的 `ETag`。每个账号最多一条，名单上限为 250 位，短句上限为 240 字。`412` 表示版本冲突，先重新读取再合并。`428` 表示缺少 `If-Match`。

运行目录的 `sponsors.json` 保存账号关联、星点 ID 和鸣谢短句。公开头像和昵称随账号资料更新，已删除账号自动从公开名单隐藏。

## 站点公告

- 使用现有站长或编辑身份从主站 `GET /api/admin/site-notices` 读取公告和 `ETag`。返回 `{ header, popup, headerLink? }`，其中 `popup` 为 `null` 或 `{ id, text, title? }`。没有 `title` 的旧公告仍显示「网站通知」。
- **补标题且不重发正文：** 确认 GET 返回 `200` 且是目标弹窗后，向同一路径 `PUT`，原样附上最新 `If-Match`，请求体只写 `{ "popupTitle": "计分系统更新" }`。不提交正文、页头或链接；原弹窗 ID 不变。标题为可选单行纯文本，最多 80 个字符；空串清除独立标题。此操作没有 ETag 返回 `428`，当前没有弹窗返回 `409`，过期 ETag 返回 `412`，均不写入。过期后重新读取，并重新确认正文没有被其他编辑者替换，不盲目重试。
- 完整表单兼容原 `{ header, popup, headerLink? }`，还可传 `popupTitle`。后台新表单始终发送 `If-Match`；完整旧客户端可继续不发送。有 `If-Match` 时省略 `headerLink` 会保留已有链接（页头清空时移除）；明确发送 `null` 可移除。仅修改标题不改变弹窗 ID；修改正文会生成新 ID。提交成功后返回新状态及 `ETag`。
- 主站和镜像均通过 `GET /api/site-notices` 读回公共公告；镜像只读转发。该功能不改变现有权限或同源请求检查。没有已授权会话或管理 GET 未返回 `200` 时不写入。

## 文件直链

在控制台「内容编辑 → 站点资源 → 文件直链」上传文件。上传和删除需要站长或管理员会话。每次上传一个文件，支持所有扩展名，单文件最大 50 MiB（52,428,800 字节）。文件名保留原文，下载链接使用稳定的文件 ID。知道链接即可下载，首页下载分区可按需引用该链接。

| 方法和路径 | 请求与响应 |
| --- | --- |
| `GET /api/admin/downloads` | 返回 `{ files, limits: { maxFileBytes } }`。每条记录含 `id`、`name`、`size`（字节）、`createdAt` 和 `url`。 |
| `POST /api/admin/downloads?name=<文件名>` | 文件名按 URL 规则编码，请求体发送原始字节，`Content-Type: application/octet-stream`。成功返回 `201 { file }`，超过上限返回 `413`。 |
| `DELETE /api/admin/downloads/<id>` | 成功返回 `204`，此后的下载请求返回 `404`。 |
| `GET /downloads/<id>` | 主站下载入口，无需登录。响应携带建议文件名，以附件返回原文件。用 `HEAD` 可以读取元数据。 |

文件与元数据位于 `TRACKER_RUNTIME_DIR/downloads`。备站管理操作由主站处理，生成的链接使用主站域名。部署时在控制台 HTTPS 虚拟主机引入 `scripts/deploy-style/viadmin-downloads.conf`，并更新备站 Tunnel 的本地代理。备份和回滚时保留运行目录。

## 公共只读数据

- `GET /api/hardware-check` 返回 GTA6Recomp 的硬件配置快照。`source` 为原页链接，`syncedAt` 为最近一次成功同步的 UTC 时间，`stale: true` 表示快照已满 60 分钟。`gpus`、`cpus` 是带参考分值的型号列表，`targets` 为对应目标门槛，`storage` 为储存选项。主站每 60 分钟读取来源，镜像每两分钟从主站拉取已校验的快照。同步失败时沿用上一份有效数据。首次同步前返回 `503`，页面提供重试和原页链接。硬件选项和估算结果在访客浏览器内处理。

- `GET /api/content` 提供首页、倒计时、工程节点、公告、下载、QQ群和 `updatedAt`。`content.home.latestNews` 是根据新闻时间线生成的 `{ id, title, correction }` 列表。
- 主站的 `GET /api/sponsors` 返回 `{ sponsors: [{ id, nickname, avatar, message }] }`。`id` 是鸣谢星点 ID，`avatar` 是同源图片地址，未设置头像时为空字符串。头像接口为 `GET /api/sponsors/<id>/avatar`。
- `GET /api/dashboard` 提供新闻、工程档案和 GitHub 统计，以及移植进度评分 `progress`。顶层 `privateRepositories` 独立于 `projects`，返回包含 `slug`、投影 ID `private-repo-<slug>`、说明和评分输入的数组；不得把投影对象原样写回管理接口。旧单项还可能返回 `communityBuild` 别名和原排名 ID `community-build`，它和对应私有条目是同一项目。旧 `externalProgress` 投影不参与排名。
- `progress` 包含：`score`（领先项目分数 0–100，1 位小数）、`leaderId`/`leaderName`/`leaderReached`/`leaderReachedLabel`（领先项目信息）、`top3avg`（前三平均分）、`furthestMilestone`（最远里程碑键名）、`rankedCount`（参与排名项目数）、`bootsCount`（加载启动达到 `1` 的项目数）、`ranked`（每项含 `id`、`score`、`reached`、`reachedLabel`）和 `history`（每日走势，每条含 `date`（北京时间 YYYY-MM-DD）、`leader`、`leaderId`、`top3avg`、`furthest`、`ranked`，同一天只保留最后一条，最多 120 天）。无排名项目时 `progress.score` 为 0。站内新闻的 `timeline` 条目包含 `id` 和 `correction`，可用来生成分享链接。
- V5.2 返回 `progress.modelVersion: 5.2`、`milestones`、`factorWeights`（质量与稳定性）、`qualityWeights`（较低项／画面／帧率）和 `fpsCurve`（`[fps, 子项分]`）。`leaderReachedLabel`、`furthestMilestoneLabel` 和 `ranked[].reachedLabel` 可以包含自定义标签；`reached` 和 `furthestMilestone` 仍为固定键。`ranked[]` 另含 `factors`（`rendering/performance/stability`）、`benchmarkFps`（参考机原生直测 FPS 或归一化保守下界；未知为 `null`）、`benchmarkFpsUpper`（归一化 FPS 上界，仅展示）、`benchmarkFpsMethod`（`"normalized"`、`"direct"` 或 `null`）和 `qualityCap`（到 `prison` 前为 `null`，后半段受适用方法/路线和证据上限限制）。显示归一化结果时必须明确标为估算区间，不当作参考机实测。首页子条以同一条 `leaderId` 排名记录为准。V5 历史单独记录，换模型不表示项目倒退。
- `GET /rss.xml`：RSS 2.0 新闻订阅，和新闻时间线共用数据源；只记录了日期的条目不会填入虚构发布时间。
- `GET /api/traffic?scope=combined` 提供两站合计和在线窗口秒数。`scope=local` 读取当前站点的数据。镜像上省略 `scope` 时读取本站数据。
- `GET /api/traffic/events` 持续推送两站合计。服务器之间使用 `scope=local` 只交换各自的计数。网页继续用同源 `POST /api/traffic` 上报访问和心跳。
- `GET /api/traffic/history` 提供最近 6 小时的趋势，每 2 分钟保存一次。`asOf` 和 `points[].time` 都是 Unix 毫秒时间戳。每条记录包含 `online` 和 `totalVisits`，在线人数为该时刻的估算，访问量为累计值。两站共用主站生成的 6 小时记录。

主站使用 `TRACKER_MIRROR_TRAFFIC_URL` 直连香港，镜像使用 `MIRROR_MAIN_TRAFFIC_URL` 连接主站。长连接断开时会重连，并每 15 秒补读一次。连续 45 秒未收到对侧统计时，在线人数先用本站的数字，累计访问量保留上一次收到的对侧累计数。

## 文字弹幕

- `GET /api/danmaku/events` 接收实时弹幕。每条事件的 `data` 含 `id`、`text` 和 UTC `createdAt`。断线续传窗口为 15 秒。
- 发言可选传入 `"groupTag": 1`（仅接受 1–8 的整数，不显示时省略）。有效标签随发送结果、实时事件、近期回放及历史记录返回，备用站在线中继和离线访客记录同样保留。旧消息和管理事件不显示标签。该字段是用户自选样式，不认证群成员身份，也不参与权限判断。
- 已登录账号发送弹幕时可选 `rankTag`。`owner`、`admin`、`moderator`、`sponsor` 对应「站长」「管理」「纪委」「共创」。站长和普通会员可选 `none` 隐藏标签。省略时自动显示账号原有标签。服务端按账号的可用清单校验选择。
- `GET /api/danmaku/recent` 返回过去五分钟内通过审核的弹幕，从旧到新排列。刷新后没有收到实时弹幕时，页面用这批数据回放。
- `GET /api/danmaku/history` 为首页历史面板提供最多 50 条公开弹幕，从新到旧排列，最长保留 30 天。服务重启后从持久记录恢复。备用站保存最近一次主站公开快照并合并本地离线记录。`partial: true` 表示当前只能提供部分结果或服务仍在重连。
- `POST /api/danmaku` 接受 `application/json` 和 `{"text":"等 PC 版"}`，最多 60 字。`201` 表示已广播，`422` 表示词条命中且仅在发送者页面展示，`403` 和 `code: "muted"` 表示被禁言。两次发送至少间隔 5 秒，同一网络地址每滚动 60 秒最多提交两条，计入仅本机显示的弹幕。`201` 和 `422` 的 `X-Danmaku-Cooldown` 给出下一次可发送前的等待秒数。`429` 的 `Retry-After` 给出发送限频的等待秒数。`GET /api/danmaku/status` 返回当前连接的禁言状态。
- 两站使用同一个 `TRACKER_DANMAKU_RELAY_KEY` 共用弹幕、词库和禁言。访客按网络地址限频。管理封禁绑定账号和已签发的设备 Cookie。`danmaku-mutes.json` 保存管理记录，`danmaku-words.json` 保存词库变更，`danmaku-community-mutes.json` 保存社区禁言期限。重启会结束尚未完成的投票。
- `danmaku-history.jsonl` 在主站运行目录记录上线后的审核通过弹幕，默认保留 30 天，最多 50,000 条。访问时过滤过期记录，并定期清理磁盘日志。
- 上游词库及许可见 [go-swd 来源记录](../api/moderation/go-swd/UPSTREAM.md)、[fwwdn 补充词库记录](../api/moderation/fwwdn/UPSTREAM.md)和 [cjh0613 候选词库记录](../api/moderation/cjh0613/UPSTREAM.md)。

### 历史弹幕自动翻译

历史弹幕面板通过「自动翻译」右侧的「翻译方式」切换。默认选中在线，但两种方式都要点击「自动翻译」才会启动；打开或关闭菜单、切换方式都不会发送弹幕或下载模型。设备端模式使用浏览器的 Language Detector 和 Translator API；用户点「自动翻译」后才创建模型，逐项显示语言检测器/语言模型任务进度。单项长时间无下载进度会取消，全部准备有硬性时限。可用的部分模型会继续工作，失败或未准备好的语言保留原文。

用户在在线模式下点「自动翻译」后，浏览器才逐条向 `https://api.mymemory.translated.net/get` 发送弹幕原文；不会预取、上传整页历史、要求账号或 API 密钥，也不携带 Cookie 或 Referer。目标语言为 `zh-CN`、`zh-TW`、`en` 或 `ja`，由服务自动识别源语言。每条请求串行发送，重复文本使用本页内存缓存；MyMemory 文档标示匿名额度为每日 5,000 字符、单次 `q` 最多 500 UTF-8 字节（以[官方额度说明](https://mymemory.translated.net/doc/usagelimits.php)和[API 规范](https://mymemory.translated.net/doc/spec.php)为准，服务规则可能变动）；超长原文会跳过。无译文时保留原文并继续；服务错误、超时、限流或耗尽匿名额度时停止本轮。在线译文质量不保证，弹幕原文会离开本站并由 MyMemory 处理，「翻译方式」菜单内可查看发送提示和每日额度。关闭翻译会取消当前请求。

译文以纯文本追加在对应原文之后，不改原文、顺序、审核结果或历史数据。首页 CSP 仅为该可选功能将 `https://api.mymemory.translated.net` 加入 `connect-src`。鸣谢页保留原有较严格的 CSP，不提供在线翻译。

### 弹幕管理

- 站长在「社区 → 弹幕 → 标签管理」搜索账号。`GET /api/admin/danmaku/rank-tags?q=&offset=0` 返回账号及其 `builtinTags` 和 `grantedTags`，每页至多 20 条，空搜索返回已手动发放的账号。`PUT /api/admin/danmaku/rank-tags` 用 `{ "accountId": "账号内部 ID", "tag": "sponsor", "enabled": true }` 发放单个展示标签。`enabled: false` 撤下手动标签，下次发言生效。已发弹幕保留当时的标签。角色、配色和鸣谢资格按原规则判断。

所有者、管理员和版主（纪委）登录控制台后，可以在「弹幕管理 → 历史弹幕」分页查看记录。该接口向这些角色显示访客来源 IP 和注册账号的公开昵称。管理人员可在后台或主站右键菜单选择处罚时长，点「确认」后执行。在「禁言记录」可以查看原文和期限，或解除处罚。

普通管理员默认使用 `#4C8A85`，纪委默认使用 `#3F6B67`；站长可选用站内全部颜色。鸣谢名单里的账号可使用赞助金和 `#39C5BB` 初音绿。消息的 `sponsor: true` 由主站按账号 ID 生成，前端据此显示随弹幕配色的「共创」徽标。投票和管理权限依然由账号角色决定。

- `GET /api/admin/danmaku/history` 返回最近最多 100 条可查看弹幕，并带 `nextCursor`、`hasMore` 和 `retentionDays: 30`；用 `?cursor=<nextCursor>` 加载更早记录。访客条目额外包含 `ip`，注册账户仅显示消息的公开 `nickname`。只准所有者、管理员和版主调用；`subject`、`deviceSubject` 不会出现在响应中。`GET /api/admin/danmaku/messages` 仍提供近期弹幕列表，`POST` 用于管理员发言。通过管理员身份验证后的发送不计入访客额度，无发送间隔。
- `POST /api/admin/danmaku/mutes` 接受 `messageId` 和 `duration`。固定值为 `10m`、`30m`、`24h`、`3d`、`7d`、`30d`、`180d` 或 `permanent`；自定义值为 `1–4320` 的整数小时 `Nh`，或 `1–180` 的整数天 `Nd`。选择时长不会提交；点击「确认」才会执行。
- `GET /api/admin/danmaku/mutes` 查看生效中的禁言。`DELETE /api/admin/danmaku/mutes/<id>` 解除禁言。
- `GET /api/admin/danmaku/words` 支持 `query`、`offset` 和 `scope`。`POST` 传 `{"term":"词语"}` 添加自定义词或恢复停用的内置词。`DELETE` 传相同格式删除自定义词或停用内置词。保存后立即生效。

### 社区投票禁言与设备封禁

- 只有登录的普通用户可以发起社区禁言投票；游客、普通用户和管理角色均可支持进行中的投票。发起人每 5 分钟最多发起一次；投票期限为 10 秒，默认需 6 票，可在管理后台调整为 2–20 票。达到门槛后，对目标实施独立的 3 小时社区禁言。未达到门槛时，页面显示未通过并恢复弹幕滚动。社区禁言只限制弹幕，不影响账号登录或注册；管理员禁言仍走独立的管理流程。
- 游客通过 `/api/danmaku/community-votes` 支持已有投票，登录账号通过控制台的 `/api/admin/danmaku/community-votes` 参与。`POST` 接受 `{"messageId":"弹幕编号","action":"start"}` 或 `action: "support"`。`GET` 可按 `messageId` 查询投票，返回 `vote` 和当前请求人的 `remainingCooldownSeconds`。实时 `community-vote` 事件公开票数、状态和截止时间。
- 管理员封禁会阻止匹配的账号登录，以及匹配的浏览器设备使用弹幕、登录和注册。设备标识是服务端签发的随机 HttpOnly Cookie，不采集 MAC，不按共享 IP 封禁。清除 Cookie 或换浏览器会影响网页识别；已封账号仍无法登录。
- 账号站、控制台都属于公共站的 HTTPS 子域时，自动共享设备 Cookie。其他布局可用 `TRACKER_DANMAKU_DEVICE_COOKIE_DOMAIN` 指定三者共同的受信任父域。不同域名或 HTTP 镜像不会共享浏览器 Cookie。
