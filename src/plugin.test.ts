import assert from "node:assert/strict";
import test from "node:test";

import { summarizeSession } from "./acp-probe.ts";
import { resolveAgy } from "./discover.ts";
import { PERMISSION_MODES, buildLaunchSpec, bridgeOptions, parseDirList } from "./launch.ts";

const base = { agyCommand: "/u/.local/bin/agy", sandbox: false, disableTelemetry: false, processPerSession: false, extraDirs: [] };

test("launch spec runs agy's native ACP server with the antigravity dialect", () => {
  const spec = buildLaunchSpec(base);
  assert.equal(spec.command, "/u/.local/bin/agy");
  assert.deepEqual(spec.args, ["acp"]);
  assert.deepEqual(spec.env, {}, "never clobber the agent's PATH");
  assert.equal(spec.nativeReasoning.configId, "thought_level");
  assert.deepEqual(spec.nativeReasoning.supportedLevels, ["low", "medium", "high", "xhigh"]);
  assert.deepEqual(spec.permissionCli, { full: ["--dangerously-skip-permissions"], insertAfterArgs: 1 });
  assert.equal(bridgeOptions(spec).acpDialect, "antigravity-agy");
});

test("settings become agy acp flags", () => {
  const spec = buildLaunchSpec({ ...base, sandbox: true, disableTelemetry: true, processPerSession: true, extraDirs: ["/a b", "/c"] });
  assert.deepEqual(spec.args, ["acp", "--sandbox", "--disable-telemetry", "--process-per-session", "--add-dir", "/a b", "--add-dir", "/c"]);
});

test("dir list splits lines and commas, trims and de-dupes", () => {
  assert.deepEqual(parseDirList(" /a \n\n/b,/a\r\n"), ["/a", "/b"]);
  assert.deepEqual(parseDirList(""), []);
});

test("resolveAgy prefers PATH, then known install dirs", () => {
  const exists = new Set(["/home/u/.local/bin/agy", "/opt/bin/agy"]);
  const isExecutable = (p: string) => exists.has(p);
  assert.deepEqual(
    resolveAgy("", { env: { PATH: "/usr/bin:/opt/bin" }, home: "/home/u", platform: "darwin", isExecutable }),
    { path: "/opt/bin/agy", source: "path" },
  );
  assert.deepEqual(
    resolveAgy("", { env: { PATH: "/usr/bin" }, home: "/home/u", platform: "darwin", isExecutable }),
    { path: "/home/u/.local/bin/agy", source: "known-location" },
  );
  assert.equal(resolveAgy("", { env: {}, home: "/nobody", platform: "darwin", isExecutable }), undefined);
});

test("a configured agy path is honored, never silently replaced", () => {
  const isExecutable = (p: string) => p === "/home/u/tools/agy" || p === "/home/u/.local/bin/agy";
  assert.deepEqual(
    resolveAgy("~/tools/agy", { env: {}, home: "/home/u", platform: "darwin", isExecutable }),
    { path: "/home/u/tools/agy", source: "setting" },
  );
  assert.equal(resolveAgy("/missing/agy", { env: {}, home: "/home/u", platform: "darwin", isExecutable }), undefined);
});

