// Finding the `agy` CLI on this machine.
//
// The launch spec is consumed by bb's host daemon, whose PATH is often thinner
// than a login shell's (no ~/.local/bin, where Antigravity's installer puts
// `agy`). So we resolve an absolute path here and launch that, instead of
// overwriting the agent's PATH — agy runs the user's own build and test
// commands, and those need the PATH they normally have.

import { execFile } from "node:child_process";
import { accessSync, constants, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

export type AgySource = "setting" | "path" | "known-location";

export interface ResolvedAgy {
  path: string;
  source: AgySource;
}

export function agyBinaryName(platform: NodeJS.Platform = process.platform): string {
  return platform === "win32" ? "agy.exe" : "agy";
}

/** Install locations worth checking even when they are not on PATH. */
export function knownAgyDirs(
  home: string = os.homedir(),
  platform: NodeJS.Platform = process.platform,
): string[] {
  if (platform === "win32") {
    return [path.join(home, ".local", "bin"), path.join(home, "AppData", "Local", "Programs", "agy")];
  }
  return [path.join(home, ".local", "bin"), "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"];
}

export function isExecutableSync(candidate: string): boolean {
  try {
    accessSync(candidate, constants.X_OK);
    return statSync(candidate).isFile();
  } catch {
    return false;
  }
}

export function expandHome(value: string, home: string): string {
  if (value === "~") return home;
  if (value.startsWith("~/")) return path.join(home, value.slice(2));
  return value;
}

/**
 * Resolve the agy CLI. Synchronous on purpose: bb calls
 * `deriveProviderOptions` synchronously on the turn-submit path, and a handful
 * of `access()` calls is far cheaper than a stale cached answer after the user
 * moves or updates agy.
 *
 * A configured path that does not exist is NOT silently replaced by an
 * auto-detected one — the user asked for that binary, so we report it missing.
 */
export function resolveAgy(
  configured: string,
  {
    env = process.env,
    home = os.homedir(),
    platform = process.platform,
    isExecutable = isExecutableSync,
  }: {
    env?: NodeJS.ProcessEnv;
    home?: string;
    platform?: NodeJS.Platform;
    isExecutable?: (candidate: string) => boolean;
  } = {},
): ResolvedAgy | undefined {
  const trimmed = configured.trim();
  if (trimmed.length > 0) {
    const candidate = path.resolve(expandHome(trimmed, home));
    return isExecutable(candidate) ? { path: candidate, source: "setting" } : undefined;
  }

  const binary = agyBinaryName(platform);
  const delimiter = platform === "win32" ? ";" : ":";
  const fromPath = (env.PATH ?? "").split(delimiter).filter(Boolean);
  for (const dir of fromPath) {
    const candidate = path.join(dir, binary);
    if (isExecutable(candidate)) return { path: candidate, source: "path" };
  }
  for (const dir of knownAgyDirs(home, platform)) {
    const candidate = path.join(dir, binary);
    if (isExecutable(candidate)) return { path: candidate, source: "known-location" };
  }
  return undefined;
}

export async function readAgyVersion(agyPath: string): Promise<string | undefined> {
  try {
    const { stdout } = await run(agyPath, ["--version"], { timeout: 10_000 });
    const first = stdout.trim().split("\n")[0]?.trim();
    return first && first.length > 0 ? first : undefined;
  } catch {
    return undefined;
  }
}
