/**
 * 将固定格式 COBOL 的序列区、指示区和识别区转换为空格，并保留行数与列位置。
 * 自由格式行保持原样；续行文本保留，供语法层与后续源格式规则识别。
 */
export function prepareCobolSource(source: string): string {
  // END-EXEC 转成等长、独立的解析标记，避免被嵌入式语言 token 循环拆成多个词法单元。
  const canonicalSource = source.replace(/\\bEND-EXEC\\b/gi, "END!EXEC");
  return canonicalSource.replace(/^([ 0-9]{6})([ */Dd-]?)(.*)$/gm,
    (line: string, sequence: string, indicator: string, body: string) => {
      if (!/^[ 0-9]{6}$/.test(sequence) || indicator === "") return line;
      if (indicator === "*" || indicator === "/" || indicator === "D" || indicator === "d") {
        return " ".repeat(line.length);
      }
      // 第 73 至 80 列是识别区，不进入编译源码；续行内容保留。
      // 部分仓库在标准序列区之后又带有一组导出行号；保留列宽但清空第二组行号。
      const normalizedBody = body.replace(
        /^([0-9]{6})(?=\\s+(?:IDENTIFICATION|ENVIRONMENT|DATA|PROCEDURE|PROGRAM-ID|EXEC|COPY|REPLACE|SELECT|FD|SD)\\b)/i,
        "      ",
      );
      const sourceArea = normalizedBody.slice(0, 65);
      const identificationArea = normalizedBody.slice(65);
      return "       " + sourceArea + " ".repeat(identificationArea.length);
    });
}
