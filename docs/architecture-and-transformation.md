# 多语言现代化与代码转换架构

## 现代化阶段边界：先翻新，再 re-platform

本项目默认采用两个独立阶段，而不是在一次交付中同时重写应用、迁移数据平台和改变部署环境：

- **Phase A — 应用翻新**：以当前稳定生产行为作为 de facto requirements 和保真基线，在尽量保持现有平台、数据库、接口和运行边界的前提下，完成代码翻新、必要的语言 / 运行时适配、测试补足和稳定运行验收。
- **Phase B — re-platform**：Phase A 已在现有运行边界内稳定后，再单独规划平台、数据库、存储、消息、网络、部署和调度迁移；重新建立平台迁移的双运行、数据一致性、切换和回滚门禁。

业务知识已经流失时，不要求已离职的原业务负责人重新确认每条规则。当前稳定生产行为默认保留；疑似缺陷先登记，未经明确证据和审批不得在翻新阶段顺便修复。Phase A 与 Phase B 的详细决策见 [ADR-0011](adr/0011-renovate-before-replatform.md)。

## 目标

项目以语言无关的 Modernization Core 和统一 IR 为中心，通过语言前端、平台适配器和目标语言适配器承接不同遗留技术栈。COBOL 是首个接入的源语言，C++ 是当前复杂语句和跨文件类型关系的验证前端；核心 Contract 不以任一源语言的 AST 节点命名。

## 分层边界

- Modernization Core：工作流、任务状态、证据、依赖图、Agent 编排、审批与审计。
- Language Frontend：扩展名、Tree-sitter 语法、源预处理、符号/类型/语句/表达式抽取。
- Platform Adapter：IBM z/OS、Java 企业应用、原生 C/C++ 等运行平台及构建生态线索。
- Shared IR：语言中立的声明、类型引用、类型关系、递归语句、表达式、依赖和源位置。
- Target Adapter：只消费共享 IR，负责目标类型、导入、语法、运行时约束和文件布局。
- Validation：目标编译/语法检查、差分测试、数据兼容和人工审批。生成代码不是行为等价证明。

## 统一 IR 的责任边界

`src/contracts/index.ts` 是正式 Contract 入口，所有跨模块结构由 Zod Schema 校验，并由 Schema 推导 TypeScript 类型。当前 ProgramIR 的公共结构包括：

- 声明：类型名称、类别、模板参数、基类、字段、方法及源码位置。
- 类型：语言中立的 builtin / named / generic / array / pointer / reference / optional 类型引用；字段、参数、返回值及继承关系形成项目级关系边。
- 表达式：标识符、字面量、二元/一元运算、更新、赋值、条件表达式、成员访问、调用、下标和括号表达式。
- 语句：递归代码块、变量、return、if/else、for、while、do-while、try/catch、throw、break 和 continue。每个语句保留源码位置，for 循环独立保存初始化、条件、更新和循环体。
- 依赖：源文件间 include/import 依赖及其目标路径、来源位置。

共享 IR 表达可跨语言消费的语义，不强迫所有语言都支持相同的语法子集。前端必须把源语法映射到明确节点；未知或无法保真的结构必须保留为 unsupported/other 并阻断目标生成，不能静默丢弃。语言特有信息可通过可追溯的类型引用、元数据扩展或独立源语言 IR 保存，不能将 Tree-sitter 节点名写入公共语义字段。

目前 COBOL 转换试点仍使用 `LegacyProgramIR` 表达 PIC / USAGE 等 COBOL 特有数据细节。后续 COBOL 过程语句接入时，应映射到相同的 ProgramStatementIR / ProgramExpressionIR，不应另建一套与 C++ 不兼容的控制流模型。

## 转换阶段

### 第一阶段：语言无关的 IR 和转换引擎

- Contract 定义完整递归语句、表达式、类型引用、类型关系、跨文件依赖和源位置。
- 公共遍历、校验、类型关系解析、unsupported 检查放在共享转换层。
- 目标语言适配器基于 IR 生成语句，不直接读取 Tree-sitter AST 或源语言节点名称。
- 语法树只负责语言前端抽取，不得将 C++ 专有字段扩散到目标适配器。

### 第二阶段：语言前端扩展

C++ 前端是首个覆盖复杂结构的验证实现，负责把 C++ AST 转成统一 IR。当前已经覆盖普通 class / struct、字段、方法、简单类型模板、public 单继承、项目内类型关系、if/else、简单计数 for、while、do-while、赋值和表达式、try/catch、throw/rethrow。COBOL 等其他前端后续应重用同一语义模型，而不是复制 C++ 解析逻辑。

