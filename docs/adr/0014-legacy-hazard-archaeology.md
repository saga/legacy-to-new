# ADR-0014：遗留风险考古与证据化审计

- 状态：Accepted
- 日期：2026-12-20

## 背景

遗留系统的风险不只来自过时语法和架构。长期演进会留下死代码候选、条件编译分支、陈旧注释和文档、动态依赖、重复业务逻辑、共享数据契约、批处理时序耦合、数据语义差异、构建/环境漂移和供应链风险。

这些问题有一个共同特点：静态源码只覆盖部分事实。没有调用边不代表没有动态调用；某个宏在当前构建未定义不代表其他构建未定义；文档与当前源码不一致也不自动证明代码是正确实现。

## 决策

1. 在 business 反向工程阶段加入确定性 Legacy Hazard Audit，先于模型业务抽取执行。
2. 自动发现项必须带稳定 ID、分类、规则、严重性、置信度、证据位置、建议验证和 `preserve-until-verified` 处置。
3. Dead code、dead module、未引用内部函数、宏关闭分支和文档引用缺失一律先作为 candidate；不自动删除、禁用或改写。
4. 解析 `compile_commands.json` 中已收集的 `-D/-U` 和 `/D//U` 宏配置。缺少构建配置时，宏条件必须标记为 configuration-dependent，而不是判为死代码。
5. 报告必须区分源码静态事实、构建配置事实和运行时观察；runtime-not-observed 不得转换成 confirmed-dead。
6. 文档漂移检测只做可验证的结构性线索（失效本地链接、代码标识符引用、待处理标记）。Business 反向工程会对实际提供给模型的源码摘录、注释和文档做定性对照，并要求双方路径/行号；它不是全仓库语义形式化证明，结果仍需 Advisor 和人工结合测试/生产行为确认。
7. 报告绑定 discovery、AST、EntityGraph、SemanticGraph 和源码 SHA-256；Business manifest、风险登记、Advisor 审查和人工审批必须能追踪该报告。
8. 风险/不确定性条目的证据变化会撤销旧处置；历史审查不得覆盖新证据。
9. 遗留系统的当前稳定生产行为仍然是 Phase A 的默认保真基线。疑似缺陷、死代码和文档漂移都不得在常规 1:1 翻新中被静默修正。

## 实现范围

本 ADR 的第一阶段实现包含条件编译候选（含当前 compile profile 排除的分支）、有限范围的未引用 C/C++ 内部函数和无静态入向依赖模块候选、文档链接/符号漂移候选、TODO/FIXME、重复源码、语义图高耦合节点、共享数据表访问和分析覆盖缺口。

尚未实现的能力包括完整预处理器求值、全平台构建矩阵、编译器/链接器完整 dead-code proof、动态注册与跨仓库可达性、自然语言语义差异、生产批处理/数据库副作用采集、自动 SBOM/EOL/漏洞情报。报告必须公开这些边界。

## 后果

工具产生的是审核队列，不是自动清理工具。候选可能存在误报，且没有发现不代表不存在。删除或变更必须在独立证据和授权审批后执行。具体问题类别与检查方式见 [遗留系统风险清单](../legacy-system-hazards.md)。

## 参考

- [CMU/SEI：Legacy System Modernization Approaches](https://www.sei.cmu.edu/library/a-survey-of-legacy-system-modernization-approaches/)
- [CMU/SEI：Architectural Roots of Technical Debt](https://www.sei.cmu.edu/blog/a-case-study-in-locating-the-architectural-roots-of-technical-debt/)
- [OWASP：Component Analysis](https://community.owasp.org/Component_Analysis)
- [OWASP Top 10:2025：Software Supply Chain Failures](https://top10.owasp.org/2025/A03_2025-Software_Supply_Chain_Failures/)
