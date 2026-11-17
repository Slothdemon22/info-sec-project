import type { ArchitectureModel, Component, DataFlow, TrustBoundary } from "@policytwin/shared";

/**
 * Owner: account 3. Editing a model, as pure functions: each one takes a model and returns a new
 * model, never changing the old one. That makes undo trivial and the logic easy to test. The
 * server checks everything again when the draft is saved.
 */

export const LIMITS = { components: 500, boundaries: 100, flows: 2000 } as const;
export const NAME_MAX = 120;

export type EditorErrorCode = "LIMIT" | "NAME" | "NOT_FOUND" | "INVALID";

export class EditorError extends Error {
  constructor(public readonly code: EditorErrorCode, message: string) {
    super(message);
    this.name = "EditorError";
  }
}

export function cleanName(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length === 0) throw new EditorError("NAME", "Enter a name.");
  if (trimmed.length > NAME_MAX) throw new EditorError("NAME", `Use at most ${NAME_MAX} characters.`);
  return trimmed;
}

/** An id the server accepts (letters, digits, - and _, up to 64) that is not in `taken`. */
export function slugId(base: string, taken: Iterable<string>, fallback = "item"): string {
  const used = new Set(taken);
  const slug = base
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "") // drop accents instead of splitting the word
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase()
    .slice(0, 48)
    .replace(/-+$/g, "");
  const root = slug || fallback;
  if (!used.has(root)) return root;
  for (let n = 2; ; n++) {
    const candidate = `${root}-${n}`;
    if (!used.has(candidate)) return candidate;
  }
}

const ids = (items: { id: string }[]) => items.map((i) => i.id);

export interface NewComponent {
  name: string;
  type: Component["type"];
  boundaryId?: string;
  classification?: Component["classification"];
}

export function addComponent(model: ArchitectureModel, input: NewComponent): { model: ArchitectureModel; id: string } {
  if (model.components.length >= LIMITS.components) throw new EditorError("LIMIT", `A model can have at most ${LIMITS.components} components.`);
  const name = cleanName(input.name);
  if (input.boundaryId && !model.boundaries.some((b) => b.id === input.boundaryId)) throw new EditorError("NOT_FOUND", "That trust boundary does not exist.");
  const id = slugId(name, ids(model.components), "component");
  const component: Component = {
    id, name, type: input.type, boundaryId: input.boundaryId,
    classification: input.classification ?? "internal", controls: [],
  };
  return { model: { ...model, components: [...model.components, component] }, id };
}

export type ComponentPatch = Partial<Pick<Component, "name" | "type" | "classification" | "controls">> & { boundaryId?: string | null };

export function updateComponent(model: ArchitectureModel, id: string, patch: ComponentPatch): ArchitectureModel {
  const current = model.components.find((c) => c.id === id);
  if (!current) throw new EditorError("NOT_FOUND", "That component no longer exists.");
  const next: Component = { ...current };
  if (patch.name !== undefined) next.name = cleanName(patch.name);
  if (patch.type !== undefined) next.type = patch.type;
  if (patch.classification !== undefined) next.classification = patch.classification;
  if (patch.controls !== undefined) next.controls = [...new Set(patch.controls)];
  if (patch.boundaryId !== undefined) {
    if (patch.boundaryId !== null && !model.boundaries.some((b) => b.id === patch.boundaryId)) throw new EditorError("NOT_FOUND", "That trust boundary does not exist.");
    next.boundaryId = patch.boundaryId ?? undefined;
  }
  return { ...model, components: model.components.map((c) => (c.id === id ? next : c)) };
}

/** Removes a component and every flow that starts or ends at it. */
export function removeComponent(model: ArchitectureModel, id: string): ArchitectureModel {
  if (!model.components.some((c) => c.id === id)) throw new EditorError("NOT_FOUND", "That component no longer exists.");
  return {
    ...model,
    components: model.components.filter((c) => c.id !== id),
    flows: model.flows.filter((f) => f.from !== id && f.to !== id),
  };
}

/** How many flows would disappear with this component, to warn before deleting. */
export function flowsOf(model: ArchitectureModel, componentId: string): number {
  return model.flows.filter((f) => f.from === componentId || f.to === componentId).length;
}

export function addBoundary(model: ArchitectureModel, name: string): { model: ArchitectureModel; id: string } {
  if (model.boundaries.length >= LIMITS.boundaries) throw new EditorError("LIMIT", `A model can have at most ${LIMITS.boundaries} trust boundaries.`);
  const clean = cleanName(name);
  const id = slugId(clean, ids(model.boundaries), "boundary");
  const boundary: TrustBoundary = { id, name: clean };
  return { model: { ...model, boundaries: [...model.boundaries, boundary] }, id };
}

export function renameBoundary(model: ArchitectureModel, id: string, name: string): ArchitectureModel {
  if (!model.boundaries.some((b) => b.id === id)) throw new EditorError("NOT_FOUND", "That trust boundary no longer exists.");
  const clean = cleanName(name);
  return { ...model, boundaries: model.boundaries.map((b) => (b.id === id ? { ...b, name: clean } : b)) };
}

/** Removes a boundary. Its components stay, but are no longer inside any boundary. */
export function removeBoundary(model: ArchitectureModel, id: string): ArchitectureModel {
  if (!model.boundaries.some((b) => b.id === id)) throw new EditorError("NOT_FOUND", "That trust boundary no longer exists.");
  return {
    ...model,
    boundaries: model.boundaries.filter((b) => b.id !== id),
    components: model.components.map((c) => (c.boundaryId === id ? { ...c, boundaryId: undefined } : c)),
  };
}