### 第三阶段：目标语言适配器

Java 与 Python 适配器只消费统一 IR。当前支持：
- Java：if/else、C 风格 for、while、do-while、简单变量/赋值、try/catch、throw/rethrow、条件/调用/下标等表达式、单继承和简单泛型。
- Python：if/else、while、do-while 等价展开、可证明等价的简单计数 for、变量/赋值、try/except、raise/re-raise、表达式、继承和 `Generic[T]`。

不同目标的语义边界必须显式处理。例如 Python 没有 C 风格 for，当前只接受初始化变量、单调比较、自增/自减一致的计数循环；其它循环形式拒绝生成。Java 对 C++ 多重继承没有直接等价映射，因此拒绝生成多基类声明。C++ 裸 rethrow 只能在 catch 作用域映射到 Java 当前异常变量，在 Python 映射为裸 `raise`。

## C++ 前端的明确限制

以下结构仍不属于已验证的自动转换范围：

- 构造器/析构器、对象生命周期、虚函数/虚继承、重载语义、static 成员和类成员模板。
- 模板特化、非类型模板参数、模板模板参数、复杂模板约束和模板实例化。
- 私有/受保护继承、多重继承到 Java、命名空间与重名类型、友元、运算符重载。
- 指针、引用、数组、位域、字段初始化、const/volatile 字段、复杂声明符、逗号多声明符。
- switch/case、range-based for、goto、lambda、宏展开、条件编译和预处理器副作用。
- 对未知表达式/语句不做猜测。出现 unsupported 节点、缺失方法定义或目标适配器无法表示的语义时直接阻断。

当前不执行 C++ 预处理；本地 include 必须显式列入本次转换。跨文件类型引用只在输入文件集合中可解析，仍需结合真实构建系统、编译器和完整 include 搜索路径进行验证。Python 无法严格保持 C++ public/protected/private 访问控制；Java/Python 类型映射也不能自动证明 ABI、布局、整数溢出、异常层次、并发、生命周期或业务行为等价。

## 配置和 CLI

转换配置文件为 `.legacy-modernization/transformation.json`：

~~~json
{
  "schemaVersion": 1,
  "defaults": { "cpp": "python" },
  "cpp": {
    "java": {
      "packageName": "com.example.model",
      "typeMappings": { "Money": "java.math.BigDecimal" }
    },
    "python": {
      "moduleName": "models",
      "typeMappings": { "Money": "decimal.Decimal" }
    }
  }
}
~~~

示例：

~~~bash
npm run dev -- transform cpp /path/to/repository include/model.hpp src/model.cpp --target java
npm run dev -- transform cpp /path/to/repository include/model.hpp src/model.cpp --target python
~~~

生成结果写入 `.legacy-modernization/output/java/` 或 `.legacy-modernization/output/python/`，原始源码不会被覆盖。IR、TransformationSpec、CodeChangeSet 和 ValidationReport 按转换类型与源码路径摘要保存到 `.legacy-modernization/transformation/runs/`，避免任务相互覆盖。

## 验证原则

转换验证分开报告 AST 抽取、IR Contract 校验、本地依赖闭包、目标语言编译/语法检查以及业务行为等价。缺少本机 javac 或 Python 时标记 not-run；编译或语法错误会阻断转换。当前测试证明的是选定语法子集的结构映射和输出语法，不代表所有 C++ 工程或任意输入程序已完成可靠迁移。

## 业务语义规格与程序转换 IR 分离

程序转换 IR（`ProgramIR`）描述类型、表达式、控制流和程序依赖；业务逻辑 IR（`BusinessLogicDefinition`）描述系统实际执行的流程、规则、计算、状态、实体和场景。两者解决不同问题，不应把业务事实压缩成 AST 节点，也不应把 Agent 工作流当作业务规格。

业务语义规格以 `BUSINESS_LOGIC.md` 为人类编辑格式，由 `src/business-logic/index.ts` 转成 Zod 校验的语言无关 IR。每条 Claim 独立保存状态和 Evidence ID；同一规则的源码观察、旧文档陈述和 Agent 推断可以并存并显式冲突。人工 Review 只能由宿主在完成身份与权限检查后写入。该解析器不执行规则或公式，不负责证据真实性判断，也不生成目标代码。完整边界见 [业务逻辑规格设计](business-logic-specification.md)。


## Clang 语义前端

