import * as z from 'zod';

/** 独立的业务逻辑规格 Markdown 解析与校验；不执行规则、不生成目标代码。 */
const NonEmptyStringSchema = z.string().trim().min(1);

export const BusinessLogicBlockTypeSchema = z.enum(['process', 'rule', 'calculation', 'state', 'entity', 'scenario']);
export type BusinessLogicBlockType = z.infer<typeof BusinessLogicBlockTypeSchema>;

export const BusinessLogicStatusSchema = z.enum(['observed', 'documented', 'inferred', 'confirmed', 'conflict', 'unknown']);
export type BusinessLogicStatus = z.infer<typeof BusinessLogicStatusSchema>;

/** LLM 不允许自行输出 confirmed。 */
export const BusinessLogicExtractionStatusSchema = z.enum(['observed', 'documented', 'inferred', 'conflict', 'unknown']);
export type BusinessLogicExtractionStatus = z.infer<typeof BusinessLogicExtractionStatusSchema>;

export const BusinessLogicEvidenceKindSchema = z.enum(['source', 'document', 'data', 'test', 'runtime', 'interface', 'job', 'other']);
export type BusinessLogicEvidenceKind = z.infer<typeof BusinessLogicEvidenceKindSchema>;

/** 原始源文件位置；语言名称只作为元数据，不引入语言专属 AST 类型。 */
export const BusinessLogicSourceMappingSchema = z.object({
  uri: NonEmptyStringSchema,
  language: NonEmptyStringSchema.optional(),
  symbol: NonEmptyStringSchema.optional(),
  startLine: z.number().int().positive().optional(),
  endLine: z.number().int().positive().optional(),
  startColumn: z.number().int().positive().optional(),
  endColumn: z.number().int().positive().optional(),
  sourceRevision: NonEmptyStringSchema.optional(),
}).superRefine((mapping, context) => {
  if (!mapping.symbol && mapping.startLine === undefined) {
    context.addIssue({
      code: 'custom',
      path: ['startLine'],
      message: 'Source Mapping 必须包含 symbol 或 startLine。',
    });
  }
  if (mapping.startLine !== undefined && mapping.endLine !== undefined && mapping.endLine < mapping.startLine) {
    context.addIssue({ code: 'custom', path: ['endLine'], message: 'endLine 不能小于 startLine。' });
  }
  if (
    mapping.startLine !== undefined &&
    mapping.endLine === mapping.startLine &&
    mapping.startColumn !== undefined &&
    mapping.endColumn !== undefined &&
    mapping.endColumn < mapping.startColumn
  ) {
    context.addIssue({ code: 'custom', path: ['endColumn'], message: '同一行内 endColumn 不能小于 startColumn。' });
  }
});
export type BusinessLogicSourceMapping = z.infer<typeof BusinessLogicSourceMappingSchema>;

/** declaredAtLine 是 Markdown 行号；sourceMapping 是原始源文件位置。 */
export const BusinessLogicEvidenceSchema = z.object({
  id: NonEmptyStringSchema,
  kind: BusinessLogicEvidenceKindSchema,
  reference: NonEmptyStringSchema,
  declaredAtLine: z.number().int().positive().optional(),
  sourceMapping: BusinessLogicSourceMappingSchema.optional(),
  excerpt: z.string().optional(),
}).superRefine((evidence, context) => {
  if (evidence.kind === 'source' && !evidence.sourceMapping) {
    context.addIssue({ code: 'custom', path: ['sourceMapping'], message: '源代码 Evidence 必须包含 Source Mapping。' });
  }
});
export type BusinessLogicEvidence = z.infer<typeof BusinessLogicEvidenceSchema>;

