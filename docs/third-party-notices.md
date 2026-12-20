# 第三方组件许可说明

## tree-sitter-cpp

- 版本：0.23.4
- 来源：https://github.com/tree-sitter/tree-sitter-cpp
- 许可：MIT
- 版权：Copyright (c) 2014 Max Brunsfeld 及项目贡献者

## tree-sitter-c

- 版本：0.24.x（由 tree-sitter-cpp 0.23.4 的依赖范围解析）
- 来源：https://github.com/tree-sitter/tree-sitter-c
- 许可：MIT
- 版权：Copyright (c) 2014 Max Brunsfeld 及项目贡献者

两项 grammar 均在构建时从 npm 固定版本安装，C++ WASM 使用项目锁定的 Tree-sitter CLI 重新构建。对应 MIT 许可文本随上游 npm 包提供。
