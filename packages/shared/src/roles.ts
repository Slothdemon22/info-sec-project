export const ROLES = ["admin", "analyst", "viewer"] as const;
export type Role = (typeof ROLES)[number];

/** Permissions enforced server-side. The UI may hide controls but never decides access. */
export const PERMISSIONS = {
  "model:read": ["admin", "analyst", "viewer"],
  "model:write": ["admin", "analyst"],
  "analysis:run": ["admin", "analyst"],
  "review:submit": ["analyst"],
  "review:decide": ["admin"],
  "report:export": ["admin", "analyst"],
  "config:write": ["admin"],
  "audit:read": ["admin"],
  "user:manage": ["admin"],
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof PERMISSIONS;

export function can(role: Role, permission: Permission): boolean {
  return (PERMISSIONS[permission] as readonly Role[]).includes(role);
}