/** 审核记录只能由宿主在完成身份和权限检查后写入。 */
export const BusinessLogicClaimReviewSchema = z.object({
  reviewer: z.object({
    id: NonEmptyStringSchema,
    kind: z.literal('human'),
    displayName: NonEmptyStringSchema.optional(),
  }),
  reviewedAt: z.string().datetime(),
  rationale: NonEmptyStringSchema,
});
export type BusinessLogicClaimReview = z.infer<typeof BusinessLogicClaimReviewSchema>;

const ClaimFields = {
  id: NonEmptyStringSchema,
  statement: NonEmptyStringSchema,
  status: BusinessLogicStatusSchema.default('unknown'),
  evidenceIds: z.array(NonEmptyStringSchema).default([]),
};

/** 完整 IR 中的 Claim；confirmed 必须有人工审核记录。 */
export const BusinessLogicClaimSchema = z.object({
  ...ClaimFields,
  review: BusinessLogicClaimReviewSchema.optional(),
}).superRefine((claim, context) => {
  if (claim.status === 'confirmed' && !claim.review) {
    context.addIssue({ code: 'custom', path: ['review'], message: 'confirmed Claim 必须具有人工审核记录。' });
  }
  if (claim.status !== 'confirmed' && claim.review) {
    context.addIssue({ code: 'custom', path: ['review'], message: '只有 confirmed Claim 才能保留审核记录。' });
  }
});
export type BusinessLogicClaim = z.infer<typeof BusinessLogicClaimSchema>;

/** 给 LLM Structured Output 使用：没有 confirmed 和 review 字段。 */
export const BusinessLogicExtractionClaimSchema = z.object({
  id: NonEmptyStringSchema,
  statement: NonEmptyStringSchema,
  status: BusinessLogicExtractionStatusSchema.default('unknown'),
  evidenceIds: z.array(NonEmptyStringSchema).default([]),
}).strict();
export type BusinessLogicExtractionClaim = z.infer<typeof BusinessLogicExtractionClaimSchema>;

export const BusinessLogicBlockSchema = z.object({
  id: NonEmptyStringSchema,
  type: BusinessLogicBlockTypeSchema,
  title: NonEmptyStringSchema,
  objective: NonEmptyStringSchema.optional(),
  domain: NonEmptyStringSchema.optional(),
  body: z.string().default(''),
  claims: z.array(BusinessLogicClaimSchema).default([]),
  line: z.number().int().positive().optional(),
});
export type BusinessLogicBlock = z.infer<typeof BusinessLogicBlockSchema>;

const BusinessLogicExtractionBlockSchema = z.object({
  id: NonEmptyStringSchema,
  type: BusinessLogicBlockTypeSchema,
  title: NonEmptyStringSchema,
  objective: NonEmptyStringSchema.optional(),
  domain: NonEmptyStringSchema.optional(),
  body: z.string().default(''),
  claims: z.array(BusinessLogicExtractionClaimSchema).default([]),
  line: z.number().int().positive().optional(),
}).strict();

function validateReferences(
  value: {
    evidence: Array<{ id: string }>;
    blocks: Array<{ id: string; claims: Array<{ id: string; evidenceIds: string[] }> }>;
  },
  context: z.RefinementCtx,
): void {
  const evidenceIds = new Set<string>();
  const blockIds = new Set<string>();
  const claimIds = new Set<string>();

  value.evidence.forEach((evidence, index) => {
    if (evidenceIds.has(evidence.id)) {
      context.addIssue({ code: 'custom', path: ['evidence', index, 'id'], message: 'Evidence ID 重复：' + evidence.id });
    }
    evidenceIds.add(evidence.id);
  });

  value.blocks.forEach((block, blockIndex) => {
    if (blockIds.has(block.id)) {
      context.addIssue({ code: 'custom', path: ['blocks', blockIndex, 'id'], message: 'Block ID 重复：' + block.id });
    }
    blockIds.add(block.id);

    block.claims.forEach((claim, claimIndex) => {
      if (claimIds.has(claim.id)) {
        context.addIssue({ code: 'custom', path: ['blocks', blockIndex, 'claims', claimIndex, 'id'], message: 'Claim ID 重复：' + claim.id });
      }
      claimIds.add(claim.id);
      claim.evidenceIds.forEach((evidenceId, evidenceIndex) => {
        if (!evidenceIds.has(evidenceId)) {
          context.addIssue({
            code: 'custom',
            path: ['blocks', blockIndex, 'claims', claimIndex, 'evidenceIds', evidenceIndex],
            message: 'Claim 引用了不存在的 Evidence：' + evidenceId,
          });
        }
      });
    });
  });
}

