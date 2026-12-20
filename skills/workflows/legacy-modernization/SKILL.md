---
name: legacy-modernization
description: 以证据优先方式管理遗留系统现代化；所有路径必须先完成人工预检、业务需求反向工程及审核，再进行最终评估和路径选择。
metadata:
  kind: workflow
  version: 6
  steps:
    - id: workspace-init
      title: 初始化项目工作区与决策记录
      skill: workspace-bootstrap
      mode: deterministic
      checks:
        - id: context-created
          description: 已创建目标、源码边界、意图、工作流版本和产物登记
        - id: tasks-created
          description: 已创建工作流任务图和必需证据检查项
        - id: decision-records-created
          description: 已创建意图和预检模板，未回答字段明确标记
        - id: evidence-layout-created
          description: 已创建基线、证据、分片、等价验证、日志和临时目录
        - id: entities-created
          description: 已创建带版本号的空实体图
    - id: repository-discovery
      title: 只读清点仓库
      skill: repository-discovery
      mode: deterministic
      dependsOn: [workspace-init]
      checks:
        - id: discovery-written
          description: 清点结果记录文件、技术栈、清单、排除项和覆盖范围
    - id: static-ast-analysis
      title: 静态 AST 与依赖证据分析
      skill: ast-analysis
      mode: deterministic
      dependsOn: [repository-discovery]
      checks:
        - id: ast-written
          description: AST 记录解析器、声明、导入、调用点和诊断
        - id: parser-coverage-recorded
          description: 已记录不支持的扩展名、解析错误和覆盖限制
    - id: entity-graph
      title: 构建确定性实体关系图
      skill: entity-graph
      mode: deterministic
      dependsOn: [static-ast-analysis]
      checks:
        - id: entities-written
          description: 实体图包含 AST 实体、类型化关系、别名和来源
    - id: preflight-review
      title: 人工预检与源码边界审批
      skill: human-review
      mode: human
      dependsOn: [entity-graph]
      checks:
        - id: preflight-approved
          description: 人工确认范围、环境、历史尝试、负责人和禁止操作
    - id: business-reverse-engineering
      title: 业务与领域需求反向工程
      skill: business-reverse-engineering
      mode: llm
      dependsOn: [preflight-review]
      enabled: true
      checks:
        - id: business-context-written
          description: 已生成 BUSINESS_CONTEXT.md，明确系统目的、业务能力、参与者和边界
        - id: business-logic-written
          description: 已生成 BUSINESS_LOGIC.md，关键结论有 Claim、Evidence 和来源映射
        - id: business-traceability-written
          description: 已生成 BUSINESS_TRACEABILITY.json，记录业务到代码、数据、接口、作业和测试的双向覆盖
        - id: business-scenarios-written
          description: 已生成 BUSINESS_SCENARIOS.md，覆盖正常、边界、异常、恢复和可观察副作用
        - id: business-gaps-written
          description: 已生成 BUSINESS_GAPS.md，登记未知、冲突、推断和待确认问题
        - id: risk-register-written
          description: 已生成 RISK_REGISTER.json，登记覆盖、保真、运行时证据和高风险缺口
        - id: uncertainty-register-written
          description: 已生成 UNCERTAINTY_REGISTER.json，登记 unknown / inferred / conflict 和开放问题
        - id: preservation-exceptions-register-written
          description: 已生成 PRESERVATION_EXCEPTIONS.json，所有行为偏离必须有独立证据和授权记录
        - id: advisor-review-recorded
          description: 已保存独立 Advisor 多视角审查记录；高风险发现或审查不可用必须经过人工处置
    - id: business-reverse-engineering-review
      title: 人工审核业务理解与反向工程产物
      skill: human-review
      mode: human
      dependsOn: [business-reverse-engineering]
      enabled: true
      checks:
        - id: business-artifacts-reviewed
          description: 审核五项业务 artifacts 的范围、证据、覆盖、关键 Claim、冲突和未决问题
        - id: business-preservation-reviewed
          description: 审核关键 AS-IS 行为及来源覆盖；业务专家不可获得时由项目 / 系统负责人和架构师审核，任何偏离当前稳定行为的例外必须单独授权
    - id: assessment
      title: 生成证据驱动的现代化评估
      skill: modernization-assessment
      mode: llm
      dependsOn: [business-reverse-engineering-review]
      checks:
        - id: assessment-written
          description: 评估区分事实、假设、未知、风险、路径和有界试点
        - id: advisor-review-recorded
          description: 架构、安全和 Critical Reviewer 的独立意见已被记录
    - id: assessment-review
      title: 人工审阅评估与现代化路径
      skill: human-review
      mode: human
      dependsOn: [assessment]
      checks:
        - id: assessment-approved
          description: 人工批准分析范围、业务理解完整度、逐模块建议路径和关键假设
    - id: migration-planning
      title: 生成有界现代化计划
      skill: migration-planning
      mode: llm
      dependsOn: [assessment-review]
      checks:
        - id: plan-written
          description: 计划定义工作包、保真边界、业务 Claim、验收证据、回滚和负责人
        - id: advisor-review-recorded
          description: 架构、安全和 Critical Reviewer 的独立意见已被记录
    - id: migration-plan-review
      title: 人工批准现代化计划
      skill: human-review
      mode: human
      dependsOn: [migration-planning]
      checks:
        - id: plan-approved
          description: 人工批准路径、试点、推广边界和验证计划
    - id: system-mapping
      title: 模块拓扑与业务旅程映射
      skill: system-mapping
      mode: llm
      dependsOn: [migration-plan-review]
      enabled: false
      checks:
        - id: topology-written
          description: 拓扑和数据对象包含源码路径与行号证据
    - id: baseline-capture
      title: 采集可复现的遗留系统基线
      skill: modernization-baseline
      mode: deterministic
      dependsOn: [migration-plan-review, business-reverse-engineering-review]
      enabled: false
      checks:
        - id: baseline-recorded
          description: 基线和原始构建测试证据绑定源码版本与环境
    - id: version-delta-analysis
      title: 分析目标版本破坏性变更
      skill: version-delta-analysis
      mode: llm
      dependsOn: [baseline-capture]
      enabled: false
      checks:
        - id: delta-catalog-written
          description: 变更目录只映射源码实际使用到的破坏性变更
    - id: transform-characterization
      title: 模块改造前的特征测试
      skill: transform-track
      mode: deterministic
      dependsOn: [baseline-capture, business-reverse-engineering-review]
      enabled: false
      checks:
        - id: characterization-recorded
          description: 修改前已固定遗留行为和等价测试样例
    - id: reimagine-specification
      title: 重构规格与目标架构
      skill: reimagine-track
      mode: llm
      dependsOn: [business-reverse-engineering-review]
      enabled: false
      checks:
        - id: target-spec-approved
          description: 新规格和目标架构经过独立评审和人工审批
    - id: security-hardening
      title: 安全加固与脱敏修复建议
      skill: security-hardening
      mode: llm
      dependsOn: [preflight-review]
      enabled: false
      checks:
        - id: security-findings-reviewed
          description: 安全发现及修复建议经人工审阅且不暴露秘密
    - id: controlled-execution
      title: 隔离环境中的受控执行
      skill: controlled-execution
      mode: deterministic
      dependsOn: [migration-plan-review]
      enabled: false
      checks:
        - id: execution-enabled
          description: 隔离执行器、工具白名单、凭据隔离、审计和回滚已实现并测试
    - id: independent-verification
      title: 独立等价验证与证据包
      skill: independent-verification
      mode: llm
      dependsOn: [controlled-execution]
      enabled: false
      checks:
        - id: verification-complete
          description: 已生成干净重跑、故障注入、新鲜样例和独立复核证据
