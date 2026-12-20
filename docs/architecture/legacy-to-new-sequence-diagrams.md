# legacy-to-new 关键执行时序图

- 审查基准：```53ea104a965c84967f3ea24242f2278f96107674```
- 本文描述当前 CLI 的实际流程，不把 disabled workflow 步骤或尚未实现的分布式执行画成现有能力。

## 1. 大型仓库 shard 分析

```mermaid
sequenceDiagram
  autonumber
  actor User as 操作人员
  participant CLI as CLI / Run Lock
  participant WS as Workspace State
  participant Scanner as Repository Scanner
  participant Planner as Shard Planner
  participant Workers as Shard Workers
  participant Cache as Shard Checkpoints
  participant AST as Tree-sitter AST
  participant Graph as EntityGraph Builder
  participant Merge as Global Merge

  User->>CLI: npm run dev -- shard repo
  CLI->>CLI: 获取 workspace run lock
  CLI->>WS: 加载工作流 / 撤销旧业务下游产物
  CLI->>Scanner: scanRepository(maxFiles=100k, depth=24)
  Scanner-->>CLI: discovery.json + exclusions + coverage
  CLI->>Planner: 按 manifest / moduleRoot / 路径哈希分片
  Planner-->>CLI: shard manifest plan

  par 限定并发（默认 4，最大 8）
    loop 每个 shard
      CLI->>Cache: 读取 checkpoint / AST / entities
      alt 输入哈希、解析器指纹、产物哈希都匹配
        Cache-->>Workers: cache hit
      else 缓存不存在或失效
        Workers->>AST: analyzeRepositoryAst(subSnapshot)
        AST-->>Workers: shard AST + diagnostics
        Workers->>Workers: 重新哈希源码，检测解析期间变化
        Workers->>Graph: buildEntityGraph(subSnapshot, shard AST)
        Workers->>Cache: 写 AST / entities / checkpoint
      end
    end
  end

  CLI->>Merge: 汇集所有 shard AST
  Merge->>Graph: 基于完整 discovery + merged AST 重建全局 EntityGraph
  Graph-->>Merge: 全局 entities / relations
  Merge->>Cache: 写 shards/manifest.json、portfolio.json、ast.json、entities.json
  Merge-->>CLI: cache hits / rebuilt shards / cross-shard imports / coverage
  CLI->>WS: 更新 task 状态与证据检查项
  CLI-->>User: 分片统计、覆盖率、产物位置
```

**关键实现边界：** 分片内的 AST 和 EntityGraph 都有 checkpoint，但当前最终合并并非把分片 EntityGraph 直接 union，而是用完整 snapshot + merged AST 再构建一次全局 EntityGraph。跨片依赖汇总目前重点记录 imports，不等于完整跨分片调用图。

## 2. Business Function 增量抽取与合并

