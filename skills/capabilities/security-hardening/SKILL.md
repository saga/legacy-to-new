---
name: security-hardening
description: Assess legacy security risks and prepare a reviewed, human-applied remediation patch without exposing secrets.
metadata:
  kind: capability
---

# Security Hardening

1. Quarantine secret-bearing paths and values before scanning, logging, reporting, or sending excerpts to a model. Secret values must never appear in prompts, telemetry, command output, or committed evidence.
2. Inventory trust boundaries, authentication and authorization, input validation, deserialization, file/path handling, cryptographic use, dependency exposure, logging, and operational configuration.
3. Use deterministic scanners and repository metadata where possible. The LLM may triage context and explain exploitability; it is not a substitute for static analyzers or dependency scanners.
4. For each finding, record a stable ID, severity, confidence, affected path/lines, attack preconditions, impact, evidence, and recommended remediation.
5. Separate confirmed vulnerabilities, potential vulnerabilities, hardening opportunities, and tool limitations. Do not overstate scanner output.
6. Prepare a minimal patch only after a human reviews the finding and scope. The patch is an artifact for the owner to apply; do not auto-apply it to the legacy source.
7. Re-run the relevant security checks and regression tests against the patched copy. Record coverage gaps and residual risk.

Required output: `SECURITY_FINDINGS.md` and, where approved, a reviewable patch stored outside the source tree. Never put secrets in the findings file; redact values and retain only safe locations or fingerprints.
