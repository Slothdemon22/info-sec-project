# Rule catalogue

> Generated from the rule set by `npm run docs -w @policytwin/engine`. Do not edit by hand; a test fails if it is out of date.

Rule set **1.1.0** (id `1.1.0+37f7d8983382`). The id is the version plus the start of a SHA-256 hash of every rule and parameter listed below, so a stored result can always be tied to the exact rules that produced it.

## How a finding is made

1. **Validate** the model structure (dangling references, duplicate ids, orphan components, missing trust boundaries).
2. **Match rules.** Each rule looks at one data flow or one component and either says nothing or raises a threat with a likelihood, an impact and a reason.
3. **Score** each threat as likelihood × impact (1 to 25) and give it a severity from the thresholds.
4. **Reduce** the likelihood for controls already in place to get the residual risk.
5. **Explain** every threat: the facts, the rule, the score working, what already helps and what to do.

## Rules

| Rule | STRIDE category | Looks at | Fires when | Controls that address it |
| --- | --- | --- | --- | --- |
| `STRIDE-D-001` | DenialOfService | component | A process that receives traffic from an external party across a boundary has no rate limiting, firewall or gateway. | `rate-limiting`, `waf`, `ddos-protection`, `load-balancer`, `api-gateway` |
| `STRIDE-D-002` | DenialOfService | component | A datastore used by 3 or more components has no backup, replication or high availability. | `backup`, `replication`, `high-availability` |
| `STRIDE-E-001` | ElevatedPrivilege | component | A process has no access or hardening controls mapped. | `least-privilege`, `sandbox` |
| `STRIDE-E-002` | ElevatedPrivilege | component | A process handling confidential or restricted data has no control limiting its privileges. | `least-privilege`, `rbac`, `abac`, `sandbox` |
| `STRIDE-E-003` | ElevatedPrivilege | data flow | An external party reaches a datastore directly, with no process in between to enforce access rules. | `api-gateway`, `rbac` |
| `STRIDE-ID-001` | InformationDisclosure | data flow | A flow crosses a trust boundary without encryption. | `tls`, `mtls` |
| `STRIDE-ID-002` | InformationDisclosure | component | A datastore holding confidential or restricted data has no controls mapped at all. | `encryption-at-rest`, `least-privilege` |
| `STRIDE-ID-003` | InformationDisclosure | data flow | A flow carrying confidential or restricted data is unencrypted, even inside one boundary. | `tls`, `mtls` |
| `STRIDE-ID-004` | InformationDisclosure | component | A datastore with confidential or restricted data has controls, but none that protect it at rest. | `encryption-at-rest`, `disk-encryption`, `tokenization`, `field-encryption` |
| `STRIDE-R-001` | Repudiation | component | A process handling confidential or restricted data has no audit logging. | `audit-logging`, `logging`, `siem` |
| `STRIDE-R-002` | Repudiation | data flow | An external party sends confidential or restricted data to a component that keeps no audit trail. | `audit-logging`, `logging`, `siem` |
| `STRIDE-S-001` | Spoofing | data flow | A flow crosses a trust boundary without authenticating the peer. | `mtls`, `mfa` |
| `STRIDE-S-002` | Spoofing | data flow | A flow carrying confidential or restricted data is unauthenticated, even inside one boundary. | `mtls`, `rbac` |
| `STRIDE-S-003` | Spoofing | data flow | An external party sends data without authenticating, even when it sits in the same boundary. | `mfa`, `api-gateway` |
| `STRIDE-T-001` | Tampering | data flow | A flow crosses a trust boundary without transport protection. | `tls`, `mtls` |
| `STRIDE-T-002` | Tampering | component | A datastore with confidential or restricted data has no control that protects its integrity. | `integrity-checks`, `least-privilege`, `input-validation`, `code-signing`, `immutable-storage` |

## What each rule means

