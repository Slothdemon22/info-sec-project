import type { ArchitectureModel, StrideCategory, Threat } from "@policytwin/shared";
import {
  AT_REST_CONTROLS, AUDIT_CONTROLS, AVAILABILITY_CONTROLS, DOS_CONTROLS, INTEGRITY_CONTROLS, PRIVILEGE_CONTROLS,
} from "./stride";

/**
 * The controls the engine knows about: what each one is, which kinds of threat it lowers (and by
 * how much), and where to read more. The references are informative pointers to well-known
 * frameworks, not compliance claims.
 */

export interface ControlDef {
  id: string;
  name: string;
  description: string;
  /** Likelihood reduction per STRIDE category, from 0 (nothing) to 1 (everything). */
  effect: Partial<Record<StrideCategory, number>>;
  references: string[];
}

export const CONTROLS: readonly ControlDef[] = [
  { id: "tls", name: "Transport encryption (TLS)", description: "Encrypts data in transit so it cannot be read or altered on the network.", effect: { InformationDisclosure: 0.3, Tampering: 0.3 }, references: ["NIST SP 800-53 SC-8", "OWASP ASVS V9"] },
  { id: "mtls", name: "Mutual TLS", description: "Both ends prove their identity with certificates, and the connection is encrypted.", effect: { Spoofing: 0.5, InformationDisclosure: 0.3, Tampering: 0.3 }, references: ["NIST SP 800-53 SC-8, IA-3"] },
  { id: "mfa", name: "Multi-factor authentication", description: "Requires a second proof of identity, so a stolen password alone is not enough.", effect: { Spoofing: 0.5, ElevatedPrivilege: 0.2 }, references: ["NIST SP 800-53 IA-2(1)", "OWASP ASVS V2"] },
  { id: "rbac", name: "Role-based access control", description: "Grants permissions through roles, so each identity can do only what its role allows.", effect: { Spoofing: 0.2, ElevatedPrivilege: 0.4 }, references: ["NIST SP 800-53 AC-2, AC-3", "OWASP ASVS V4"] },
  { id: "abac", name: "Attribute-based access control", description: "Decides access from attributes of the user, the data and the context.", effect: { ElevatedPrivilege: 0.4 }, references: ["NIST SP 800-162"] },
  { id: "api-gateway", name: "API gateway", description: "A single, hardened entry point that authenticates callers and limits traffic.", effect: { Spoofing: 0.2, DenialOfService: 0.3 }, references: ["OWASP API Security Top 10"] },
  { id: "least-privilege", name: "Least privilege", description: "Each process and account gets only the access it needs, limiting the damage of a compromise.", effect: { InformationDisclosure: 0.2, Tampering: 0.3, ElevatedPrivilege: 0.5 }, references: ["NIST SP 800-53 AC-6", "CIS Controls v8 6"] },
  { id: "sandbox", name: "Sandboxing", description: "Runs the process in an isolated environment so a compromise cannot reach the host.", effect: { ElevatedPrivilege: 0.5 }, references: ["NIST SP 800-53 SC-39"] },
  { id: "secure-boot", name: "Secure boot", description: "Only signed, unmodified firmware and software starts on the device.", effect: { Tampering: 0.2, ElevatedPrivilege: 0.2 }, references: ["NIST SP 800-193"] },
  { id: "encryption-at-rest", name: "Encryption at rest", description: "Stored data is encrypted, so stolen storage or backups reveal nothing.", effect: { InformationDisclosure: 0.5 }, references: ["NIST SP 800-53 SC-28", "OWASP ASVS V6"] },
  { id: "disk-encryption", name: "Full-disk encryption", description: "The whole storage volume is encrypted.", effect: { InformationDisclosure: 0.4 }, references: ["NIST SP 800-53 SC-28(1)"] },
  { id: "field-encryption", name: "Field-level encryption", description: "Sensitive fields are encrypted individually, even from administrators of the store.", effect: { InformationDisclosure: 0.5 }, references: ["NIST SP 800-53 SC-28"] },
  { id: "tokenization", name: "Tokenization", description: "Sensitive values are replaced by meaningless tokens; the real values live in a vault.", effect: { InformationDisclosure: 0.5 }, references: ["PCI DSS requirement 3"] },
  { id: "integrity-checks", name: "Integrity checks", description: "Hashes or signatures reveal when stored data has been altered.", effect: { Tampering: 0.5 }, references: ["NIST SP 800-53 SI-7"] },
  { id: "code-signing", name: "Code signing", description: "Only code signed by a trusted party is accepted and run.", effect: { Tampering: 0.4 }, references: ["NIST SP 800-53 SI-7(15)"] },
  { id: "immutable-storage", name: "Immutable storage", description: "Data can be appended but not changed or deleted.", effect: { Tampering: 0.5 }, references: ["NIST SP 800-53 AU-9"] },
  { id: "input-validation", name: "Input validation", description: "All input is checked against what is expected before it is used.", effect: { Tampering: 0.3, ElevatedPrivilege: 0.2 }, references: ["OWASP ASVS V5", "CWE-20"] },
  { id: "waf", name: "Web application firewall", description: "Filters malicious requests before they reach the application.", effect: { Tampering: 0.2, DenialOfService: 0.4 }, references: ["OWASP Top 10", "NIST SP 800-53 SC-7"] },
  { id: "rate-limiting", name: "Rate limiting", description: "Caps how many requests one client can make, so one client cannot exhaust the service.", effect: { DenialOfService: 0.5 }, references: ["OWASP API Security Top 10", "NIST SP 800-53 SC-5"] },
  { id: "ddos-protection", name: "DDoS protection", description: "Absorbs or filters floods of traffic upstream of the service.", effect: { DenialOfService: 0.6 }, references: ["NIST SP 800-53 SC-5"] },
  { id: "load-balancer", name: "Load balancer", description: "Spreads traffic over several instances so one cannot be overwhelmed.", effect: { DenialOfService: 0.4 }, references: ["NIST SP 800-53 SC-5"] },
  { id: "backup", name: "Backups", description: "Regular, tested copies allow recovery after loss or corruption.", effect: { DenialOfService: 0.3 }, references: ["NIST SP 800-53 CP-9"] },
  { id: "replication", name: "Replication", description: "Data is kept on more than one node, so one failure does not stop the service.", effect: { DenialOfService: 0.4 }, references: ["NIST SP 800-53 CP-6"] },
  { id: "high-availability", name: "High availability", description: "Redundant components take over automatically when one fails.", effect: { DenialOfService: 0.5 }, references: ["NIST SP 800-53 CP-10"] },
  { id: "audit-logging", name: "Audit logging", description: "Security-relevant actions are recorded with who, what and when, in a tamper-resistant way.", effect: { Repudiation: 0.6 }, references: ["NIST SP 800-53 AU-2, AU-12", "OWASP ASVS V7"] },
  { id: "logging", name: "Application logging", description: "Events are logged for later investigation.", effect: { Repudiation: 0.4 }, references: ["NIST SP 800-53 AU-2"] },
  { id: "siem", name: "Security monitoring (SIEM)", description: "Logs are collected centrally and watched for suspicious activity.", effect: { Repudiation: 0.5 }, references: ["NIST SP 800-53 SI-4, AU-6"] },
];

