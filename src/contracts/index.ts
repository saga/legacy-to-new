import { z } from "zod";
export const ProviderIdSchema = z.enum(["copilot", "tencent"]);
export type ProviderId = z.infer<typeof ProviderIdSchema>;
export const AgentUsageSchema = z.object({
  inputTokens: z.number().nonnegative().optional(), outputTokens: z.number().nonnegative().optional(),
  cachedInputTokens: z.number().nonnegative().optional(), reasoningTokens: z.number().nonnegative().optional(),
  totalTokens: z.number().nonnegative().optional(), contextWindowTokens: z.number().positive().optional(),
  contextWindowOccupancy: z.number().min(0).max(1).optional(),
  cost: z.object({ amount: z.number().nonnegative(), currency: z.string().min(1), unit: z.string().optional() }).optional(),
});
export type AgentUsage = z.infer<typeof AgentUsageSchema>;
export const TextGenerationRequestSchema = z.object({
  prompt: z.string().min(1), systemPrompt: z.string(), model: z.string().optional(), cwd: z.string().min(1),
  timeoutMs: z.number().int().positive().optional(), signal: z.custom<AbortSignal>().optional(),
});
export type TextGenerationRequest = z.infer<typeof TextGenerationRequestSchema>;
export const MAX_TEXT_GENERATION_RESPONSE_CHARS = 4 * 1024 * 1024;
export const TextGenerationResultSchema = z.object({
  text: z.string().max(MAX_TEXT_GENERATION_RESPONSE_CHARS, "模型响应超过公共字符上限"),
  provider: ProviderIdSchema, model: z.string().optional(),
  durationMs: z.number().nonnegative(), requestId: z.string().optional(), usage: AgentUsageSchema.optional(),
});
export type TextGenerationResult = z.infer<typeof TextGenerationResultSchema>;
export const AgentSelectionSchema = z.object({
  profile: z.string().min(1), provider: ProviderIdSchema, model: z.string().min(1), timeoutMs: z.number().int().positive(),
  modelSource: z.enum(["profile", "env", "forced", "default"]).optional(),
});
export type AgentSelection = z.infer<typeof AgentSelectionSchema>;
export const AgentRoutingConfigSchema = z.object({
  schemaVersion: z.literal(1), defaultProfile: z.string().min(1),
  profiles: z.record(z.string().regex(/^[a-z0-9][a-z0-9._-]*$/i), z.object({
    provider: ProviderIdSchema.optional(), model: z.string().trim().min(1).max(200).optional(),
    timeoutMs: z.number().int().min(1_000).max(1_800_000).optional(),
  })),
  skills: z.record(z.string().regex(/^[a-z0-9][a-z0-9._-]*$/i), z.string().regex(/^[a-z0-9][a-z0-9._-]*$/i)).default({}),
  agents: z.record(z.string().regex(/^[a-z0-9][a-z0-9._-]*$/i), z.string().regex(/^[a-z0-9][a-z0-9._-]*$/i)).default({}),
  maxParallelAgents: z.number().int().min(1).max(8).default(3),
  maxSummaryChars: z.number().int().min(1_000).max(20_000).default(6_000),
}).superRefine((value, context) => {
  if (!value.profiles[value.defaultProfile]) context.addIssue({ code: "custom", path: ["defaultProfile"], message: "defaultProfile 未在 profiles 中定义" });
  for (const [scope, routes] of [["skills", value.skills], ["agents", value.agents]] as const) {
    for (const [key, profile] of Object.entries(routes)) {
      if (!value.profiles[profile]) context.addIssue({ code: "custom", path: [scope, key], message: "未知模型配置：" + profile });
    }
  }
});
export type AgentRoutingConfig = z.infer<typeof AgentRoutingConfigSchema>;
export const ConfigOverridesSchema = z.object({
  provider: z.string().optional(),
  model: z.string().optional(),
  timeoutMs: z.number().int().optional(),
});
export type ConfigOverrides = z.infer<typeof ConfigOverridesSchema>;
export const AppConfigSchema = z.object({
  provider: ProviderIdSchema, model: z.string().trim().min(1), timeoutMs: z.number().int().min(1_000).max(1_800_000),
});
export type AppConfig = z.infer<typeof AppConfigSchema>;

