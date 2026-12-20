/**
 * Agent 调用的有限重试策略。
 * 只对白名单中的网络瞬断和明确可恢复的服务端状态重试；
 * 超时、取消、认证、输入校验和结构化输出错误一律不重试。
 */
export function isRetryableAgentError(error: unknown): boolean {
  const visited = new Set<unknown>();
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current !== undefined && current !== null && !visited.has(current); depth += 1) {
    if (typeof current !== "object") break;
    visited.add(current);
    const candidate = current as {
      name?: unknown; message?: unknown; code?: unknown; status?: unknown;
      statusCode?: unknown; cause?: unknown; response?: { status?: unknown };
    };
    const name = typeof candidate.name === "string" ? candidate.name : "";
    const message = typeof candidate.message === "string" ? candidate.message : "";
    if (/abort|cancel|timeout|timed out/i.test(name + " " + message)) return false;

    const status = [candidate.status, candidate.statusCode, candidate.response?.status]
      .find((value) => typeof value === "number");
    if (typeof status === "number") return [425, 429, 500, 502, 503].includes(status);

    const code = typeof candidate.code === "string" ? candidate.code.toUpperCase() : "";
    if (code) {
      if (["ECONNRESET", "ECONNREFUSED", "EAI_AGAIN", "EHOSTUNREACH", "ENETUNREACH", "EPIPE"].includes(code)) {
        return true;
      }
      if (/^(?:ERR_|E[A-Z0-9_]+)$/.test(code)) return false;
    }
    if (/\b(?:HTTP\s*)?(?:425|429|500|502|503)\b|rate.?limit|too many requests|service unavailable|bad gateway|server overloaded/i.test(message)) {
      return true;
    }
    current = candidate.cause;
  }
  return false;
}