```mermaid
sequenceDiagram
  autonumber
  actor User as 操作人员
  participant CLI as business CLI
  participant Gate as Freshness / Approval Gates
  participant Hazard as Legacy Hazard Audit
  participant BRE as Business Reverse Engineering
  participant Planner as Function Unit Planner
  participant Cache as Function Checkpoints
  participant Pool as LLM Unit Pool (3)
  participant Provider as Copilot / Tencent Provider
  participant Synth as Global Business Synthesis
  participant Audit as Risk Registers
  participant Advisor as Advisor Service
  participant WS as Workspace Artifacts

  User->>CLI: npm run dev -- business repo
  CLI->>Gate: 校验 discovery、PREFLIGHT 审批和源码快照
  CLI->>WS: 取得任务租约、撤销旧业务审批和下游产物
  CLI->>Hazard: analyzeLegacyHazards()
  Hazard-->>WS: LEGACY_HAZARDS.json / .md
  CLI->>BRE: createBusinessReverseEngineeringArtifacts()
  BRE->>BRE: 计算 discovery / AST / EntityGraph / SemanticGraph / 源码 digest
  BRE->>Planner: planUnits()
  Planner->>Planner: 文件 module-context + AST callable symbols
  Planner->>Planner: 生成稳定 BF ID、输入指纹与依赖指纹
  Planner->>Cache: 读取上次 manifest 和 unit result

  loop 每一个 Business Function / module-context 单元
    alt checkpoint 的输入指纹和结果 digest 都匹配
      Cache-->>Planner: 复用已有结构化结果
    else 缺失或失效
      Planner->>Pool: 提交单元（最多 3 个并发）
      Pool->>Provider: 单元源码 + 范围内图证据 + JSON Schema
      Provider-->>Pool: summary + businessItems
      Pool->>Pool: Zod 校验、敏感值遮蔽、稳定 ID 归一化、来源范围校验
      Pool->>Cache: 持久化该单元 checkpoint
    end
  end

  Planner-->>BRE: 单元结果、删除/重命名候选、unresolved、统计
  BRE->>Gate: 复核源码和输入图是否仍是同一快照
  BRE->>Synth: 提供有界单元摘要（最多 300）与 Claim 摘要（最多 250）
  Synth->>Provider: 生成业务上下文、逻辑、场景、缺口和源码分类
  Provider-->>Synth: 全局业务描述（不生成函数级 Claim）
  Synth->>Synth: 用函数索引中的 Claim 确定性替换 global businessItems
  Synth->>Synth: 校验 Enhanced Markdown、路径和来源行号
  Synth->>Gate: 再次复核输入快照
  Gate-->>BRE: freshness confirmed
  BRE->>Cache: 写入上一轮 function manifest
  BRE-->>CLI: 五项业务 artifacts + function index + review brief
  CLI->>WS: 写 BUSINESS_FUNCTIONS.json / REVIEW.md / 五项 artifacts
  CLI->>Audit: refreshBehaviorAuditRegisters()
  Audit-->>WS: RISK_REGISTER / UNCERTAINTY_REGISTER
  CLI->>Advisor: domain + architect + critical-reviewer
  Advisor-->>WS: advisor-reviews/business.json
  CLI-->>User: 统计、覆盖状态、需要处置的风险和审批入口
```

**关键实现边界：**

- 每个单元独立 checkpoint；单元失败不会丢弃已经完成的单元结果，重试时可复用。
- 单元输入上限 48,000 字符；超长单元会变成 `skipped-large`，不会自动拆成子函数。
- 单次最多 10,000 个抽取单元；函数抽取并发当前固定为 3，不读取 Agent Routing 的并发配置。
- 全局综合只看摘要和样本，完整 Claim 仍在 `BUSINESS_FUNCTIONS.json`；因此全局描述不是完整函数索引的替代物。
- 函数删除、重命名、AST 未解析和超长单元是审计候选，不能自动解释成 dead code。

## 3. Assessment / Plan Specialist 与 Advisor Multiple-Eyes

