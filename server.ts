// bb-plugin-antigravity — run bb threads on Google Antigravity.
//
// Antigravity's CLI speaks ACP natively (`agy acp`), and bb's plugin SDK ships
// a generic ACP bridge with an `antigravity` dialect. So this plugin registers
// a first-class `antigravity` provider that launches `agy acp` through that
// bridge. It does not download binaries, wrap stdio, edit another plugin's
// settings, or rewrite prompts.
//
// With a Gemini API key set (unlocks models a Google-account sign-in does not
// offer, such as Gemini 4 Neon), agy runs in a profile of its own,
// ~/.gemini/antigravity-bb-api-key, because agy remembers the chosen sign-in
// method per profile. The user's Google login is never switched.

import { mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";

import { probeAgyAcp, type ProbeResult } from "./src/acp-probe.ts";
import { checkGeminiApiKey, type ApiKeyCheck } from "./src/api-key.ts";
import { expandHome, readAgyVersion, resolveAgy, type ResolvedAgy } from "./src/discover.ts";
import {
  API_KEY_AUTH_METHOD,
  API_KEY_PROFILE,
  DISPLAY_NAME,
  PERMISSION_MODES,
  PROVIDER_ID,
  THINKING_LEVELS,
  bridgeOptions,
  buildLaunchSpec,
  parseDirList,
  type AntigravityLaunchSpec,
} from "./src/launch.ts";

const INSTALL_COMMAND = "curl -fsSL https://antigravity.google/cli/install.sh | bash";
const INSTALL_URL = "https://antigravity.google/cli";
const SIGN_IN_HINT = "Run `agy acp --login` (or just `agy`) in a terminal on this machine and sign in with Google.";
const LAST_PROBE_KEY = "lastProbe";
const LAST_KEY_CHECK_KEY = "lastKeyCheck";
const API_KEY_URL = "https://aistudio.google.com/apikey";
const STATUS_CHANNEL = "status-changed";

const optionSchema = z.object({ id: z.string(), name: z.string() });
const probeSchema = z.object({
  ok: z.boolean(),
  stage: z.enum(["spawn", "initialize", "authenticate", "session", "timeout"]).optional(),
  error: z.string().optional(),
  authRequired: z.boolean().optional(),
  agentName: z.string().optional(),
  agentVersion: z.string().optional(),
  authMethods: z.array(optionSchema),
  tier: z
    .object({ id: z.string().optional(), name: z.string().optional(), upgradeUri: z.string().optional() })
    .optional(),
  models: z.array(optionSchema),
  currentModel: z.string().optional(),
  thinkingLevels: z.array(optionSchema),
  currentThinkingLevel: z.string().optional(),
  modes: z.array(optionSchema),
  currentMode: z.string().optional(),
  supportsFork: z.boolean().optional(),
  supportsImages: z.boolean().optional(),
  durationMs: z.number(),
  checkedAt: z.string(),
});

const statusSchema = z.object({
  providerId: z.string(),
  agy: z
    .object({ path: z.string(), source: z.enum(["setting", "path", "known-location"]), version: z.string().optional() })
    .optional(),
  agyConfigured: z.string(),
  launch: z.object({ command: z.string(), args: z.array(z.string()) }),
  /** How agy signs in for bb threads. */
  authMode: z.enum(["google", "api-key"]),
  /** Absolute path of the agy profile used in API-key mode. */
  apiKeyProfile: z.string().optional(),
  apiKeyCheck: z
    .object({
      ok: z.boolean(),
      unchecked: z.boolean().optional(),
      status: z.number().optional(),
      error: z.string().optional(),
      checkedAt: z.string(),
    })
    .optional(),
  lastProbe: probeSchema.optional(),
});

export type Status = z.infer<typeof statusSchema>;
export type Probe = z.infer<typeof probeSchema>;

export const rpcContract = defineRpcContract({
  status: { input: z.null(), output: statusSchema },
  doctor: { input: z.null(), output: statusSchema },
});

export default async function plugin(bb: BbPluginApi) {
  const settings = bb.settings.define({
    agyPath: {
      type: "string",
      label: "agy path",
      default: "",
      description:
        "Absolute path to the Antigravity CLI. Leave empty to find it on PATH or in ~/.local/bin, /opt/homebrew/bin, /usr/local/bin.",
    },
    sandbox: {
      type: "boolean",
      label: "Sandbox terminal commands",
      default: false,
      description: "Launch with --sandbox: agy runs shell commands with terminal restrictions.",
    },
    disableTelemetry: {
      type: "boolean",
      label: "Disable Antigravity telemetry",
      default: false,
      description: "Launch with --disable-telemetry.",
    },
    processPerSession: {
      type: "boolean",
      label: "Isolate each thread in its own worker",
      default: false,
      description: "Launch with --process-per-session, so one thread's crash cannot take down another.",
    },
    extraDirs: {
      type: "string",
      label: "Extra workspace directories",
      default: "",
      experimental_multiline: true,
      description: "One absolute path per line. Each is passed as --add-dir so agy can read and edit it.",
    },
    geminiApiKey: {
      type: "string",
      label: "Gemini API key",
      default: "",
      secret: true,
      description:
        `Optional. Sign agy in with a Gemini API key instead of your Google account, which unlocks models such as Gemini 4 Neon. ` +
        `Usage is billed to the key's Google Cloud project. Get one at ${API_KEY_URL}. ` +
        `bb threads then run in a separate agy profile (~/.gemini/${API_KEY_PROFILE}); your Google login is left as it is.`,
    },
  });

  type Values = Awaited<ReturnType<typeof settings.get>>;

  // The key lives only here and in bb's secret store. It reaches agy as an
  // environment variable (below) and is never put in the launch spec, which
  // bb persists with each session. deriveProviderOptions does not receive
  // secret settings, so it reads whether a key is set from this variable.
  let apiKey = "";
  const readKey = (values: Partial<Values>) => String(values.geminiApiKey ?? "").trim();

  function launchFor(values: Partial<Values>): { spec: AntigravityLaunchSpec; agy: ResolvedAgy | undefined } {
    const agy = resolveAgy(String(values.agyPath ?? ""));
    const home = os.homedir();
    const spec = buildLaunchSpec({
      // Fall back to the bare name so bb's health check reports "not
      // installed" instead of the provider vanishing from the picker.
      agyCommand: agy?.path ?? "agy",
      sandbox: values.sandbox === true,
      disableTelemetry: values.disableTelemetry === true,
      processPerSession: values.processPerSession === true,
      extraDirs: parseDirList(String(values.extraDirs ?? "")).map((dir) => path.resolve(expandHome(dir, home))),
      ...(apiKey ? { appDataDir: API_KEY_PROFILE } : {}),
    });
    return { spec, agy };
  }

  // ── Provider registration ────────────────────────────────────────────────
  let registration: { dispose(): void } | undefined;

  function register(values: Values): void {
    registration?.dispose();
    const { spec, agy } = launchFor(values);
    if (!agy) {
      bb.status.needsConfiguration(
        values.agyPath.trim()
          ? `agy was not found at ${values.agyPath}. Fix the "agy path" setting or clear it to auto-detect.`
          : `The Antigravity CLI (agy) is not installed. Install it with \`${INSTALL_COMMAND}\`, sign in, then reload this plugin.`,
      );
    }
    registration = bb.providers.register({
      id: PROVIDER_ID,
      displayName: DISPLAY_NAME,
      family: "acp",
      icon: "./icons/antigravity.svg",
      // model/list and health use these; turns use deriveProviderOptions so a
      // settings change applies to the next thread without a reload.
      experimental_bridgeOptions: bridgeOptions(spec) as unknown as Record<string, never>,
      maintenance: { health: true },
      capabilities: {
        supportsServiceTier: false,
        supportsNativeUserQuestion: false,
        fork: "tip",
        supportsManualCompaction: false,
        supportsThreadArchive: false,
        supportsThreadRename: false,
        permissionModes: [...PERMISSION_MODES],
        reasoningLevels: [...THINKING_LEVELS],
      },
      reasoningLevels: [
        { id: "low", label: "Low" },
        { id: "medium", label: "Medium" },
        { id: "high", label: "High" },
        { id: "xhigh", label: "Extra" },
      ],
      composerActions: [],
      strings: {
        signInHint: SIGN_IN_HINT,
        expiredHint: `Your Antigravity sign-in expired. ${SIGN_IN_HINT}`,
        installUrl: INSTALL_URL,
      },
      // The catalog comes from the signed-in Google account, not the project.
      models: { scope: "host" },
      experimental_nativeSkillRoots: {
        user: [".gemini/antigravity/skills", ".gemini/skills"],
        project: [{ path: ".agents/skills", ancestors: true }],
      },
      deriveProviderOptions: ({ settings: live }) =>
        bridgeOptions(launchFor(live as Partial<Values>).spec) as unknown as Record<string, never>,
    });
  }

  bb.providers.experimental_contributeEnv(PROVIDER_ID, () =>
    apiKey
      ? [{ name: "GEMINI_API_KEY", value: apiKey, reason: "Gemini API key from the Antigravity plugin's settings" }]
      : [],
  );

  const initial = await settings.get();
  apiKey = readKey(initial);
  register(initial);
  settings.onChange(() => {
    void (async () => {
      // Re-read rather than trust the event payload for the secret field.
      const next = await settings.get();
      const previousKey = apiKey;
      apiKey = readKey(next);
      register(next);
      bb.realtime.publish(STATUS_CHANNEL, { reason: "settings" });
      if (apiKey !== previousKey) {
        if (!apiKey) await bb.storage.kv.delete(LAST_KEY_CHECK_KEY);
        // Primes the API-key profile (or re-checks Google sign-in) so the
        // next thread starts in the right mode.
        await runDoctor().catch((error: unknown) => bb.log.warn(`check after key change failed: ${String(error)}`));
      }
    })();
  });
  bb.onDispose(() => registration?.dispose());

  // ── Status and doctor ────────────────────────────────────────────────────
  async function readStatus(): Promise<Status> {
    const values = await settings.get();
    const { spec, agy } = launchFor(values);
    const version = agy ? await readAgyVersion(agy.path) : undefined;
    const lastProbe = await bb.storage.kv.get<ProbeResult>(LAST_PROBE_KEY);
    const apiKeyCheck = apiKey ? await bb.storage.kv.get<ApiKeyCheck>(LAST_KEY_CHECK_KEY) : undefined;
    return {
      providerId: PROVIDER_ID,
      agyConfigured: values.agyPath,
      launch: { command: spec.command, args: spec.args },
      authMode: apiKey ? "api-key" : "google",
      ...(apiKey ? { apiKeyProfile: path.join(os.homedir(), ".gemini", API_KEY_PROFILE) } : {}),
      ...(apiKeyCheck ? { apiKeyCheck } : {}),
      ...(agy ? { agy: { ...agy, ...(version ? { version } : {}) } } : {}),
      ...(lastProbe ? { lastProbe } : {}),
    };
  }

  // One probe at a time: the panel and the CLI can both ask.
  let inflight: Promise<Status> | undefined;
  function runDoctor(): Promise<Status> {
    inflight ??= (async () => {
      try {
        const { spec, agy } = launchFor(await settings.get());
        if (agy) {
          // A fixed scratch cwd, so repeated checks reuse one agy workspace
          // entry instead of creating one per run.
          const cwd = path.join(os.tmpdir(), "bb-antigravity-doctor");
          mkdirSync(cwd, { recursive: true });
          const key = apiKey;
          const [probe, keyCheck] = await Promise.all([
            probeAgyAcp({
              command: spec.command,
              args: spec.args,
              cwd,
              ...(key
                ? {
                    env: { ...process.env, GEMINI_API_KEY: key },
                    // Selecting the method is saved in the plugin's own
                    // profile (spec.args carries --app-data-dir), so this
                    // also primes it for every thread that follows.
                    authenticate: API_KEY_AUTH_METHOD,
                  }
                : {}),
            }),
            key ? checkGeminiApiKey(key) : Promise.resolve(undefined),
          ]);
          await bb.storage.kv.set(LAST_PROBE_KEY, probe);
          if (keyCheck) await bb.storage.kv.set(LAST_KEY_CHECK_KEY, keyCheck);
          bb.realtime.publish(STATUS_CHANNEL, { reason: "doctor", ok: probe.ok });
        }
        return await readStatus();
      } finally {
        inflight = undefined;
      }
    })();
    return inflight;
  }

  // An API-key profile is primed on first use; do it now so the first thread
  // after a bb restart does not fall back to the Google login.
  if (apiKey) {
    void runDoctor().catch((error: unknown) => bb.log.warn(`startup check failed: ${String(error)}`));
  }

  bb.rpc.register(rpcContract, {
    status: () => readStatus(),
    doctor: () => runDoctor(),
  });

  // ── CLI ──────────────────────────────────────────────────────────────────
  const usage = [
    "Usage:",
    "  bb antigravity status [--json]   Where agy is and what bb will launch",
    "  bb antigravity doctor [--json]   Start a real agy acp session: sign-in, tier, models, modes",
    "  bb antigravity models [--json]   Models and thinking levels on your account",
    "  bb antigravity login             How to sign in",
  ].join("\n");

  bb.cli.register({
    name: "antigravity",
    summary: "Run bb threads on Google Antigravity (agy acp)",
    commands: [
      { name: "status", summary: "Show the agy CLI and the launch command", usage: "bb antigravity status [--json]" },
      { name: "doctor", summary: "Check sign-in, tier, models and modes over ACP", usage: "bb antigravity doctor [--json]" },
      { name: "models", summary: "List models and thinking levels", usage: "bb antigravity models [--json]" },
      { name: "login", summary: "Show how to sign in to Antigravity", usage: "bb antigravity login" },
    ],
    async run(argv) {
      const json = argv.includes("--json");
      const [command = "status"] = argv.filter((arg) => !arg.startsWith("-"));
      const out = (value: unknown, text: string) => ({
        exitCode: 0,
        stdout: `${json ? JSON.stringify(value, null, 2) : text}\n`,
      });
      try {
        switch (command) {
          case "status": {
            const status = await readStatus();
            return out(status, renderStatus(status));
          }
          case "doctor": {
            const status = await runDoctor();
            const healthy =
              status.agy !== undefined && status.lastProbe?.ok === true && !keyRejected(status);
            return { ...out(status, renderDoctor(status)), exitCode: healthy ? 0 : 1 };
          }
          case "models": {
            const status = await runDoctor();
            const probe = status.lastProbe;
            if (!probe?.ok) return { exitCode: 1, stderr: `${renderDoctor(status)}\n` };
            return out(
              { models: probe.models, thinkingLevels: probe.thinkingLevels, modes: probe.modes },
              renderModels(probe),
            );
          }
          case "login":
            return out(
              { hint: SIGN_IN_HINT, install: INSTALL_COMMAND },
              `${SIGN_IN_HINT}\nNot installed yet? ${INSTALL_COMMAND}\nThen run: bb antigravity doctor`,
            );
          case "help":
            return { exitCode: 0, stdout: `${usage}\n` };
          default:
            return { exitCode: 2, stderr: `Unknown command "${command}".\n${usage}\n` };
        }
      } catch (error) {
        return { exitCode: 1, stderr: `${(error as Error).message}\n` };
      }
    },
  });

  bb.log.info(`ready — provider "${PROVIDER_ID}"`);
}

// ── Text rendering for the CLI ─────────────────────────────────────────────

function renderStatus(status: Status): string {
  const lines = [`Provider   ${status.providerId}`];
  if (status.agy) {
    lines.push(`agy        ${status.agy.path}${status.agy.version ? `  (v${status.agy.version})` : ""}  [${status.agy.source}]`);
  } else if (status.agyConfigured.trim()) {
    lines.push(`agy        NOT FOUND at ${status.agyConfigured} (the "agy path" setting)`);
  } else {
    lines.push(`agy        NOT INSTALLED — ${INSTALL_COMMAND}`);
  }
  lines.push(`Launch     ${[status.launch.command, ...status.launch.args].join(" ")}`);
  lines.push(
    status.authMode === "api-key"
      ? `Sign-in    Gemini API key — agy profile ${status.apiKeyProfile}`
      : "Sign-in    Google account (agy's default profile)",
  );
  if (status.apiKeyCheck) {
    const k = status.apiKeyCheck;
    const detail = k.error ?? `HTTP ${k.status}`;
    lines.push(`API key    ${k.ok ? "valid" : k.unchecked ? `could not check — ${detail}` : `REJECTED — ${detail}`}`);
  }
  if (status.lastProbe) {
    const p = status.lastProbe;
    lines.push(`Last check ${p.ok ? "ok" : "FAILED"} at ${p.checkedAt}${p.tier?.name ? ` — ${p.tier.name}` : ""}`);
  } else {
    lines.push("Last check never — run `bb antigravity doctor`");
  }
  return lines.join("\n");
}

/** Google explicitly refused the key; a check that could not run does not count. */
function keyRejected(status: Status): boolean {
  return status.apiKeyCheck !== undefined && !status.apiKeyCheck.ok && status.apiKeyCheck.unchecked !== true;
}

function renderDoctor(status: Status): string {
  const lines = [renderStatus(status), ""];
  const p = status.lastProbe;
  if (!status.agy || !p) return lines.join("\n").trimEnd();
  if (!p.ok) {
    lines.push(`ACP        FAILED at ${p.stage}: ${p.error ?? "unknown error"}`);
    if (p.authRequired && status.authMode === "google") lines.push(`           ${SIGN_IN_HINT}`);
    if (p.authRequired && status.authMode === "api-key") {
      lines.push(`           Check the "Gemini API key" setting: bb plugin config antigravity-acp`);
    }
    return lines.join("\n");
  }
  lines.push(`ACP        ${p.agentName ?? "agent"} ${p.agentVersion ?? ""} — session ok in ${p.durationMs}ms`.trimEnd());
  if (p.tier?.name) lines.push(`Tier       ${p.tier.name}${p.tier.upgradeUri ? `  (upgrade: ${p.tier.upgradeUri})` : ""}`);
  lines.push(`Models     ${p.models.map((m) => m.name).join(", ") || "none reported"}`);
  lines.push(`Thinking   ${p.thinkingLevels.map((l) => l.name).join(", ") || "not adjustable"}`);
  lines.push(`Modes      ${p.modes.map((m) => m.name).join(", ") || "none reported"}`);
  return lines.join("\n");
}

function renderModels(p: Probe): string {
  const mark = (id: string, current?: string) => (id === current ? " *" : "");
  return [
    "Models:",
    ...p.models.map((m) => `  ${m.id}  ${m.name}${mark(m.id, p.currentModel)}`),
    "Thinking levels:",
    ...p.thinkingLevels.map((l) => `  ${l.id}  ${l.name}${mark(l.id, p.currentThinkingLevel)}`),
    "Modes:",
    ...p.modes.map((m) => `  ${m.id}  ${m.name}${mark(m.id, p.currentMode)}`),
  ].join("\n");
}
