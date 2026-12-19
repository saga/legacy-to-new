# COBOL Tree-sitter 语法

本目录维护项目自己的 COBOL Tree-sitter grammar。Spantree Enterprise COBOL 用于语法结构和测试场景参考，不作为运行时依赖，也不复制其实现文件。

## 目标

- 运行时继续使用项目现有的 `web-tree-sitter` 和 WASM。
- 优先覆盖 IBM Enterprise COBOL 常见固定格式源码。
- 语法树保留 Division、Section、Paragraph、数据项、语句、COPY 和嵌入式 SQL/CICS 块。
- 所有节点保留 Tree-sitter 原始源码范围；COPY 展开、名称绑定和跨文件关系由 TypeScript 分析层负责。

## 当前 PoC 范围

已建立语法规则与源码预处理器初版，覆盖：

- 固定格式记录前七列预处理、注释指示行跳过。
- 四大 Division、Section、Paragraph。
- 常见数据级别、PIC、USAGE、VALUE、REDEFINES、OCCURS。
- MOVE、IF、EVALUATE、PERFORM、CALL、GO TO 和常见文件 / 字符串语句。
- COPY、REPLACING、REPLACE。
- EXEC SQL、EXEC CICS、EXEC DLI 的不透明语句块。

当前不宣称完整支持 COBOL 85、自由格式编译指令、所有编译器扩展、完整表达式优先级或 COPY 展开语义。语法规则会通过真实项目样本逐步收敛。

## 生成 WASM

在安装了 Tree-sitter CLI 的开发环境中，从仓库根目录执行：

```bash
cd src/parsers/cobol
tree-sitter generate
tree-sitter test
tree-sitter build --wasm
```

生成的 `tree-sitter-cobol.wasm` 应由项目现有的 `web-tree-sitter@0.27.3` 加载。CLI 仅是开发期生成工具，不是 Node.js 运行时依赖；不增加 npm scripts 或生产依赖。

## 固定格式说明

TypeScript 预处理器将固定格式前六列序列区和第七列指示符替换为空格，注释指示符 `*` 和 `/` 会将整行替换为空格；续行指示符 `-` 只移除记录前缀。预处理不改变行数和列位置，便于保留 Tree-sitter 源码位置。

该识别是 PoC 启发式，不代替编译器的源格式选项。自由格式文件应通过后续显式源格式配置处理，不应仅凭文件扩展名推断。

## 质量门槛

- 生成器必须能生成 parser.c 和 WASM。
- WASM 必须由当前项目版本的 `web-tree-sitter` 加载。
- 固定格式样本的行列位置必须与原始文件一致。
- 对 COPY、CALL、PERFORM、EXEC SQL、EXEC CICS 的语法树结构进行断言。
- 对不支持语法保留 ERROR / MISSING 诊断，不静默伪装成完整解析。