当 C++ 工程提供 compile_commands.json 时，可使用 Clang 结合该翻译单元的真实编译参数执行语义解析。该数据库由构建系统生成；CMake 项目可配置 CMAKE_EXPORT_COMPILE_COMMANDS=ON。工具不会执行数据库中的 Shell 命令，而是读取 arguments 或受限解析 command，再以参数数组启动显式的 clang++ 可执行文件；插件加载参数（包括 -fplugin、-fpass-plugin、-Xclang 插件形式以及 -mllvm -load / -load-pass-plugin）和响应文件会被拒绝。该机制只限制命令参数，不替代对 CLANGXX 指向的编译器二进制来源的信任与校验。

~~~bash
npm run dev -- cpp-semantic /path/to/repository src/main.cpp
npm run dev -- cpp-semantic /path/to/repository src/main.cpp --compilation-database build/compile_commands.json
npm run dev -- cpp-semantic /path/to/repository src/main.cpp --command-index 1
~~~

语义快照写入 .legacy-modernization/evidence/ast/cpp-clang-semantic.json，包含编译命令指纹、诊断、类/基类/成员摘要，以及构造器、析构器、虚函数、指针/引用、模板、动态分配、range-based for 和宏展开位置等特征计数。同一翻译单元存在多个编译变体时必须显式选择 --command-index，避免错误宏定义或目标平台参数污染分析结果。 特征计数覆盖整个翻译单元 AST，可能包含被包含头文件和模板实例化内容，不可直接当作主源文件专属计数。

transform cpp 在仓库根目录存在 compile_commands.json 时会自动运行 Clang 语义分析；也可用 --compilation-database 指定其他路径。Clang 解析失败会阻断生成。未提供编译数据库时仍可运行受限 Tree-sitter 试点，但验证报告会将编译器级语义检查标记为 not-run。

当前 Clang 前端是编译器语义证据补充层，并不意味着所有 C++ 语义已经映射到 Java/Python。高级构造、析构、虚派发、指针所有权、复杂模板等只生成特征和阻断线索；目标适配器没有明确语义映射及测试之前，不得宣称已支持。AST JSON 中的宏展开位置只是来源线索，不等于完整预处理历史。完整 ABI、对象生命周期和业务行为仍需独立验证。

## 现代化策略：保真迁移与业务驱动重写

业务与领域需求反向工程是以下所有路径的共同前置条件。无论最终选择保真 1:1 转换、业务驱动重写还是混合方式，都必须先生成并审核 `BUSINESS_CONTEXT.md`、`BUSINESS_LOGIC.md`、`BUSINESS_TRACEABILITY.json`、`BUSINESS_SCENARIOS.md` 和 `BUSINESS_GAPS.md`。路径选择决定如何改变或保留系统，不决定是否需要理解系统。详细产物和门禁见 [ADR-0010](adr/0010-mandatory-business-reverse-engineering.md)。

项目不以全系统 1:1 语法转换为默认目标，也不允许只凭业务规格从零重写而丢失真实程序语义。采用按模块或业务边界选择的双轨策略：

- **保真迁移轨道**：适用于短期兼容、底层算法、协议、数值计算、文件格式及外部接口。以编译器语义和 ProgramIR 为基准，尽量保持数据表示、执行顺序、异常、副作用和边界行为；有 ABI 兼容要求时保留原生边界。
- **业务驱动重写轨道**：适用于业务流程、规则计算、数据访问、批处理和服务边界。以经过人工审阅的 BUSINESS_LOGIC.md / BusinessLogicDefinition 为业务意图依据，重新设计目标架构和实现；必须通过新旧场景差分、数据副作用和业务规则验证。
- **混合轨道**：同一系统可以把稳定算法和协议层保真迁移，把业务服务和流程编排重写，并通过兼容门面、API、事件或数据契约连接两边。

ProgramIR 记录旧程序实际执行的结构和语义；BusinessLogicDefinition 记录业务规则、流程、实体、状态及其 Claim/Evidence。两者必须通过稳定 ID、源码位置、调用/数据关系和测试用例建立可追溯映射，不能相互替代。两者存在差异时，将其作为待审阅的业务发现（例如旧代码存在文档未记录的副作用），不得让模型自行决定哪一方正确。

业务重写的代码生成门禁必须要求相关 Claim 已由有权限的业务负责人确认，并为关键规则、异常路径和副作用建立验收场景。inferred、candidate、存在冲突或缺少 Evidence 的 Claim 只能形成问题清单，不能作为已确认规格生成生产代码。即使所有 Claim 已审核，也仍需独立验证非功能要求、安全、性能、数据迁移和回滚。

迁移计划应逐模块记录所选轨道、选择理由、保真边界、允许改变的内容、兼容策略、关联 Claim ID、源代码范围和验收测试。对于无法证明保真的结构，保真轨道阻断生成；对于业务重写，缺少已确认业务规格或差分场景时阻断进入生产发布门禁。
