import { evaluateFrontendAdapterFixture } from "../src/evaluation/frontend-fixtures.js";

const startedAt = process.hrtime.bigint();
const rssBefore = process.memoryUsage().rss;
const evaluation = evaluateFrontendAdapterFixture();
const elapsedMs = Number(process.hrtime.bigint() - startedAt) / 1_000_000;
const rssDeltaBytes = process.memoryUsage().rss - rssBefore;

process.stdout.write(JSON.stringify({
  ...evaluation,
  measurement: {
    elapsedMs,
    rssDeltaBytes,
    note: "进程内适配器 fixture 测量，不代表 parser/compiler/indexer 端到端耗时或内存。",
  },
}, null, 2) + "\n");
