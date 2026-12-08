# Antigravity (ACP)

Run bb threads on **Google Antigravity** through the native ACP server in the Antigravity CLI (`agy acp`). There's no adapter to download and no stdio shim. Models, thinking levels and agent modes come straight from your Antigravity account.

> Unofficial community plugin by Armando Canals. Not affiliated with or endorsed by Google.

## Requirements

- bb 0.51 or newer
- The Antigravity CLI, installed and signed in:

```bash
curl -fsSL https://antigravity.google/cli/install.sh | bash
agy acp --login
```

## What you get

- **An `antigravity` provider** in bb's picker. Its models are read live from your account, so new Gemini releases show up without a plugin update.
- **Thinking level** (Low · Medium · High · Extra) in bb's reasoning picker, and agy's **agent modes** (Default, Accept edits, Auto, Plan) as a per-thread option.
- **bb's permission modes:** `accept-edits` approves edits inside the workspace without stopping the thread, and still asks about anything outside it. `full` (`--dangerously-skip-permissions`) is also supported.
- **Thread fork**, image prompts, and bb's instructions delivered as agy's native system prompt.
- **Optional Gemini API key sign-in**, which unlocks models a Google-account sign-in doesn't offer, such as **Gemini 4 Neon**. agy uses the key in a separate profile, so your Google login keeps working everywhere else.
- **Launch settings:** sandboxed terminal, telemetry off, one worker per thread, extra workspace directories, and a custom `agy` path.
- **Diagnostics:** `bb antigravity doctor` starts a real session and reports sign-in, quota tier, models and modes. The settings panel shows the same check.

## Quick start

```bash
bb thread spawn --project <project-id> --provider antigravity --reasoning-level high --prompt "Summarize this repo"
bb antigravity doctor
```

To use Gemini 4 Neon, paste a Gemini API key from https://aistudio.google.com/apikey into **Extensions → Plugins → Antigravity (ACP) → Gemini API key**.

Source, docs and issues: https://github.com/armandocanals/bb-antigravity
