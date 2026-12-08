// bb-plugin-antigravity — settings panel and provider icon.
//
// The panel renders the same status the `bb antigravity` CLI prints, so the
// two never disagree. It runs one live check on first open when none is
// cached, and refreshes whenever the server publishes a status change.
import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { definePluginApp, useRealtime, useRpc } from "@get-bb/plugin-sdk/app";
import type { Status, rpcContract } from "./server";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

const INSTALL_COMMAND = "curl -fsSL https://antigravity.google/cli/install.sh | bash";

type Tone = "good" | "bad" | "muted" | "normal";

function Row({ label, children, tone = "normal" }: { label: string; children: ReactNode; tone?: Tone }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span
        className={cn(
          "min-w-0 truncate text-right font-mono text-xs",
          tone === "good" && "text-success",
          tone === "bad" && "text-destructive",
          tone === "muted" && "text-muted-foreground",
        )}
      >
        {children}
      </span>
    </div>
  );
}

function Chips({ items, current }: { items: { id: string; name: string }[]; current?: string }) {
  if (items.length === 0) return <span className="text-muted-foreground">—</span>;
  return (
    <span className="inline-flex flex-wrap justify-end gap-1">
      {items.map((item) => (
        <span
          key={item.id}
          title={item.id}
          className={cn(
            "rounded border px-1.5 py-0.5 font-sans text-[11px]",
            item.id === current ? "border-foreground/40 text-foreground" : "border-border text-muted-foreground",
          )}
        >
          {item.name}
        </span>
      ))}
    </span>
  );
}

function AntigravityPanel() {
  const rpc = useRpc<typeof rpcContract>();
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const autoChecked = useRef(false);

  const refresh = useCallback(() => {
    rpc.call("status").then(
      (next) => {
        setStatus(next);
        setError(null);
      },
      (cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)),
    );
  }, [rpc]);

  const check = useCallback(() => {
    setChecking(true);
    rpc
      .call("doctor")
      .then(
        (next) => {
          setStatus(next);
          setError(null);
        },
        (cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)),
      )
      .finally(() => setChecking(false));
  }, [rpc]);

  useEffect(refresh, [refresh]);
  useRealtime("status-changed", refresh);

  // First open with agy installed but never checked: check once.
  useEffect(() => {
    if (status && status.agy && !status.lastProbe && !autoChecked.current) {
      autoChecked.current = true;
      check();
    }
  }, [status, check]);

  const probe = status?.lastProbe;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <AntigravityIcon className="size-4" />
          Antigravity
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {status === null ? (
          <p className="text-muted-foreground">{error ?? "Loading…"}</p>
        ) : (
          <>
            <div className="space-y-0.5">
              <Row label="Provider">{status.providerId}</Row>
              <Row label="agy CLI" tone={status.agy ? "good" : "bad"}>
                {status.agy
                  ? `${status.agy.version ? `v${status.agy.version} · ` : ""}${status.agy.path}`
                  : status.agyConfigured.trim()
                    ? `not found at ${status.agyConfigured}`
                    : "not installed"}
              </Row>
              <Row label="Launch" tone="muted">
                {[status.launch.command, ...status.launch.args].join(" ")}
              </Row>
              <Row label="Sign-in method">
                {status.authMode === "api-key" ? "Gemini API key" : "Google account"}
              </Row>
              {status.apiKeyCheck ? (
                <Row
                  label="API key"
                  tone={status.apiKeyCheck.ok ? "good" : status.apiKeyCheck.unchecked ? "muted" : "bad"}
                >
                  {status.apiKeyCheck.ok
                    ? "valid"
                    : `${status.apiKeyCheck.unchecked ? "couldn't check" : "rejected"} · ${
                        status.apiKeyCheck.error ?? `HTTP ${status.apiKeyCheck.status}`
                      }`}
                </Row>
              ) : null}
              {probe ? (
                <>
                  <Row label="Sign-in" tone={probe.ok ? "good" : "bad"}>
                    {probe.ok
                      ? `ok${probe.tier?.name ? ` · ${probe.tier.name}` : status.authMode === "api-key" ? " · API key" : ""}`
                      : probe.authRequired
                        ? "not signed in"
                        : `failed (${probe.stage})`}
                  </Row>
                  {probe.ok ? (
                    <>
                      <Row label="Models">
                        <Chips items={probe.models} current={probe.currentModel} />
                      </Row>
                      <Row label="Thinking">
                        <Chips items={probe.thinkingLevels} current={probe.currentThinkingLevel} />
                      </Row>
                      <Row label="Modes">
                        <Chips items={probe.modes} current={probe.currentMode} />
                      </Row>
                    </>
                  ) : null}
                  <Row label="Checked" tone="muted">
                    {new Date(probe.checkedAt).toLocaleString()} · {probe.durationMs}ms
                  </Row>
                </>
              ) : null}
            </div>

            {!status.agy ? (
              <div className="space-y-1 rounded-md border border-border p-2 text-xs">
                <p>Install the Antigravity CLI, sign in once, then reload this plugin:</p>
                <code className="block select-all font-mono text-muted-foreground">{INSTALL_COMMAND}</code>
              </div>
            ) : null}
            {probe && !probe.ok ? (
              <div className="space-y-1 rounded-md border border-destructive/40 p-2 text-xs">
                {probe.authRequired && status.authMode === "api-key" ? (
                  <p>Check the Gemini API key in this plugin's settings, then check again.</p>
                ) : null}
                {probe.authRequired && status.authMode === "google" ? (
                  <p>
                    Run <code className="font-mono">agy acp --login</code> in a terminal on this machine and sign in with
                    Google, then check again.
                  </p>
                ) : null}
                <p className="break-words font-mono text-muted-foreground">{probe.error}</p>
              </div>
            ) : null}
            {probe?.ok && probe.tier?.upgradeUri && probe.tier.id === "free-tier" ? (
              <p className="text-xs text-muted-foreground">
                On the free quota, which offers fewer models. Set a Gemini API key in this plugin's settings to use
                models such as Gemini 4 Neon, or see the{" "}
                <a className="underline" href={probe.tier.upgradeUri} target="_blank" rel="noreferrer">
                  upgrade options
                </a>
                .
              </p>
            ) : null}

            <div className="flex items-center gap-2">
              <Button size="sm" disabled={checking || !status.agy} onClick={check}>
                {checking ? "Checking…" : "Check connection"}
              </Button>
              <Button size="sm" variant="ghost" disabled={checking} onClick={refresh}>
                Refresh
              </Button>
            </div>
            {error ? <p className="text-xs text-destructive">{error}</p> : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function AntigravityIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 100 100" fill="currentColor" className={className} aria-hidden="true">
      <path d="M85.2843 88.0301C90.1329 91.6664 97.4057 89.2422 90.7389 82.5755C70.7389 63.1816 74.9813 9.84827 50.1329 9.84827C25.2843 9.84827 29.5267 63.1816 9.52673 82.5755C2.25402 89.8483 10.1328 91.6664 14.9813 88.0301C33.7692 75.3028 32.5571 52.8786 50.1329 52.8786C67.7086 52.8786 66.4965 75.3028 85.2843 88.0301Z" />
    </svg>
  );
}

export default definePluginApp((app) => {
  app.slots.experimental_providerIcon({ providerKind: "agent", providerId: "antigravity", icon: AntigravityIcon });
  app.slots.settingsSection({ id: "antigravity-status", title: "Antigravity", component: AntigravityPanel });
});
