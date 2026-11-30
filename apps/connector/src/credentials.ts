import { execFile } from "node:child_process";
import { mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import { PairHostResponse } from "@mc/contracts";
import { z } from "zod";

export const HostCredentials = PairHostResponse;
export type HostCredentials = z.infer<typeof HostCredentials>;

/**
 * Host credentials live in the connector's data directory (git-ignored).
 * POSIX: mode 0600. Windows: mode bits only toggle read-only, so the file's
 * ACL is cut down to the current user before the password is written.
 * Still plaintext on disk (no DPAPI/keychain yet). See docs/SECURITY.md gap 2.
 */
export function credentialsPath(dataDir: string): string {
  return join(dataDir, "host.json");
}

export async function saveCredentials(dataDir: string, creds: HostCredentials): Promise<string> {
  const file = credentialsPath(dataDir);
  await mkdir(dirname(file), { recursive: true });
  // A new file renamed over the old one: `mode` applies only when a file is
  // created, so rewriting a looser host.json in place would keep its permissions.
  const tmp = `${file}.${process.pid}.tmp`;
  const body = JSON.stringify(HostCredentials.parse(creds), null, 2);
  // A stale temp file (crashed run) or a planted symlink is removed, then "wx"
  // (O_CREAT|O_EXCL) creates a fresh file, so `mode` always applies and no link is followed.
  await rm(tmp, { force: true });
  try {
    // Created empty; the password goes in through this handle only after the ACL is narrowed.
    const handle = await open(tmp, "wx", 0o600);
    try {
      await handle.chmod(0o600);
      if (process.platform === "win32") await restrictToCurrentUser(tmp);
      await handle.writeFile(body);
    } finally {
      await handle.close();
    }
    // rename keeps the temp file's explicit ACL.
    await rename(tmp, file);
  } catch (e) {
    await rm(tmp, { force: true }).catch(() => {}); // keep the original error
    throw e;
  }
  return file;
}

const run = promisify(execFile);

/**
 * Windows only: drop inherited ACEs and grant Full Control to the current
 * user's SID alone. Fixed System32 binaries with shell: false; the only
 * variable argv entries are our own temp path and the SID whoami reports.
 * Fails closed: if the ACL can't be narrowed the password is never written.
 */
async function restrictToCurrentUser(path: string): Promise<void> {
  const sys32 = join(process.env.SystemRoot ?? "C:\\Windows", "System32");
  const opts = { shell: false, windowsHide: true, timeout: 10_000 } as const;
  try {
    const { stdout } = await run(join(sys32, "whoami.exe"), ["/user", "/fo", "csv", "/nh"], opts);
    const sid = /"(S-1-\d+(?:-\d+)+)"$/.exec(stdout.trim())?.[1];
    if (!sid) throw new Error("whoami did not report a SID");
    await run(join(sys32, "icacls.exe"), [path, "/inheritance:r", "/grant:r", `*${sid}:F`], opts);
  } catch (e) {
    throw new Error("Could not restrict host credentials to the current Windows user (icacls); refusing to write them.", { cause: e });
  }
}

export async function loadCredentials(dataDir: string): Promise<HostCredentials | null> {
  try {
    return HostCredentials.parse(JSON.parse(await readFile(credentialsPath(dataDir), "utf8")));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new Error("Host credentials file is corrupt; re-pair this host.", { cause: e });
  }
}
