# 多语言现代化与代码转换架构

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
