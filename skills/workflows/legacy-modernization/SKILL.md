---
name: legacy-modernization
description: 以证据优先方式管理遗留系统现代化，先做确定性分析，再经过人工预检、评估和计划审批。
metadata:
  kind: workflow
  version: 2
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
    - id: assessment
      title: 生成证据驱动的现代化评估
      skill: modernization-assessment
      mode: llm
      dependsOn: [preflight-review]
      checks:
        - id: assessment-written
          description: 评估区分事实、假设、未知、风险、路径和有界试点
    - id: assessment-review
      title: 人工审阅评估与现代化路径
      skill: human-review
      mode: human
      dependsOn: [assessment]
      checks:
        - id: assessment-approved
          description: 人工批准评估范围、建议路径和关键假设
    - id: migration-planning
      title: 生成有界现代化计划
      skill: migration-planning
      mode: llm
      dependsOn: [assessment-review]
      checks:
        - id: plan-written
          description: 计划定义工作包、门禁、验收证据、回滚和负责人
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
    - id: business-rule-extraction
      title: 分片业务规则抽取与独立质疑
      skill: business-rules-extraction
      mode: llm
      dependsOn: [system-mapping]
      enabled: false
      checks:
        - id: business-rules-written
          description: 业务规则包含 Given/When/Then、来源和二次复核结果
    - id: business-rule-review
      title: 人工确认业务规则
      skill: human-review
      mode: human
      dependsOn: [business-rule-extraction]
      enabled: false
      checks:
        - id: business-rules-approved
          description: 业务负责人确认、拒绝、合并或保留未决规则
    - id: baseline-capture
      title: 采集可复现的遗留系统基线
      skill: modernization-baseline
      mode: deterministic
      dependsOn: [migration-plan-review]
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
      dependsOn: [baseline-capture]
      enabled: false
      checks:
        - id: characterization-recorded
          description: 修改前已固定遗留行为和等价测试样例
    - id: reimagine-specification
      title: 重构规格与目标架构
      skill: reimagine-track
      mode: llm
      dependsOn: [business-rule-review]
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

先按仓库、模块、交易 / 作业族和数据边界形成分片，再自底向上汇总。高风险分片、跨边界数据依赖和关键业务规则未确认前，不得批准完整迁移路线图。

## 不可妥协的原则

1. 发现和评估期间保持源码只读，不执行目标仓库脚本、安装、构建、测试或部署。
2. 使用确定性工具处理文件清点、AST、依赖关系、哈希、验证和任务状态。
3. 每项结论都要区分事实、推断、假设、未知和人工决策。
4. 模型评估前必须由人工完成 PREFLIGHT.md 并批准分析边界。
5. 业务规则必须有精确源码行号、独立质疑和业务负责人确认。
6. 必须比较同栈升级、模块改造、重新设计、迁移部署和替换等路径。
7. 先完成一个有界试点，再考虑按依赖波次推广。
8. 独立验证必须与实现分离，包含故障注入、同输入对照、新鲜边界样例和可复现证据。
9. 默认隔离秘密，不把凭据、生产数据或原始提示词写入日志。
10. 源码、证据或审批文件发生变化时，撤销依赖旧证据的下游产物和批准。

## 当前可运行流程

当前 CLI 支持工作区初始化、只读清点、AST、实体图、可选语义证据、人工预检、评估、评估审批、计划和计划审批。

拓扑映射、业务规则、基线执行、版本差异、代码转换、安全加固、受控执行和独立验证目前均为禁用阶段。Skill 文档存在不代表对应执行器已实现。
