// Credential hygiene (P1-8): re-pairing narrows host.json's permissions, and
// host.json can't be written to a tracked path of this (public) repository.
import { chmod, mkdir, mkdtemp, readdir, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { resolveDataDir } from "../src/config.js";
import { credentialsPath, loadCredentials, saveCredentials } from "../src/credentials.js";

const CREDS = { host_id: "11111111-1111-4111-8111-111111111111", email: "h@x.invalid", password: "p".repeat(40) };

describe("saveCredentials", () => {
  // Windows has no POSIX mode bits (Node reports 0o666 whatever was asked), so there is nothing to assert there.
  it.skipIf(process.platform === "win32")("narrows a looser existing host.json to 0600 when re-pairing", async () => {
    const dir = await mkdtemp(join(tmpdir(), "mc-cred-"));
    await writeFile(credentialsPath(dir), "{}", { mode: 0o644 });
    await chmod(credentialsPath(dir), 0o644);
    await saveCredentials(dir, CREDS);
    expect((await stat(credentialsPath(dir))).mode & 0o777).toBe(0o600);
  });

  it("replaces an existing file and leaves no temporary file behind", async () => {
    const dir = await mkdtemp(join(tmpdir(), "mc-cred-"));
    await saveCredentials(dir, { ...CREDS, host_id: "22222222-2222-4222-8222-222222222222" });
    await saveCredentials(dir, CREDS);
    expect((await loadCredentials(dir))?.host_id).toBe(CREDS.host_id);
    expect(await readdir(dir)).toEqual(["host.json"]);
  });

  it("removes the temporary file and rethrows the original error when the final rename fails (QA L11)", async () => {
    const dir = await mkdtemp(join(tmpdir(), "mc-cred-"));
    // A non-empty folder where host.json belongs: the rename over it fails on every platform.
    await mkdir(join(credentialsPath(dir), "blocker"), { recursive: true });
    await expect(saveCredentials(dir, CREDS)).rejects.toMatchObject({ syscall: "rename" });
    expect(await readdir(dir)).toEqual(["host.json"]);
  });
});

describe("resolveDataDir", () => {
  // Shaped like this checkout: <repo>/apps/connector.
  const repo = resolve(tmpdir(), "mc-repo");
  const app = join(repo, "apps", "connector");

  it("accepts the default data folder, anything under it, and folders outside the repository", () => {
    expect(resolveDataDir(app, ".data")).toBe(join(app, ".data"));
    expect(resolveDataDir(app, ".data/hosts")).toBe(join(app, ".data", "hosts"));
    const outside = resolve(tmpdir(), "mc-elsewhere");
    expect(resolveDataDir(app, outside)).toBe(outside);
    expect(resolveDataDir(app, "../../../mc-sibling")).toBe(resolve(repo, "..", "mc-sibling"));
  });

  it.each([["."], ["src"], ["../web/public"], ["../.."], [".data/../data"], [".data-copy"], ["../../..secrets"]])("refuses %s, which is inside the repository", (configured) => {
    expect(() => resolveDataDir(app, configured)).toThrow(/inside the repository/);
  });
});
