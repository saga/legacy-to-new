export function findUnansweredPreflightFields(artifact: string): string[] {
  const pattern = /^\s*-\s*\*\*[^*]+\*\*\s*:?\s*UNANSWERED\s*$/;
  return artifact.split(/\r?\n/).filter((line) => pattern.test(line));
}