---
# 遗留系统现代化工作流

本 Skill 是阶段顺序、依赖关系、执行模式和禁用阶段的唯一权威来源。CLI 负责任务状态和产物写入；能力 Skill 负责阶段方法。不得在代码中私自启用禁用阶段。

## 大仓库约束

多仓库、单体大型系统和主机系统必须使用覆盖率优先策略。源码版本必须固定，生成 / 供应商代码必须单独分类，不能把抽样证据描述为完整覆盖。

先按仓库、模块、交易 / 作业族和数据边界形成分片，再自底向上汇总。高风险分片、跨边界数据依赖和关键行为证据和保真处置未审核前，不得批准完整翻新路线图；业务专家不可获得时，以当前稳定生产行为作为默认保真基线。

## 不可妥协的原则

1. 业务与领域需求反向工程对保真 1:1 翻新、业务重写和混合方式一律强制，必须先交付五项业务 artifacts。
2. 对原业务专家不可获得的长期运行系统，当前稳定生产行为默认视为事实业务需求和 Phase A 保真基线。
3. 区分 runtime-observed、source-derived、test-observed、documented、inferred、conflict 和 unknown；不得把静态源码推断伪装成生产运行事实。
4. 默认先做 Phase A 应用翻新，再单独进行 Phase B re-platform；不得无独立 ADR 将两者合并为一个交付阶段。
5. 疑似缺陷和历史行为差异先登记；没有证据和批准不得在保真翻新中顺便修复。
6. 五项 artifacts 必须存在；证据不足时显式标记 unknown / partial / conflict / not assessed。
7. 最终路径选择和最终计划审批必须在业务反向工程与人工审核之后；早期技术评估不能被当作完整现代化决策。
8. 发现和评估期间保持源码只读，不执行目标仓库脚本、安装、构建、测试或部署。
9. 使用确定性工具处理文件清点、AST、依赖关系、哈希、验证和任务状态。
10. 每项结论都要区分事实、推断、假设、未知和人工决策。
11. 先完成一个有界试点，再考虑按依赖波次推广。
12. 独立验证必须与实现分离，包含故障注入、同输入对照、新鲜边界样例和可复现证据。
13. 默认隔离秘密，不把凭据、生产数据或原始提示词写入日志。
14. 源码、证据或审批文件发生变化时，撤销依赖旧证据的下游产物和批准。


