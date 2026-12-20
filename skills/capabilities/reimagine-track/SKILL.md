---
name: reimagine-track
description: 从已完成并审核的业务反向工程 artifacts 和独立评审的目标架构重新设计遗留系统。
metadata:
  kind: capability
---

# 业务驱动重写路径

本路径默认属于 Phase B 或独立业务改进项目，不与 Phase A 的应用翻新和保真转换无条件合并。对于原业务专家已不可获得的系统，Phase A 必须先以当前稳定生产行为建立保真基线并恢复可运行状态；Phase A 稳定验收前，不应直接把重写当成第一阶段默认方案。


业务反向工程同样是本路径的前置条件。必须完整读取 BUSINESS_CONTEXT.md、BUSINESS_LOGIC.md、BUSINESS_TRACEABILITY.json、BUSINESS_SCENARIOS.md 和 BUSINESS_GAPS.md；不得只依据一份规则清单或模型总结开始设计。

1. 从已批准意图、预检、评估和五项业务 artifacts 形成目标系统规格，保留业务能力、参与者、流程、规则、数据语义、外部契约和可观察副作用。
2. 与业务负责人解决冲突，明确未知行为；不得把合理猜测写成需求。未确认 Claim 必须继续保留其状态。
3. 用 BUSINESS_TRACEABILITY.json 确认现有业务行为、数据对象、调用边界、接口和作业的实现来源；区分应该保留的行为和明确获批允许改变的行为。
4. 将 BUSINESS_SCENARIOS.md 中的正常、边界、拒绝、异常和恢复场景转换为目标系统验收场景；标明原系统缺少证据的部分。
5. 草拟目标架构，描述服务边界、契约、数据归属、可观测性、安全、部署、故障模式和并存迁移策略。
6. 由独立架构评审检查一致性、运维、安全、成本、耦合、可逆性和隐含需求。
7. 在人工批准规格和架构前停止，不得开始脚手架或并行实现。
8. 获批后才可生成有界服务与契约，并建立跨团队知识交接。
9. 每项需求 / 规则都必须追踪到服务、契约、测试和验证证据；BUSINESS_GAPS.md 中的关键未决问题必须有明确处置。

输出 AI_NATIVE_SPEC.md、REIMAGINED_ARCHITECTURE.md、架构质疑和决策记录。脚手架不代表行为等价。
