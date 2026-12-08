// A live check of `agy acp`: the same command and flags bb will launch,
// driven through `initialize` and `session/new`. Starting a session is what
// proves sign-in works and what reveals the account's tier, models, thinking
// levels and permission modes — `initialize` alone succeeds while logged out.

import { spawn } from "node:child_process";

export interface ProbeOption {
  id: string;
  name: string;
}

export interface ProbeResult {
  ok: boolean;
  /** Stage that failed, when `ok` is false. */
  stage?: "spawn" | "initialize" | "authenticate" | "session" | "timeout";
  error?: string;
  /** True when the failure looks like "not signed in". */
  authRequired?: boolean;
  agentName?: string;
  agentVersion?: string;
  authMethods: ProbeOption[];
  tier?: { id?: string; name?: string; upgradeUri?: string };
  models: ProbeOption[];
  currentModel?: string;
  thinkingLevels: ProbeOption[];
  currentThinkingLevel?: string;
  modes: ProbeOption[];
  currentMode?: string;
  supportsFork?: boolean;
  supportsImages?: boolean;
  durationMs: number;
  checkedAt: string;
}

interface JsonRpcMessage {
  id?: number | string;
  method?: string;
  result?: unknown;
  error?: { code?: number; message?: string; data?: unknown };
}

type Json = Record<string, unknown>;

function asObject(value: unknown): Json | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Json)
    : undefined;
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function readOptions(list: unknown, idKey: string): ProbeOption[] {
  if (!Array.isArray(list)) return [];
  const out: ProbeOption[] = [];
  for (const item of list) {
    const obj = asObject(item);
    const id = asString(obj?.[idKey]);
    if (!id) continue;
    out.push({ id, name: asString(obj?.name) ?? id });
  }
  return out;
}

const AUTH_PATTERN = /auth|sign.?in|log.?in|credential|unauthori[sz]ed|oauth/i;

/** Pull the facts bb users care about out of a `session/new` result. */
export function summarizeSession(result: unknown): Pick<
  ProbeResult,
  "tier" | "models" | "currentModel" | "thinkingLevels" | "currentThinkingLevel" | "modes" | "currentMode"
> {
  const res = asObject(result) ?? {};
  const configOptions = Array.isArray(res.configOptions) ? res.configOptions.map(asObject) : [];
  const byCategory = (category: string) =>
    configOptions.find((opt) => opt?.category === category || opt?.id === category);

  const modelOpt = byCategory("model");
  const thoughtOpt = byCategory("thought_level");
  const modeOpt = byCategory("mode");

  // Prefer the raw model variants from `models` (they carry the effort in the
  // name) only when configOptions did not already collapse them into families.
  const familyModels = readOptions(modelOpt?.options, "value");
  const legacy = asObject(res.models);
  const models = familyModels.length > 0 ? familyModels : readOptions(legacy?.availableModels, "modelId");

  const legacyModes = asObject(res.modes);
  const modes = modeOpt ? readOptions(modeOpt.options, "value") : readOptions(legacyModes?.availableModes, "id");

  const tierMeta = asObject(asObject(asObject(res._meta)?.antigravity)?.tier);

  return {
    models,
    currentModel: asString(modelOpt?.currentValue) ?? asString(legacy?.currentModelId),
    thinkingLevels: readOptions(thoughtOpt?.options, "value"),
    currentThinkingLevel: asString(thoughtOpt?.currentValue),
    modes,
    currentMode: asString(modeOpt?.currentValue) ?? asString(legacyModes?.currentModeId),
    ...(tierMeta
      ? {
          tier: {
            id: asString(tierMeta.id),
            name: asString(tierMeta.name),
            upgradeUri: asString(tierMeta.upgradeUri),
          },
        }
      : {}),
  };
}

