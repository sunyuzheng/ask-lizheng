# 提问记录

## 2026-12-20 问答诊断

新v4记录在签名的finish里可带 `diagnostics`，由主站首次完成存档时单独保存。仅私人后台和站长导出读取。它只包含路径、阶段、结果、候选与引用计数、语义命中、联合索引启用和筛选回退标记。候选标题、出处编号、错误详情、模型推理不会进入该字段。计数上限为12，正文逼近原有大小限制时省略诊断。旧记录不回填，隐藏时一并清除。读者端、分享页和公开列表不读取它。

“已回答后追问”仅指加载范围内同一会话的相邻有效轮次。缺少写入确认时，不能凭存档断定读者收到或读完。部署先让主站接受可选字段，再启用服务发送，回退顺序相反。

## 当前公开问答约定（2026-10-04）

用户明确：问题、完整回答与出处属于提问时同意公开使用的问答内容，帮助别人、改进回答并用于内容选题。输入提示写「这里像在讲座上举手提问：问答会公开，但不记名。只写愿意当众说的话。」（同日立正同意不再写「提问表示同意」，见PRODUCT.md「讲座上举手提问」；文字在 `src/public-qa.js`）；App在发送前以「同意AI处理与公开使用」明确征求同意，并分别说明DeepSeek生成与OpenAI检索的数据范围。App本机同意更新为v3 scope，旧v1/v2须重新同意；记录协议的v4仍表示提问时已展示公开用途。

当前公开实现：2026-10-15起，每个回答过的v4提问都和回答一起原样公开在「别人在问什么」，带处境（apply）的也一样，不由AI判断给不给别人看（立正：「不要AI判断给不给别人看，全都放」）；一段对话是一条、一个网页：它第一个答上的问题存档时建网页，之后的追问显示在同一页，不另建（立正：「多轮对话应该在同一个 URL 里边」）。处境原文不保存、不单独公开，但回答可能引用它并随问答公开。历史v1/v3不改变原来的使用范围。下面的日期段落保留当时决定；关于处境原文保存和公开范围，以本节及下方2026-10-04分享约定为当前状态。

## v4公开展示与处境存档（2026-10-02已定，前后端已实现）

立正看过后台后决定：真实的问题和回答比我们编的示例更值得读，以后在页面上展示去掉个人信息的问答（例如「今天大家在问什么」），补充或替代现在的示例问题；常见问题也是写文章、做视频的选题。说明要开诚布公：先讲为什么保存，再讲保存什么、怎么保护隐私，不让人去猜我们拿数据做什么。

- 输入框下方短句（位置不变，不放在页面开头）：「问答会保存，去掉个人信息后可能公开，帮到有同样问题的人。请别写私密信息。」（2026-10-03用户要求换个更好的说法：原句「很多问题是共性的。提交即同意保存问答，去掉个人信息后可能整理公开，帮到更多人。请勿填写私密信息。」开头先讲道理、用了「提交即同意」「整理公开」「请勿」这类公文腔，一口气说了四件事。新句先说会发生什么、对谁有用，再说该怎么做；「共性」的道理留在「说明」里。保存和公开的内容没变，仍是v4提示，`notice_version`不变。）
- 「说明」细则分四段：为什么保存（很多问题是共性的；整理常见问答、去掉个人信息后公开，如「今天大家在问什么」；立正从中找选题写文章、做视频，并改进回答）；保存什么（提问、完整回答和所用出处，不关联邮箱、账号或IP）；你的隐私（公开前先用模型自动去掉可能认出人的信息，模型也可能漏，所以别填私密信息；「结合我的处境」只用于分析、不公开，用到它的回答也不公开）；另外（AI整理、非本人回复；发给Builder Space处理；刷新清空）。处境输入处另有一句「这部分只用于分析，不会公开。」
- 只有在v4提示下提交的问答可以公开；v3（提示写明「记录仅立正可查看」）和v1记录永不公开。存档须逐条保存提示版本。
- 「结合我的处境」原文随问答存档，只供所有者分析，永不公开；带处境的问答（intent为apply或带背景）一律不公开。（2026-10-04起处境原文不保存；2026-10-15起带处境的问答和其他问答一样公开，只有处境原文从不公开。）
- Ops后台拆到独立仓库（另一会话负责），两边按下面的约定各自上线。
- 展示（2026-10-02）：主页和本页面首页的「别人在问什么」读Ops的公开发现接口，有已发布问答时替代示例问题。
- 写入（2026-10-02实现）：`/api/meta`宣布v4；v4请求的开始记录多带`notice_version: "v4"`、`has_background`（填了处境或有之前的对话轮次即为"1"）和处境原文（只给所有者，永不公开）。v3请求的记录形状不变。个人站writer接受两种形状并写入记录HASH。（2026-10-04起处境不再保存，见上面「分享这条回答，处境不再保存」。）
- 自动发布（2026-10-02用户决定）：Ops每15分钟一轮（10-03用户改回；10-02曾改成每天一次）把新的、可公开的v4提问（无处境、首轮、非apply、已回答）发到本服务`/api/curate`，模型判断是否值得展示、归到主题；通过的直接发布（2026-10-05起问题和回答原样公开，`v: 2`只回答公开与否和主题；之前问的仍按当时的说明用`v: 1`去掉个人信息后公开），立正在Ops后台可撤下。签名密钥由Builder令牌按用途`ask-lizheng:curate:v1`派生，Ops只持有派生值。v1/v3记录永不公开，即使去掉个人信息。2026-10-15起不再判断：Ops每5分钟一轮，把5分钟以前问的、回答过的v4提问全部原样发布（带处境的、接着问的、超过300字的也一样），`/api/curate`的`v: 3`只归主题，问题还没有网页时另给网页地址的词；之前被跳过的，Ops一次补发。
- 主题首批（2026-10-02用户同意）：之前的提问不公开，但可以用共性主题起步。Ops把首轮、非apply的问题文本发到`/api/themes`一次，模型只返回不超过30个、各被问到至少两次的主题，每个用自己的话写成通用问题（服务端丢掉与原问题有12字以上相同片段的），`/api/seed-answer`照常回答后作为主题种子发布，之后的v4提问可以并入这些主题。

