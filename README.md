# bb-plugin-antigravity

Run bb threads on **Google Antigravity**, using the native ACP server in the Antigravity CLI (`agy acp`).

The plugin registers an `antigravity` provider. Each thread launches `agy acp` through the ACP bridge in bb's plugin SDK. Models, thinking level and modes come from your Antigravity account, so new Gemini releases show up without a plugin update.

## Requirements

- bb ≥ 0.51
- The Antigravity CLI, installed and signed in:

```bash
curl -fsSL https://antigravity.google/cli/install.sh | bash
agy acp --login
```

## Install

From a local checkout:

```bash
npm install
bb plugin build .
bb plugin install "$PWD" --yes
```

After that, pick **Antigravity** in the provider picker, or:

```bash
bb thread spawn --provider antigravity --reasoning-level high --prompt "..."
```

## What you get

| | |
|---|---|
| Models | Read live from your account (today: Gemini 4 Hydrogen) |
| Thinking level | Low · Medium · High · Extra, in bb's reasoning picker |
| Agent mode | Default · Accept edits · Auto · Plan, as a per-thread option |
| bb permission modes | `accept-edits` (approves edits inside the workspace and asks for anything outside it), `auto`, `full` (`--dangerously-skip-permissions`) |
| bb instructions | Sent through agy's own system-prompt append, not pasted into your first message |
| Thread fork | Yes, from the current end of the thread (agy supports `session/fork`) |
| Images in prompts | Yes |
| Skills | bb's skills, plus agy's own in `~/.gemini/antigravity/skills`, `~/.gemini/skills` and the project's `.agents/skills` |

## CLI

```bash
bb antigravity status    # where agy is and the exact launch command
bb antigravity doctor    # starts a real agy acp session: sign-in, tier, models, modes
bb antigravity models    # models, thinking levels and modes on your account
bb antigravity login     # how to sign in
```

`doctor` exits 1 when something is wrong, so you can use it in scripts. The settings page (**Extensions → Plugins → Antigravity**) shows the same check, and runs it once the first time you open the page.

## Settings

| Setting | Default | Effect |
|---|---|---|
| `agyPath` | *(auto)* | Absolute path to `agy`. If empty, the plugin looks on PATH, then in `~/.local/bin`, `/opt/homebrew/bin` and `/usr/local/bin`. A path you set here is always used as given, never swapped for an auto-detected one. |
| `sandbox` | off | Adds `--sandbox`, so shell commands run with terminal restrictions |
| `disableTelemetry` | off | Adds `--disable-telemetry` |
| `processPerSession` | off | Adds `--process-per-session`, giving each thread its own worker process |
| `extraDirs` | *(none)* | One path per line. Each one becomes `--add-dir` |

Changed settings apply to the next thread. You don't need to reload.

```bash
bb plugin config antigravity set sandbox true
```

## How this compares

**[amrtawfik160/bb-plugin-antigravity](https://github.com/amrtawfik160/bb-plugin-antigravity)**, the inspiration for this plugin, was written before `agy` had ACP. It downloads a third-party adapter (`agy-acp`) with no checksum check. That adapter runs `agy -p` once per turn. Wrapped around it is a 600-line stdio shim with a hard-coded model table, which is now stale. Because `agy -p` stops early, the shim also guesses when a turn ended too soon and sends "Continue" on its own. Separately, the plugin writes its entry into another plugin's settings and into `~/.bb/config.json`. It also deletes and replaces `~/.gemini/skills` with a symlink, and appends a "MANDATORY SKILL POLICY" to your prompts. This plugin does none of that: it has no download, no shim, no prompt rewriting, and writes nothing outside bb.

**bb's built-in `acp-antigravity`**, from the provider-acp plugin, also runs `agy acp`. This plugin adds:

- thread fork
- bb's `auto` permission mode
- edits approved automatically in `accept-edits` mode, so the thread doesn't stop on an approval card for every file edit
- launch flags (sandbox, telemetry, process-per-session, extra directories, agy path)
- `doctor`, `status` and `models` commands
- a status panel that shows your quota tier

The two providers can be installed side by side. Their ids are different (`antigravity` and `acp-antigravity`).

## Development

```bash
npm install
npm test            # unit tests (node --test)
npm run typecheck
bb plugin dev .     # rebuild and reload on every change
```

Layout:

- `server.ts`: provider registration, settings, RPC and CLI
- `host.ts`: re-exports the SDK's ACP bridge and registers the dialect
- `app.tsx`: settings panel and provider icon
- `src/launch.ts`: builds the `agy acp` launch spec
- `src/dialect.ts`: the ACP dialect (system-prompt append, workspace edits)
- `src/discover.ts`: finds the `agy` CLI
- `src/acp-probe.ts`: the live ACP check behind `doctor`

## Uninstall

```bash
bb plugin remove antigravity
```

This removes the plugin and its stored check result. It changes nothing in `~/.gemini` or in other plugins.