/** 语言无关的 Business Logic IR；公共类型均由 Zod Schema 推导。 */
export const BusinessLogicDefinitionSchema = z.object({
  schemaVersion: z.literal(1).default(1),
  id: NonEmptyStringSchema,
  name: NonEmptyStringSchema,
  domain: NonEmptyStringSchema.optional(),
  description: z.string().default(''),
  evidence: z.array(BusinessLogicEvidenceSchema).default([]),
  blocks: z.array(BusinessLogicBlockSchema).default([]),
}).superRefine(validateReferences);
export type BusinessLogicDefinition = z.infer<typeof BusinessLogicDefinitionSchema>;

/** LLM 输出结构与 IR 对齐，但不能产生 confirmed 或人工 Review。 */
export const BusinessLogicExtractionSchema = z.object({
  schemaVersion: z.literal(1).default(1),
  id: NonEmptyStringSchema,
  name: NonEmptyStringSchema,
  domain: NonEmptyStringSchema.optional(),
  description: z.string().default(''),
  evidence: z.array(BusinessLogicEvidenceSchema).default([]),
  blocks: z.array(BusinessLogicExtractionBlockSchema).default([]),
}).strict().superRefine(validateReferences);
export type BusinessLogicExtraction = z.infer<typeof BusinessLogicExtractionSchema>;

export const BusinessLogicIssueSchema = z.object({
  code: z.enum([
    'missing-logic', 'duplicate-logic', 'missing-block', 'duplicate-block',
    'unknown-block', 'unknown-attribute', 'invalid-status', 'empty-evidence',
    'invalid-source-mapping', 'invalid-definition', 'missing-claim',
    'claim-not-confirmed', 'claim-without-evidence',
  ]),
  line: z.number().int().positive(),
  blockId: NonEmptyStringSchema.optional(),
  claimId: NonEmptyStringSchema.optional(),
  message: NonEmptyStringSchema,
});
export type BusinessLogicIssue = z.infer<typeof BusinessLogicIssueSchema>;

export const ParsedBusinessLogicSchema = z.object({
  definition: BusinessLogicDefinitionSchema.optional(),
  issues: z.array(BusinessLogicIssueSchema),
});
export type ParsedBusinessLogic = z.infer<typeof ParsedBusinessLogicSchema>;

interface MutableEvidenceSection {
  evidence: BusinessLogicEvidence[];
  sourceMapping: Partial<Omit<BusinessLogicSourceMapping, 'uri'>>;
}

interface MutableSection extends MutableEvidenceSection {
  id: string;
  line: number;
  attributes: Record<string, string>;
  bodyLines: string[];
  bodyStarted: boolean;
}

interface MutableBlock extends MutableSection {
  type: BusinessLogicBlockType;
  claims: BusinessLogicClaim[];
  explicitClaims: boolean;
}

interface MutableLogic extends MutableSection {
  blocks: BusinessLogicBlock[];
}

function emptyEvidenceSection(): MutableEvidenceSection {
  return { evidence: [], sourceMapping: {} };
}

/** 兼容 BOM、LF/CRLF，并保留 Frontmatter 前后原始行号。 */
function removeFrontmatter(markdown: string): { markdown: string; firstLine: number } {
  const text = markdown.startsWith('\uFEFF') ? markdown.slice(1) : markdown;
  const match = text.match(/^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/);
  if (!match) return { markdown: text, firstLine: 1 };
  return { markdown: text.slice(match[0].length), firstLine: (match[0].match(/\r?\n/g)?.length ?? 0) + 1 };
}

