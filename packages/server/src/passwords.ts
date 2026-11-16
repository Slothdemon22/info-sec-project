import argon2 from "argon2";

/** Owner: account 1. argon2id with OWASP-recommended minimum parameters (19 MiB, 2 passes). */
const OPTIONS = {
  type: argon2.argon2id,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
} as const;

export function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, OPTIONS);
}

/** Returns false for a wrong password and for a malformed hash; never throws. */
export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, password);
  } catch {
    return false;
  }
}

/** True when a stored hash uses weaker parameters than the current ones and should be redone. */
export function needsRehash(hash: string): boolean {
  return argon2.needsRehash(hash, OPTIONS);
}

let dummy: Promise<string> | undefined;

/**
 * A valid hash of a random value, used to spend the same time when a username does not exist so
 * response timing does not reveal which usernames are real.
 */
export function dummyHash(): Promise<string> {
  dummy ??= hashPassword(`dummy-${Math.random()}-${Date.now()}`);
  return dummy;
}
