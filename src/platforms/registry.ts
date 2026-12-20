import { basename } from "node:path";
import type { ScannedFile } from "../discovery/scanner.js";

export interface PlatformDetection {
  id: string;
  name: string;
  confidence: "candidate";
  signals: string[];
  sourceFiles: string[];
}

export interface PlatformAdapter {
  id: string;
  name: string;
  detect(files: readonly ScannedFile[]): PlatformDetection | undefined;
}

function detection(
  id: string, name: string, files: readonly ScannedFile[],
  predicate: (file: ScannedFile) => boolean, signals: string[],
): PlatformDetection | undefined {
  const matched = files.filter(predicate);
  if (!matched.length) return undefined;
  return { id, name, confidence: "candidate", signals, sourceFiles: matched.slice(0, 100).map((file) => file.path) };
}

export const platformAdapters: readonly PlatformAdapter[] = [
  {
    id: "ibm-mainframe", name: "IBM z/OS 主机平台",
    detect: (files) => detection("ibm-mainframe", "IBM z/OS 主机平台", files,
      (file) => [".cbl", ".cob", ".cobol", ".cpy", ".jcl", ".proc", ".prc", ".bms", ".csd", ".psb", ".dbd", ".dcl"].includes(file.extension),
      ["检测到 COBOL / Copybook / JCL / CICS / IMS 相关文件扩展名"]),
  },
  {
    id: "java-enterprise", name: "Java 企业应用平台",
    detect: (files) => {
      const hasJava = files.some((file) => file.extension === ".java");
      const buildFiles = files.filter((file) => ["pom.xml", "build.gradle", "build.gradle.kts"].includes(basename(file.path)));
      if (!hasJava || !buildFiles.length) return undefined;
      return {
        id: "java-enterprise", name: "Java 企业应用平台", confidence: "candidate",
        signals: ["检测到 Java 源码和 Maven / Gradle 构建文件"],
        sourceFiles: [...files.filter((file) => file.extension === ".java").slice(0, 50).map((file) => file.path), ...buildFiles.map((file) => file.path)],
      };
    },
  },
  {
    id: "native-cpp", name: "原生 C / C++ 平台",
    detect: (files) => {
      const nativeFiles = files.filter((file) => [".c", ".h", ".cc", ".cpp", ".hpp"].includes(file.extension));
      if (!nativeFiles.length) return undefined;
      const buildFiles = files.filter((file) => ["CMakeLists.txt", "Makefile"].includes(basename(file.path)));
      return {
        id: "native-cpp", name: "原生 C / C++ 平台", confidence: "candidate",
        signals: [buildFiles.length ? "检测到 C / C++ 源码和原生构建文件" : "检测到 C / C++ 源码，构建系统尚未确认"],
        sourceFiles: [...nativeFiles.slice(0, 50).map((file) => file.path), ...buildFiles.map((file) => file.path)],
      };
    },
  },
];

export function detectPlatformCandidates(files: readonly ScannedFile[]): PlatformDetection[] {
  return platformAdapters.flatMap((adapter) => {
    const result = adapter.detect(files);
    return result ? [result] : [];
  });
}
