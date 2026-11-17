import type { ArchitectureModel, Component, TrustBoundary } from "@policytwin/shared";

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