export const ModernizationTrackSchema = z.enum(["undecided", "understand", "uplift", "transform", "reimagine", "rehost", "replace"]);
export type ModernizationTrack = z.infer<typeof ModernizationTrackSchema>;
export const WorkflowCheckDefinitionSchema = z.object({ id: z.string().min(1), description: z.string(), required: z.boolean().optional() });
export type WorkflowCheckDefinition = z.infer<typeof WorkflowCheckDefinitionSchema>;
export const WorkflowStepDefinitionSchema = z.object({
  id: z.string().min(1), title: z.string(), skill: z.string().min(1), mode: z.enum(["deterministic", "llm", "human"]),
  dependsOn: z.array(z.string()).optional(), checks: z.array(WorkflowCheckDefinitionSchema), enabled: z.boolean().optional(),
});
export type WorkflowStepDefinition = z.infer<typeof WorkflowStepDefinitionSchema>;
export const WorkspaceContextSchema = z.object({
  schemaVersion: z.literal(2), workspaceId: z.string().min(1), createdAt: z.string().datetime(), updatedAt: z.string().datetime(),
  target: z.object({ root: z.string().min(1), name: z.string().min(1) }),
  source: z.object({
    path: z.string().min(1), access: z.literal("read-only"),
    revision: z.object({ commit: z.string().nullable(), branch: z.string().nullable(), dirty: z.boolean().nullable() }),
    scope: z.object({ kind: z.enum(["unknown", "whole-repository", "slice"]), include: z.array(z.string()), exclude: z.array(z.string()) }),
  }),
  intent: z.object({ goal: z.string(), track: ModernizationTrackSchema, targetStack: z.string().nullable(),
    constraints: z.array(z.string()), nonGoals: z.array(z.string()) }),
  preflight: z.object({ status: z.enum(["pending", "approved"]), artifact: z.string(), approvedAt: z.string().datetime().optional() }),
  baseline: z.object({ status: z.enum(["not-captured", "captured", "stale"]), artifact: z.string(), sourceRevision: z.string().nullable() }),
  workflow: z.object({ skill: z.string(), version: z.number().int().positive() }),
  status: z.enum(["active", "blocked", "complete"]), currentStage: z.string(), artifacts: z.record(z.string(), z.string()),
});
export type WorkspaceContext = z.infer<typeof WorkspaceContextSchema>;
export const TaskStatusSchema = z.enum(["pending", "in_progress", "partial", "done", "blocked"]);
export type TaskStatus = z.infer<typeof TaskStatusSchema>;
export const CheckStatusSchema = z.enum(["pending", "done"]);
export type CheckStatus = z.infer<typeof CheckStatusSchema>;
export const TaskCheckSchema = z.object({
  id: z.string().min(1), description: z.string(), required: z.boolean(), status: CheckStatusSchema,
  evidence: z.array(z.string()), completedAt: z.string().datetime().optional(),
});
export type TaskCheck = z.infer<typeof TaskCheckSchema>;
export const WorkspaceTaskSchema = z.object({
  id: z.string().min(1), title: z.string(), skill: z.string().min(1), mode: z.enum(["deterministic", "llm", "human"]),
  dependsOn: z.array(z.string()), enabled: z.boolean(), status: TaskStatusSchema, checks: z.array(TaskCheckSchema),
  startedAt: z.string().datetime().optional(), completedAt: z.string().datetime().optional(),
  attempt: z.number().int().nonnegative().optional(),
  lease: z.object({
    id: z.string().min(1), owner: z.string().min(1), host: z.string().min(1),
    pid: z.number().int().positive(), acquiredAt: z.string().datetime(),
    heartbeatAt: z.string().datetime(), expiresAt: z.string().datetime(),
  }).optional(),
  updatedAt: z.string().datetime(), notes: z.array(z.string()),
});
export type WorkspaceTask = z.infer<typeof WorkspaceTaskSchema>;
export const TasksDocumentSchema = z.object({ schemaVersion: z.literal(2), updatedAt: z.string().datetime(), tasks: z.array(WorkspaceTaskSchema) });
export type TasksDocument = z.infer<typeof TasksDocumentSchema>;

