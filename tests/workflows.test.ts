import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/** The pipeline files are checked for what must always be true of them: safe triggers, pinned server identity, no secret in a command line. */

const ROOT = resolve(import.meta.dirname, "..");
const read = (f: string) => readFileSync(resolve(ROOT, f), "utf8");
/** The file without its comment lines, so a comment that explains a rule is never mistaken for the thing it forbids. */
const code = (text: string) => text.split("\n").filter((l) => !l.trim().startsWith("#")).join("\n");
const deploy = code(read(".github/workflows/deploy.yml"));
const update = code(read("deploy/remote-update.sh"));
const guide = read("deploy/README.md");

describe("deploy workflow: when it runs", () => {
  it("runs only after CI has passed on main, never for a pull request or another branch", () => {
    expect(deploy).toMatch(/workflow_run:\s*\n\s+workflows: \[CI\]\s*\n\s+types: \[completed\]\s*\n\s+branches: \[main\]/);
    expect(deploy).toContain("github.event.workflow_run.conclusion == 'success'");
    const triggers = deploy.slice(deploy.indexOf("on:"), deploy.indexOf("permissions:"));
    expect(triggers).not.toMatch(/pull_request|push:|schedule:|workflow_dispatch/);
  });
  it("switches itself on when the secrets exist, does nothing when they do not, and can be paused with a variable", () => {
    expect(deploy).toMatch(/id: gate/);
    expect(deploy).toMatch(/\[ -n "\$HUB_USER" \] && \[ -n "\$HUB_TOKEN" \] && \[ -n "\$HOST" \] && \[ -n "\$SSH_KEY" \]/);
    expect(deploy).toContain("enabled=false");
    expect(deploy).toContain("vars.DEPLOY_ENABLED != 'false'");
    // Every step that builds or publishes waits for the gate, and the server update needs it too.
    expect(deploy).toMatch(/needs: image\s*\n\s+if: \$\{\{ needs\.image\.outputs\.enabled == 'true' \}\}/);
    for (const step of ["actions/checkout@v4", "docker/setup-buildx-action@v3", "docker/login-action@v3", "docker/build-push-action@v6"]) {
      const at = deploy.indexOf(`uses: ${step}`);
      expect(deploy.slice(at, at + 120), step).toContain("steps.gate.outputs.enabled == 'true'");
    }
  });
  it("skips an older commit, so a slow run cannot overwrite a newer deployment", () => {
    expect(deploy).toContain("github.event.workflow_run.head_sha == github.sha");
  });
  it("deploys one at a time and never cancels one that is half done", () => {
    expect(deploy).toMatch(/concurrency:\s*\n\s+group: deploy-production\s*\n\s+cancel-in-progress: false/);
  });
});

describe("deploy workflow: what it can do", () => {
  it("has read-only repository permissions and builds only the commit that passed CI", () => {
    expect(deploy).toMatch(/^permissions:\s*\n\s+contents: read/m);
    expect(deploy.match(/ref: \$\{\{ github\.event\.workflow_run\.head_sha \}\}/g)).toHaveLength(2);
  });
  it("builds and pushes the image to Docker Hub with a commit tag and latest", () => {
    expect(deploy).toContain("docker/login-action@v3");
    expect(deploy).toContain("docker/build-push-action@v6");
    expect(deploy).toMatch(/push: true/);
    expect(deploy).toMatch(/\$\{\{ steps\.meta\.outputs\.repo \}\}:\$\{\{ steps\.meta\.outputs\.tag \}\}/);
    expect(deploy).toMatch(/:latest/);
    expect(deploy).toMatch(/tag=sha-\$\{SHA:0:7\}/);
  });
  it("does not pass the image repository between jobs, because GitHub drops any output that contains a secret", () => {
    const outputs = deploy.slice(deploy.indexOf("outputs:"), deploy.indexOf("steps:"));
    expect(outputs).not.toMatch(/repo:/);
    expect(outputs).toMatch(/tag:/);
    const pull = deploy.slice(deploy.indexOf("Pull the new image"));
    expect(pull).toMatch(/REPO="\$\{HUB_USER,,\}\/policytwin"/);
    expect(pull).not.toMatch(/needs\.image\.outputs\.repo/);
  });
  it("then updates the server over SSH, after the image is pushed", () => {
    expect(deploy).toMatch(/deploy:\s*\n\s+name: Update the server\s*\n\s+needs: image/);
    expect(deploy).toContain("remote-update.sh");
  });
});

