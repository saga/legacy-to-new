# ADR-0019：SmartFunc 复用统一 Provider 配置并支持受限上下文

- 状态：已接受
- 日期：2026-12-22

## 背景

业务流程中存在大量小型、边界明确的模型任务，例如从一段材料中提取字段、分类、判断、归纳证据或识别截图状态。这类任务只需要一次 Prompt + Context 调用和一个明确的结构化结果，不应为了简单函数引入新的 Agent 生命周期、Provider 配置或持久化会话。

项目已经通过 `AppConfig`、`createAgentProvider()` 和 `generateStructuredOutputWithRetry()` 管理模型调用与结构化输出。重复实现 Provider 会导致普通 Agent 与 SmartFunc 的模型、认证、超时和路由配置逐渐分叉。

## 决策

1. SmartFunc 的输入只包含 Prompt、Context、Zod Schema 及本次调用所需的可选上下文信息；返回值是通过 Zod 校验的对象。
2. SmartFunc 使用调用方传入的现有 `AppConfig` / `AgentSelection`，或通过 `loadConfig()` 读取项目当前配置。Provider、模型和超时必须与当前任务实际配置一致；SmartFunc 不增加独立的 Provider / Model 环境变量或覆盖选项。
3. 文本文件在应用进程内读取并作为上下文文本传入。读取路径必须相对于显式安全根目录，拒绝路径穿越、符号链接、非 UTF-8 文本和超出预算的文件。
4. 图片以二进制附件传递，不把图片路径误当成图片内容。Copilot 使用原生 blob attachment；WorkBuddy 本地代理使用 OpenAI 兼容的 image URL 数据块；CodeBuddy 将图片放入请求专属临时目录，只开放受精确路径检查约束的只读 `ViewImage` 工具。
5. 无图片请求保持全部模型工具关闭。图片请求不得扩大为通用文件读取、Shell、MCP 或 Skill 能力；临时图片在请求结束后清理。
6. 结构化结果继续使用现有的 `generateStructuredOutputWithRetry()`：运行时解析并校验 Zod Schema，格式错误执行一次修复，瞬时 Provider 故障使用既有有限重试策略。

## 后果

- 普通 Agent 与 SmartFunc 使用同一 Provider 实现、认证上下文、模型和超时配置，不会产生第二套模型路由；带 profile 路由的任务可将同一个 `AgentSelection` 交给 SmartFunc。
- 小型模型任务不需要启动业务 Agent 工作流，调用方只管理输入与输出 Contract。
- 图片是否可理解仍取决于当前模型 / Provider 的视觉能力；本 ADR 不引入跨 Provider 的隐式视觉回退。
- 文件和图片上下文具有明确的大小与路径边界。结构化输出校验不能证明模型结论真实，业务事实仍须保留证据并经过原有审核流程。
- CodeBuddy 的 `ViewImage` 行为依赖安装的 SDK / CLI 版本；工具不可用或图片无法读取时应失败或显式返回不完整结果，不得绕过权限限制。

## 备选方案

- **SmartFunc 独立配置 Provider**：拒绝。它会导致业务任务和 SmartFunc 使用不同模型或认证配置。
- **把图片路径直接拼到 Prompt**：拒绝。路径不是图片内容，也无法保证当前模型具备文件读取能力。
- **向 CodeBuddy 开放通用 Read 工具**：拒绝。一次截图输入不构成读取整个仓库或用户文件的授权。
- **用第二个视觉 Provider 做自动回退**：拒绝。它会违反 Provider 一致性，并引入未显式配置的数据出域路径。