export const EvidenceReferenceSchema = z.object({
  path: z.string().min(1).max(500), startLine: z.number().int().positive(),
  endLine: z.number().int().positive(), detail: z.string().max(2_000),
});
export const FindingSchema = z.object({
  title: z.string().min(1).max(300), description: z.string().min(1).max(4_000),
  confidence: z.enum(["high", "medium", "low"]), evidence: z.array(EvidenceReferenceSchema).max(20),
});
export const RiskSchema = z.object({
  title: z.string().min(1).max(300), description: z.string().min(1).max(4_000),
  severity: z.enum(["critical", "high", "medium", "low"]), evidence: z.array(EvidenceReferenceSchema).max(20),
});
export const SpecialistMemoSchema = z.object({
  summary: z.string().min(1).max(20_000),
  findings: z.array(FindingSchema).max(80),
  risks: z.array(RiskSchema).max(80),
  unknowns: z.array(z.string().max(2_000)).max(80),
  followUpEvidence: z.array(z.string().max(2_000)).max(80),
});
export type SpecialistMemo = z.infer<typeof SpecialistMemoSchema>;
export const AssessmentOutputSchema = z.object({
  title: z.string().min(1), completeness: z.enum(["preliminary", "complete"]), executiveSummary: z.string().min(1),
  findings: z.array(FindingSchema), risks: z.array(RiskSchema),
  modernizationOptions: z.array(z.object({ name: z.string().min(1), description: z.string().min(1),
    benefits: z.array(z.string()), tradeoffs: z.array(z.string()), prerequisites: z.array(z.string()) })),
  unknowns: z.array(z.string()), nextSteps: z.array(z.string()),
});
export type AssessmentOutput = z.infer<typeof AssessmentOutputSchema>;
export const MigrationPlanOutputSchema = z.object({
  title: z.string().min(1), targetStack: z.string().nullable(),
  workPackages: z.array(z.object({
    id: z.string().min(1), title: z.string().min(1), objective: z.string().min(1),
    classification: z.enum(["discovery-only", "deterministic", "assisted", "manual", "blocked"]),
    sourcePaths: z.array(z.string()), dependsOn: z.array(z.string()), steps: z.array(z.string()),
    acceptanceCriteria: z.array(z.string()), rollback: z.array(z.string()),
  })),
  validationGates: z.array(z.string()), risks: z.array(z.string()), assumptions: z.array(z.string()), overallRollback: z.string().min(1),
});
export type MigrationPlanOutput = z.infer<typeof MigrationPlanOutputSchema>;
export const SourceLocationSchema = z.object({
  path: z.string().min(1), startLine: z.number().int().positive(), endLine: z.number().int().positive(),
});
export const IrDataElementSchema = z.object({
  id: z.string().min(1), name: z.string().min(1), level: z.number().int().min(1).max(99),
  picture: z.string().min(1), usage: z.string().optional(), targetType: z.string().min(1), source: SourceLocationSchema,
});
export const LegacyProgramIRSchema = z.object({
  schemaVersion: z.literal(1), programName: z.string().min(1), sourceLanguage: z.string().min(1),
  sourceFiles: z.array(z.string().min(1)), dataElements: z.array(IrDataElementSchema),
});
export type LegacyProgramIR = z.infer<typeof LegacyProgramIRSchema>;
export const TransformationSpecSchema = z.object({
  id: z.string().min(1), sourceLanguage: z.string().min(1), targetLanguage: z.string().min(1),
  strategy: z.string().min(1), targetRuntime: z.string().min(1), sourcePaths: z.array(z.string().min(1)),
});
export type TransformationSpec = z.infer<typeof TransformationSpecSchema>;
export const CodeChangeSetSchema = z.object({
  schemaVersion: z.literal(1), generatedAt: z.string().datetime(), generator: z.string().min(1),
  sourceLanguage: z.string().min(1), targetLanguage: z.string().min(1), specId: z.string().min(1),
  files: z.array(z.object({
    path: z.string().min(1).refine((value) => !value.startsWith("/") && !value.split(/[\\/]/).includes("..")),
    action: z.enum(["create", "update"]), content: z.string(), sha256: z.string().regex(/^[a-f0-9]{64}$/),
  })),
});
export type CodeChangeSet = z.infer<typeof CodeChangeSetSchema>;
export const ValidationReportSchema = z.object({
  schemaVersion: z.literal(1), status: z.enum(["passed", "partial", "blocked"]),
  checks: z.array(z.object({ name: z.string().min(1), status: z.enum(["passed", "warning", "failed", "not-run"]), detail: z.string() })),
  limitations: z.array(z.string()), requiredHumanReview: z.boolean(),
});
export type ValidationReport = z.infer<typeof ValidationReportSchema>;