describe("deploy workflow: secrets", () => {
  const used = [...new Set([...deploy.matchAll(/secrets\.([A-Z_]+)/g)].map((m) => m[1]!))].sort();

  it("uses exactly these secrets", () => {
    expect(used).toEqual(["DEPLOY_HOST", "DEPLOY_KNOWN_HOSTS", "DEPLOY_SSH_KEY", "DEPLOY_USER", "DOCKERHUB_TOKEN", "DOCKERHUB_USERNAME"]);
  });
  it("tells you about every one of them in the guide", () => {
    for (const name of used) expect(guide, name).toContain(`\`${name}\``);
    expect(guide).toContain("`DEPLOY_ENABLED`");
  });
  it("never puts a secret in a command line: values reach scripts through env, the token through standard input", () => {
    const runBlocks = [...deploy.matchAll(/run: \|\n((?:\s{10,}.*\n?)+)/g)].map((m) => m[1]!).join("\n");
    expect(runBlocks).not.toMatch(/\$\{\{\s*secrets\./);
    expect(runBlocks).toMatch(/printf '%s' "\$HUB_TOKEN" \| ssh/);
    expect(deploy).not.toMatch(/--password[ =]/);
  });
  it("checks the server's identity every time: pinned from a secret when there is one, otherwise taken fresh with a warning", () => {
    expect(deploy).toMatch(/StrictHostKeyChecking=yes/);
    expect(deploy).not.toMatch(/StrictHostKeyChecking=no|StrictHostKeyChecking=accept-new|UserKnownHostsFile=\/dev\/null/);
    expect(deploy).toContain("DEPLOY_KNOWN_HOSTS");
    expect(deploy).toMatch(/if \[ -n "\$KNOWN_HOSTS" \]/);
    expect(deploy).toMatch(/::warning::DEPLOY_KNOWN_HOSTS is not set/);
    expect(deploy).toMatch(/ssh-keyscan -T 10 -t ed25519 "\$HOST"/);
    expect(deploy).toMatch(/Could not get the server's host key/);
  });
  it("keeps the key file private and uses only that key", () => {
    expect(deploy).toMatch(/umask 077/);
    expect(deploy).toMatch(/IdentitiesOnly=yes/);
    expect(deploy).toMatch(/BatchMode=yes/);
  });
  it("checks the values that become part of an image name or tag before using them", () => {
    expect(deploy).toMatch(/\[\[ "\$SHA" =~ \^\[0-9a-f\]\{40\}\$ \]\]/);
    expect(deploy).toMatch(/\[\[ "\$HUB_USER" =~ /);
  });
});

describe("remote-update.sh", () => {
  it("passes its own syntax check", () => {
    expect(() => execFileSync("bash", ["-n", resolve(ROOT, "deploy/remote-update.sh")])).not.toThrow();
    expect(update).toContain("set -euo pipefail");
  });
  it("checks every argument before it is used", () => {
    expect(update).toMatch(/\^sha-\[0-9a-f\]\{7,40\}\$/);
    expect(update).toMatch(/Odd image repository/);
    expect(update).toMatch(/Odd Docker Hub user/);
    for (const bad of [["x"], ["a/b", "latest"], ["a/b", "sha-zzzz"], ["A B/c", "sha-abc1234"]]) {
      const res = (() => { try { execFileSync("bash", [resolve(ROOT, "deploy/remote-update.sh"), ...bad], { stdio: "pipe", input: "" }); return 0; } catch (e) { return (e as { status: number }).status; } })();
      expect(res, bad.join(" ")).not.toBe(0);
    }
  });
  it("reads the Docker Hub token from standard input and logs out again", () => {
    expect(update).toMatch(/read -r token/);
    expect(update).toMatch(/--password-stdin/);
    expect(update).toMatch(/docker logout/);
    expect(update).not.toMatch(/docker login[^\n]*-p /);
  });
  it("checks health, and puts the previous version back when the new one is not healthy", () => {
    expect(update).toMatch(/api\/health/);
    expect(update).toMatch(/did not become healthy/);
    expect(update).toMatch(/Going back to/);
    expect(update).toMatch(/exit 1/);
  });
  it("removes only old images of this application, and never a volume", () => {
    expect(update).toMatch(/grep -E "\^\(policytwin-app\|/);
    expect(update).not.toMatch(/volume|system prune|down -v/);
  });
});

describe("the pipeline and the other deploy files fit together", () => {
  const compose = read("deploy/docker-compose.prod.yml");
  it("lets the compose file take its image from Docker Hub or from a local name", () => {
    expect(compose).toContain("${IMAGE_REPO:-policytwin-app}:${IMAGE_TAG:?set IMAGE_TAG}");
  });
  it("keeps deploy.sh on the local image name, so the two ways of deploying do not fight", () => {
    expect(read("deploy/deploy.sh")).toMatch(/IMAGE_REPO=policytwin-app/);
  });
  it("has the CI workflow named CI, because the deploy workflow waits for it", () => {
    expect(read(".github/workflows/ci.yml")).toMatch(/^name: CI$/m);
  });
});
