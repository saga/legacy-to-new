# 测试分层

## 默认快速回归

`npm test` 运行 `test/*.test.ts`。测试数量由测试运行器报告，不在文档中固定写死；它覆盖最重要的业务与工程不变量：

- Advisor 输入预算、HTTP 重试、profile 路由、跨批综合和人工处置门禁；
- Business Function 增量缓存、依赖图证据失效、批量 checkpoint、来源范围校验和 10,000 单元硬上限；
- AST / shard 缓存（源码 / parser / graph builder / resolution 指纹分离）、图刷新、Coverage Ledger 逐文件状态、失败 drain、工作区并发锁和审批失效；
- COBOL 主机语法、字段层级与简单数据流候选、Clang 编译数据库插件参数拒绝、双引号 C/C++ include、C++ 扩展名 inventory、调用绑定状态、Coverage Ledger 逐文件分类、图查询预算，以及 C++ 转换的主要 IR / fail-closed 路径；
- 结构化 Specialist memo 的合法 JSON 预算裁剪、统一模型响应字符 Contract、Skill 文件路径/symlink 防护和 evidence packet 引用校验；Zod 结构化输出校验、Preflight 未回答字段阻断、保真例外证据绑定与人工审批、行为基线数据集兼容性、统一图遗留风险审计。

`npm run verify` 仍然执行 build + 默认快速回归，普通 push CI 不会额外跑扩展用例。

## 扩展回归

其余低频边界组合和较细粒度的 parser/provider/transformer 测试保留在 `test/extended/`。结构化输出 Contract、Preflight 阻断、保真例外人工审批、行为基线兼容性与遗留风险审计已提升到默认回归，因为它们直接保护审批、行为等价和风险识别门禁。WorkBuddy 本地 SSE 流超限拒绝测试位于 `test/extended/tencent.test.ts`，不属于默认快速回归。通过以下命令执行：

```bash
npm run test:extended
npm run test:all
npm run verify:all
```

`test:all` 执行默认与扩展目录中的全部用例。GitHub Actions 的 **Extended Regression Tests** workflow 也可以手动触发完整回归。

## 明确删除的慢测试

删除了 `超长 Business Function 单元重复运行仍保持 partial，不会被缓存复用掩盖`。该测试在 CI 中单项耗时约 22.7 秒，主要成本来自构造超大文件并重复运行完整业务反向工程流水线；partial 状态、行边界分段、单元缓存和 checkpoint 已有独立测试覆盖。没有把它仅仅移到扩展套件，以免手动完整回归仍被这个长测试拖慢。

## 维护规则

新增测试优先验证跨模块不变量和可复现缺陷，不为每个字段/分支重复建立独立工作区端到端用例。纯函数、Schema 和索引行为应优先使用小输入测试；需要真实文件系统、WASM、子进程或完整工作流的用例留在必要的集成路径中。扩展套件不是永久弃用区，重大发布或相关模块变更时应运行 `npm run test:all`。
