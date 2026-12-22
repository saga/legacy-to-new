export interface RelationAssertion {
  source: string;
  target: string;
  type: string;
}

export interface RelationQualityMetrics {
  expected: number;
  predicted: number;
  truePositive: number;
  falsePositive: number;
  falseNegative: number;
  precision: number;
  recall: number;
  f1: number;
}

function relationKey(value: RelationAssertion): string {
  return [value.type.trim().toLowerCase(), value.source.trim(), value.target.trim()].join("\\u0000");
}

/** 按去重后的关系三元组计算精确率、召回率与 F1，不把未知关系算作负例。 */
export function evaluateRelationQuality(
  expectedRelations: readonly RelationAssertion[],
  predictedRelations: readonly RelationAssertion[],
): RelationQualityMetrics {
  const expected = new Set(expectedRelations.map(relationKey));
  const predicted = new Set(predictedRelations.map(relationKey));
  let truePositive = 0;
  for (const key of predicted) if (expected.has(key)) truePositive += 1;
  const falsePositive = predicted.size - truePositive;
  const falseNegative = expected.size - truePositive;
  const precision = predicted.size === 0 ? (expected.size === 0 ? 1 : 0) : truePositive / predicted.size;
  const recall = expected.size === 0 ? 1 : truePositive / expected.size;
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
  return {
    expected: expected.size, predicted: predicted.size, truePositive, falsePositive, falseNegative,
    precision, recall, f1,
  };
}
