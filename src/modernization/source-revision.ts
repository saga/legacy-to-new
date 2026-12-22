/** 从人工填写的预检表中提取规范化源码修订版本。 */
export function parseSourceRevision(preflight: string | undefined): string {
  if (!preflight) return "unknown";
  const line = preflight.split(/\r?\n/).find((item) => item.includes("固定源码版本"));
  if (!line) return "unknown";
  const value = line.split(/[：:]/).slice(1).join(":").replace(/^[\s*_\`]+|[\s*_\`]+$/g, "").trim();
  return !value || /UNANSWERED|待确认|未知/i.test(value) ? "unknown" : value;
}
