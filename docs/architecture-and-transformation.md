# 多语言现代化与代码转换架构

## 目标

项目采用语言无关的 Modernization Core，并通过语言适配器、平台适配器和语言无关 IR 承接不同遗留技术栈。COBOL 是首个接入的源语言，不是核心架构的唯一目标。

## 分层边界

- Modernization Core：工作流、任务状态、证据、依赖图、Agent 编排、审批与审计。
- Language Adapter：扩展名、Tree-sitter 语法、预处理、符号与语义抽取。
- Platform Adapter：IBM z/OS、Java 企业应用、原生 C/C++ 等运行平台及构建生态线索。
- 共享 IR Contract：数据项、程序结构和源位置使用统一容器；COBOL 和 C++ 转换都会输出 ProgramIR；COBOL 另保留 LegacyProgramIR，供 PIC / USAGE 等源语言细节追溯。当前 ProgramIR 已覆盖声明、字段、方法签名、参数、调用关系、控制流节点、表达式树、include 依赖和源码位置；暂不等同于完整可执行的跨语言业务行为 IR。
- Target Adapter / Transformation：把经过审阅的 IR 映射到目标语言，并生成隔离的 CodeChangeSet。
- Validation：编译、测试、差分、数据兼容和人工审批。生成代码不是行为等价证明。

## Contract 与 LLM

src/contracts/index.ts 是正式数据 Contract 的入口。跨模块 JSON、持久化工作区、Agent 请求和 LLM 输出应优先定义 Zod Schema，并由 Schema 推导 TypeScript 类型。模型输出通过 JSON Schema 提示、Zod 解析和一次修复重试；无法通过校验时必须失败，不得把不合格文本写成正式产物。

## 当前语言与平台适配

src/languages/registry.ts 注册源码语言和 Tree-sitter grammar；COBOL 固定格式预处理由 COBOL Adapter 提供。src/platforms/registry.ts 单独识别平台候选，避免把 CICS / IMS / DB2 等运行平台概念塞进 COBOL 语法层。

平台识别结果仅是候选信号，不代表已经连接目标编译器或运行时。现有语义分析仍保留 COBOL / JCL 专用规则，后续应逐步迁移到平台适配包，不应继续向核心发现管线增加语言分支。

## 转换与安全

TransformationSpec 描述源语言、目标语言和转换策略；ProgramIR 是语言中立的声明/字段表示；LegacyProgramIR 仅承载 COBOL 源语言特有细节；CodeChangeSet 是待审阅的文件变更集合；ValidationReport 记录目标语言编译/语法检查、行为等价检查和限制。转换会在临时目录中尝试 javac 或 Python AST 检查，不执行源仓库构建，也不将语法通过等同于行为等价。

第一条转换试点为 COBOL 平面 01 级记录到 Java 17+ record。只接受明确支持的 PIC / usage 子集，遇到嵌套组、OCCURS、REDEFINES 等未建模语义即拒绝转换。结果只写入目标仓库 .legacy-modernization/output/java/，不修改原始源码，也不自动执行构建、测试或部署。

这不是完整 COBOL→Java 转换器。业务过程、CICS 事务、IMS、JCL 批处理、COPY 展开、DB2 / VSAM 运行语义和行为等价验证仍需后续实现。


## C++ 数据类转换试点

当前使用 Tree-sitter C++ AST 提取一个或多个显式输入文件中的 class / struct、字段、方法签名、参数、调用关系、控制流节点和简单表达式。Java/Python Target Adapter 负责生成目标代码。支持空 void 方法和单 return 表达式的方法；其它控制流会记录到 IR，但在目标生成前明确阻断，不会静默丢弃。构造器/析构器、继承、模板、命名空间、宏、指针、引用、数组、位域和字段初始化暂不支持。

转换目标可通过 CLI 覆盖，也可由工作区配置。配置文件路径为 .legacy-modernization/transformation.json：

~~~json
{
  "schemaVersion": 1,
  "defaults": {
    "cpp": "python"
  },
  "cpp": {
    "java": {
      "packageName": "com.example.model",
      "typeMappings": {
        "Money": "java.math.BigDecimal"
      }
    },
    "python": {
      "moduleName": "models",
      "typeMappings": {
        "Money": "decimal.Decimal"
      }
    }
  }
}
~~~

配置默认目标，也可在单次执行时指定：

~~~bash
npm run dev -- transform cpp /path/to/repository include/model.hpp src/model.cpp
npm run dev -- transform cpp /path/to/repository src/model.hpp --target java
npm run dev -- transform cpp /path/to/repository src/model.hpp --target python
~~~

支持的内置字段类型包括布尔、整数、浮点、std::string、std::vector<T> 和 std::optional<T>。项目自定义类型必须通过目标专属 typeMappings 映射；Java 全限定类型会生成 import，Python 全限定类型会生成模块导入。生成结果位于 .legacy-modernization/output/java/ 或 .legacy-modernization/output/python/，原始源码不会被覆盖。转换命令可以接收多个源文件；本地 include 必须显式列入本次转换，避免缺失类型定义。每次转换的 IR、规格、变更集和验证报告按转换类型与源码路径摘要分别保存在 .legacy-modernization/transformation/runs/ 下，避免多个转换任务互相覆盖。

C++ 转换与仓库 AST 发现共用 tree-sitter-cpp WASM 和 ParserBundle。语法解析、符号抽取和转换 IR 来自同一棵语法树；不会用分号切分或正则替代语法解析。验证报告会区分 AST 解析、目标代码编译/语法检查和未证明的行为等价。


Python 生成代码以 Python 3.10+ 为目标。转换会在临时目录调用 Python AST 解析或 javac 编译；缺少本机工具链时会标记 not-run，编译或语法错误会将转换任务标记为 blocked。行为等价仍需独立的源/目标测试与数据差分。


## C++ 语法解析依赖

C++ AST 使用上游 tree-sitter-cpp 0.23.4 语法，通过与项目相同版本的 Tree-sitter CLI 0.27.3 从源码构建 WASM，避免加载不同 ABI 的预编译运行时。构建脚本会在 .tmp/tree-sitter-cpp 安装语法源码（禁用依赖安装脚本），生成的 WASM 和查询文件用于 C++ AST 发现、语法诊断和符号提取。上游 C++ grammar 依赖 tree-sitter-c 0.24.x。

转换器仍只接受一个 class/struct 的受限数据成员声明；语法解析覆盖扩大不等于方法、模板、继承、宏、预处理或 ABI 转换已经完成。


## AST 到目标适配器

- src/transformation/cpp.ts 只负责 C++ AST 到共享 ProgramIR 的映射、源依赖闭包检查和 TransformationSpec。
- src/transformation/targets/registry.ts 根据配置选择 Java 或 Python 适配器；目标语法和项目布局不再混在 C++ 解析器中。
- ProgramIR 保存字段类型、方法参数/返回类型、访问级别、调用名称、控制流节点、简单表达式树和源代码区间。
- 当前方法代码生成只接受空 void 方法或单条 return 表达式。其它方法虽然会被 AST 识别，但转换被明确阻断，等待补齐 if/循环/异常/赋值等语句映射。
- 多文件转换要求把本地 include 文件显式列在命令中，转换器会建立依赖记录并拒绝缺少的本地 include。它不自动运行 C++ 预处理器，也不假设未传入的头文件内容已知。
