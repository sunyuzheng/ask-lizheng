# 新旧课程资料同时出现时的回归检查

2026-11-28：一个已存档的 DeepSeek V4 Flash 回答引用了11月官网，却继续把4月权益和8月课表写成当前版本。问题出在生成内容的适用时间，不能只用来源日期、链接存在或结尾的免责声明验收。

`server/answer_contract.py` 的 `time` 标准现在要求逐项核对本次提供的最新官方说明，区分新购完整方案、单独会员、老学员已购权限。摘要、正文和建议追问适用同一标准；未改检索、模型、付费范围或来源资格。旧资料继续保留为历史。

`tests/test_course_terms_regression.py` 使用合成内容，把新旧来源放在同一个输入里，检查已知错误即使引用新版页面也会报警，明确的历史对照和旧摘录仍可保留。分别覆盖完整计划新买家、单独Stay和已购Agentic AI的老学员。

```sh
python -m pytest tests/test_course_terms_regression.py tests/test_answer_contract.py -q
python scripts/course_terms_regression.py --answer .local/answer.json --audience all
```

`--audience` 可选 `current_bundle`、`stay_only`、`legacy_agentic` 或 `all`。CLI只读本地文件，不联网，输出检查项ID，不输出用户正文。

这是针对已知失败的有限离线报警器，不是通用语义评测，也没有作为生产正则门禁。它不证明模型以后一定遵守说明。当前事实与课程数量属于带日期的回归用例；课程未来改变时，应核对官方页面并更新用例，不能把这里作为永久售前权益来源。真实用户存档与更正载荷只放忽略的 `.local/`，不进Git。

初次审阅阶段完成了手工更正内容、真实页面模板预览与离线检查，没有调用模型重新生成，也没有写生产数据或发布代码。未来模型质量验收仍使用 `docs/EXPERIMENTS.md` 的有界入口。

2026-11-28取得生产发布确认后，回答合同与回归工具以 `e9cadbc9c67f8273ebb71f545a89fe583377e641` 推送至 `main`，并按原有设置部署 Builder。2026-11-29T00:53:47Z 的只读核对确认：回答服务直连及用户入口 `https://ask.lizheng.ai/api/meta` 均返回合同 `2026-11-28.1`，运行代码指纹均为 `6198ea0c0abbf62cc737ddbb8c26d1a4db8eb850effbafec86594aad33dc4ddc`，与本地 `server/*.py` 完全一致；模型仍为 `deepseek-v4-flash`，资料版本、语义索引与归档设置未变。平台为 `HEALTHY`，没有回传 Git commit，且部署时间字段仍旧，不能用这两个字段证明镜像版本。

[该提交的完整 CI](https://github.com/sunyuzheng/ask-lizheng/actions/runs/46208405646) 通过：604项 Python 测试、24项页面模块测试、资料验证、前端与镜像构建；镜像在256 MB容器中2秒就绪，服务峰值常驻内存117 MB，低于200 MB上限。本地74项课程时间、回答合同与部署检查通过，差异空白检查通过。发布验收没有调用生产 `/api/ask`，没有付费模型请求；新合同对未来模型生成的实际效果仍未经过新的模型实测。公开存档更正由 Ops 的单条更正流程独立处理。
