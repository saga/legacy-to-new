export const COBOL_DYNAMIC_CALL_RESOLVER_ID = "cobol-dynamic-call";
export const COBOL_DYNAMIC_CALL_RESOLVER_VERSION = "1.0.0";

export interface CobolDynamicCallResolution {
  resolverId: typeof COBOL_DYNAMIC_CALL_RESOLVER_ID;
  resolverVersion: typeof COBOL_DYNAMIC_CALL_RESOLVER_VERSION;
  line: number;
  variable: string;
  status: "resolved" | "ambiguous" | "unresolved";
  confidence: "medium" | "low";
  targets: string[];
  detail: string;
}

function stripCobolSourceLine(raw: string): string | undefined {
  if (raw.length >= 7 && /^[ 0-9]{6}$/.test(raw.slice(0, 6))) {
    const indicator = raw[6];
    if (indicator === "*" || indicator === "/" || indicator === "D" || indicator === "d") return undefined;
    return raw.slice(7);
  }
  if (/^\s*(\*>|\/\*|\*)/.test(raw)) return undefined;
  return raw;
}

/**
 * 只解析同一源码文件、CALL 之前可见的 MOVE 字面量与简单标识符传播。
 * 直线赋值按顺序覆盖；条件分支合并可能值，未知来源和复杂表达式保留为未解析。
 */
export function analyzeCobolDynamicCalls(
  content: string,
  declaredIdentifiers?: ReadonlySet<string>,
): CobolDynamicCallResolution[] {
  const valuesByIdentifier = new Map<string, Set<string>>();
  const results: CobolDynamicCallResolution[] = [];
  const lines = content.split(/\r?\n/);
  let inProcedureDivision = false;
  let inExecBlock = false;
  let conditionalDepth = 0;

  for (const [index, raw] of lines.entries()) {
    const statement = stripCobolSourceLine(raw);
    if (!statement) continue;
    const line = index + 1;
    if (/^\s*PROCEDURE\s+DIVISION\b/i.test(statement)) {
      inProcedureDivision = true;
      continue;
    }
    if (!inProcedureDivision) continue;

    if (/^\s*END-(?:IF|EVALUATE)\b/i.test(statement)) {
      conditionalDepth = Math.max(0, conditionalDepth - 1);
    }
    if (/^\s*(?:IF|EVALUATE)\b/i.test(statement)) conditionalDepth += 1;

    if (/\bEXEC\s+(?:SQL|CICS|DLI)\b/i.test(statement)) inExecBlock = true;
    const insideExecBlock = inExecBlock;
    if (/\bEND-EXEC\b/i.test(statement)) inExecBlock = false;
    if (insideExecBlock) continue;

    const move = /^\s*MOVE\s+(.+?)\s+TO\s+(.+?)\s*\.?\s*$/i.exec(statement);
    if (move?.[1] && move[2]) {
      const source = move[1].trim();
      const literal = /^(['"])([A-Z0-9#$@-]+)\1$/i.exec(source)?.[2]?.toUpperCase();
      const sourceIdentifier = /^([A-Z][A-Z0-9-]*)$/i.exec(source)?.[1]?.toUpperCase();
      const inherited = sourceIdentifier
        ? new Set(valuesByIdentifier.get(sourceIdentifier) ?? ["?"])
        : undefined;
      const incoming = literal ? new Set([literal]) : inherited ?? new Set(["?"]);
      const targets = move[2].replace(/\.$/, "").trim().split(/\s+/)
        .map((name) => name.toUpperCase())
        .filter((name) => /^[A-Z][A-Z0-9-]*$/.test(name));
      for (const target of targets) {
        if (conditionalDepth > 0) {
          const merged = new Set(valuesByIdentifier.get(target) ?? []);
          for (const value of incoming) merged.add(value);
          valuesByIdentifier.set(target, merged);
        } else {
          // 直线语句具有顺序语义：后续 MOVE 覆盖此前值，而不是制造伪歧义。
          valuesByIdentifier.set(target, new Set(incoming));
        }
      }
      continue;
    }

    const call = /\bCALL\s+([A-Z][A-Z0-9-]*)\b/i.exec(statement);
    if (!call?.[1] || /^(['"])/.test(call[1])) continue;
    const variable = call[1].toUpperCase();
    const values = [...(valuesByIdentifier.get(variable) ?? [])].sort();
    const undeclared = declaredIdentifiers ? !declaredIdentifiers.has(variable) : false;
    if (undeclared || values.length === 0 || values.includes("?")) {
      results.push({
        resolverId: COBOL_DYNAMIC_CALL_RESOLVER_ID,
        resolverVersion: COBOL_DYNAMIC_CALL_RESOLVER_VERSION,
        line, variable, status: "unresolved", confidence: "low", targets: [],
        detail: undeclared
          ? "CALL 标识符未能绑定到当前程序的数据声明。"
          : "CALL 标识符没有可证明的同文件字面量 MOVE 赋值；需要数据流或运行时证据。",
      });
      continue;
    }
    if (values.length !== 1) {
      results.push({
        resolverId: COBOL_DYNAMIC_CALL_RESOLVER_ID,
        resolverVersion: COBOL_DYNAMIC_CALL_RESOLVER_VERSION,
        line, variable, status: "ambiguous", confidence: "low", targets: values,
        detail: "CALL 标识符在当前文件中存在多个可能的字面量赋值，未选择目标。",
      });
      continue;
    }
    results.push({
      resolverId: COBOL_DYNAMIC_CALL_RESOLVER_ID,
      resolverVersion: COBOL_DYNAMIC_CALL_RESOLVER_VERSION,
      line, variable, status: "resolved", confidence: "medium", targets: values,
      detail: "CALL 标识符唯一绑定到此前同文件 MOVE 字面量；仍未证明复杂分支、存储重定义或运行时实际执行。",
    });
  }

  return results.sort((left, right) => left.line - right.line || left.variable.localeCompare(right.variable));
}
