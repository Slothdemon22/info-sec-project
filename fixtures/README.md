# Fixtures

Safe sample inputs used by the tests and the demo. All of them are invented; none describe a real system.

| Kind | Name pattern | Meaning |
|---|---|---|
| good | `good-*.json` | A sound architecture. Must pass validation with no issue and produce no threats |
| adverse | other `*.json` listed as `adverse` | Contains specific, deliberate problems. Each must be reported with the matching rule, not just "unsafe" |
| malformed | listed as `malformed` | Fails schema validation. The server must reject it before analysis |

`manifest.json` lists every fixture with its kind and a one-line summary. A test checks that every
`*.json` file here is listed, so nothing is added without a description.

## Using them

```ts
import good from "../../../fixtures/good-iot.json";
const model = ArchitectureModelSchema.parse(good);
```

The server tests import some of these files directly (`good-architecture`, `missing-boundary`,
`conflicting-controls`, `malformed`), so do not change their content without updating those tests.
Add new fixtures instead of editing existing ones.

## Ground truth

`labels/ground-truth.json` holds, for each fixture, the problems a careful reviewer would report
(`"ID f1"` means information disclosure on element `f1`). It was written from the diagrams, not from
the engine's output, and is used by `npm run evaluate -w @policytwin/engine` to count true
positives, false positives and false negatives. A test checks that every fixture has an entry.
