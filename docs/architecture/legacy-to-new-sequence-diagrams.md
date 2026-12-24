# legacy-to-new 关键执行时序图

- 历史快照：2026-12-21 的 `main` 实现，不代表 2026-12-24 当前持久化边界。
- 当前图模型以 [当前架构图](legacy-to-new-current-architecture.md)、[ADR-0020](../adr/0020-single-persisted-code-evidence-graph.md) 和 `docs/cleanup-baseline-2026-12-24.md` 为准。本文保留当时的时序与缓存过程，不作为当前产物文件列表。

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
  participant CodeGraph as CodeEvidenceGraph Builder
  participant Queue as Semantic Analysis Queue
  participant Coverage as Coverage Ledger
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
      alt 源码输入哈希和 AST/parser 指纹、AST 产物哈希匹配
        Cache-->>Workers: 复用 AST 与已有 shard graph
      else 仅 graph builder / resolution fingerprint 变化
        Cache-->>Workers: 复用 AST
        Workers->>Graph: 使用当前全仓库文件清单重建 EntityGraph
        Workers->>Cache: 更新 entities / graph checkpoint
      else 源码或 AST/parser 指纹变化，或缓存损坏
        Workers->>AST: analyzeRepositoryAst(subSnapshot)
        AST-->>Workers: shard AST + diagnostics
        Workers->>Workers: 重新哈希源码，检测解析期间变化
        Workers->>Graph: buildEntityGraph(subSnapshot, shard AST)
        Workers->>Cache: 写 AST / entities / checkpoint
      end
    end
  end

  CLI->>Merge: 汇集所有 shard AST
  Merge->>Cache: 校验并读取每片 AST / EntityGraph checkpoint
  Cache-->>Merge: 每片 AST 与 entities cache
  Merge->>Graph: mergeEntityGraphs(shardGraphs, snapshot)
  Graph-->>Merge: 内存中的全局 entities / relations
  Merge->>CodeGraph: buildCodeEvidenceGraph(全局 EntityGraph)
  CodeGraph->>Queue: 生成 unresolved / ambiguous / inferred / syntactic 候选
  Merge->>Coverage: 汇总 inventory / AST file status / relation resolution / exclusions / gaps
  Note over Coverage: coverage --files 可按路径审查逐文件状态
  Merge->>Cache: 写 ast.json、code-evidence-graph.json、semantic-queue.json、coverage-ledger.json 与 shard manifest；EntityGraph 仅按 shard 缓存
  Merge-->>CLI: cacheHits / rebuiltShards / graphRefreshes / cross-shard imports / coverage
  CLI->>WS: 更新 task 状态与证据检查项
  CLI-->>User: 分片统计、覆盖率、产物位置
```

**关键实现边界：** AST parser fingerprint、EntityGraph builder fingerprint、repository resolution fingerprint 分开管理：源码或解析器变化才重新解析 AST；只有图规则或全仓库路径清单变化时，可以复用 AST 并刷新分片 EntityGraph。分片流程通过校验各片缓存后执行内存合并；非分片流程直接从完整 snapshot + AST 构建 EntityGraph。根目录只持久化 CodeEvidenceGraph，完整图与索引仍在内存物化。CodeEvidenceGraph 是统一查询视图，不代表所有关系都已被语义解析；跨片汇总仍不能代替完整调用图和数据流图。

## 2. Business Function 增量抽取与合并

```mermaid
sequenceDiagram
  autonumber
  actor User as 操作人员
  participant CLI as business CLI
  participant Gate as Freshness / Approval Gates
  participant Hazard as Legacy Hazard Audit
  participant BRE as Business Reverse Engineering
  participant PreAnalysis as Economy Semantic Pre-analysis
  participant Planner as Indexed Function Planner
  participant Cache as Per-unit Function Checkpoints
  participant Pool as Bounded Batch Pool
  participant Provider as Copilot / Tencent Provider
  participant Retry as Transient Retry Policy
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
  BRE->>PreAnalysis: 读取 semantic queue；仅显式配置 economy profile 时执行
  PreAnalysis->>Provider: 有界 evidence packet + 严格 schema + packet cache
  Provider-->>PreAnalysis: supported / ambiguous / unresolved 候选（均须引用 packet）
  PreAnalysis-->>BRE: pre-analysis artifact / pending queue / upgrade summary
  BRE->>BRE: 计算 discovery / AST / EntityGraph / SemanticGraph / 源码 digest
  BRE->>Planner: planUnits()
  Planner->>Planner: 文件 module-context + AST callable symbols
  Planner->>Planner: 用预建 EntityGraph / SemanticGraph / import path 索引计算依赖指纹
  Planner->>Cache: 读取上次 manifest 和 per-unit result

  loop 每一个 Business Function / module-context 单元
    alt checkpoint 输入指纹和结果 digest 都匹配
      Cache-->>Planner: 复用该单元结构化结果
    else 缺失或失效
      Planner->>Pool: 将待处理单元加入 bounded batch（最多 4 units；估算 72k chars）
    end
  end
  Pool->>Pool: 按 maxParallelAgents 限制并发领取 batch
  loop 每个 batch
    Pool->>Retry: generateStructuredOutputWithRetry()
    Retry->>Provider: 多单元源码 + 各自范围图证据 + Batch JSON Schema
    alt Provider 暂时性错误（429 / 5xx / 网络瞬断）
      Provider-->>Retry: transient error
      Retry->>Retry: 有界指数退避（最多 3 次）
      Retry->>Provider: 重发同一 batch
    else 返回结构化结果
      Provider-->>Retry: results[{unitId, summary, businessItems}]
    end
    Retry-->>Pool: batch result
    Pool->>Pool: 校验 unitId 集合；逐单元敏感值遮蔽、稳定 ID 归一化与来源行范围校验
    alt batch Contract/source validation mismatch
      Pool->>Provider: 对该 batch 内单元回退为独立请求
      Provider-->>Pool: 单元级结果
    end
    loop batch 中每个单元
      Pool->>Cache: 写该单元独立 checkpoint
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