1. 业务与领域需求反向工程对保真 1:1 转换、业务重写和混合方式一律强制，必须先交付并审核五项 artifacts：BUSINESS_CONTEXT.md、BUSINESS_LOGIC.md、BUSINESS_TRACEABILITY.json、BUSINESS_SCENARIOS.md、BUSINESS_GAPS.md。
2. 五项 artifacts 必须存在；证据不足时显式标记 unknown / partial / conflict / not assessed，不得省略或用模型猜测补齐。
3. 最终路径选择和最终计划审批必须在业务反向工程与人工审核之后；早期技术评估不能被当作完整现代化决策。
4. 发现和评估期间保持源码只读，不执行目标仓库脚本、安装、构建、测试或部署。
5. 使用确定性工具处理文件清点、AST、依赖关系、哈希、验证和任务状态。
6. 每项结论都要区分事实、推断、假设、未知和人工决策。
7. 人工预检必须确认范围、版本、负责人、环境和禁止操作。
8. 关键业务规则必须有精确证据和独立质疑；当前稳定生产行为默认保留，偏离行为须由有权决策人明确批准。
9. 必须比较同栈升级、模块改造、重新设计、迁移部署和替换等路径。
10. 先完成一个有界试点，再考虑按依赖波次推广。
11. 独立验证必须与实现分离，包含故障注入、同输入对照、新鲜边界样例和可复现证据。
12. 默认隔离秘密，不把凭据、生产数据或原始提示词写入日志。
13. 源码、证据或审批文件发生变化时，撤销依赖旧证据的下游产物和批准。

## 当前可运行流程

当前 CLI 支持工作区初始化、只读清点、AST、实体图、可选语义证据、人工预检、初步评估、初步评估审批、初步计划和计划审批。

业务反向工程及其人工审核已接入 CLI：`business` 生成五项 artifacts 和 SHA-256 manifest，`approve business` 核验五项文件并记录审批；`assess`、`plan`、`transform` 会拒绝缺少有效业务产物或审批的工作区。已有 v2 工作区必须显式执行 `migrate`；迁移会使旧评估和计划审批失效。
