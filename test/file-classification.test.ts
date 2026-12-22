import assert from "node:assert/strict";
import test from "node:test";
import { classifyRepositoryFile } from "../src/discovery/file-classification.js";

test("Repository Census 区分源码、测试、Fixture、生成代码和遗留资产", () => {
  assert.equal(classifyRepositoryFile("src/app.ts", ".ts", "TypeScript").fileRole, "source");
  assert.equal(classifyRepositoryFile("test/app.test.ts", ".ts", "TypeScript").fileRole, "test");
  assert.equal(classifyRepositoryFile("src/services/app.test.ts", ".ts", "TypeScript").fileRole, "test");
  assert.equal(classifyRepositoryFile("src/components/FooTest.java", ".java", "Java").fileRole, "test");
  assert.equal(classifyRepositoryFile("test/fixtures/payment.json", ".json", "JSON").fileRole, "fixture");
  assert.equal(classifyRepositoryFile("generated/client.g.ts", ".ts", "TypeScript").fileRole, "generated");
  assert.equal(classifyRepositoryFile("config/app.yaml", ".yaml", "YAML").fileRole, "configuration");
  assert.equal(classifyRepositoryFile("static/theme.css", ".css", "CSS").fileRole, "resource");
  assert.equal(classifyRepositoryFile("copybooks/ACCOUNT.cpy", ".cpy", "COBOL Copybook").fileRole, "legacy-artifact");
});

test("Fixture 和生成代码仅提供排除建议，不改变扫描包含策略", () => {
  const fixture = classifyRepositoryFile("testdata/input.json", ".json", "JSON");
  const generated = classifyRepositoryFile("generated/client.ts", ".ts", "TypeScript");
  assert.equal(fixture.recommendedExclude, true);
  assert.equal(generated.recommendedExclude, true);
  assert.equal(classifyRepositoryFile("test/app.test.ts", ".ts", "TypeScript").recommendedExclude, false);
  assert.equal(classifyRepositoryFile("src/unknown.xyz", ".xyz", "Other").fileRole, "unknown");
});
