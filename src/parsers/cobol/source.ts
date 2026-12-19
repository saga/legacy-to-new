/**
 * 将固定格式 COBOL 的序列区与注释记录转换为空格，不改变行数和列位置。
 * 自由格式行不符合固定格式前缀时保持原样。
 */
export function prepareCobolSource(source: string): string {
  return source
    .replace(/^([ 0-9]{6}[*/])([^\r\n]*)/gm, (line) => " ".repeat(line.length))
    .replace(/^[ 0-9]{6}[ \-Dd]/gm, "       ");
}