- 每个单元独立 checkpoint；batch 成功后逐单元持久化，进程在写入中途退出时，下一轮只重做缺失单元。
- 每批最多 4 个单元，估算输入最多 72,000 字符；Business Function worker 并发读取 workspace 的 maxParallelAgents。
- 结构化 Provider 请求对瞬时网络/429/部分 5xx 有限重试；认证、超时、取消和 schema 错误不做传输重试。
- 大于 48,000 字符的函数/模块按物理行边界拆成独立稳定片段和精确行范围；有片段时整体状态保持 partial。超长单行仍是 skipped-large。
- 单次最多 10,000 个抽取单元；分段不还原跨片段控制流，也不意味着完整函数语义。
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
  Note over Advisor,WS: 可通过 ADVISOR_WORKER_MODEL_<PROFILE> 配置各角色请求模型；报告分别记录 requestedWorkerModels 和服务响应 actualWorkerModels。实际 provider/model family 仍由 Advisor service 决定。默认 auto；服务缺配置时写 unavailable 并要求人工处置。required 模式会阻断阶段。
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
    Review->>Review: 脱敏，切分单项最多 18,000 chars / 每批最多 50,000 chars
    Review->>Review: 计算批次总数；默认硬上限 300 batches/profile
    par profile domain / architect / critical-reviewer 等
      loop 当前 profile 的每个批次（按序）
        Review->>Service: POST /v1/consult(profile, workerModelForProfile, evidence batch)
        alt HTTP 429 / 425 / 500 / 502 / 503 或瞬时网络错误
          Service-->>Review: transient failure / Retry-After
          Review->>Review: 有界退避并重试（最多 3 次）
          Review->>Service: 重发同一批次
        else 审查完成
          Service-->>Review: status + findings + recommendation + actual model
        end
      end
    end
    Review->>Review: 合并 findings / assumptions / alternatives / unresolved questions
    alt 源批次全部完成且未触及硬上限
      Review->>Review: 每 20 个批次构建一个压缩 digest group
      opt digest group 数量大于 1
        loop 每个 digest group
          Review->>Service: POST /v1/consult(profile, group synthesis)
          Service-->>Review: group-level synthesis
        end
      end
      Review->>Service: POST /v1/consult(profile, final cross-batch synthesis)
      Service-->>Review: overall patterns / conflicts / systemic findings
      Review->>Review: 保留源批次全部 findings；recommendation 取更保守结论
    else 源批次有失败或达到硬上限
      Review->>Review: 不执行完整综合；保留 incomplete coverage 和人工决策门禁
    end
    Review->>Review: 核对 source batch 与 synthesis batch 完成率
    Review->>Store: 保存 source digests、请求模型、实际模型、两类批次覆盖和 decisionRequired
  end

  Human->>CLI: approve advisor <stage> --actor --comment
  CLI->>Review: recordAdvisorReviewDisposition()
  Review->>Store: 核验 review 输入 digest 和报告 digest
  Review->>Store: 追加审批历史 + 当前 approval
```

**Advisor 上下文不是无限的：** 当前客户端按单项 18,000 字符、单批 50,000 字符切分输入；每个 profile 默认最多处理 300 批。超过硬上限会标记 `contextTruncated=true` 并要求人工处置。各 profile 可用 `ADVISOR_WORKER_MODEL_<PROFILE>` 配置不同请求模型，服务端响应的实际模型另行记录；服务端仍需真实执行并返回 model ID 才能证明模型分工。当前会对每个 profile 的批次摘要进行分组综合，并在最后执行一次跨组综合；源批次 findings 原样保留，最终 recommendation 不得降低已有 reject / insufficient_information / revise。当前仍没有按交易族自动建立语义批次，也不等于运行时业务覆盖。
