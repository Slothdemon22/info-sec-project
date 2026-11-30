import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

/** The files that run on the server. They cannot be tried against a real server in a test, so they are checked as far as they can be. */

const ROOT = resolve(import.meta.dirname, "..");
const read = (f: string) => readFileSync(resolve(ROOT, f), "utf8");
const compose = read("deploy/docker-compose.prod.yml");
const nginx = read("deploy/nginx-policytwin.conf");

describe("production compose file", () => {
  it("publishes only the web port, and only on the machine's own address", () => {
    const ports = [...compose.matchAll(/^\s+- "([^"]*:[^"]*)"/gm)].map((m) => m[1]);
    expect(ports).toEqual(["127.0.0.1:${WEB_PORT:-5173}:5173"]);
  });

  it("keeps passwords out of the file, requires them from .env, and runs the app with the same limits as the image", () => {
    expect(compose).toMatch(/POSTGRES_PASSWORD: \$\{POSTGRES_PASSWORD:\?/);
    expect(compose).toMatch(/REDIS_PASSWORD: \$\{REDIS_PASSWORD:\?/);
    expect(compose).not.toMatch(/PASSWORD:\s*["']?[A-Za-z0-9_-]{8,}["']?\s*$/m);
    const app = compose.slice(compose.indexOf("  app:"), compose.indexOf("volumes:\n  pgdata"));
    for (const setting of ["read_only: true", "no-new-privileges:true", "- ALL", 'COOKIE_SECURE: "true"', 'TRUST_PROXY: "1"', "mem_limit"]) expect(app, setting).toContain(setting);
  });

  it("reads the app's secrets from the server's .env when the container starts, and keeps them out of the file", () => {
    const app = compose.slice(compose.indexOf("  app:"), compose.indexOf("volumes:\n  pgdata"));
    expect(app).toMatch(/env_file:\s*\n\s+- \.env/);
    for (const name of ["TURNSTILE_SECRET_KEY", "TURNSTILE_SITE_KEY", "TURNSTILE_HOSTNAMES", "RESEND_API_KEY", "MAIL_FROM", "PUBLIC_URL", "BOOTSTRAP_ADMIN_PASSWORD", "ALLOWED_ORIGINS"]) {
      expect(app, name).not.toMatch(new RegExp(`^\\s+${name}:`, "m"));
    }
    // The few values that are fixed or built from other values stay explicit, and win over anything in .env.
    for (const fixed of ["NODE_ENV: production", 'COOKIE_SECURE: "true"', 'TRUST_PROXY: "1"', "DATABASE_URL: postgres://", "REDIS_URL: redis://"]) expect(app, fixed).toContain(fixed);
  });

  it("keeps the data in named volumes, so a new version never touches it", () => {
    expect(compose).toMatch(/pgdata:\/var\/lib\/postgresql\/data/);
    expect(compose).toMatch(/redisdata:\/data/);
    expect(compose).toMatch(/--appendonly yes/);
  });

  it("is accepted by docker compose when docker is present", () => {
    const has = spawnSync("docker", ["compose", "version"], { stdio: "ignore" }).status === 0;
    if (!has) return;
    // The file reads a .env beside it, so it is checked in a folder that has one.
    const dir = mkdtempSync(join(tmpdir(), "compose-"));
    writeFileSync(join(dir, "docker-compose.yml"), compose);
    writeFileSync(join(dir, ".env"), "POSTGRES_PASSWORD=x\nREDIS_PASSWORD=y\nIMAGE_TAG=sha-abc1234\nTURNSTILE_SITE_KEY=site\n");
    const out = spawnSync("docker", ["compose", "-f", join(dir, "docker-compose.yml"), "config"], { encoding: "utf8" });
    expect(out.status, out.stderr).toBe(0);
    expect(out.stdout).toContain("TURNSTILE_SITE_KEY: site"); // read from .env
    expect(out.stdout).toContain("COOKIE_SECURE: \"true\"");
  });
});

describe("nginx block", () => {
  it("refuses requests that did not come through Cloudflare", () => {
    expect(nginx).toMatch(/if \(\$policytwin_from_cloudflare = 0\) \{\s*return 444;/);
  });
  it("tells the app the real visitor address as the only forwarded address, never appending a client's own", () => {
    expect(nginx).toMatch(/proxy_set_header X-Forwarded-For \$remote_addr;/);
    expect(nginx).not.toMatch(/\$proxy_add_x_forwarded_for/);
    expect(nginx).toMatch(/proxy_set_header X-Forwarded-Proto https;/);
  });
  it("sends HSTS and limits the request size", () => {
    expect(nginx).toMatch(/Strict-Transport-Security "max-age=31536000/);
    expect(nginx).toMatch(/client_max_body_size 1m;/);
  });
  it("proxies to the port the compose file publishes", () => {
    expect(nginx).toContain("proxy_pass http://127.0.0.1:5173;");
  });
});

describe("cloudflare-ips.sh", () => {
  const script = resolve(ROOT, "deploy/cloudflare-ips.sh");

  /** Runs the script with a pretend curl (so no network is used) and a pretend sudo (so it writes to a plain file). */
  function run(v4: string, v6: string) {
    const dir = mkdtempSync(join(tmpdir(), "cfips-"));
    const bin = (name: string, body: string) => { writeFileSync(join(dir, name), `#!/usr/bin/env bash\n${body}\n`); chmodSync(join(dir, name), 0o755); };
    writeFileSync(join(dir, "v4.txt"), v4);
    writeFileSync(join(dir, "v6.txt"), v6);
    bin("curl", `case "\${@: -1}" in *ips-v4) cat "${dir}/v4.txt";; *ips-v6) cat "${dir}/v6.txt";; *) exit 22;; esac`);
    bin("sudo", 'exec "$@"');
    const out = join(dir, "cloudflare.conf");
    const res = spawnSync("bash", [script, out], { env: { ...process.env, PATH: `${dir}:${process.env.PATH}` }, encoding: "utf8" });
    return { res, out, text: existsSync(out) ? readFileSync(out, "utf8") : "" };
  }

  const v4 = Array.from({ length: 12 }, (_, i) => `198.51.${i}.0/24`).join("\n");
  const v6 = "2001:db8::/32\n2001:db8:1::/48\n";

  it("passes its own syntax check", () => {
    expect(() => execFileSync("bash", ["-n", script])).not.toThrow();
  });

  it("writes every range as a trusted proxy and as an allowed source, and takes the address from CF-Connecting-IP", () => {
    const { res, text } = run(v4, v6);
    expect(res.status, res.stderr).toBe(0);
    expect(text).toContain("real_ip_header CF-Connecting-IP;");
    expect(text.match(/^set_real_ip_from /gm)).toHaveLength(14);
    expect(text).toContain("set_real_ip_from 198.51.0.0/24;");
    expect(text).toContain("set_real_ip_from 2001:db8::/32;");
    expect(text).toMatch(/geo \$realip_remote_addr \$policytwin_from_cloudflare \{\n    default 0;/);
    expect(text).toContain("    198.51.11.0/24 1;");
    expect(text).toContain("    2001:db8:1::/48 1;");
    expect(text.trimEnd().endsWith("}")).toBe(true);
  });

  it("refuses a list that is too short, so it can never lock everyone out", () => {
    const { res, text } = run("198.51.100.0/24\n", "");
    expect(res.status).not.toBe(0);
    expect(res.stdout).toMatch(/too short/);
    expect(text).toBe("");
  });

  it("refuses a list with something that is not an address range, so a bad answer can never open the site to everyone", () => {
    const { res, text } = run(`${v4}\n0.0.0.0/0; allow all`, v6);
    expect(res.status).not.toBe(0);
    expect(res.stdout).toMatch(/not an address range/);
    expect(text).toBe("");
  });
});

describe("deploy.sh", () => {
  const script = resolve(ROOT, "deploy/deploy.sh");
  const text = read("deploy/deploy.sh");

  it("passes its own syntax check and is executable-looking bash", () => {
    expect(() => execFileSync("bash", ["-n", script])).not.toThrow();
    expect(text.startsWith("#!/usr/bin/env bash")).toBe(true);
    expect(text).toContain("set -euo pipefail");
  });

  it("needs the host and key from the environment, so no address or key is in the repository", () => {
    expect(text).toMatch(/: "\$\{DEPLOY_HOST:\?/);
    expect(text).toMatch(/: "\$\{DEPLOY_KEY:\?/);
    expect(text).not.toMatch(/\b(?!127\.0\.0\.1\b)\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}\b/); // the machine itself is fine; a server address is not
    const res = spawnSync("bash", [script], { env: { PATH: process.env.PATH ?? "" }, encoding: "utf8" });
    expect(res.status).not.toBe(0);
    expect(res.stderr).toMatch(/DEPLOY_HOST/);
  });

  it("refuses to deploy uncommitted changes, and goes back to the old version when the new one is not healthy", () => {
    expect(text).toMatch(/git status --porcelain/);
    expect(text).toMatch(/did not become healthy/);
    expect(text).toMatch(/IMAGE_TAG=\$previous/);
  });

  it("never touches the data volumes", () => {
    expect(text).not.toMatch(/down -v|volume rm|volume prune|system prune/);
  });
});

describe("deployment files hold no secrets or addresses", () => {
  it("has nothing that looks like a credential or a private address", () => {
    for (const f of ["deploy/README.md", "deploy/deploy.sh", "deploy/cloudflare-ips.sh", "deploy/docker-compose.prod.yml", "deploy/nginx-policytwin.conf"]) {
      const t = read(f);
      expect(t, f).not.toMatch(/-----BEGIN|ghp_|github_pat_|0x4AAA[A-Za-z0-9_-]{10,}/);
      expect(t, f).not.toMatch(/\bec2-[0-9-]+\.compute/);
    }
  });
});
