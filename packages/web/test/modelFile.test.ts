import { describe, expect, it } from "vitest";
import { MAX_IMPORT_BYTES, checkModelFile, checkModelName, parseModelText } from "../src/lib/modelFile";
import { formatWhen, plural } from "../src/lib/format";
import { SAMPLES } from "../src/lib/samples";
import { validateModel, generateThreats } from "@policytwin/engine";

describe("checkModelFile", () => {
  it("accepts a .json file of reasonable size", () => {
    expect(checkModelFile({ name: "my model (v2).json", size: 5000 })).toBeNull();
    expect(checkModelFile({ name: "MODEL.JSON", size: 1 })).toBeNull();
    expect(checkModelFile({ name: "a.json", size: MAX_IMPORT_BYTES })).toBeNull();
  });

  it("refuses other types and odd names", () => {
    for (const name of ["model.exe", "model.json.sh", "model", ".json", "../x.json", "a/b.json", "a\\b.json", "x".repeat(120) + ".json", "<script>.json"]) {
      expect(checkModelFile({ name, size: 10 }), name).toMatch(/\.json file/);
    }
  });

  it("refuses empty and oversized files", () => {
    expect(checkModelFile({ name: "a.json", size: 0 })).toBe("That file is empty.");
    expect(checkModelFile({ name: "a.json", size: MAX_IMPORT_BYTES + 1 })).toMatch(/too large.*240 KB/);
  });
});

describe("parseModelText", () => {
  it("parses a JSON object", () => {
    expect(parseModelText('{"name":"x"}')).toEqual({ ok: true, value: { name: "x" } });
  });
  it("rejects invalid JSON and anything that is not an object", () => {
    expect(parseModelText("{ nope")).toEqual({ ok: false, error: "The file is not valid JSON." });
    expect(parseModelText("")).toMatchObject({ ok: false });
    for (const text of ["[1,2]", "42", '"text"', "null", "true"]) expect(parseModelText(text), text).toEqual({ ok: false, error: "The file must contain a JSON object describing the model." });
  });
});

describe("checkModelName", () => {
  it("allows 1 to 120 characters after trimming", () => {
    expect(checkModelName("A")).toBeNull();
    expect(checkModelName("  padded  ")).toBeNull();
    expect(checkModelName("x".repeat(120))).toBeNull();
  });
  it("explains what is wrong", () => {
    expect(checkModelName("")).toBe("Enter a name.");
    expect(checkModelName("   ")).toBe("Enter a name.");
    expect(checkModelName("x".repeat(121))).toBe("Use at most 120 characters.");
  });
});

describe("format helpers", () => {
  it("formats dates and falls back to the raw text", () => {
    expect(formatWhen("2026-11-18T15:00:00Z", "en-GB")).toMatch(/18 Nov 2026/);
    expect(formatWhen("not a date")).toBe("not a date");
  });
  it("pluralises", () => {
    expect([plural(1, "flow"), plural(2, "flow"), plural(0, "thing"), plural(3, "analysis", "analyses")]).toEqual(["1 flow", "2 flows", "0 things", "3 analyses"]);
  });
});

describe("samples", () => {
  it("are valid models with distinct ids and labels", () => {
    expect(SAMPLES.length).toBeGreaterThanOrEqual(5);
    expect(new Set(SAMPLES.map((s) => s.id)).size).toBe(SAMPLES.length);
    expect(new Set(SAMPLES.map((s) => s.label)).size).toBe(SAMPLES.length);
  });
  it("include sound designs without threats and flawed ones with threats", () => {
    for (const s of SAMPLES.filter((x) => x.id.startsWith("good-"))) {
      expect(validateModel(s.model), s.id).toEqual([]);
      expect(generateThreats(s.model), s.id).toEqual([]);
    }
    for (const s of SAMPLES.filter((x) => x.id.startsWith("bad-"))) expect(generateThreats(s.model).length, s.id).toBeGreaterThan(0);
  });
});