test("summarizeSession reads agy's session/new result", () => {
  // Trimmed from a real `agy acp` 1.5.26 session/new response.
  const summary = summarizeSession({
    sessionId: "s1",
    models: {
      availableModels: [
        { modelId: "gemini-4-hydrogen-high", name: "Gemini 4 Hydrogen (High)" },
        { modelId: "gemini-4-hydrogen-low", name: "Gemini 4 Hydrogen (Low)" },
      ],
      currentModelId: "gemini-4-hydrogen-high",
    },
    configOptions: [
      { id: "model", category: "model", type: "select", currentValue: "gemini-4-hydrogen", options: [{ value: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" }] },
      { id: "thought_level", category: "thought_level", type: "select", currentValue: "high", options: [{ value: "low", name: "Low" }, { value: "xhigh", name: "Extra" }] },
      { id: "mode", category: "mode", type: "select", currentValue: "default", options: [{ value: "default", name: "Default" }, { value: "plan", name: "Plan" }] },
    ],
    _meta: { antigravity: { tier: { name: "Antigravity Starter Quota", id: "free-tier", upgradeUri: "https://x" } } },
  });
  assert.deepEqual(summary.models, [{ id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" }], "families, not effort variants");
  assert.equal(summary.currentModel, "gemini-4-hydrogen");
  assert.deepEqual(summary.thinkingLevels.map((l) => l.id), ["low", "xhigh"]);
  assert.equal(summary.currentThinkingLevel, "high");
  assert.deepEqual(summary.modes.map((m) => m.id), ["default", "plan"]);
  assert.equal(summary.tier?.id, "free-tier");
});

test("summarizeSession falls back to legacy models/modes", () => {
  const summary = summarizeSession({
    models: { availableModels: [{ modelId: "m1", name: "M1" }], currentModelId: "m1" },
    modes: { currentModeId: "auto", availableModes: [{ id: "auto", name: "Auto" }] },
  });
  assert.deepEqual(summary.models, [{ id: "m1", name: "M1" }]);
  assert.equal(summary.currentMode, "auto");
  assert.deepEqual(summary.thinkingLevels, []);
  assert.equal(summary.tier, undefined);
});

test("dialect auto-approves workspace edits and keeps native system prompt delivery", async () => {
  const { antigravityDialect, supportsSystemPromptAppend } = await import("./dialect.ts");
  assert.equal(antigravityDialect.id, "antigravity-agy");
  assert.equal(antigravityDialect.asksBeforeWorkspaceEdits, true);
  assert.equal(supportsSystemPromptAppend({ antigravity: { systemPrompt: { append: true } } }), true);
  assert.equal(supportsSystemPromptAppend({}), false);
  const caps = (meta: unknown) => ({ meta }) as never;
  assert.deepEqual(antigravityDialect.systemPromptParams?.("be brief", caps({ antigravity: { systemPrompt: { append: true } } })), {
    _meta: { antigravity: { systemPrompt: { append: "be brief" } } },
  });
  assert.equal(antigravityDialect.systemPromptParams?.("be brief", caps({})), undefined);
});

test("API-key mode runs agy in the plugin's own profile", async () => {
  const { API_KEY_PROFILE } = await import("./launch.ts");
  const spec = buildLaunchSpec({ ...base, appDataDir: API_KEY_PROFILE });
  assert.deepEqual(spec.args, ["acp", "--app-data-dir", "antigravity-bb-api-key"]);
  assert.deepEqual(spec.env, {}, "the key never goes in the persisted launch spec");
});

test("checkGeminiApiKey sends the key as a header, not in the URL", async () => {
  const { checkGeminiApiKey } = await import("./api-key.ts");
  let seenUrl = "";
  let seenHeaders: Record<string, string> = {};
  const ok = await checkGeminiApiKey("k-123", {
    fetchImpl: async (url, init) => {
      seenUrl = url;
      seenHeaders = init.headers;
      return { ok: true, status: 200, text: async () => "{}" };
    },
  });
  assert.equal(ok.ok, true);
  assert.ok(!seenUrl.includes("k-123"));
  assert.equal(seenHeaders["x-goog-api-key"], "k-123");

  const bad = await checkGeminiApiKey("nope", {
    fetchImpl: async () => ({
      ok: false,
      status: 400,
      text: async () => JSON.stringify({ error: { message: "API key not valid. Please pass a valid API key." } }),
    }),
  });
  assert.equal(bad.ok, false);
  assert.equal(bad.status, 400);
  assert.match(bad.error ?? "", /API key not valid/);

  assert.notEqual(bad.unchecked, true, "a 400 is a real rejection");
});

test("a network error or 5xx is reported as unchecked, not rejected, after one retry", async () => {
  const { checkGeminiApiKey } = await import("./api-key.ts");
  let calls = 0;
  const offline = await checkGeminiApiKey("k", {
    retryDelayMs: 0,
    fetchImpl: async () => {
      calls++;
      throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } });
    },
  });
  assert.equal(calls, 2, "retries once");
  assert.equal(offline.ok, false);
  assert.equal(offline.unchecked, true);
  assert.match(offline.error ?? "", /Could not reach the Gemini API: fetch failed \(ECONNRESET\)/);

  const flaky = await checkGeminiApiKey("k", {
    retryDelayMs: 0,
    fetchImpl: async () => {
      calls++;
      if (calls === 3) throw new TypeError("fetch failed");
      return { ok: true, status: 200, text: async () => "{}" };
    },
  });
  assert.equal(flaky.ok, true, "a blip followed by success is valid");

  const busy = await checkGeminiApiKey("k", {
    retryDelayMs: 0,
    fetchImpl: async () => ({ ok: false, status: 503, text: async () => "unavailable" }),
  });
  assert.equal(busy.unchecked, true);
  assert.equal(busy.status, 503);
});

test("offers only permission modes bb's ACP bridge accepts", () => {
  // The SDK's ACP bridge throws on "auto" at thread start.
  assert.deepEqual([...PERMISSION_MODES], ["accept-edits", "full"]);
  assert.ok(!(PERMISSION_MODES as readonly string[]).includes("auto"));
});
