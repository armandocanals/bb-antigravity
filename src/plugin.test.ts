import assert from "node:assert/strict";
import test from "node:test";

import { summarizeSession } from "./acp-probe.ts";
import { resolveAgy } from "./discover.ts";
import { buildLaunchSpec, bridgeOptions, parseDirList } from "./launch.ts";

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