| Rule | What could go wrong | What to do |
| --- | --- | --- |
| `STRIDE-D-001` | One client could flood this process with requests and make it unavailable to everyone. | Add rate limiting, a web application firewall or an API gateway in front of the process. |
| `STRIDE-D-002` | Several components depend on this datastore, so its failure stops them all. | Add backups with tested restores, replication or a high-availability setup. |
| `STRIDE-E-001` | Nothing limits what this process can do, so a flaw in it could give an attacker wide access. | Map access and hardening controls to this process, starting with least privilege. |
| `STRIDE-E-002` | A compromise of this process would give access to everything it can reach, including sensitive data. | Limit its privileges (least privilege, role-based access control or sandboxing). |
| `STRIDE-E-003` | An outside party reaches stored data directly, with no process in between to check what it may do. | Put a process or API gateway in front of the datastore that enforces authorization. Remove the direct flow from the model once it is gone. |
| `STRIDE-ID-001` | Anyone on the network path between the two ends could read this data. | Encrypt the flow (TLS, or mutual TLS between services). Set the flow to encrypted in the model once it is. |
| `STRIDE-ID-002` | Sensitive stored data has no protection at all, so one mistake or breach exposes it. | Map controls to this datastore, starting with encryption at rest and least privilege. |
| `STRIDE-ID-003` | Sensitive data crosses the network unencrypted, so anyone on the same segment can read it. | Encrypt this flow even though it stays inside one boundary. Set the flow to encrypted in the model once it is. |
| `STRIDE-ID-004` | Stolen disks, snapshots or backups would reveal the sensitive data in clear text. | Add encryption at rest (or tokenization or field-level encryption) for this datastore. |
| `STRIDE-R-001` | Actions on sensitive data cannot be traced to a person or system, so they could be denied later. | Add audit logging that records who did what and when, and protect the logs from change. |
| `STRIDE-R-002` | An outside party's actions on sensitive data leave no trail. | Add audit logging at the receiving component for everything this party does. |
| `STRIDE-S-001` | A party on the other side of the boundary could pretend to be the legitimate peer. | Authenticate the peer on this flow (mutual TLS, tokens or signed requests). Set the flow to authenticated in the model once it is. |
| `STRIDE-S-002` | A compromised neighbour could impersonate either end and read or feed sensitive data. | Authenticate both ends of this flow even though it stays inside one boundary. |
| `STRIDE-S-003` | An outside party is trusted without proving who it is. | Require the sender to authenticate (credentials, multi-factor authentication or an API gateway). |
| `STRIDE-T-001` | Someone on the network path could change the data while it is in transit. | Add transport protection (TLS or mutual TLS) so changes are detected. Set the flow to encrypted in the model once it is. |
| `STRIDE-T-002` | Stored data could be altered without anyone noticing. | Add integrity checks, restrict who can write (least privilege), or use immutable storage. |

## Scoring

Impact depends on how sensitive the data is. Attacks on the system itself never rate below medium.

| Classification | Impact | Impact for attacks on the system |
| --- | ---: | ---: |
| public | 2 | 3 |
| internal | 3 | 3 |
| confidential | 4 | 4 |
| restricted | 5 | 5 |

Severity bands under the default thresholds (they can be changed by an administrator; every stored result keeps the thresholds it used):

| Severity | Score range |
| --- | --- |
| low | 1 to 5 |
| medium | 6 to 11 |
| high | 12 to 19 |
| critical | 20 to 25 |

## Residual risk

A control lowers the **likelihood** of the kinds of threat it addresses, never the impact. Independent controls combine as `1 − (1 − r₁)(1 − r₂)…`, and the total reduction is capped at 80%, so nothing is ever treated as risk-free. The residual likelihood is rounded and never below 1.

## Controls