export function componentsIn(model: ArchitectureModel, boundaryId: string): number {
  return model.components.filter((c) => c.boundaryId === boundaryId).length;
}

export interface Editability {
  canEdit: boolean;
  /** Why not, in words a person can act on. Empty when editing is allowed. */
  reason: string;
}

/** Who may change a model's content: the owner or an administrator, and only while it is a draft. */
export function editability(user: { username: string; role: string } | null, hasWrite: boolean, model: { owner: string; latestStatus: string }): Editability {
  if (!user || !hasWrite) return { canEdit: false, reason: "Your role can look at models but not change them." };
  if (user.role !== "admin" && user.username !== model.owner) return { canEdit: false, reason: `Only ${model.owner} or an administrator can change this model.` };
  if (model.latestStatus !== "draft") {
    return { canEdit: false, reason: model.latestStatus === "submitted" ? "This version is waiting for review and cannot be changed." : "This version has been reviewed. Create a new version to make changes." };
  }
  return { canEdit: true, reason: "" };
}

// ---------------------------------------------------------------------------------------------
// Data flows
// ---------------------------------------------------------------------------------------------

export const PROTOCOL_MAX = 32;

export interface NewFlow {
  from: string;
  to: string;
  label?: string;
  protocol?: string;
  encrypted?: boolean;
  authenticated?: boolean;
  classification?: DataFlow["classification"];
}

export type FlowPatch = Partial<Pick<DataFlow, "from" | "to" | "label" | "protocol" | "encrypted" | "authenticated" | "classification">>;

function cleanProtocol(value: string | undefined): string {
  const trimmed = (value ?? "").trim();
  if (trimmed.length > PROTOCOL_MAX) throw new EditorError("INVALID", `Use at most ${PROTOCOL_MAX} characters for the protocol.`);
  return trimmed === "" ? "unspecified" : trimmed;
}

function cleanLabel(value: string | undefined): string | undefined {
  const trimmed = (value ?? "").trim();
  if (trimmed.length > NAME_MAX) throw new EditorError("INVALID", `Use at most ${NAME_MAX} characters for the label.`);
  return trimmed === "" ? undefined : trimmed;
}

function checkEnds(model: ArchitectureModel, from: string, to: string): void {
  if (!model.components.some((c) => c.id === from) || !model.components.some((c) => c.id === to)) {
    throw new EditorError("NOT_FOUND", "Choose a component for both ends of the flow.");
  }
  if (from === to) throw new EditorError("INVALID", "A flow needs two different ends.");
}

export function addFlow(model: ArchitectureModel, input: NewFlow): { model: ArchitectureModel; id: string } {
  if (model.flows.length >= LIMITS.flows) throw new EditorError("LIMIT", `A model can have at most ${LIMITS.flows} data flows.`);
  checkEnds(model, input.from, input.to);
  const protocol = cleanProtocol(input.protocol);
  const label = cleanLabel(input.label);
  const id = slugId(`${input.from}-to-${input.to}`, ids(model.flows), "flow");
  const flow: DataFlow = {
    id, from: input.from, to: input.to, label, protocol,
    encrypted: input.encrypted ?? false, authenticated: input.authenticated ?? false,
    classification: input.classification ?? "internal",
  };
  return { model: { ...model, flows: [...model.flows, flow] }, id };
}

export function updateFlow(model: ArchitectureModel, id: string, patch: FlowPatch): ArchitectureModel {
  const current = model.flows.find((f) => f.id === id);
  if (!current) throw new EditorError("NOT_FOUND", "That data flow no longer exists.");
  const next: DataFlow = { ...current };
  if (patch.from !== undefined) next.from = patch.from;
  if (patch.to !== undefined) next.to = patch.to;
  if (patch.from !== undefined || patch.to !== undefined) checkEnds(model, next.from, next.to);
  if (patch.protocol !== undefined) next.protocol = cleanProtocol(patch.protocol);
  if (patch.label !== undefined) next.label = cleanLabel(patch.label);
  if (patch.encrypted !== undefined) next.encrypted = patch.encrypted;
  if (patch.authenticated !== undefined) next.authenticated = patch.authenticated;
  if (patch.classification !== undefined) next.classification = patch.classification;
  return { ...model, flows: model.flows.map((f) => (f.id === id ? next : f)) };
}

export function removeFlow(model: ArchitectureModel, id: string): ArchitectureModel {
  if (!model.flows.some((f) => f.id === id)) throw new EditorError("NOT_FOUND", "That data flow no longer exists.");
  return { ...model, flows: model.flows.filter((f) => f.id !== id) };
}

/** Per-field messages for a flow form, so the dialog can mark the field that is wrong. */
export function flowFieldErrors(model: ArchitectureModel, f: { from: string; to: string; label?: string; protocol?: string }): Record<string, string> {
  const errors: Record<string, string> = {};
  const known = (id: string) => model.components.some((c) => c.id === id);
  if (!known(f.from)) errors.from = "Choose where the data comes from.";
  if (!known(f.to)) errors.to = "Choose where the data goes.";
  if (known(f.from) && known(f.to) && f.from === f.to) errors.to = "The two ends must be different.";
  if ((f.protocol ?? "").trim().length > PROTOCOL_MAX) errors.protocol = `Use at most ${PROTOCOL_MAX} characters.`;
  if ((f.label ?? "").trim().length > NAME_MAX) errors.label = `Use at most ${NAME_MAX} characters.`;
  return errors;
}
