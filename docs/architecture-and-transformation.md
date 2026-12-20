# 多语言现代化与代码转换架构

## 目标

项目采用语言无关的 Modernization Core，并通过语言适配器、平台适配器和语言无关 IR 承接不同遗留技术栈。COBOL 是首个接入的源语言，不是核心架构的唯一目标。

## 分层边界

- Modernization Core：工作流、任务状态、证据、依赖图、Agent 编排、审批与审计。
- Language Adapter：扩展名、Tree-sitter 语法、预处理、符号与语义抽取。
- Platform Adapter：IBM z/OS、Java 企业应用、原生 C/C++ 等运行平台及构建生态线索。
- 共享 IR Contract：数据项、程序结构和源位置使用统一容器；当前 COBOL→Java 试点仍保留 PIC / usage 等源语言表示，尚不是完整的跨语言业务语义 IR。
- Target Adapter / Transformation：把经过审阅的 IR 映射到目标语言，并生成隔离的 CodeChangeSet。
- Validation：编译、测试、差分、数据兼容和人工审批。生成代码不是行为等价证明。

## Contract 与 LLM

src/contracts/index.ts 是正式数据 Contract 的入口。跨模块 JSON、持久化工作区、Agent 请求和 LLM 输出应优先定义 Zod Schema，并由 Schema 推导 TypeScript 类型。模型输出通过 JSON Schema 提示、Zod 解析和一次修复重试；无法通过校验时必须失败，不得把不合格文本写成正式产物。

## 当前语言与平台适配

src/languages/registry.ts 注册源码语言和 Tree-sitter grammar；COBOL 固定格式预处理由 COBOL Adapter 提供。src/platforms/registry.ts 单独识别平台候选，避免把 CICS / IMS / DB2 等运行平台概念塞进 COBOL 语法层。

平台识别结果仅是候选信号，不代表已经连接目标编译器或运行时。现有语义分析仍保留 COBOL / JCL 专用规则，后续应逐步迁移到平台适配包，不应继续向核心发现管线增加语言分支。

## 转换与安全

TransformationSpec 描述源语言、目标语言和转换策略；LegacyProgramIR 是中间表示；CodeChangeSet 是待审阅的文件变更集合；ValidationReport 记录验证状态与限制。

第一条转换试点为 COBOL 平面 01 级记录到 Java 17+ record。只接受明确支持的 PIC / usage 子集，遇到嵌套组、OCCURS、REDEFINES 等未建模语义即拒绝转换。结果只写入目标仓库 .legacy-modernization/output/java/，不修改原始源码，也不自动执行构建、测试或部署。

这不是完整 COBOL→Java 转换器。业务过程、CICS 事务、IMS、JCL 批处理、COPY 展开、DB2 / VSAM 运行语义和行为等价验证仍需后续实现。
