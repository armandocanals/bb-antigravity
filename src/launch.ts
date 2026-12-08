// What bb launches for an Antigravity thread.
//
// `agy acp` is Antigravity's own ACP server: it already reports models, a
// separate thinking level, permission modes, session load/resume/fork, images
// and MCP. So the launch spec is small — no adapter binary, no stdio shim, no
// model table to keep in sync with Google's releases.

export const PROVIDER_ID = "antigravity";
export const DISPLAY_NAME = "Antigravity";
/** Our ACP dialect id (src/dialect.ts). bb reserves "antigravity" for its
 * built-in one, which ours extends. */
export const ACP_DIALECT = "antigravity-agy";

/** The `thought_level` values `agy acp` advertises, lowest to highest. */
export const THINKING_LEVELS = ["low", "medium", "high", "xhigh"] as const;

// bb permission modes this provider offers. bb's ACP bridge rejects "auto" for
// every ACP provider ("ACP does not support permission mode \"auto\""), so
// offering it made bb start threads in a mode that fails on thread.start.
export const PERMISSION_MODES = ["accept-edits", "full"] as const;
export type ThinkingLevel = (typeof THINKING_LEVELS)[number];
export const DEFAULT_THINKING_LEVEL: ThinkingLevel = "high";

export interface LaunchOptions {
  /** Absolute path to agy, or the bare name when it could not be found. */
  agyCommand: string;
  sandbox: boolean;
  disableTelemetry: boolean;
  processPerSession: boolean;
  /** Extra workspace directories (`--add-dir`), already split and trimmed. */
  extraDirs: readonly string[];
  /**
   * agy profile directory, relative to ~/.gemini (`--app-data-dir`). Used for
   * API-key mode: agy remembers the chosen sign-in method per profile, so a
   * separate profile keeps the user's Google login untouched everywhere else.
   */
  appDataDir?: string;
}

/** The agy profile this plugin uses when a Gemini API key is set. */
export const API_KEY_PROFILE = "antigravity-bb-api-key";
/** agy's ACP auth method id for a Gemini API key. */
export const API_KEY_AUTH_METHOD = "gemini-api-key";

/** The `acpLaunchSpec` shape bb's ACP bridge validates (all JSON). */
export interface AntigravityLaunchSpec {
  displayName: string;
  command: string;
  args: string[];
  env: Record<string, string>;
  nativeReasoning: {
    configId: string;
    supportedLevels: string[];
    defaultLevel: string;
  };
  permissionCli: {
    full: string[];
    insertAfterArgs: number;
  };
}

export function buildLaunchSpec(options: LaunchOptions): AntigravityLaunchSpec {
  const args = ["acp"];
  if (options.sandbox) args.push("--sandbox");
  if (options.disableTelemetry) args.push("--disable-telemetry");
  if (options.processPerSession) args.push("--process-per-session");
  if (options.appDataDir) args.push("--app-data-dir", options.appDataDir);
  for (const dir of options.extraDirs) args.push("--add-dir", dir);

  return {
    displayName: DISPLAY_NAME,
    command: options.agyCommand,
    args,
    // Deliberately empty: the agent inherits the daemon's environment, so the
    // commands it runs see the user's normal PATH and toolchain.
    env: {},
    nativeReasoning: {
      configId: "thought_level",
      supportedLevels: [...THINKING_LEVELS],
      defaultLevel: DEFAULT_THINKING_LEVEL,
    },
    // Only bb's "full" permission mode maps to a CLI flag. "accept-edits" is
    // enforced by bb's bridge answering agy's per-tool permission requests,
    // so agy keeps asking and bb decides.
    permissionCli: {
      full: ["--dangerously-skip-permissions"],
      insertAfterArgs: 1,
    },
  };
}

export function bridgeOptions(spec: AntigravityLaunchSpec): {
  acpLaunchSpec: AntigravityLaunchSpec;
  acpDialect: string;
} {
  return { acpLaunchSpec: spec, acpDialect: ACP_DIALECT };
}

/** Split the multi-line "extra directories" setting. Commas also separate. */
export function parseDirList(raw: string): string[] {
  const seen = new Set<string>();
  for (const part of raw.split(/[\n,]/)) {
    const value = part.trim();
    if (value.length > 0) seen.add(value);
  }
  return [...seen];
}
