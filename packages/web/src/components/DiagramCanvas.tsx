import { useEffect, useRef } from "react";
import cytoscape, { type Core, type ElementDefinition, type StylesheetJson } from "cytoscape";
import type { ArchitectureModel } from "@policytwin/shared";
import { DIAGRAM_COLOR } from "../theme";

export interface Selection {
  kind: "component" | "boundary" | "flow";
  id: string;
}

/** Element ids on the canvas are prefixed by kind, so a component and a boundary can share an id. */
export const canvasId = (s: Selection): string => `${s.kind === "component" ? "c" : s.kind === "boundary" ? "b" : "f"}:${s.id}`;
export function parseCanvasId(value: string): Selection | null {
  const [prefix, ...rest] = value.split(":");
  const id = rest.join(":");
  const kind = prefix === "c" ? "component" : prefix === "b" ? "boundary" : prefix === "f" ? "flow" : null;
  return kind && id ? { kind, id } : null;
}

function canvasStyle(dark: boolean): StylesheetJson {
  const text = dark ? "#e6e6e6" : "#1f2937";
  const labelBg = dark ? "#1a1b1e" : "#ffffff";
  return [
    { selector: "node", style: { label: "data(label)", color: text, "font-size": 12, "text-valign": "center", "background-color": DIAGRAM_COLOR.process, "text-wrap": "ellipsis", "text-max-width": "110px" } },
    { selector: "node.datastore", style: { shape: "barrel", "background-color": DIAGRAM_COLOR.datastore } },
    { selector: "node.external", style: { shape: "round-rectangle", "background-color": DIAGRAM_COLOR.external } },
    { selector: ".boundary", style: { shape: "round-rectangle", "background-opacity": 0.06, "background-color": DIAGRAM_COLOR.boundary, "border-style": "dashed", "border-color": DIAGRAM_COLOR.boundary, "border-width": 2, "text-valign": "top", "font-weight": "bold" } },
    { selector: "edge", style: { label: "data(label)", color: text, "font-size": 10, width: 2, "line-color": DIAGRAM_COLOR.flowSecure, "target-arrow-color": DIAGRAM_COLOR.flowSecure, "target-arrow-shape": "triangle", "curve-style": "bezier", "text-background-color": labelBg, "text-background-opacity": 0.8, "text-background-padding": "2px" } },
    { selector: "edge.insecure", style: { "line-color": DIAGRAM_COLOR.flowInsecure, "target-arrow-color": DIAGRAM_COLOR.flowInsecure, "line-style": "dashed" } },
    { selector: ":selected", style: { "border-width": 3, "border-color": DIAGRAM_COLOR.selected, "overlay-color": DIAGRAM_COLOR.selected, "overlay-opacity": 0.15 } },
  ] as StylesheetJson;
}

/** What should be on the canvas for a model, keyed by canvas id. */
export function desiredElements(model: ArchitectureModel): Map<string, ElementDefinition> {
  const out = new Map<string, ElementDefinition>();
  const known = new Set(model.components.map((c) => c.id));
  for (const b of model.boundaries) out.set(`b:${b.id}`, { group: "nodes", data: { id: `b:${b.id}`, label: b.name }, classes: "boundary" });
  for (const c of model.components) {
    const parent = c.boundaryId && model.boundaries.some((b) => b.id === c.boundaryId) ? `b:${c.boundaryId}` : undefined;
    out.set(`c:${c.id}`, { group: "nodes", data: { id: `c:${c.id}`, label: c.name, parent }, classes: c.type });
  }
  for (const f of model.flows) {
    if (!known.has(f.from) || !known.has(f.to)) continue; // a dangling flow cannot be drawn
    out.set(`f:${f.id}`, { group: "edges", data: { id: `f:${f.id}`, source: `c:${f.from}`, target: `c:${f.to}`, label: f.label ?? f.protocol }, classes: f.encrypted ? "secure" : "insecure" });
  }
  return out;
}

/**
 * Brings the canvas in line with the model, changing as little as possible so the layout does not
 * jump while someone edits. Returns true when elements were added, removed or moved.
 */
export function syncCanvas(cy: Core, model: ArchitectureModel): boolean {
  const wanted = desiredElements(model);
  let structural = false;
  cy.batch(() => {
    cy.elements().forEach((el) => {
      if (!wanted.has(el.id())) {
        el.remove();
        structural = true;
      }
    });
    // Boundaries first, then components, then flows, so parents and endpoints exist.
    for (const order of ["b:", "c:", "f:"]) {
      for (const [id, def] of wanted) {
        if (!id.startsWith(order)) continue;
        const existing = cy.getElementById(id);
        if (existing.empty()) {
          cy.add(def);
          structural = true;
          continue;
        }
        existing.data("label", def.data.label);
        existing.classes(def.classes ?? "");
        if (order === "c:" && (existing.data("parent") ?? undefined) !== (def.data.parent ?? undefined)) {
          existing.move({ parent: (def.data.parent as string | undefined) ?? null });
          structural = true;
        }
      }
    }
  });
  return structural;
}

export interface DiagramCanvasProps {
  model: ArchitectureModel;
  selected: Selection | null;
  onSelect: (selection: Selection | null) => void;
  dark: boolean;
}

export function DiagramCanvas({ model, selected, onSelect, dark }: DiagramCanvasProps) {
  const container = useRef<HTMLDivElement>(null);
  const cyRef = useRef<Core | null>(null);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;

  useEffect(() => {
    if (!container.current) return;
    const cy = cytoscape({ container: container.current, style: canvasStyle(dark), wheelSensitivity: 0.3, boxSelectionEnabled: false });
    cy.on("tap", (e) => {
      if (e.target === cy) return onSelectRef.current(null);
      onSelectRef.current(parseCanvasId(String(e.target.id())));
    });
    cyRef.current = cy;
    return () => {
      cy.destroy();
      cyRef.current = null;
    };
  }, []);

  useEffect(() => {
    cyRef.current?.style(canvasStyle(dark));
  }, [dark]);

  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    const first = cy.elements().empty();
    if (syncCanvas(cy, model)) cy.layout({ name: "cose", animate: false, fit: first, padding: 30 }).run();
  }, [model]);

  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    cy.elements(":selected").unselect();
    if (selected) cy.getElementById(canvasId(selected)).select();
  }, [selected, model]);

  return (
    <div
      ref={container}
      role="img"
      aria-label={`Data flow diagram of ${model.name}. The same content is available as tables in the Catalogue tab.`}
      style={{ width: "100%", height: "min(65vh, 560px)", border: "1px solid var(--mantine-color-default-border)", borderRadius: 8 }}
    />
  );
}
