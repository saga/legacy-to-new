const PARAGRAPH_MARKER = "~";
const SECTION_MARKER = "^";

// 部/节标题（如 FILE-CONTROL、WORKING-STORAGE）需要标记为结构节点，而不是业务段落。
const SECTION_HEADER_NAMES = new Set([
  "FILE-CONTROL", "I-O-CONTROL", "INPUT-OUTPUT", "CONFIGURATION",
  "SOURCE-COMPUTER", "OBJECT-COMPUTER", "SPECIAL-NAMES", "WORKING-STORAGE",
  "LOCAL-STORAGE", "LINKAGE", "FILE", "REPORT", "SCREEN", "PROCEDURE",
  "IDENTIFICATION", "DATA", "ENVIRONMENT",
]);

// COBOL 保留字与部/节标题不能被识别为业务段落。
const NON_PARAGRAPH_NAMES = new Set([
  "EXIT", "GOBACK", "CONTINUE", "STOP", "ELSE", "WHEN", "END-IF", "END-EVALUATE",
  "END-PERFORM", "END-CALL", "END-READ", "END-WRITE", "END-REWRITE", "END-DELETE",
  "END-START", "END-STRING", "END-UNSTRING", "END-INSPECT", "END-COMPUTE",
  "END-ADD", "END-SUBTRACT", "END-MULTIPLY", "END-DIVIDE", "END-ACCEPT",
  "END-DISPLAY", "END-SEARCH", "END-RETURN", "END-OPEN", "END-CLOSE",
  "FILE-CONTROL", "I-O-CONTROL", "INPUT-OUTPUT", "CONFIGURATION",
  "SOURCE-COMPUTER", "OBJECT-COMPUTER", "SPECIAL-NAMES", "WORKING-STORAGE",
  "LOCAL-STORAGE", "LINKAGE", "FILE", "REPORT", "SCREEN", "PROCEDURE",
  "IDENTIFICATION", "DATA", "ENVIRONMENT", "AUTHOR", "INSTALLATION", "REMARKS",
  "SECURITY", "DATE-WRITTEN", "DATE-COMPILED", "PROGRAM-ID",
]);

// 匹配 Area A（固定格式第 8-11 列，或自由格式 0-3 个前导空格）中的段落/节标题行。
const PARAGRAPH_LINE = /^(?: {7}| {0,3})( {0,3})([A-Za-z0-9][A-Za-z0-9-]*)(?:\s+SECTION)?\.?[ \t]*(?:\*>.*)?$/;

function hasOpenQuote(line: string): "'" | '"' | undefined {
  const single = (line.match(/'/g) ?? []).length;
  const double = (line.match(/"/g) ?? []).length;
  if (single % 2 === 1) return "'";
  if (double % 2 === 1) return '"';
  return undefined;
}

/**
 * 将固定格式 COBOL 的序列区、指示区和识别区转换为空格，并保留行数与列位置。
 * 自由格式行保持原样；续行文本保留，供语法层与后续源格式规则识别。
 * Area A 中的段落/节标题行会加上解析标记前缀，避免语句末尾句点被误判为段落定义。
 */
export function prepareCobolSource(source: string): string {
  // END-EXEC 转成等长、独立的解析标记，避免被嵌入式语言 token 循环拆成多个词法单元。
  const canonicalSource = source.replace(/\bEND-EXEC\b/gi, "END!EXEC");
  const rawLines = canonicalSource.split(/\r?\n/);
  const normalizedLines: string[] = [];
  for (const raw of rawLines) {
    const fixed = /^([ 0-9]{6})([ */Dd-]?)(.*)$/.exec(raw);
    if (fixed && /^[ 0-9]{6}$/.test(fixed[1] ?? "")) {
      const indicator = fixed[2] ?? "";
      if (indicator === "" || raw.length <= 6) {
        normalizedLines.push(" ".repeat(raw.length));
        continue;
      }
      if (indicator === "*" || indicator === "/" || indicator === "D" || indicator === "d") {
        normalizedLines.push(" ".repeat(raw.length));
        continue;
      }
      // 第 73 至 80 列是识别区，不进入编译源码；续行内容保留。
      // 部分仓库在标准序列区之后又带有一组导出行号；保留列宽但清空第二组行号。
      const body = (fixed[3] ?? "").replace(
        /^([0-9]{6})(?=\s+(?:IDENTIFICATION|ENVIRONMENT|DATA|PROCEDURE|PROGRAM-ID|EXEC|COPY|REPLACE|SELECT|FD|SD)\b)/i,
        "      ",
      );
      const sourceArea = body.slice(0, 65);
      const identificationArea = body.slice(65);
      const line = "       " + sourceArea + " ".repeat(identificationArea.length);
      if (indicator === "-") {
        // 固定格式续行：把内容并入上一行，同时保留当前行的空占位以维持行号。
        const previous = normalizedLines.length - 1;
        if (previous >= 0) {
          let piece = sourceArea.trim();
          const openQuote = hasOpenQuote(normalizedLines[previous] ?? "");
          if (openQuote && piece.startsWith(openQuote)) piece = piece.slice(1);
          normalizedLines[previous] = (normalizedLines[previous] ?? "") + piece;
        }
        normalizedLines.push(" ".repeat(raw.length));
        continue;
      }
      normalizedLines.push(line);
      continue;
    }
    if (/^[ \t]*\*/.test(raw)) {
      normalizedLines.push(" ".repeat(raw.length));
      continue;
    }
    normalizedLines.push(raw);
  }
  return normalizedLines.map((line) => {
    const match = PARAGRAPH_LINE.exec(line);
    if (!match) return line;
    const name = (match[2] ?? "").toUpperCase();
    if (SECTION_HEADER_NAMES.has(name)) return SECTION_MARKER + line;
    if (NON_PARAGRAPH_NAMES.has(name)) return line;
    return PARAGRAPH_MARKER + line;
  }).join("\n");
}
