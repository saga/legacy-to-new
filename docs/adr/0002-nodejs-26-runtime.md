# ADR-0002：统一使用 Node.js 26 及以上版本

- 状态：已接受
- 日期：2026-12-19

## 背景

项目原先最低要求为 Node.js 22.13，CI 也运行在 Node.js 22。项目希望升级运行基线，并减少第三方环境加载依赖。

## 决策

- `package.json` 和 `package-lock.json` 的最低版本统一为 `>=26.0.0`。
- 本地版本文件 `.nvmrc` 固定为 26。
- CI 固定使用 Node.js 26。
- `dev` 与 `start` 使用 Node.js 内置的 `--env-file-if-exists=.env` 加载环境变量，不引入额外 dotenv 依赖。

截至决策日期，Node.js 26 已进入 Active LTS；Node.js 27 仍处于 Alpha，不作为 CI 基线。官方状态以 [Node.js Release Schedule](https://github.com/nodejs/Release) 和 [Node.js Releases](https://nodejs.org/en/about/previous-releases) 为准。

## 不采用的方案

- 继续兼容 Node.js 22。
- 使用 Node.js 27 Alpha 作为生产或 CI 基线。
- 为加载 .env 增加第三方运行时依赖。

## 后果

开发、测试和 CI 使用一致的主版本；可以依赖 Node.js 26 内置能力。使用旧版 Node.js 的开发环境需要先升级。
