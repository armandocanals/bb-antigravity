# Antigravity (ACP) for bb

Run bb threads on **Google Antigravity**, using the native ACP server in the Antigravity CLI (`agy acp`).

Plugin id `antigravity-acp` · package `bb-plugin-antigravity-acp` · by [Armando Canals](https://github.com/armandocanals) · MIT license. This is an unofficial community plugin, not affiliated with or endorsed by Google.

The plugin registers an `antigravity` provider. Each thread launches `agy acp` through the ACP bridge in bb's plugin SDK. Models, thinking level and modes come from your Antigravity account, so new Gemini releases show up without a plugin update.

## Requirements

- bb ≥ 0.51
- The Antigravity CLI, installed and signed in:

```bash
curl -fsSL https://antigravity.google/cli/install.sh | bash
agy acp --login
```

## Install

From GitHub:

```bash
bb plugin install git:github.com/armandocanals/bb-antigravity --yes
```

Or find **Antigravity (ACP)** in the bb marketplace (`bb plugin search antigravity`). From a local checkout, run `npm install && bb plugin build . && bb plugin install "$PWD" --yes`.

After that, pick **Antigravity** in the provider picker, or:

```bash
bb thread spawn --project <project-id> --provider antigravity --reasoning-level high --prompt "Summarize this repo"
```

`bb project list` shows your project ids.

## What you get

| | |
|---|---|
| Models | Read live from your account. A Google sign-in on the free tier gets Gemini 4 Hydrogen; a Gemini API key adds Gemini 4 Neon, Carbon, Argon and the Gemini 3.x models (see below) |
| Thinking level | Low · Medium · High · Extra, in bb's reasoning picker |
| Agent mode | Default · Accept edits · Auto · Plan, as a per-thread option |
| bb permission modes | `accept-edits` (approves edits inside the workspace and asks for anything outside it), `full` (`--dangerously-skip-permissions`). bb's `auto` mode isn't available for ACP providers. |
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

`doctor` exits 1 when something is wrong, so you can use it in scripts. The settings page (**Extensions → Plugins → Antigravity (ACP)**) shows the same check, and runs it once the first time you open the page.

## Settings

| Setting | Default | Effect |
|---|---|---|
| `agyPath` | *(auto)* | Absolute path to `agy`. If empty, the plugin looks on PATH, then in `~/.local/bin`, `/opt/homebrew/bin` and `/usr/local/bin`. A path you set here is always used as given, never swapped for an auto-detected one. |
| `sandbox` | off | Adds `--sandbox`, so shell commands run with terminal restrictions |
| `disableTelemetry` | off | Adds `--disable-telemetry` |
| `processPerSession` | off | Adds `--process-per-session`, giving each thread its own worker process |
| `extraDirs` | *(none)* | One path per line. Each one becomes `--add-dir` |
| `geminiApiKey` | *(none)* | Secret. Signs agy in with a Gemini API key instead of your Google account. See below |

Changed settings apply to the next thread. You don't need to reload.

```bash
bb plugin config antigravity-acp set sandbox true
```

## Using a Gemini API key (Gemini 4 Neon and more)

agy offers some models only when it signs in with a Gemini API key, not with a Google account. As of agy 1.5.26 that includes Gemini 4 Neon, Carbon and Argon, plus the Gemini 3.x models. To use them in bb:

1. Create a key at https://aistudio.google.com/apikey. Usage is billed to that key's Google Cloud project, not to your Antigravity quota.
2. Paste it into **Extensions → Plugins → Antigravity (ACP) → Gemini API key**, or:

   ```bash
   bb plugin config antigravity-acp set geminiApiKey "<your key>"
   ```

3. Run `bb antigravity doctor`. It should say `API key valid` and list the extra models, which then appear in bb's model picker.

How it works:

- agy remembers the chosen sign-in method per profile, for every program that uses that profile. So that your Google login keeps working in Antigravity and in bb's built-in `acp-antigravity`, the plugin runs agy for bb threads in a profile of its own: `agy acp --app-data-dir antigravity-bb-api-key`, which lives in `~/.gemini/antigravity-bb-api-key`. The plugin selects API-key sign-in once in that profile. It never changes your default profile.
- bb stores the key in its secret store. The plugin passes it to agy as the `GEMINI_API_KEY` environment variable. bb does not record that value, and the key is never written into the launch command or the session data bb saves.
- `doctor` checks the key directly against the Gemini API (sent in a header, never in the URL), because agy accepts any key until the first prompt.
- Clear the setting to go back to your Google sign-in. Threads started in one mode keep their conversation in that mode's profile, so resume them in the same mode.

## How this compares

**[amrtawfik160/bb-plugin-antigravity](https://github.com/amrtawfik160/bb-plugin-antigravity)**, the inspiration for this plugin, was written before `agy` had ACP. It downloads a third-party adapter (`agy-acp`) with no checksum check. That adapter runs `agy -p` once per turn. Wrapped around it is a 600-line stdio shim with a hard-coded model table, which is now stale. Because `agy -p` stops early, the shim also guesses when a turn ended too soon and sends "Continue" on its own. Separately, the plugin writes its entry into another plugin's settings and into `~/.bb/config.json`. It also deletes and replaces `~/.gemini/skills` with a symlink, and appends a "MANDATORY SKILL POLICY" to your prompts. This plugin does none of that: it has no download, no shim and no prompt rewriting. Outside bb, the only thing it creates is agy's separate API-key profile, and only if you set a key.

**bb's built-in `acp-antigravity`**, from the provider-acp plugin, also runs `agy acp`. This plugin adds:

- thread fork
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
bb plugin remove antigravity-acp
```

This removes the plugin, its stored key and its stored check result. If you used an API key, also delete `~/.gemini/antigravity-bb-api-key`. The plugin never changes the rest of `~/.gemini` or other plugins.
