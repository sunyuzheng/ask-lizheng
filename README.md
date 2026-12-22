# 问问立正

卡住的时候，问问立正：依据立正的文章、主讲与可归属的对谈发言解释问题。「从哪读起」检索可用资料，查找嘉宾节目、原稿和阅读材料。这里保存完整前端、检索与模型后端，以及 Builder Space 的部署入口。

[更新记录](CHANGELOG.md) · [提问次数和限流](docs/ACCOUNT_QUOTAS.md) · [接口约定](docs/API.md) · [私有教材更新](docs/PAID_COURSE.md)

## 使用体验

打开[问问立正](https://ask.lizheng.ai/)，可以直接写自己的问题。想看看别人怎么问，先读[最近问](https://ask.lizheng.ai/#recent)或[最常问](https://ask.lizheng.ai/#frequent)。展开一条回答，点「问个类似的」就能把原问题改成自己的。输入框里有草稿时，会先问你要保留哪一句。列表暂时打不开，仍可提问、刷新列表或[看全部问题](https://www.lizheng.ai/ask)。

- **想明白**（`understand`）先解释立正的判断和理由。打开「结合我的处境」（`apply`），可以补充目标、卡点和做过的尝试。每项都可留空，关闭后不发送这些内容。缺少影响判断的条件时，回答会先问一两个关键问题。
- **从哪读起**（`find`）推荐值得先读的原文，解释为什么。按嘉宾查，可以直接看到相关节目和发言片段。已知标题或关键词，也可以用[个人主页](https://www.lizheng.ai/)的站内搜索。
- **核对出处**时可以看标题、日期、发言人和原文片段，视频有时间点时可跳到对应位置。点「看标题」可以展开全部出处。会员视频有金色标记。引用 AI Builders 付费教材时，图下会列出课节，编号和正文一致，已购课的同学可以直达原文。新回答里，已核实的其他发布版本列在「同一作品」下。AI 综合和结合个人处境给出的建议会标明。资料不足或生成失败时，页面说明进度和原因，保留找到的材料，可以点「反馈问题」。

从个人主页点「提问」后，原问题会在独立页发送一次。等待时如果改了问题、填写处境或切换对话，就等你再次点「提问」。每次追问都会带上必要的上下文重新查资料。第一条答上的问题成为标题，后续追问留在同一页（`ask.lizheng.ai/s/<提问日期>/<英文词>`）。刷新、打开分享链接或从本机「我的提问」重开，都能接着问。

### 提问前要知道的事

问答不记名，**问题、完整回答和出处会公开，也能被搜索到**。自 2026-10-15 起，回答过的问题原样进入「别人在问什么」，包括追问和结合处境的提问。处境原文不单独保存，但公开回答可能引用其中的细节。只写愿意当众说的话。提问记录不关联邮箱、账号或 IP，不保存历史摘要或模型内部推理。现行问答存档保留到手动删除，旧 v1 记录按原约定保留 30 天。详见[提问记录说明](docs/QUERY_RECORDS.md)。

回答由 AI 根据资料生成，立正本人不在线作答。输入与选出的材料经 Builder Space 按用途交给模型服务，DeepSeek 写回答，OpenAI 匹配资料。普通浏览器每天有 3 次成功回答的额度，北京时间零点重置。普通账号登录不重置次数。网页上当天使用过额度后，复制分享链接、发送或打开二维码可返还 1 次，每天限一次，微信内和 App 不提供这项奖励。经核验的 Superlinear Founding Member 免每日上限。所有人仍受短时限流和并发保护，详见[计数规则](docs/ACCOUNT_QUOTAS.md)。长图和 A4 PDF 包含问答、材料地图、出处与网页二维码，不附处境原文。

## 本地运行

```sh
npm ci
npm run build
node --test tests/*.mjs   # 页面自己的模块：主页交来的问题、出处归属
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
# 在进程环境设置 AI_BUILDER_TOKEN；不设置时仍可检索资料。
.venv/bin/python -m server.app
```

打开 http://127.0.0.1:8000 。前端开发可单独运行 `npm run dev`，Vite 将 API 转发到 8000 端口。

完全离线检查页面交互时，运行 `ASK_RIG_OFFLINE=1 ASK_RIG_WAIT_MS=9600 npm run dev:rig`。公开问答和资料都用本机样本，适合验证草稿保护、列表刷新和阅读旧对话。

只改页面时不用起回答服务：`npm run dev:rig`（`scripts/page_rig.mjs`）用真实的页面源码，回答由本机的假服务按真实的事件顺序慢慢送回（默认24秒，先总结句、再各段；问题里带「失败」就中途失败，带「修正」就撤回重写一次），「别人在问什么」和材料地图只读线上的公开数据，统计、点赞、分享、反馈都留在本机，不会进线上的统计。`/s/任意` 打开别人分享页的样子。要看真回答和真实速度时，另起上面的回答服务，再用 `ASK_RIG_ANSWERS=http://127.0.0.1:8000 npm run dev:rig` 把提问交给它（页面按不记录的方式提问）。`scripts/page_walkthrough.mjs` 在假服务上走一遍提问、等待时看别人的提问、总结句先于各段出现且在第一屏内、修正时撤回、回答写好的提示，电脑和手机尺寸各两遍（其中一遍关掉浏览器自带的位置保持，相当于 Safari），上线前跑。

## 公开资料与付费教材

公开版包含问答程序、公开资料及相应的检索索引。原视频需要会员身份的文字稿中，有些获得了作者单独授权，例如《真本事》。这项授权只适用于列明的作品。AI Builders 的公开课纲和 FAQ 可以公开检索，付费教材全文、课包和检索向量均不随仓库提供。

部署者可以单独启用[私有教材检索](docs/PAID_COURSE.md)。提问通过额度核验后，课程和文章、视频共用排序逻辑。引用教材时按问题选取短段落，标明「AI Builders · 付费课程」，链接到原课节。查看全文仍需课程权限。公开搜索和时间线只读公开库。回答的出处区另用这条回答已有的课节信息，地图无法加载时仍显示标题。

`data/context` 是 [lizheng-open-context](https://github.com/sunyuzheng/lizheng-open-context) 的哈希校验副本；它的 release manifest 和许可一起保留，版本绑定在 `data/context-lock.json`。人物和节目目录、原稿与AI提炼都由该仓库维护，详见[Context架构](docs/CONTEXT_ARCHITECTURE.md)。

课程、权益和履历先核对问题问的是现在、当年还是本人已购的版本。缺少现行依据就说明缺口。问观点沿革时，`catalog/claims.json` 提供可回到原文的日期和原句，两个年代不自动代表观点改变。`catalog/works.json` 把同场访谈的不同版本连起来，给读者其他收听入口，避免把同一段谈话算成几份独立证据。旧资料包缺少这两个目录时仍能检索。

问「每周能学5小时，AI Builders和AI Architect要学多久」，可以把AI Builders建议投入的约40小时换算成约8周。AI Architect围绕自己的项目展开，项目还没定，整套用时就算不出来。问如何把某个模块里的方法用在工作中，服务会继续找具体课节和相关案例。有没有付费标记不影响排序。详见[回答规则与验证](docs/ANSWERING_CONTRACT.md)。

例如问「我在大厂做 DS，有两个孩子，要不要裸辞做 AI 产品」，首轮若只找到转行经验，还会查家庭负担、需求验证等没覆盖的条件。每轮最多补两次本地检索，补查用固定主题词，不附上个人处境，也不另调模型。

服务不把这些资料放在内存里（2026-10-15起）：构建镜像时 `python -m server.build_store` 把它们建成本地数据库文件 `data/store/ask.sqlite`（不进 Git），里面是每段正文和「每个词出现在哪些段落」的索引；回答时查索引找候选，只读出用到的段落。本地第一次加载真实资料时会自动建一份（约半分钟），资料、语义索引或建索引的代码一变就重建。

### 哪些更新会自动上线

| 改了什么 | 发布路径 | 怎样核对 |
| --- | --- | --- |
| 公开资料 | Open Context 推到 `main` 后通知 [Update context](.github/workflows/update-context.yml)，每 3 小时补查。新增或变化的窗口重算向量，重建地图，通过检查后只提交 `data/` 并部署 Builder | 对照上游提交、`data/context-lock.json` 和服务的 `context_commit`、`context_release`，核对通过才移动 `context-live` |
| AI Builders 私有教材 | 在 Git 以外准备并校验课包，切换独立私有存储中的版本，重启服务加载。公开资料同步不会替换课包 | 检查 `paid_course_ready` 和 `paid_course_semantic_ready`，再用隔离问答核对实际引用 |
| 回答服务或配置 | 本仓库 `main` 触发验证。发布服务时单独部署，使用 [Builder 配置](config/builder-deploy.json) | 对比服务的 `answer_engine_sha256`、模型和索引状态 |
| 网页、分享页和导出 | 本仓库提交前端，再在主站执行 `pnpm sync:ask-app ../ask-lizheng` 和 `pnpm test:ask-lizheng`，随主站 `main` 部署到 Vercel | 查[网页版本](https://www.lizheng.ai/ask-app/version.json)，再打开已有分享页核对实际脚本和出处 |

要立即补查资料，运行 `gh workflow run update-context.yml -R sunyuzheng/ask-lizheng`。资料清单没变时默认跳过部署。任务串行执行，首次检查碰到主分支变化时可重新检出一次，构建或部署失败不会在同一次运行中反复重试。部署令牌只保存在受保护的 `builder` 环境，轮换时同步更新。

索引建好后，`scripts/build_answer_map.py` 用它和语料重排材料地图（`data/answer-map.json`，回答服务在 `/api/answer-map` 提供给页面），并写出每份的标题、原文和相近的几份（`data/answer-map-names.json`，`/api/answer-map/names`），几秒钟、不调用模型；地图和当前资料版本对不上时测试不通过。

重建索引只为新的或改过的文字窗口调用 embedding，其余向量按文字哈希原样保留；向量文件固定叫 `vectors.f32`，所以 Git 只多存变化的部分。手动做同样的事（例如排查）：

```sh
python3 scripts/sync_context.py --source /path/to/lizheng-open-context
# 先看有多少窗口要重新计算；--build 需要进程环境里的 AI_BUILDER_TOKEN，--full 全部重算。
.venv/bin/python scripts/build_semantic_index.py
.venv/bin/python scripts/build_semantic_index.py --build
```

该脚本只复制 release manifest 中列出的公开文件，不复制 `.source-cache`、Git、凭证或上游运行数据。回答时用词法与语义候选、概念别名和子问题覆盖选择不同 source family；29组带原文的判断卡补入条件、边界和关联材料。把原始出处与归属随片段交给模型。模型只能选择来源编号，URL、摘录、日期与视频时间点由服务器提供。译文、转载与原作不重复算独立证据。

## API 与部署

`GET /api/meta` 返回材料版本、模型与推理设置；`GET /api/search?q=...` 返回公开出处；`POST /api/ask` 接受 `question`、`context`、`intent` 与最多六轮 `history`，通过 SSE 先返回真实处理进度、候选sources与公开整理方向，一般先展示校验过的总结句和段落，最后返回完整 result。命中私有教材时暂缓草稿，只展示公开候选和进度。接口对输入长度、并发与频率设限；问答正文不进入应用日志。

Builder Space 模型接口为 `https://space.ai-builders.com/backend/v1/chat/completions`，默认 `deepseek-v4-flash`，附带 thinking enabled、`reasoning_effort: low`、JSON object 与同一 schema 提示；流式段落和最终回答继续经过格式与来源验证，并至多修复一次。可通过 `AI_MODEL` 更换：`grok-4.5` 使用 medium，`gpt-5` 使用 low，`deepseek-v4-pro` 使用 high。DeepSeek 30秒内没开始写回答，或请求在写之前失败时，同一预算内向同一个模型再请求一次（`server/answers.py` 的 `RETRY_MODELS`）；没有备用模型，回答只由配置的这一个模型写（2026-10-15 到 2026-11-22 曾由 `gpt-5` 备用，立正为中国大陆合规删掉）。根目录 Dockerfile 将 Vite 静态文件与 FastAPI 放进同一进程、同一端口，遵守 `PORT`，并在构建时建好资料索引（镜像里 `ASK_STORE=prebuilt`，服务启动时不再自己建）。平台从部署者账号自动注入 `AI_BUILDER_TOKEN`，无需把密钥放入部署 payload。当前平台要求公开 GitHub 仓库，并提供 256 MB 容器；具体契约见[官方 OpenAPI](https://space.ai-builders.com/backend/openapi.json)。服务闲置后会休眠，下一个请求把它唤醒。ask.lizheng.ai 的页面文件由个人站托管，打开即显示；页面读 `/api/meta` 最多等一分钟，3秒没回应就说明服务在唤醒，醒来前不能发送。提问经个人站的 Edge 函数转发，12秒内没收到这里的回应就先给页面回话、边等边发心跳（Vercel 要求25秒内开始回话）。

部署脚本默认dry-run，列出目的地、完整非秘密payload与审批摘要。审阅时传入`--expected-commit`的完整Git SHA；正式部署再传对应`--approved-sha`。启用额度时加`--enable-quota`，只向Builder传公开开关与固定额度代理URL，数据库、Circle及邮件凭证都留在个人站Vercel。`--from-settings` 改用 `config/builder-deploy.json` 里的线上设置（目前等于 `--enable-quota --enable-query-log --enable-ops --enable-paid-course --model deepseek-v4-flash`）；改线上设置时要同时改这个文件，自动更新只按它部署。脚本会先验证公开仓库main正是该版本，再读取模型token，确认 lizheng.ai 持有由这个 token 派生的密钥（否则所有签名调用都会失败，脚本不部署），然后执行部署。发布仍需取得对准确差异与目的地的批准；Open Context 资料的自动更新是唯一例外，见上文。完整调用契约见[API.md](docs/API.md)。

## 验证

回答结果、资料边界和规则的职责见[回答合同](docs/ANSWERING_CONTRACT.md)；本轮独立评测、消融和发布验收见[规则验证记录](docs/RULES_VERIFICATION.md)。卡片命中是结构回归，不代表回答质量。按改动选择相关验证；付费实验的判断、复用、累计上限与停止方式见[开发验证与付费实验](docs/EXPERIMENTS.md)。

```sh
.venv/bin/pip install pytest 'fakeredis[lua]'
.venv/bin/python -m pytest -q tests
npm run build
# 镜像在256MB里能启动、服务进程最高内存不超过200MB（CI 和资料自动更新都跑）：
docker build -t ask-lizheng . && python scripts/check_image_memory.py ask-lizheng
# 回答评测先预览，不联网；真实执行另需私有实验计划：
.venv/bin/python scripts/answer_benchmark.py generate --split dev --output .local/answers.json
```

产品设计、Context 架构与验收记录见 `docs/PRODUCT.md`、`docs/CONTEXT_ARCHITECTURE.md` 和 `docs/VERIFICATION.md`；本仓库、个人站和私人后台怎样配合见 `docs/ARCHITECTURE.md`。版权见 [`LICENSE.md`](LICENSE.md)：程序和文档是 MIT；`data/context` 里的资料沿用 Open Context 的许可，不随 MIT 授权。

Superlinear账号与每日3次／Founding Member不限次的实现说明见[ACCOUNT_QUOTAS.md](docs/ACCOUNT_QUOTAS.md)，邮箱验证及服务端发布配置见[ACCOUNT_AUTH_HANDOFF.md](docs/ACCOUNT_AUTH_HANDOFF.md)。身份核验和问答都在独立页完成。