前后端约定：
- 前端（个人站主页与本仓库页面）已支持v4，但只在`/api/meta`宣布`ops_logging: {enabled: true, retention: "until_deleted", answer_archive: true, notice: "v4", context_archive: true, public_display: "deidentified"}`时显示v4提示，并在请求里带`query_log_notice: "v4"`、`conversation_id`和照常的`context`。字段不全或notice是未知版本时：主页退回v1提示与v1标记，本页面暂停发送并提示保存设置尚未确认。
- 个人站转发层对v4与v3一样签入匿名visitor和entrypoint。2026-10-15起主页的提问框只把问题交给 ask.lizheng.ai、在那里发出，所以新记录的entrypoint都是standalone。
- 后端（Builder与Ops存储）须先能接受`v4`（Builder请求模型目前只收v1/v3）、逐条保存提示版本和处境原文，再让meta宣布v4；宣布之前页面一直显示v3。

## 分享这条回答，处境不再保存（2026-10-04）

- v4提示下、status为answered的result多带 `share: {record_id, word, proof}`：record_id 是这条存档记录的UUID；word 是模型给的地址词（回答JSON的 `slug`，服务端整理成1到4个小写英文词，拿不到时为 question）；proof 是 `HMAC-SHA256(quota-store派生密钥, "ask-share:v1:<record_id>:<word>")` 的hex。存档的回答里没有 share 和 slug。
- 只有收到这个result的页面拿得到proof。lizheng.ai 的 `/api/ask-lizheng/share` 验证后在记录HASH里写 `share_slug` 和 `shared_at`；分享页 `ask.lizheng.ai/s/<记录的day>/<share_slug>` 每次实时读记录，显示问题和回答，不显示处境。v1/v3和不完整的回答不能分享。
- 用户定的原则：能分享的就给搜索引擎；分享只是功能，不是同意（提问时已同意保存和使用）。所以分享页都公开、都可收录，链接不能由提问者撤回；记录被删除时页面才失效。
- 「结合我的处境」不再保存：v4开始记录照旧带 `has_background`，`context` 一律为空字符串（个人站writer本来就接受空处境）；`/api/meta` 的 `ops_logging.context_archive` 为 false。页面（主页和本仓库）对v4同时接受 true 和 false，false 时在处境输入处写明「这里填的内容只用来生成这次回答，我们不保存。」。之前已存的处境照旧只给所有者看。
- 接口、存储和奖励见个人站仓库 docs/ask-lizheng.md「分享这条回答」。

## 每个回答问完就有网页（2026-10-14）

立正：「问完 这个页面就生成了 url就固定了 就可以直接分享了……不需要点分享才能分享……提问人其实只是贡献了一个问题 剩下都是我们的」。

