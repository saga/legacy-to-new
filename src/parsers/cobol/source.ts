/**
 * 将固定格式 COBOL 的序列区、指示区和识别区转换为空格，并保留行数与列位置。
 * 自由格式行保持原样；续行文本保留，供语法层与后续源格式规则识别。
 */
export function prepareCobolSource(source: string): string {
  return source.replace(/^([ 0-9]{6})([ */Dd-]?)(.*)$/gm,
    (line: string, sequence: string, indicator: string, body: string) => {
      if (!/^[ 0-9]{6}$/.test(sequence) || indicator === "") return line;
      if (indicator === "*" || indicator === "/" || indicator === "D" || indicator === "d") {
        return " ".repeat(line.length);
      }
      // 第 73 至 80 列是识别区，不进入编译源码；续行内容保留。
      const sourceArea = body.slice(0, 66);
      const identificationArea = body.slice(66);
      return "       " + sourceArea + " ".repeat(identificationArea.length);
    });
}