export async function probeAgyAcp({
  command,
  args,
  cwd,
  env = process.env,
  authenticate,
  timeoutMs = 45_000,
}: {
  command: string;
  args: readonly string[];
  cwd: string;
  env?: NodeJS.ProcessEnv;
  /**
   * An ACP auth method to select before the session (headless). agy saves the
   * choice in the profile it runs with, so only pass this with a profile of
   * the plugin's own (`--app-data-dir`), never the user's default one.
   */
  authenticate?: string;
  timeoutMs?: number;
}): Promise<ProbeResult> {
  const started = Date.now();
  const base = (): Pick<ProbeResult, "authMethods" | "models" | "thinkingLevels" | "modes" | "durationMs" | "checkedAt"> => ({
    authMethods: [],
    models: [],
    thinkingLevels: [],
    modes: [],
    durationMs: Date.now() - started,
    checkedAt: new Date().toISOString(),
  });

  return await new Promise<ProbeResult>((resolve) => {
    let settled = false;
    let stderr = "";
    let buffer = "";
    let nextId = 0;
    const pending = new Map<number, (message: JsonRpcMessage) => void>();
    let partial: Partial<ProbeResult> = {};

    const child = spawn(command, [...args], { cwd, env, stdio: ["pipe", "pipe", "pipe"] });

    const finish = (result: Omit<ProbeResult, "durationMs" | "checkedAt" | "authMethods" | "models" | "thinkingLevels" | "modes"> & Partial<ProbeResult>) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.stdin?.end();
      child.kill("SIGTERM");
      // agy can take a moment to exit cleanly; don't leave it behind.
      setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      }, 3_000).unref();
      resolve({ ...base(), ...partial, ...result });
    };

    const timer = setTimeout(() => {
      finish({
        ok: false,
        stage: "timeout",
        error: `agy acp did not answer within ${Math.round(timeoutMs / 1000)}s.${tail(stderr)}`,
      });
    }, timeoutMs);

    const call = (method: string, params: unknown) =>
      new Promise<JsonRpcMessage>((done) => {
        const id = ++nextId;
        pending.set(id, done);
        child.stdin?.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      });

    child.on("error", (error) => finish({ ok: false, stage: "spawn", error: error.message }));
    child.on("exit", (code, signal) => {
      finish({
        ok: false,
        stage: partial.agentVersion ? "session" : "initialize",
        error: `agy acp exited (${signal ?? `code ${code}`}) before answering.${tail(stderr)}`,
      });
    });
    child.stdin?.on("error", () => undefined);
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-4_000);
    });
    child.stdout?.on("data", (chunk: Buffer) => {
      buffer += chunk.toString();
      let newline = buffer.indexOf("\n");
      while (newline !== -1) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        newline = buffer.indexOf("\n");
        if (line.length === 0) continue;
        let message: JsonRpcMessage;
        try {
          message = JSON.parse(line) as JsonRpcMessage;
        } catch {
          continue; // log noise on stdout; ACP frames are one JSON object per line
        }
        if (typeof message.id === "number" && pending.has(message.id) && message.method === undefined) {
          const done = pending.get(message.id)!;
          pending.delete(message.id);
          done(message);
        }
      }
    });

    void (async () => {
      const init = await call("initialize", {
        protocolVersion: 1,
        clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      });
      if (init.error) {
        finish({ ok: false, stage: "initialize", error: init.error.message ?? "initialize failed" });
        return;
      }
      const result = asObject(init.result) ?? {};
      const agentInfo = asObject(result.agentInfo);
      const caps = asObject(result.agentCapabilities);
      partial = {
        agentName: asString(agentInfo?.name),
        agentVersion: asString(agentInfo?.version),
        authMethods: readOptions(result.authMethods, "id"),
        supportsFork: asObject(asObject(caps?.sessionCapabilities)?.fork) !== undefined,
        supportsImages: asObject(caps?.promptCapabilities)?.image === true,
      };

      if (authenticate) {
        const auth = await call("authenticate", { methodId: authenticate, _meta: { headless: true } });
        if (auth.error) {
          finish({
            ok: false,
            stage: "authenticate",
            error: auth.error.message ?? `authenticate (${authenticate}) failed`,
            authRequired: true,
          });
          return;
        }
      }

      const session = await call("session/new", { cwd, mcpServers: [] });
      if (session.error) {
        const message = session.error.message ?? "session/new failed";
        const detail = typeof session.error.data === "string" ? ` ${session.error.data}` : "";
        finish({
          ok: false,
          stage: "session",
          error: `${message}${detail}`,
          authRequired: session.error.code === -32000 || AUTH_PATTERN.test(`${message}${detail}`),
        });
        return;
      }
      const summary = summarizeSession(session.result);
      const sessionId = asString(asObject(session.result)?.sessionId);
      if (sessionId) {
        // Best effort: don't leave an empty conversation in agy's history.
        await Promise.race([
          call("session/close", { sessionId }),
          new Promise((r) => setTimeout(r, 2_000)),
        ]);
      }
      finish({ ok: true, ...summary });
    })();
  });
}

function tail(stderr: string): string {
  const trimmed = stderr.trim();
  return trimmed.length > 0 ? ` ${trimmed.slice(-400)}` : "";
}