- v4、answered 的 finish 多带 `share_word`（和 result 里 `share.word` 同一个词）：`{v:3,event:'finish',record_id,status,duration_ms,answer,error_code,share_word}`。个人站存档这条回答时，同一个脚本给它建网页（记录的 day、第一个空着的 word、word-2……，和分享接口同一段 Lua），写 `share_slug`、`shared_at`，进站点地图；问的是「结合我的处境」（intent=apply）的不建。重试时找到已经建好的那个。
- 带了 `share_word` 的 finish，ACK 是 `{"ok":true,"share":"<day>/<slug>"}`（没建网页时仍是 `{"ok":true}`）；不带的仍严格是 `{"ok":true}`，所以旧的回答服务照常。回答服务只接受这两种形状，`share` 必须是 `日期/词`。
- 回答服务把网址放进 result：`share: {record_id, word, proof, url}`，`url` 是 `https://ask.lizheng.ai/s/<day>/<slug>`。页面直接显示它；没有 `url`（旧的回答服务、带处境的回答）时才用 proof 去 `/api/ask-lizheng/share` 要或建。
- 读者在回答写完、发出之前离开时，cleanup 里的 finish 同样带 `share_word`，这条回答照样有网页。
- 「别人在问什么」只公开有网页的提问，卡片和公开问答带 `share_url`，就是这个网页（Ops 仓库 `docs/public-discovery.md`）。

## v3私人问答归档候选

2026-10-02页面文案：输入框下面写匿名与用途——「提问是匿名的。问答会保存下来，用来改进回答；请勿填写私密信息。」；「说明」与v4一样分四段（为什么保存、保存什么、你的隐私、另外），写明记录只有立正能看到；「你的隐私」讲提问匿名（不关联邮箱、账号或IP，我们不知道是谁问的）、登录只核验Founding身份且不和提问记在一起，以及回答可能提到「结合我的处境」里填的内容。不写「不追踪」：页面访问和点击有匿名计数，记录里有匿名使用标识；登录状态加密保存12小时，所以不写「验证后立刻忘掉」。「站点所有者手动删除」、旧v1的30天、登录窗口草稿这类实现细节不写给用户；保存与删除的行为不变。

用户要求提问和回答一起存档，持续保存到所有者手动删除。旧v1提问记录继续原30天期限，不迁移、不延长。启用`ASK_OPS_ENABLED=true`需quota和query logging均ready，部署review用`--enable-quota --enable-query-log --enable-ops`；无需新增secret。

新页面先从meta确认`ops_logging.enabled=true,notice="v3",answer_archive=true,retention="until_deleted"`，显示问答保存提示后提交`query_log_notice:"v3"`及canonical UUID `conversation_id`。同一页面连续提问、重试沿用会话UUID，新对话重置。relay仅为v3签入匿名`visitor`和`entrypoint`；服务端再次HMAC为存档标识，不保存邮箱、账号、IP或独立的人数统计。

固定端点仍为个人站query-storage。证明为`X-Ask-Query-Proof: v3.<expiry>.<hex>`，45秒有效；HMAC域`ask-ops-store:v3:<expiry>:<sha256(compact UTF-8 body)>`。正文上限262144字节，Content-Type为application/octet-stream。start正文为`{v:3,event:'start',record_id,question,created_at,model,visitor_id,conversation_id,intent,entrypoint}`；finish正文为`{v:3,event:'finish',record_id,status,duration_ms,answer,error_code}`（2026-10-14起v4的answered另带`share_word`，见下面「每个回答问完就有网页」）。ACK必须严格为`{"ok":true}`，带`share_word`的finish可以是`{"ok":true,"share":"<day>/<slug>"}`。

start在准入/额度预留后、模型调用前确认。final answer从服务端已核验的最终result捕获，字段仅status、summary、sections、sources、followups、clarifying_questions、limitations和可选retryable/failure_code；来源保留当时的标题、链接、作者、日期、片段、归属说明与时间点。排除quota、账号、原始provider JSON、partial和内部推理。不单独保存提交的背景/历史；回答可能引用背景，提交前明确提示。

