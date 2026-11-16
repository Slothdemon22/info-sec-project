import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dummyHash, hashPassword, needsRehash, verifyPassword } from "../src/passwords";
import {
  UserError, createUser, findUserById, findUserForLogin, listUsers, setUserDisabled, updatePasswordHash,
} from "../src/users";
import { makeTestDb, type TestDb } from "./helpers";

const GOOD = "violet-harbor-lantern-42";

describe("password hashing", () => {
  it("produces argon2id hashes with a fresh salt each time", async () => {
    const [a, b] = await Promise.all([hashPassword(GOOD), hashPassword(GOOD)]);
    expect(a).toMatch(/^\$argon2id\$/);
    expect(a).not.toBe(b);
    expect(a).not.toContain(GOOD);
  });

  it("verifies right and wrong passwords and tolerates malformed hashes", async () => {
    const hash = await hashPassword(GOOD);
    expect(await verifyPassword(hash, GOOD)).toBe(true);
    expect(await verifyPassword(hash, GOOD + "x")).toBe(false);
    expect(await verifyPassword("not-a-hash", GOOD)).toBe(false);
    expect(await verifyPassword("", "")).toBe(false);
  });

  it("flags weaker stored parameters for rehash", async () => {
    expect(needsRehash(await hashPassword(GOOD))).toBe(false);
    expect(needsRehash("$argon2id$v=19$m=1024,t=1,p=1$c29tZXNhbHQ$aGFzaGhhc2hoYXNoaGFzaA")).toBe(true);
  });

  it("provides a dummy hash that never matches real input", async () => {
    expect(await verifyPassword(await dummyHash(), GOOD)).toBe(false);
  });
});

describe("user repository", () => {
  let t: TestDb;
  beforeAll(async () => {
    t = await makeTestDb();
  });
  afterAll(async () => {
    await t.close();
  });

  it("creates a user with a server-generated id and a stored hash only", async () => {
    const user = await createUser(t.db, { username: "alice", password: GOOD, role: "analyst" });
    expect(user.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(user).not.toHaveProperty("passwordHash");
    const { rows } = await t.db.query<{ password_hash: string }>("SELECT password_hash FROM users WHERE id = $1", [user.id]);
    expect(rows[0]?.password_hash).toMatch(/^\$argon2id\$/);
    expect(rows[0]?.password_hash).not.toContain(GOOD);
  });

  it("looks users up case-insensitively for login", async () => {
    const found = await findUserForLogin(t.db, "ALICE");
    expect(found?.username).toBe("alice");
    expect(await verifyPassword(found?.passwordHash ?? "", GOOD)).toBe(true);
    expect(await findUserForLogin(t.db, "nobody")).toBeNull();
  });

  it("treats SQL metacharacters in a username as plain text", async () => {
    expect(await findUserForLogin(t.db, "alice' OR '1'='1")).toBeNull();
    await expect(createUser(t.db, { username: "bob'; DROP TABLE users;--", password: GOOD, role: "viewer" })).rejects.toMatchObject({ code: "INVALID_USERNAME" });
    expect((await listUsers(t.db)).length).toBeGreaterThanOrEqual(1);
  });

  it("rejects duplicate usernames ignoring case", async () => {
    await expect(createUser(t.db, { username: "ALICE", password: GOOD, role: "viewer" })).rejects.toMatchObject({ code: "USERNAME_TAKEN" });
  });

  it("rejects invalid usernames, roles and weak passwords", async () => {
    await expect(createUser(t.db, { username: "a", password: GOOD, role: "viewer" })).rejects.toMatchObject({ code: "INVALID_USERNAME" });
    await expect(createUser(t.db, { username: "carol", password: GOOD, role: "root" as never })).rejects.toMatchObject({ code: "INVALID_ROLE" });
    const err = await createUser(t.db, { username: "carol", password: "short", role: "viewer" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UserError);
    expect((err as UserError).code).toBe("WEAK_PASSWORD");
    expect((err as UserError).issues).toContain("too_short");
    expect(await findUserForLogin(t.db, "carol")).toBeNull();
  });

  it("finds by id, lists without hashes, disables users and updates hashes", async () => {
    const user = await createUser(t.db, { username: "dave", password: GOOD, role: "admin" });
    expect((await findUserById(t.db, user.id))?.username).toBe("dave");
    expect(await findUserById(t.db, "missing")).toBeNull();
    expect((await listUsers(t.db)).every((u) => !("passwordHash" in u))).toBe(true);

    expect(await setUserDisabled(t.db, user.id, true)).toBe(true);
    expect((await findUserById(t.db, user.id))?.disabled).toBe(true);
    expect(await setUserDisabled(t.db, "missing", true)).toBe(false);

    const next = await hashPassword("another-long-passphrase-7");
    await updatePasswordHash(t.db, user.id, next);
    const found = await findUserForLogin(t.db, "dave");
    expect(await verifyPassword(found?.passwordHash ?? "", "another-long-passphrase-7")).toBe(true);
    expect(await verifyPassword(found?.passwordHash ?? "", GOOD)).toBe(false);
  });
});