export const TransformationTargetSchema = z.enum(["java", "python"]);
export type TransformationTarget = z.infer<typeof TransformationTargetSchema>;

const TargetTypeMappingsSchema = z.record(
  z.string().trim().min(1),
  z.string().trim().regex(/^[A-Za-z_][A-Za-z0-9_.,<> \[\]|]*$/, "目标类型映射只能包含类型标识符和泛型符号"),
);
export const TransformationConfigSchema = z.object({
  schemaVersion: z.literal(1),
  defaults: z.object({ cpp: TransformationTargetSchema }).default({ cpp: "java" }),
  cpp: z.object({
    java: z.object({
      packageName: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*$/).optional(),
      typeMappings: TargetTypeMappingsSchema.default({}),
    }).default(() => ({ typeMappings: {} })),
    python: z.object({
      moduleName: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/).optional(),
      typeMappings: TargetTypeMappingsSchema.default({}),
    }).default(() => ({ typeMappings: {} })),
  }).default(() => ({ java: { typeMappings: {} }, python: { typeMappings: {} } })),
});
export type TransformationConfig = z.infer<typeof TransformationConfigSchema>;

// 共享 IR 只描述语言无关的类型、语句、表达式和来源关系，不携带某一种源语言的语法字段。
export interface ProgramTypeRefIR {
  kind: "builtin" | "named" | "generic" | "array" | "pointer" | "reference" | "optional" | "unknown";
  name: string;
  arguments: ProgramTypeRefIR[];
  qualifiers: string[];
}
export const ProgramTypeRefIRSchema: z.ZodType<ProgramTypeRefIR> = z.object({
  kind: z.enum(["builtin", "named", "generic", "array", "pointer", "reference", "optional", "unknown"]),
  name: z.string().min(1),
  arguments: z.array(z.lazy((): z.ZodType<ProgramTypeRefIR> => ProgramTypeRefIRSchema)).default([]),
  qualifiers: z.array(z.string()).default([]),
});

export const ProgramFieldIRSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  sourceType: z.string().min(1),
  targetType: z.string().min(1),
  typeRef: ProgramTypeRefIRSchema.optional(),
  visibility: z.enum(["public", "protected", "private"]).optional(),
  source: SourceLocationSchema,
});
export type ProgramFieldIR = z.infer<typeof ProgramFieldIRSchema>;

export interface ProgramExpressionIR {
  kind: "identifier" | "literal" | "binary" | "unary" | "update" | "assignment" | "conditional" |
    "member" | "call" | "subscript" | "parenthesized" | "unsupported";
  value?: string | undefined;
  operator?: string | undefined;
  children: ProgramExpressionIR[];
}
export const ProgramExpressionIRSchema: z.ZodType<ProgramExpressionIR> = z.object({
  kind: z.enum(["identifier", "literal", "binary", "unary", "update", "assignment", "conditional",
    "member", "call", "subscript", "parenthesized", "unsupported"]),
  value: z.string().optional(),
  operator: z.string().optional(),
  children: z.array(z.lazy((): z.ZodType<ProgramExpressionIR> => ProgramExpressionIRSchema)).default([]),
});

