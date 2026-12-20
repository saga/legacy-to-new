# ADR-0016：大仓库分析的有界规划和审查批次

- 状态：Accepted
- 日期：2026-12-20

## 背景

单元数增长时，Business Function 规划曾在每个单元上重复遍历全局关系图和文件清单；单次输入过长时直接跳过；Advisor 将所有输入按顺序截断到固定总预算。分片并发池在某个 worker 失败时也可能提前返回，而其他 worker 继续写 checkpoint。

这些行为会在大仓库中放大运行时间、降低证据覆盖，并增加 long-running task 的状态竞态。

## 决策

1. EntityGraph 的文件实体 ID 与导入目标、SemanticGraph 的节点 ID 和按证据路径边索引在规划阶段一次性建立，单元只查询局部索引。
2. 导入文件解析使用预建路径后缀索引，不为每个单元扫描整个 inventory。
3. 超长模块或函数按源码物理行边界拆分，片段使用独立 ID 和指纹；单行超限仍明确标记为未覆盖。
4. shard worker pool 失败后停止调度新任务，等待已启动 worker 结束后再抛出首个异常。
5. Business Function 并发数复用 workspace routing 的 maxParallelAgents。
6. Advisor 通过有限批次审查完整输入，汇总各批结果并记录覆盖度和服务实际返回的模型；超出硬上限时 fail closed。
7. Specialist Memo 字段、数组和摘要输出设定上限，防止一个专家输出挤占整个阶段上下文。

## 后果与限制

- 规划阶段从重复全图扫描转为一次性索引加局部证据查询。单个文件本身包含海量关系时，局部查询成本仍会增长。
- 分段抽取不会自动还原跨片段控制流。其覆盖状态保持 partial，不可当作完整函数语义或完整业务基线。
- Advisor 调用数随批次数增长；服务侧仍需配置调用预算、超时、限流和 worker model routing。
- 实现仍采用单机 workspace/checkpoint，不构成多主机分布式队列、租约 fencing 或跨节点 exactly-once 执行保证。
- 百万 LOC 的 wall-time、RSS、成本和业务覆盖率尚未通过容量基准测试，不能据此作百万行端到端能力承诺。