```mermaid
sequenceDiagram
  autonumber
  actor User as 操作人员
  participant CLI as assess / plan CLI
  participant Gate as Freshness + Approval Gates
  participant Builder as service.ts Orchestrator
  participant Router as Agent Resolver
  participant Workers as Bounded Specialist Pool
  participant S1 as Role-specific Agent Requests
  participant Synth as Synthesis Agent
  participant Advisor as Advisor Service
  participant WS as Workspace / Approval Records

  User->>CLI: npm run dev -- assess repo
  CLI->>Gate: 检查 discovery、preflight、business approval、business Advisor disposition
  CLI->>Builder: createAssessment()
  Builder->>Builder: 构建 compact AST / graph / semantic / approved business evidence
  Builder->>Router: 按 purpose 解析 profile / provider / model

  par Worker slot 1
    Builder->>Workers: claim next specialist spec
    Workers->>S1: 独立请求（purpose-specific provider / model）
    S1-->>Workers: structured memo
    Workers-->>Builder: memo + model/provider + digest
  and Worker slot 2
    Builder->>Workers: claim next specialist spec
    Workers->>S1: 独立请求（purpose-specific provider / model）
    S1-->>Workers: structured memo
    Workers-->>Builder: memo + model/provider + digest
  and Worker slot 3
    Builder->>Workers: claim next specialist spec
    Workers->>S1: 独立请求（purpose-specific provider / model）
    S1-->>Workers: structured memo
    Workers-->>Builder: memo + model/provider + digest
  end
  Note over Builder,Workers: worker pool 并发上限默认 3（可配置 1..8）；Assessment 有 4 个 specs，任一 slot 完成后会继续领取第 4 个 risk challenger；Plan 有 3 个 specs。
  Builder->>Synth: deterministic evidence + all specialist memos
  Synth-->>CLI: ASSESSMENT.md
  CLI->>WS: 保存评估产物
  CLI->>Advisor: architect + security + critical-reviewer
  par 3 个并发 profile 请求
    Advisor-->>WS: architect result
    Advisor-->>WS: security result
    Advisor-->>WS: critical-reviewer result
  end
  Advisor-->>CLI: completed / partial / unavailable + decisionRequired
  CLI->>WS: 保存 advisor-reviews/assessment.json
  CLI-->>User: 等待人工审核 / 处置

  User->>CLI: approve advisor assessment（必要时）
  CLI->>WS: 记录 self-asserted actor、处置理由、review SHA-256
  User->>CLI: approve assessment
  CLI->>Gate: 核验产物摘要和审批新鲜度

  Note over CLI,Advisor: Plan 阶段类似，但有 3 个 Specialist：sequence、verification、operations；最终由 planning.synthesis 生成 MODERNIZATION_BRIEF.md。
  Note over Advisor,WS: 三个 profile 使用同一个 workerModel 参数，不保证不同模型/供应方。默认 auto；服务缺配置时写 unavailable 并要求人工处置。required 模式会阻断阶段。
```

## 4. Advisor 真实工作方式与边界

```mermaid
sequenceDiagram
  autonumber
  participant CLI as CLI
  participant Review as runAdvisorMultiEyesReview
  participant Config as Advisor Config
  participant Service as Advisor /v1/consult
  participant Store as advisor-reviews/
  participant Human as 人工审批

  CLI->>Review: stage + workerModel + evidence inputs
  Review->>Config: 读取 ADVISOR_REVIEW_MODE / URL / TOKEN / timeout
  alt mode = off
    Review->>Store: status=disabled, decisionRequired=true
  else URL 或 Token 缺失
    Review->>Store: status=unavailable, decisionRequired=true
    opt mode = required
      Review-->>CLI: throw，阻断本阶段
    end
  else Advisor 服务可用
    Review->>Review: 脱敏并按总计 60,000 字符、单文档 20,000 字符裁剪
    par 当前 stage 对应的 profiles
      Review->>Service: POST /v1/consult(profile=当前 stage 的角色 profile)
      Service-->>Review: structured findings / recommendation
    and second profile
      Review->>Service: POST /v1/consult(profile=stage-specific profile)
      Service-->>Review: structured findings / recommendation
    and third profile
      Review->>Service: POST /v1/consult(profile=critical-reviewer)
      Service-->>Review: structured findings / recommendation
    end
    Review->>Review: 汇总分歧、未解决问题、high/critical、置信度和截断状态
    Review->>Store: 保存完整响应、各输入 SHA-256、decisionRequired
  end

  Human->>CLI: approve advisor <stage> --actor --comment
  CLI->>Review: recordAdvisorReviewDisposition()
  Review->>Store: 核验 review 输入 digest 和报告 digest
  Review->>Store: 追加审批历史 + 当前 approval
```

**Advisor 上下文不是无限的：** 当前客户端会先按输入顺序把证据压到 60,000 字符，每个文件最多 20,000 字符。超预算会标记 `contextTruncated=true` 并要求人工处置，但它不会自动对超长索引分批、按风险检索或做多轮深入追问。三个 profile 使用同一个 `workerModel` 参数；视角提示不同，但客户端不能保证它们使用不同模型或不同供应方。