| Control | Name | Lowers the likelihood of | References |
| --- | --- | --- | --- |
| `tls` | Transport encryption (TLS) | InformationDisclosure 30%, Tampering 30% | NIST SP 800-53 SC-8; OWASP ASVS V9 |
| `mtls` | Mutual TLS | Spoofing 50%, InformationDisclosure 30%, Tampering 30% | NIST SP 800-53 SC-8, IA-3 |
| `mfa` | Multi-factor authentication | Spoofing 50%, ElevatedPrivilege 20% | NIST SP 800-53 IA-2(1); OWASP ASVS V2 |
| `rbac` | Role-based access control | Spoofing 20%, ElevatedPrivilege 40% | NIST SP 800-53 AC-2, AC-3; OWASP ASVS V4 |
| `abac` | Attribute-based access control | ElevatedPrivilege 40% | NIST SP 800-162 |
| `api-gateway` | API gateway | Spoofing 20%, DenialOfService 30% | OWASP API Security Top 10 |
| `least-privilege` | Least privilege | InformationDisclosure 20%, Tampering 30%, ElevatedPrivilege 50% | NIST SP 800-53 AC-6; CIS Controls v8 6 |
| `sandbox` | Sandboxing | ElevatedPrivilege 50% | NIST SP 800-53 SC-39 |
| `secure-boot` | Secure boot | Tampering 20%, ElevatedPrivilege 20% | NIST SP 800-193 |
| `encryption-at-rest` | Encryption at rest | InformationDisclosure 50% | NIST SP 800-53 SC-28; OWASP ASVS V6 |
| `disk-encryption` | Full-disk encryption | InformationDisclosure 40% | NIST SP 800-53 SC-28(1) |
| `field-encryption` | Field-level encryption | InformationDisclosure 50% | NIST SP 800-53 SC-28 |
| `tokenization` | Tokenization | InformationDisclosure 50% | PCI DSS requirement 3 |
| `integrity-checks` | Integrity checks | Tampering 50% | NIST SP 800-53 SI-7 |
| `code-signing` | Code signing | Tampering 40% | NIST SP 800-53 SI-7(15) |
| `immutable-storage` | Immutable storage | Tampering 50% | NIST SP 800-53 AU-9 |
| `input-validation` | Input validation | Tampering 30%, ElevatedPrivilege 20% | OWASP ASVS V5; CWE-20 |
| `waf` | Web application firewall | Tampering 20%, DenialOfService 40% | OWASP Top 10; NIST SP 800-53 SC-7 |
| `rate-limiting` | Rate limiting | DenialOfService 50% | OWASP API Security Top 10; NIST SP 800-53 SC-5 |
| `ddos-protection` | DDoS protection | DenialOfService 60% | NIST SP 800-53 SC-5 |
| `load-balancer` | Load balancer | DenialOfService 40% | NIST SP 800-53 SC-5 |
| `backup` | Backups | DenialOfService 30% | NIST SP 800-53 CP-9 |
| `replication` | Replication | DenialOfService 40% | NIST SP 800-53 CP-6 |
| `high-availability` | High availability | DenialOfService 50% | NIST SP 800-53 CP-10 |
| `audit-logging` | Audit logging | Repudiation 60% | NIST SP 800-53 AU-2, AU-12; OWASP ASVS V7 |
| `logging` | Application logging | Repudiation 40% | NIST SP 800-53 AU-2 |
| `siem` | Security monitoring (SIEM) | Repudiation 50% | NIST SP 800-53 SI-4, AU-6 |

The references are informative pointers, not compliance claims.

## Conflicting controls

Pairs that must not be applied to the same component. The list is configurable and validated.

| Control A | Control B | Why |
| --- | --- | --- |
| `allow-all` | `deny-all` | Allow-all and deny-all policies contradict each other. |
| `plaintext-logging` | `pii-redaction` | Plaintext logging defeats PII redaction. |
| `no-auth` | `mfa` | Disabling authentication contradicts requiring multi-factor authentication. |
| `http-only` | `tls` | Plain HTTP only contradicts transport encryption. |
| `unencrypted-storage` | `encryption-at-rest` | Unencrypted storage contradicts encryption at rest. |

## Known limits

- Rules look for the **presence of good controls**, not for harmful ones. A component carrying `allow-all` still counts as having controls (the conflict is reported separately).
- Controls are matched **by name**. A control with a different name has no effect on the analysis.
- `encrypted` and `authenticated` on a flow are taken **as stated**; the engine cannot check that they are true.
- A flow counts as crossing a trust boundary when its ends are in different boundaries **or when either boundary is unknown**.
- Likelihood values are fixed per rule. They are not derived from threat intelligence or from the age of a system.
- See [EVALUATION.md](EVALUATION.md) for measured false positives and false negatives.

