# Threat table (owner: account 4)

Minimum 8 threats mapped to mitigations. Fill in with evidence links (test, screenshot, log excerpt).

| # | Threat | STRIDE | Mitigation | Evidence |
|---|---|---|---|---|
| 1 | Credential stuffing on login | Spoofing | argon2 hashing, rate limit, lockout | TODO |
| 2 | Session hijacking | Spoofing | HttpOnly/SameSite cookies, expiry | TODO |
| 3 | CSRF on state-changing routes | Tampering | CSRF tokens | TODO |
| 4 | SQL injection | Tampering | Prepared statements, zod validation | TODO |
| 5 | Audit log tampering | Repudiation | Append-only triggers, hash chain | TODO |
| 6 | Secret leakage in logs/errors | Information Disclosure | Redaction, generic errors | TODO |
| 7 | Oversized/malformed upload | Denial of Service | Size limit, schema validation | TODO |
| 8 | Viewer accessing admin data | Elevation of Privilege | Server-side RBAC, generic denial | TODO |