const BY_ID = new Map(CONTROLS.map((c) => [c.id, c]));

/** Likelihood reduction per control and category, derived from the catalogue. */
export const CONTROL_EFFECT: Readonly<Record<string, Partial<Record<StrideCategory, number>>>> = Object.fromEntries(
  CONTROLS.map((c) => [c.id, c.effect]),
);

export const describeControl = (id: string): ControlDef | undefined => BY_ID.get(id);
export const isKnownControl = (id: string): boolean => BY_ID.has(id);

/** Control ids used in a model that the catalogue does not know (they have no effect on the analysis). */
export function unknownControls(model: ArchitectureModel): string[] {
  return [...new Set(model.components.flatMap((c) => c.controls).filter((id) => !BY_ID.has(id)))].sort();
}

/** The controls that address each rule, in order of preference. Built from the same lists the rules read. */
export const RULE_CONTROLS: Readonly<Record<string, readonly string[]>> = {
  "STRIDE-ID-001": ["tls", "mtls"],
  "STRIDE-ID-002": ["encryption-at-rest", "least-privilege"],
  "STRIDE-ID-003": ["tls", "mtls"],
  "STRIDE-ID-004": AT_REST_CONTROLS,
  "STRIDE-T-001": ["tls", "mtls"],
  "STRIDE-T-002": INTEGRITY_CONTROLS,
  "STRIDE-S-001": ["mtls", "mfa"],
  "STRIDE-S-002": ["mtls", "rbac"],
  "STRIDE-S-003": ["mfa", "api-gateway"],
  "STRIDE-R-001": AUDIT_CONTROLS,
  "STRIDE-R-002": AUDIT_CONTROLS,
  "STRIDE-D-001": DOS_CONTROLS,
  "STRIDE-D-002": AVAILABILITY_CONTROLS,
  "STRIDE-E-001": ["least-privilege", "sandbox"],
  "STRIDE-E-002": PRIVILEGE_CONTROLS,
  "STRIDE-E-003": ["api-gateway", "rbac"],
};

export interface ControlRef {
  id: string;
  name: string;
}

export interface ControlMapping {
  threatId: string;
  ruleId: string;
  subjectId: string;
  category: StrideCategory;
  /** Controls already on the subject (or on both ends of a flow) that lower this kind of threat. */
  present: ControlRef[];
  /** Controls that would address this threat and are not there yet. */
  recommended: ControlRef[];
}

const ref = (id: string): ControlRef => ({ id, name: BY_ID.get(id)?.name ?? id });

/** FR-5: links every threat to the controls that already help and the ones that would close the gap. */
export function mapControls(model: ArchitectureModel, threats: Threat[]): ControlMapping[] {
  const componentById = new Map(model.components.map((c) => [c.id, c]));
  return threats.map((t) => {
    const flow = model.flows.find((f) => f.id === t.subjectId);
    const ids = componentById.has(t.subjectId) ? [t.subjectId] : flow ? [flow.from, flow.to] : [];
    const onSubject = new Set(ids.flatMap((id) => componentById.get(id)?.controls ?? []));

    const present = [...onSubject].filter((id) => BY_ID.get(id)?.effect[t.category]).sort().map(ref);
    const recommended = (RULE_CONTROLS[t.evidence.ruleId] ?? []).filter((id) => !onSubject.has(id)).map(ref);
    return { threatId: t.id, ruleId: t.evidence.ruleId, subjectId: t.subjectId, category: t.category, present, recommended };
  });
}