export interface ProgramCatchClauseIR {
  type?: string | undefined;
  targetType?: string | undefined;
  name?: string | undefined;
  body: ProgramStatementIR[];
}
export interface ProgramStatementIR {
  kind: "block" | "return" | "expression" | "variable" | "if" | "for" | "while" | "do" |
    "switch" | "try" | "throw" | "break" | "continue" | "other";
  expression?: ProgramExpressionIR | undefined;
  condition?: ProgramExpressionIR | undefined;
  update?: ProgramExpressionIR | undefined;
  initializer?: ProgramStatementIR | undefined;
  name?: string | undefined;
  sourceType?: string | undefined;
  targetType?: string | undefined;
  body: ProgramStatementIR[];
  alternateBody: ProgramStatementIR[];
  catchClauses: ProgramCatchClauseIR[];
  source: { path: string; startLine: number; endLine: number };
}
const ProgramCatchClauseIRSchema: z.ZodType<ProgramCatchClauseIR> = z.object({
  type: z.string().optional(),
  targetType: z.string().optional(),
  name: z.string().optional(),
  body: z.array(z.lazy((): z.ZodType<ProgramStatementIR> => ProgramStatementIRSchema)).default([]),
});
export const ProgramStatementIRSchema: z.ZodType<ProgramStatementIR> = z.object({
  kind: z.enum(["block", "return", "expression", "variable", "if", "for", "while", "do",
    "switch", "try", "throw", "break", "continue", "other"]),
  expression: ProgramExpressionIRSchema.optional(),
  condition: ProgramExpressionIRSchema.optional(),
  update: ProgramExpressionIRSchema.optional(),
  initializer: z.lazy((): z.ZodType<ProgramStatementIR> => ProgramStatementIRSchema).optional(),
  name: z.string().optional(),
  sourceType: z.string().optional(),
  targetType: z.string().optional(),
  body: z.array(z.lazy((): z.ZodType<ProgramStatementIR> => ProgramStatementIRSchema)).default([]),
  alternateBody: z.array(z.lazy((): z.ZodType<ProgramStatementIR> => ProgramStatementIRSchema)).default([]),
  catchClauses: z.array(ProgramCatchClauseIRSchema).default([]),
  source: SourceLocationSchema,
});
export type ProgramCatchClause = ProgramCatchClauseIR;

export const ProgramParameterIRSchema = z.object({
  name: z.string().min(1),
  sourceType: z.string().min(1),
  targetType: z.string().min(1),
  typeRef: ProgramTypeRefIRSchema.optional(),
});
export type ProgramParameterIR = z.infer<typeof ProgramParameterIRSchema>;
export const ProgramMethodIRSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  sourceReturnType: z.string().min(1),
  targetReturnType: z.string().min(1),
  returnTypeRef: ProgramTypeRefIRSchema.optional(),
  visibility: z.enum(["public", "protected", "private"]),
  parameters: z.array(ProgramParameterIRSchema),
  hasBody: z.boolean(),
  bodySupported: z.boolean(),
  body: z.array(ProgramStatementIRSchema),
  calls: z.array(z.string()),
  controlFlow: z.array(z.string()),
  source: SourceLocationSchema,
});
export type ProgramMethodIR = z.infer<typeof ProgramMethodIRSchema>;

export const ProgramDependencyIRSchema = z.object({
  specifier: z.string().min(1),
  kind: z.enum(["system", "local"]),
  targetPath: z.string().optional(),
  source: SourceLocationSchema,
});
export type ProgramDependencyIR = z.infer<typeof ProgramDependencyIRSchema>;

export const ProgramTypeRelationshipIRSchema = z.object({
  fromDeclaration: z.string().min(1),
  targetType: z.string().min(1),
  kind: z.enum(["extends", "field", "parameter", "return"]),
  source: SourceLocationSchema,
});
export type ProgramTypeRelationshipIR = z.infer<typeof ProgramTypeRelationshipIRSchema>;

export const ProgramDeclarationIRSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  kind: z.enum(["class", "struct", "record", "interface", "enum"]),
  typeParameters: z.array(z.string().min(1)).default([]),
  baseTypes: z.array(z.string().min(1)).default([]),
  source: SourceLocationSchema,
  fields: z.array(ProgramFieldIRSchema),
  methods: z.array(ProgramMethodIRSchema).default([]),
});
export type ProgramDeclarationIR = z.infer<typeof ProgramDeclarationIRSchema>;
export const ProgramIRSchema = z.object({
  schemaVersion: z.literal(1),
  programName: z.string().min(1),
  sourceLanguage: z.string().min(1),
  sourceFiles: z.array(z.string().min(1)),
  dependencies: z.array(ProgramDependencyIRSchema).default([]),
  typeRelationships: z.array(ProgramTypeRelationshipIRSchema).default([]),
  declarations: z.array(ProgramDeclarationIRSchema),
});
export type ProgramIR = z.infer<typeof ProgramIRSchema>;

export function parseJsonWithSchema<T>(content: string, schema: z.ZodType<T>, label: string): T {
  let value: unknown;
  try { value = JSON.parse(content) as unknown; }
  catch (error) { throw new Error(label + " 不是有效 JSON：" + (error instanceof Error ? error.message : String(error))); }
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    const issues = parsed.error.issues.slice(0, 12).map((item) => (item.path.join(".") || "<root>") + "：" + item.message);
    throw new Error(label + " 不符合 Contract：\n" + issues.join("\n"));
  }
  return parsed.data;
}