来源可带的字段由`server/ops_records.py`的`SOURCE_FIELDS`决定。个人站和Ops各自按`shared/ask-archive-answer.ts`里的同一张表读；2026-10-15起，表外的字段只是不用（个人站存档时就不存它），不再让整条记录读不出。所以加字段时仍先改这两处读取方并上线，再改`SOURCE_FIELDS`，否则新字段在读取方认得之前会被丢掉，但不会出错。2026-10-10给来源加了13个说话人和出处字段，个人站同步了，Ops没有；Ops的自动发布读不出之后的新提问，又照常推进进度，「别人在问什么」约23小时没有更新。2026-10-11修好读取方，从10-11 04:00Z起重新判断，漏掉的提问按原提问时间补发（Ops仓库`docs/public-discovery.md`有经过）。

每次写入最多2秒、最多两次，重试沿用UUID与冻结正文。start失败不调用模型并退额度。完整结果须等待finish ACK再发SSE result，生成槽先释放。final ACK无法确认则返回`answer_archive_failed`，不冒充成功、不扣这次额度，cleanup有界重试同一实际回答，不能改写成null/error而丢失已生成答案。取消/异常没有完整结果时保存null answer及安全错误标记。进程崩溃或存储持续故障可能留下generating，后台显示“尚未确认”，不能推断为已答。

v3固定Redis命名空间`ask-ops:{v3}:`，原子记录和索引均无TTL；手动删除同时移除问答、来源、会话关联和指标，并保留24小时无正文tombstone防止延迟重试复活。公开接口没有问答读取权限。私人Ops由个人站验证owner邮箱后读取、导出和单条删除。无新提示的旧客户端仍只执行已披露的v1规则，不保存完整回答。

## v1 历史协议（30天）

用户明确要求保存提问，用于观察大家关心的问题、查找回答不足。默认模型同时改为Builder提供的`deepseek-v4-flash`。这项记录与身份和额度账本分开。

新页面在输入框旁显示「提问会保存30天，用于改进回答。请勿填写私密信息。」并在请求中附`query_log_notice: "v1"`。后台只记录已通过额度准入、带这项提示版本的有效提问。旧页面、无提示的调用、输入验证失败、超额或被限流的请求不记录。

每条记录使用随机UUID，仅含question、created_at、model、status、duration_ms。状态覆盖answered、clarify、unsupported、sources-only、error、cancelled，便于定位失败和停止的请求；不保存补充背景、聊天历史、完整回答、原始模型思考、邮箱、IP、账号ID或额度subject。问题文本本身可能包含用户自行输入的信息，所以页面提示不要填写私密内容；不将其称为已匿名化资料。

Builder在请求清理时将记录投入有容量上限的后台写入队列，记录失败不影响回答、扣次或释放并发槽。不在SSE首段或最终回答之前等待存储，也不把问题或异常详情写进运行日志；因此服务重启、队列满或存储故障可能丢失个别记录。这是改进回答所用的尽力记录，不是完整审计日志。

两边均须显式设置`ASK_QUERY_LOG_ENABLED=true`；Builder还须启用额度。数据库凭证仍只在Vercel。Builder使用已注入token按quota-store用途派生的密钥，通过固定HTTPS端点`POST https://www.lizheng.ai/api/ask-lizheng/query-storage`传输；使用独立`X-Ask-Query-Proof`头和`ask-query-store:v1`签名前缀，不能混用额度证明。正文为有大小上限的compact UTF-8 JSON，Content-Type为application/octet-stream。Node验证签名、45秒证明、完整字段白名单、问题长度、模型、状态和时间；只运行固定Lua，不提供通用Redis代理。

Redis键为`ask-query:v1:<UUID>`，HASH仅包含五个批准字段，过期时间为提问时间加30天。幂等重试既不覆盖首条记录，也不延长保留期。公开端点只允许受保护写入，没有公开读取路由。

读取工具位于个人站仓库`scripts/read-ask-query-records.ts`：

```sh
pnpm exec tsx scripts/read-ask-query-records.ts --limit 20
pnpm exec tsx scripts/read-ask-query-records.ts --limit 20 --include-question
```

只能在owner本机进程中提供已有服务端Redis配置，不能放在网页、参数或源码里。默认只读取时间、模型、状态和耗时；明确使用`--include-question`才读问题正文。最多返回100条，扫描达到边界会标记truncated；输出是私有用户输入，不应贴到公开仓库、页面或日志。自动过期仅约束服务内记录；不要长期导出正文到别处。

发布先使新页面提示和受保护存储端点就绪，再启用记录开关；旧客户端不带提示版本，继续不记录。关闭记录开关可停止新增记录，既有条目按原期限过期；此开关不关闭账号、额度或问答。
