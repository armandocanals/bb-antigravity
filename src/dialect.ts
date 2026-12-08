// The ACP dialect this plugin's provider runs with.
//
// bb's bridge ships an `antigravity` dialect that delivers bb's instructions
// through agy's native system-prompt append. We keep that, and add one fact
// the built-in dialect leaves out: agy (in its default mode) asks before every
// file edit. Declaring `asksBeforeWorkspaceEdits` lets bb's "accept-edits"
// permission mode approve edits inside the workspace itself, instead of
// stopping the thread on an approval card for each one. Edits outside the
// workspace still ask.

import type { AcpDialect } from "@get-bb/plugin-sdk/provider-bridge/acp";

import { ACP_DIALECT } from "./launch.ts";

type Json = Record<string, unknown>;

function asObject(value: unknown): Json | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Json) : undefined;
}

/** True when agy's `initialize` advertised `_meta.antigravity.systemPrompt.append`. */
export function supportsSystemPromptAppend(meta: unknown): boolean {
  const append = asObject(asObject(asObject(meta)?.antigravity)?.systemPrompt)?.append;
  return append === true;
}

export const antigravityDialect: AcpDialect = {
  id: ACP_DIALECT,
  asksBeforeWorkspaceEdits: true,
  systemPromptParams: (instructions, capabilities) =>
    supportsSystemPromptAppend(capabilities.meta)
      ? { _meta: { antigravity: { systemPrompt: { append: instructions } } } }
      : undefined,
};