function parseFenceStart(line: string): { marker: string; length: number } | undefined {
  const match = /^ {0,3}(`{3,}|~{3,})/.exec(line);
  return match ? { marker: match[1]![0]!, length: match[1]!.length } : undefined;
}

function isFenceEnd(line: string, fence: { marker: string; length: number }): boolean {
  const marker = fence.marker === '`' ? '`' : '~';
  return new RegExp('^ {0,3}' + marker + '{' + fence.length + ',}[ \\t]*$').test(line);
}

function sourceMappingFromReference(
  reference: string,
  mapping: Partial<Omit<BusinessLogicSourceMapping, 'uri'>>,
): BusinessLogicSourceMapping {
  const hash = reference.lastIndexOf('#');
  const uri = (hash < 0 ? reference : reference.slice(0, hash)).trim();
  const symbol = hash < 0 ? undefined : reference.slice(hash + 1).trim();
  const candidate = { uri, ...(symbol ? { symbol } : {}), ...mapping };
  const parsed = BusinessLogicSourceMappingSchema.safeParse(candidate);
  // Source Evidence 可以先于 SourceRange 声明；在整个 Section 完成前暂存不完整映射。
  return parsed.success ? parsed.data : candidate as BusinessLogicSourceMapping;
}

function parseEvidenceValue(
  kind: BusinessLogicEvidenceKind,
  value: string,
  id: string,
  line: number,
  mapping: Partial<Omit<BusinessLogicSourceMapping, 'uri'>>,
): BusinessLogicEvidence {
  let actualKind = kind;
  let reference = value.trim();
  if (kind === 'other') {
    const typed = /^(source|document|data|test|runtime|interface|job|other)\s*:\s*(.+)$/i.exec(reference);
    if (typed) {
      actualKind = typed[1]!.toLowerCase() as BusinessLogicEvidenceKind;
      reference = typed[2]!.trim();
    }
  }
  if (!reference) throw new Error('Evidence 引用不能为空。');
  const candidate = {
    id, kind: actualKind, reference, declaredAtLine: line,
    ...(actualKind === 'source' ? { sourceMapping: sourceMappingFromReference(reference, mapping) } : {}),
  };
  // Source Mapping 属性可以按任意顺序出现，源代码 Evidence 在 Section 结束前不提前拒绝。
  return actualKind === 'source'
    ? candidate as BusinessLogicEvidence
    : BusinessLogicEvidenceSchema.parse(candidate);
}

function updateSourceMapping(section: MutableEvidenceSection, key: string, value: string): boolean {
  const numericFields = {
    sourcestartline: 'startLine',
    sourceendline: 'endLine',
    sourcestartcolumn: 'startColumn',
    sourceendcolumn: 'endColumn',
  } as const;

  if (key === 'sourcerange') {
    const match = /^(\d+)(?:\s*-\s*(\d+))?$/.exec(value.trim());
    if (!match) return false;
    const startLine = Number(match[1]);
    const endLine = Number(match[2] ?? match[1]);
    if (!Number.isSafeInteger(startLine) || !Number.isSafeInteger(endLine) || startLine < 1 || endLine < startLine) return false;
    section.sourceMapping.startLine = startLine;
    section.sourceMapping.endLine = endLine;
  } else if (key in numericFields) {
    const number = Number(value.trim());
    if (!Number.isSafeInteger(number) || number < 1) return false;
    section.sourceMapping[numericFields[key as keyof typeof numericFields]] = number;
  } else if (key === 'sourcelanguage') {
    section.sourceMapping.language = value.trim();
  } else if (key === 'sourcesymbol') {
    section.sourceMapping.symbol = value.trim();
  } else if (key === 'sourcerevision') {
    section.sourceMapping.sourceRevision = value.trim();
  } else {
    return false;
  }

  const lastSource = [...section.evidence].reverse().find((item) => item.kind === 'source');
  if (lastSource) lastSource.sourceMapping = sourceMappingFromReference(lastSource.reference, section.sourceMapping);
  return true;
}

function zodIssuesToBusinessLogicIssues(error: z.ZodError): BusinessLogicIssue[] {
  return error.issues.map((issue) => ({
    code: 'invalid-definition',
    line: 1,
    message: (issue.path.length ? issue.path.join('.') + '：' : '') + issue.message,
  }));
}

/** 验证 LLM Structured Output；返回结构不包含 confirmed 状态或人工审核字段。 */
export function parseBusinessLogicLLMOutput(output: unknown): BusinessLogicExtraction {
  return BusinessLogicExtractionSchema.parse(output);
}

/** 宿主完成身份和授权检查后调用；本函数本身不认证审核人。 */
export function confirmBusinessLogicClaim(
  definitionInput: unknown,
  claimId: string,
  reviewInput: unknown,
): BusinessLogicDefinition {
  const definition = BusinessLogicDefinitionSchema.parse(definitionInput);
  const review = BusinessLogicClaimReviewSchema.parse(reviewInput);
  let found = false;

  const blocks = definition.blocks.map((block) => ({
    ...block,
    claims: block.claims.map((claim) => {
      if (claim.id !== claimId) return claim;
      if (claim.status === 'confirmed') throw new Error('Claim 已经确认：' + claimId);
      found = true;
      return { ...claim, status: 'confirmed' as const, review };
    }),
  }));

  if (!found) throw new Error('找不到需要确认的 Claim：' + claimId);
  return BusinessLogicDefinitionSchema.parse({ ...definition, blocks });
}

/** 对 Markdown Parser 和外部构造的 IR 使用同一套 Zod Schema 校验。 */
export function validateBusinessLogic(definition: unknown): BusinessLogicIssue[] {
  const result = BusinessLogicDefinitionSchema.safeParse(definition);
  return result.success ? [] : zodIssuesToBusinessLogicIssues(result.error);
}

/** 所有 Claim 都有证据且经过人工确认后，才允许进入目标代码生成阶段。 */
export function validateForGeneration(definition: unknown): BusinessLogicIssue[] {
  const result = BusinessLogicDefinitionSchema.safeParse(definition);
  if (!result.success) return zodIssuesToBusinessLogicIssues(result.error);

  const issues: BusinessLogicIssue[] = [];
  const evidenceIds = new Set(result.data.evidence.map((item) => item.id));

  for (const block of result.data.blocks) {
    if (block.claims.length === 0) {
      issues.push({
        code: 'missing-claim', line: block.line ?? 1, blockId: block.id,
        message: 'Block 没有可审核的 Claim，不能生成目标代码。',
      });
      continue;
    }
    for (const claim of block.claims) {
      if (claim.status !== 'confirmed' || !claim.review) {
        issues.push({
          code: 'claim-not-confirmed', line: block.line ?? 1, blockId: block.id, claimId: claim.id,
          message: 'Claim 尚未经过人工确认：' + claim.id,
        });
      }
      if (!claim.evidenceIds.some((id) => evidenceIds.has(id))) {
        issues.push({
          code: 'claim-without-evidence', line: block.line ?? 1, blockId: block.id, claimId: claim.id,
          message: 'Claim 没有有效的 Evidence 引用：' + claim.id,
        });
      }
    }
  }
  return issues;
}

function materializeEvidence(ownerId: string, drafts: BusinessLogicEvidence[], allEvidence: BusinessLogicEvidence[]): string[] {
  return drafts.map((item, index) => {
    const id = ownerId + '.evidence-' + (index + 1);
    allEvidence.push({ ...item, id });
    return id;
  });
}

/** 解析增强 Markdown。正文表格、公式、伪代码和代码围栏均原样保留。 */
export function parseBusinessLogicMarkdown(markdown: string): ParsedBusinessLogic {
  const document = removeFrontmatter(markdown);
  const lines = document.markdown.split(/\r?\n/);
  const issues: BusinessLogicIssue[] = [];
  const allEvidence: BusinessLogicEvidence[] = [];
  let logic: MutableLogic | undefined;
  let block: MutableBlock | undefined;
  let claim: MutableSection | undefined;
  let fence: { marker: string; length: number } | undefined;

  const addIssue = (
    code: BusinessLogicIssue['code'],
    line: number,
    message: string,
    blockId?: string,
    claimId?: string,
  ) => issues.push({ code, line, message, ...(blockId ? { blockId } : {}), ...(claimId ? { claimId } : {}) });

  const addEvidence = (
    section: MutableEvidenceSection,
    kind: BusinessLogicEvidenceKind,
    value: string,
    ownerId: string,
    line: number,
    blockId?: string,
    claimId?: string,
  ) => {
    try {
      section.evidence.push(parseEvidenceValue(
        kind, value, ownerId + '.evidence-' + (section.evidence.length + 1), line, section.sourceMapping,
      ));
    } catch (error) {
      addIssue(
        kind === 'source' ? 'invalid-source-mapping' : 'empty-evidence',
        line,
        error instanceof Error ? error.message : 'Evidence 格式无效。',
        blockId,
        claimId,
      );
    }
  };

  const finishClaim = () => {
    if (!claim || !block) return;
    const statement = claim.bodyLines.join('\n').trim();
    const evidenceIds = materializeEvidence(claim.id, [...block.evidence, ...claim.evidence], allEvidence);
    const parsedStatus = BusinessLogicStatusSchema.safeParse(claim.attributes.status ?? block.attributes.status ?? 'unknown');

    if (!parsedStatus.success || parsedStatus.data === 'confirmed') {
      addIssue(
        'invalid-status',
        claim.line,
        parsedStatus.success
          ? 'Markdown 不允许直接声明 confirmed；必须通过人工审核接口确认。'
          : 'Claim status 无效。',
        block.id,
        claim.id,
      );
    }
    if (!statement) {
      addIssue('missing-claim', claim.line, 'Claim 正文不能为空。', block.id, claim.id);
    } else {
      block.claims.push({
        id: claim.id,
        statement,
        status: parsedStatus.success && parsedStatus.data !== 'confirmed' ? parsedStatus.data : 'unknown',
        evidenceIds,
      });
    }
    claim = undefined;
  };

  const finishBlock = () => {
    if (!block) return;
    finishClaim();
    const body = block.bodyLines.join('\n').trim();

    if (!block.explicitClaims && body) {
      const evidenceIds = materializeEvidence(block.id + '.claim', block.evidence, allEvidence);
      const parsedStatus = BusinessLogicStatusSchema.safeParse(block.attributes.status ?? 'unknown');
      if (!parsedStatus.success || parsedStatus.data === 'confirmed') {
        addIssue(
          'invalid-status',
          block.line,
          parsedStatus.success
            ? 'Markdown 不允许直接声明 confirmed；必须通过人工审核接口确认。'
            : 'Block status 无效。',
          block.id,
        );
      }
      block.claims.push({
        id: block.id + '.claim',
        statement: body,
        status: parsedStatus.success && parsedStatus.data !== 'confirmed' ? parsedStatus.data : 'unknown',
        evidenceIds,
      });
    }

    if (logic) {
      logic.blocks.push({
        id: block.id,
        type: block.type,
        title: block.attributes.title || block.id,
        ...(block.attributes.objective ? { objective: block.attributes.objective } : {}),
        ...(block.attributes.domain ? { domain: block.attributes.domain } : {}),
        body,
        claims: block.claims,
        line: block.line,
      });
    } else {
      addIssue('missing-logic', block.line, '业务逻辑 block 必须位于 @logic 根定义之后。', block.id);
    }
    block = undefined;
  };

  const setAttribute = (
    section: MutableSection,
    key: string,
    value: string,
    line: number,
    ownerId: string,
    blockId?: string,
    claimId?: string,
  ) => {
    if (key === 'source' || key === 'document' || key === 'data' ||
        key === 'test' || key === 'runtime' || key === 'interface' || key === 'job' || key === 'evidence') {
      addEvidence(section, key === 'evidence' ? 'other' : key, value, ownerId, line, blockId, claimId);
    } else if (key.startsWith('source')) {
      try {
        if (!updateSourceMapping(section, key, value)) {
          addIssue('invalid-source-mapping', line, 'Source Mapping 属性格式无效：' + key + ': ' + value, blockId, claimId);
        }
      } catch (error) {
        addIssue(
          'invalid-source-mapping',
          line,
          error instanceof Error ? error.message : 'Source Mapping 格式无效。',
          blockId,
          claimId,
        );
      }
    } else {
      section.attributes[key] = value;
    }
  };

  const rootAttributes = new Set([
    'name', 'title', 'domain', 'source', 'document', 'data', 'test', 'runtime', 'interface', 'job', 'evidence',
  ]);
  const evidenceAttributes = [
    'source', 'document', 'data', 'test', 'runtime', 'interface', 'job', 'evidence',
    'sourcerange', 'sourcestartline', 'sourceendline',
    'sourcestartcolumn', 'sourceendcolumn', 'sourcelanguage', 'sourcesymbol', 'sourcerevision',
  ];
  const blockAttributes = new Set(['title', 'objective', 'domain', 'status', ...evidenceAttributes]);
  const claimAttributes = new Set(['status', ...evidenceAttributes]);

  for (let index = 0; index < lines.length; index += 1) {
    const line = document.firstLine + index;
    const raw = lines[index] ?? '';
    const trimmed = raw.trim();

    if (fence) {
      if (claim) { claim.bodyLines.push(raw); claim.bodyStarted = true; }
      else if (block) { block.bodyLines.push(raw); block.bodyStarted = true; }
      else if (logic) { logic.bodyLines.push(raw); logic.bodyStarted = true; }
      if (isFenceEnd(raw, fence)) fence = undefined;
      continue;
    }
    const fenceStart = parseFenceStart(raw);
    if (fenceStart) {
      if (claim) { claim.bodyLines.push(raw); claim.bodyStarted = true; }
      else if (block) { block.bodyLines.push(raw); block.bodyStarted = true; }
      else if (logic) { logic.bodyLines.push(raw); logic.bodyStarted = true; }
      fence = fenceStart;
      continue;
    }

    const heading = /^##\s+@(\S+)\s+(\S+)\s*$/.exec(trimmed);
    if (heading) {
      finishBlock();
      const kind = heading[1]!.toLowerCase();
      const id = heading[2]!.trim().toLowerCase();

      if (kind === 'logic') {
        if (logic) addIssue('duplicate-logic', line, '一个 Markdown 文件只能定义一个 @logic 根定义。');
        else logic = { ...emptyEvidenceSection(), id, line, attributes: {}, bodyLines: [], bodyStarted: false, blocks: [] };
        continue;
      }

      const parsedType = BusinessLogicBlockTypeSchema.safeParse(kind);
      if (!parsedType.success) {
        addIssue('unknown-block', line, '不支持的业务逻辑 block：' + kind);
        continue;
      }
      if (!logic) {
        addIssue('missing-logic', line, '业务逻辑 block 必须位于 @logic 根定义之后。');
        continue;
      }
      block = {
        ...emptyEvidenceSection(),
        id, type: parsedType.data, line, attributes: {}, bodyLines: [], bodyStarted: false,
        claims: [], explicitClaims: false,
      };
      continue;
    }

    const claimHeading = /^###\s+@claim\s+(\S+)\s*$/.exec(trimmed);
    if (claimHeading) {
      finishClaim();
      if (!block) {
        addIssue('unknown-block', line, '@claim 必须位于业务逻辑 block 内。');
        continue;
      }
      block.explicitClaims = true;
      claim = {
        ...emptyEvidenceSection(),
        id: claimHeading[1]!.trim().toLowerCase(),
        line, attributes: {}, bodyLines: [], bodyStarted: false,
      };
      continue;
    }

    if (/^#{2,3}\s+@/.test(trimmed)) {
      finishBlock();
      addIssue('unknown-block', line, '不支持的业务逻辑 block：' + trimmed);
      continue;
    }

    if (!trimmed) {
      if (claim) claim.bodyLines.push(raw);
      else if (block) block.bodyLines.push(raw);
      else if (logic) logic.bodyLines.push(raw);
      continue;
    }

    const attribute = /^([A-Za-z][A-Za-z0-9_-]*)\s*:\s*(.*?)\s*$/.exec(trimmed);
    const active = claim ?? block ?? logic;
    const bodyStarted = claim?.bodyStarted ?? block?.bodyStarted ?? logic?.bodyStarted ?? false;
    if (attribute && active && !bodyStarted) {
      const key = attribute[1]!.toLowerCase();
      const value = attribute[2] ?? '';
      const allowed = claim ? claimAttributes : block ? blockAttributes : rootAttributes;
      if (!allowed.has(key)) {
        addIssue('unknown-attribute', line, '不支持的业务逻辑属性：' + key, block?.id, claim?.id);
      } else {
        setAttribute(active, key, value, line, claim?.id ?? block?.id ?? logic!.id, block?.id, claim?.id);
      }
      continue;
    }

    if (claim) { claim.bodyLines.push(raw); claim.bodyStarted = true; }
    else if (block) { block.bodyLines.push(raw); block.bodyStarted = true; }
    else if (logic) { logic.bodyLines.push(raw); logic.bodyStarted = true; }
  }

  finishBlock();

  if (!logic) {
    addIssue('missing-logic', document.firstLine, '没有找到 ## @logic <id> 根定义。');
    return { issues };
  }

  logic.evidence.forEach((evidence, index) => {
    allEvidence.push({ ...evidence, id: logic!.id + '.evidence-' + (index + 1) });
  });

  // 在 Block / Claim / 根定义的属性全部读取后，统一验证 Source Mapping，避免依赖属性行顺序。
  for (const evidence of allEvidence) {
    const validated = BusinessLogicEvidenceSchema.safeParse(evidence);
    if (!validated.success) {
      for (const issue of validated.error.issues) {
        addIssue(
          'invalid-source-mapping',
          evidence.declaredAtLine ?? document.firstLine,
          issue.message,
        );
      }
    }
  }

  const candidate = {
    schemaVersion: 1 as const,
    id: logic.id,
    name: logic.attributes.name || logic.attributes.title || logic.id,
    ...(logic.attributes.domain ? { domain: logic.attributes.domain } : {}),
    description: logic.bodyLines.join('\n').trim(),
    evidence: allEvidence,
    blocks: logic.blocks,
  };

  const parsed = BusinessLogicDefinitionSchema.safeParse(candidate);
  if (!parsed.success) issues.push(...zodIssuesToBusinessLogicIssues(parsed.error));
  return { ...(parsed.success ? { definition: parsed.data } : {}), issues };
}

/** Markdown → Zod IR → 结构校验。 */
export function parseAndValidateBusinessLogic(markdown: string): ParsedBusinessLogic {
  const parsed = parseBusinessLogicMarkdown(markdown);
  if (!parsed.definition) return parsed;
  return { definition: parsed.definition, issues: [...parsed.issues, ...validateBusinessLogic(parsed.definition)] };
}
