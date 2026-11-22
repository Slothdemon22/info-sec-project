# Release checklist

Owner: account 4. Tick every item for the commit being released. An item that cannot be ticked
is a reason to stop, not to explain.

## Code and tests

- [ ] `npm run typecheck` is clean
- [ ] `npm run lint` shows no errors
- [ ] `npm test` passes, including the required suites (T1 to T6, T-final)
- [ ] `npm run test:e2e` passes in a real browser
- [ ] `npm run build` succeeds
- [ ] CI is green on the commit (Checks on both Node versions, Browser smoke test, Security scans, CodeQL)

## Security

- [ ] `npm run security:scan` passes (secret scan, static checks, audit policy)
- [ ] `.audit-allow.json` is empty, or every entry has a reason and a date that has not passed
- [ ] No open Dependabot or CodeQL alert of high or critical severity
- [ ] No token, password or `.env` in the repository or in the image (`git ls-files | grep -E 'secrets|\.env$'` prints nothing)
- [ ] Tokens that were shared during development have been revoked or replaced
- [ ] The rule set version was raised if any rule changed, and the golden record updated on purpose

## Evidence and documents

- [ ] `npm run evidence` was run on this commit and `docs/evidence/RESULTS.md` is committed with no failures
- [ ] `npm run screenshots` was run if the interface changed
- [ ] `docs/engine/RULES.md` and `docs/engine/EVALUATION.md` are current (their tests fail otherwise)
- [ ] `docs/threat-table.md` still matches what is built; every threat has a test
- [ ] `docs/API.md` lists every endpoint (the role-matrix test fails if a route is missing)
- [ ] `docs/report/FINAL-REPORT.md` figures match the results (a test checks this)

## Packaging and recovery

- [ ] `npm run start:all` works from a clean clone with only Docker and Node installed
- [ ] `docker compose --profile app up -d --build --wait` starts the application image
- [ ] The image runs as a non-root user and contains no `.env` or `secrets`
- [ ] A backup was restored once into an empty database and the audit log verified
- [ ] `npm run admin:reset` was tried on a test account

## Release

- [ ] Version number and date set in `package.json` and the release notes
- [ ] The commit is tagged and the tag pushed
- [ ] The first administrator's password in any shared environment was changed from the generated one
