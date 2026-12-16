# Antigravity OpenAI Bridge

Use OpenAI and custom OpenAI-compatible APIs in Antigravity's native conversation
model picker, alongside the models included with your signed-in Google account.

The desktop manager stores provider keys, configures models, prepares the
integration, and restores the original application when needed. Conversations,
project access, and tool execution stay inside Antigravity.

**Status:** experimental release for **Antigravity App 2.39.0 and 2.41.1 on Windows x64**.
This is an independent interoperability project. Google does not provide an
official OpenAI BYOK integration for the App. Other Antigravity versions and the
older VS Code-based Antigravity IDE are not supported by this release.

## Download

Get the portable Windows executable from
[GitHub Releases](https://github.com/xroneyaa/antigravity-openai-bridge/releases).
No Node.js installation is required to use the executable. Builds are unsigned.
Compare its SHA-256 with `SHA256SUMS.txt` on the release page.
Windows SmartScreen may show an unrecognized-app warning for the unsigned build.
After verifying the download and checksum, use **More info → Run anyway** if you
choose to proceed.

## Features

- OpenAI and custom OpenAI-compatible base URLs, including API path prefixes.
- Chat Completions and Responses API modes.
- Multiple provider profiles, API keys, and models at the same time.
- Native model selection, streaming text, and native function/tool calls.
- Per-model context window, output limit, reasoning effort, and image input.
- Optional encrypted custom headers, for gateways that need additional headers.
- Per-provider OpenCode identity checkbox for gateways with a client filter.
- Live activation of Antigravity's native context meter, without restarting it.
- Provider model discovery and an explicit connection test.
- Windows CurrentUser DPAPI encryption for keys and custom headers.
- Separate preparation, checksum-verified installation, and original restoration.
- Preparation while Antigravity is running; installation and restoration require
  you to close it yourself. The manager never terminates Antigravity processes.

## Screenshots

The desktop manager with a synthetic example profile:

![Provider manager](docs/screenshots/providers.png)

A local test model in Antigravity's native picker alongside the built-in models
and the existing Google AI Pro plan:

![Native Antigravity model picker](docs/screenshots/native-picker.png)

## How the two accounts work together

| Selected model | Destination | Authentication and billing |
| --- | --- | --- |
| Built-in Google/partner model | Google's original endpoints | Your existing Antigravity sign-in and plan, including Google AI Pro where eligible |
| Model added in the bridge | Its configured API endpoint | That provider's API key and API account |

Google sign-in is managed by Antigravity. The bridge does not import, export,
replace, or manage Google credentials. It does not change plan entitlements or
Google quotas. A Google AI Pro subscription does not pay for OpenAI API usage;
ChatGPT subscriptions also do not include OpenAI API billing.

The project supports **a signed-in Google account and API profiles concurrently**.
It does not add a Google multi-account switcher or pool account quotas.

## Quick start

1. Open **Antigravity OpenAI Bridge** and select **Add provider**.
2. Enter a provider name, base URL, and API key. Local servers can use no key.
3. Choose the API mode and add the exact upstream model ID. Set a display name
   for Antigravity's model picker.
4. Save the provider. Optionally select **Test** to send a short API request.
   This request may be billed by the provider.
5. Open **Integration**, check the detected Antigravity installation, and select
   **Prepare integration**. This creates a separate archive and a reviewable plan.
6. Let active Antigravity tasks finish, then close Antigravity yourself.
7. Select **Check**, then **Install prepared integration**. Confirm the target
   directory in the installation dialog.
8. Open Antigravity normally and choose your custom model in the conversation
   model picker. Choose a built-in model whenever you want to use your Google plan.

### Updating an existing integration

Open the latest manager and select **Integration → Prepare integration**. The
manager stages the update from the checksum-verified original backup while
Antigravity can still be open. When ready, close Antigravity yourself, select
**Restore original**, check the installation again, and install the prepared
update. Reopen Antigravity and start a new conversation to load the new model
limits. Existing conversation and provider data are not overwritten.

Restart Antigravity after adding or removing model entries so its cached model
picker and context settings refresh. Provider URL/key changes are read for
subsequent requests; an already running request retains its original configuration.

## Provider examples

| Provider | Base URL | API mode | Model ID |
| --- | --- | --- | --- |
| OpenAI | `https://api.openai.com/v1` | Chat Completions or Responses | An exact model ID available to your API account |
| OpenRouter | `https://openrouter.ai/api/v1` | Chat Completions | The provider/model ID shown by OpenRouter |
| Ollama | `http://localhost:11434/v1` | Chat Completions | The exact name of a model you have pulled |
| LM Studio | `http://localhost:1234/v1` | Chat Completions | A loaded model's API identifier |
| Hosted gateway | `https://gateway.example/openai/v1` | Its supported API mode | Its exact deployment/model ID |

The bridge appends `/chat/completions`, `/responses`, or `/models` to the base URL.
It also accepts a pasted full completion URL and removes the operation suffix.
Keep prefixes such as `/api/v1` or `/openai/v1` intact.

HTTPS is required for remote APIs. HTTP is supported on `localhost`, `127.0.0.1`,
and `::1`. TLS verification stays enabled; Windows PowerShell 5.1 is required for
OS encryption and is included with supported Windows installations.

### Model settings

- **Context window:** the actual context capacity of the upstream model. The
  output limit must be no more than half the context window for this integration.
  The picker, context meter, and compaction/checkpoint budget follow this setting
  after refreshing the model catalog and starting a new conversation.
  Antigravity reserves the configured maximum output from the prompt capacity
  shown in the context meter. For example, a 1,050,000-token total window with a
  128,000-token output limit shows up to 922,000 prompt tokens.
- **Maximum output tokens:** caps each generation. Start with 8192 if supported.
- **Reasoning effort:** leave on **Provider default** unless your API supports the
  selected value. Includes **max**, which is sent literally as `max` in both API
  modes. Providers differ in accepted values; `max` does not silently become
  `xhigh`.
- **Chat token limit parameter:** automatic mode uses `max_completion_tokens` for
  GPT-5 and o-series names, and `max_tokens` otherwise. Override it for gateways
  with different requirements. Responses uses `max_output_tokens`.
- **Supports image input:** enable only for a vision-capable upstream model.
- **Custom headers:** enter a JSON object. Values are encrypted together with the
  API key. Leave the field blank while editing to preserve saved headers; enter
  `{}` to clear them. `Authorization` can be overridden for custom auth schemes.
- **Identify as OpenCode:** check this in the provider form to send
  `User-Agent: opencode/2.5.1` to that provider, for model discovery, connection
  tests, chat, and tool calls. It overrides a custom User-Agent while enabled.
  Other headers and providers keep their own settings. The header is stored with
  encrypted credentials so this also works with an existing installed bridge.

### Context usage inside Antigravity

Open **Integration → Enable context meter** in the manager while Antigravity is
running. This turns on its native **Context and quota indicator** setting live,
without a server restart, archive change, or conversation reload. You can also
enable it in Antigravity under **Settings → Appearance → Chat Layout**.

The ring next to the send button shows how full the current conversation's
context is. Click it for the percentage, used tokens versus capacity, and the
instructions/conversation/free breakdown. The values are Antigravity's context
estimates and update as requests complete, including after compaction. They are
not cumulative API billing totals. A conversation needs context usage data
before the indicator appears; an empty new conversation may show no ring yet.

The manager uses Antigravity's authenticated local settings API to change only
this preference. Its other appearance, tool-permission, and account settings are
preserved. The existing integration supports the meter and manager additions.

To update an older installation's per-model checkpoint/compaction budget, prepare
the new integration, close Antigravity, select **Restore original**, recheck the
installation, and install the prepared integration. The verified original backup
is used to stage the update; conversation data is not changed. After reopening
Antigravity, start a new conversation with the custom model and verify capacity
after its first completed response.

## Chats and tools

This integration routes the selected model's inference requests. The Antigravity
agent still owns the conversation, workspace, file operations, terminal tools,
approvals, and tool result history. The bridge translates tool definitions, tool
call IDs, JSON arguments, and results between the native and provider formats.

Tool quality depends on the chosen model. Use an upstream model with reliable
native function calling for coding tasks. The bridge does not turn ordinary text
that happens to look like a command into a tool call, and it does not execute
commands itself or relax Antigravity's permission settings.

Start a new conversation when first switching an existing complex agent session
to a different provider. Provider-specific reasoning and attachment formats may
not transfer perfectly between models.

## Storage and privacy

The manager uses:

```text
%USERPROFILE%\.antigravity-openai-bridge\
  config.json       Provider/model metadata and encrypted credentials
  staging\          Prepared archives and installation plans
  runtime.json      Runtime version, process ID, and start time
```

Keys and custom header values use **Windows CurrentUser DPAPI**, shared safely
between the manager and Antigravity under the same Windows user. The bridge does
not use either application's Chromium encryption master key. Secrets are passed
to the Windows encryption helper through stdin rather than command-line arguments
or temporary plaintext files. Credentials are cached in runtime memory until
configuration changes or the application closes.

Each custom request gets newly constructed provider headers. Google authorization
and Google project metadata are not forwarded to custom providers. Native Google
requests continue to Google's fixed original destinations. API redirects are not
followed, and custom failures never trigger a silent paid-provider fallback.

The local router binds to `127.0.0.1` on a random port with a random per-launch URL
token. It rejects browser-origin requests. It exposes no public configuration or
secret-reading API. The bridge does not save prompts or response bodies to logs.

Your selected provider receives the model context Antigravity sends, including
instructions and tool results. Choose providers accordingly. Never publish your
local config or prepared archives; the latter contain locally installed Google
application code and are intentionally excluded from Git.

## Installation changes and recovery

The installer modifies **only `resources/app.asar`** in the selected installation.
It adds the bridge runtime and two narrow startup hooks in
`dist/languageServer.js`. The original language server binary, application
executable, Google sign-in files, conversation databases, and project files are
not patched. Unpacked archive entries and original integrity records are preserved.

Installation requires the supported version and expected original module anchors.
It verifies source/staged SHA-256 checksums, saves the original archive, and
rechecks that Antigravity is closed immediately before replacement. A modified
source or backup causes installation/restoration to stop.

Backups are stored next to the original application:

```text
<Antigravity>\resources\openai-bridge-backup-<hash>\
  app.asar
  receipt.json
```

To remove the integration, close Antigravity, open **Integration**, and select
**Restore original**. API profiles are retained. The original archive must match
the receipt before it is restored. The manager does not overwrite a newer or
externally modified Antigravity installation with an old backup.

Antigravity updates may replace the modified archive. Check compatibility after
an update; a different version needs a compatible bridge release. There is no
background repatching task or update blocker.

If encrypted custom profiles cannot be read, the bridge keeps the original Google
route available and omits unavailable custom models. Re-enter the affected API
credentials in the manager. The encrypted file is bound to your Windows user.

## Current limitations

- Windows x64 and Antigravity **App 2.39.0 and 2.41.1**. Remote SSH/WSL agent hosts,
  cloud agents, mobile, CLI, and the separate Antigravity IDE are not supported.
- Native integration depends on private protocol behavior and may change with
  Antigravity updates. The initial release remains experimental.
- The bridge handles standard Chat Completions/Responses text, images, and native
  JSON function calls. Proprietary provider extensions, audio/video input,
  provider-hosted tools, and arbitrary file-reference formats are not supported.
- Attach files using Antigravity's normal file tools. The bridge does not download
  arbitrary attachment URLs or read local `file://` references itself.
- Custom models have their own provider limits and billing. Antigravity's native
  quota display remains about your Google plan.
- `/models` discovery is optional. Gateways without that endpoint can still work
  with manually entered model IDs.
- The manager never selects a backup provider or retries billable generation
  automatically. Authentication, quota, timeout, and transport failures are explicit.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Install button is disabled | Finish active tasks, close Antigravity yourself, and select **Check**. |
| Unsupported version/layout | This release targets App 2.39.0 and 2.41.1. Do not force a patch onto another build. |
| Custom model is missing | Confirm provider/model are enabled, check integration status, then restart Antigravity. |
| HTTP 401/403 from provider | Replace the API key, check required headers, and verify model access. |
| HTTP 404 from provider | Check the exact model ID and base URL prefix. |
| Context meter shows a smaller window | Start a new chat after updating the integration. Existing conversations retain their checkpoint settings; verify again after the new chat's first response. |
| Provider rejects a parameter | Use its supported API mode, reasoning effort, and token limit parameter. |
| Empty or truncated response | Increase the output limit within the real model context budget. |
| Tool history mismatch | Start a new conversation after switching providers. |
| Google models fail too | Restore the original archive to isolate a Google/account/network issue from the bridge. |
| Windows encryption error | Use the same Windows account and re-enter the affected profile. No plaintext fallback is used. |

### Gateways that require a coding-client header and streaming

For the Xingchi endpoint tested with this bridge, the working settings were
Responses API, model ID `gpt-6.1-sol`, and **Identify as OpenCode** enabled in the
provider form. The equivalent custom header is
`{"User-Agent":"opencode/2.5.1"}`. This
identifies requests as OpenCode for that gateway's client filter; the bridge still
uses Antigravity's conversation and tool flow. Provider policies and accepted
client versions can change.

That endpoint also rejected non-streaming Responses requests. Antigravity uses
those for context compaction, so headers alone were insufficient for long chats.
An optional local adapter requests a stream from the provider and assembles the
completed response for native non-streaming callers. Streamed chat and tool events
pass through without changing their protocol. This works with an already running
Antigravity and does not require modifying its installed archive again.

From a source checkout, enable the adapter for the profile's ID in the local
`config.json`:

```powershell
node scripts/responses-adapter.cjs YOUR_PROFILE_ID
node scripts/responses-adapter.cjs --install-startup
```

The second command registers a per-user Windows sign-in entry named
`AntigravityOpenAIResponsesAdapter`; it requires no administrator privileges.
The helper and its state stay in `%USERPROFILE%\.antigravity-openai-bridge\`.
Its HTTP endpoint binds only to `127.0.0.1`, uses a random URL token, rejects
browser-origin requests, and requires the profile's provider authorization.
Credentials remain encrypted with DPAPI. Neither requests nor response bodies
are saved to its status file. Only one profile can use this optional adapter.

The profile's base URL becomes a local adapter URL. Its original upstream URL is
kept in `responses-adapter.json`; manager v0.1.1 and later can also start the
configured helper on launch. Version 0.1.1 rejects outdated editor saves and
refreshes profiles when its window regains focus, so an old form cannot silently
overwrite a repaired connection. Updating the manager does not require
reinstalling the native integration or closing Antigravity.

To remove the adapter and its sign-in entry and restore the upstream URL:

```powershell
node scripts/responses-adapter.cjs --disable
```

### Long Xingchi conversations

Xingchi can reject a conversation with `session_turn_limit_exceeded` at 100
model turns, even if the context meter shows free space. For Responses requests
to `xingchiapi.com` and `api.xingchiapi.com`, the bridge compresses older turns
once the conversation reaches 100 model turns. The most recent 20 turns stay in
their native format. Parallel tool calls in a single model response count as one
turn. The local adapter checks the upstream hostname, so the same behavior
applies when the saved profile points to localhost.

Compression keeps user requests, visible replies, tool names, arguments and
results, but shortens long strings and drops images from older turns. The digest
is capped at roughly 50,000 characters. It keeps user requests and assistant
text first, and discards older tool detail before either. Private reasoning is
excluded. Recent turns, including their attachments, are passed through
unchanged. If the latest user request is older than the recent turns because a
long tool run followed it, the bridge keeps that request native as well, with
its attachments. This changes only the outgoing request. Antigravity owns the
original conversation and its token-based compaction. Previously summarized
messages remain summaries.

Each request also receives a stable `prompt_cache_key` derived from the oldest
part of the conversation. The key survives new turns and tool results, and the
digest boundary moves in fixed 20-turn blocks, so the compressed prefix stays
byte-identical while the recent tail grows. This keeps the gateway's prompt
cache warm instead of invalidating it on every turn. If Xingchi still reports
its low-cache pause, the adapter stops sending requests for that credential for
15 minutes and reports `cache_paused` locally. Changing the API key bypasses
that local pause immediately.

After updating the adapter, use **Retry** in the same chat. The adapter's local
status file counts transformed requests under `guarded` and reports a sanitized
`lastFailure` category for HTTP errors. It never stores the provider error text.

Google account and model-catalog requests use the system proxy when one is
configured, matching Antigravity's own network path. If a proxy is unavailable,
metadata requests fall back to a direct Google connection. If both routes fail,
the bridge reports an unreachable Google account service so the proxy or VPN
connection can be checked; provider settings are not blamed. Provider requests
are never sent through the Google proxy. Set `AG_BRIDGE_NO_GOOGLE_PROXY=1` to
disable this routing for troubleshooting.

## Development

Requirements: Node.js 24+, npm, and Windows for desktop packaging/native installation.
Protocol and archive fixture tests also run on Linux.

```powershell
npm ci
npm run check
npm test
npm start
```

Prepare an archive without applying it:

```powershell
npm run stage -- "C:\Users\You\AppData\Local\Programs\Antigravity"
```

The command writes to the repository's ignored `.stage` directory. It does not
close or modify the installed application.

Run the isolated desktop smoke test (synthetic data only):

```powershell
npx electron --disable-gpu scripts/ui-smoke.cjs
```

Build the portable Windows executable and checksums:

```powershell
npm run build:win
npm run checksums
```

### Project layout

```text
src/desktop/       Electron manager and English interface
src/core/          Profile store, Windows encryption, protocol, router, and installer
src/runtime/       Runtime entry loaded by Antigravity
test/              Local protocol, transport, credential, and archive fixture tests
scripts/           Syntax checks, staging, UI smoke test, release checksums
```

Tests use local HTTP fixtures and synthetic credentials. They cover concurrent
streams, UTF-8 SSE boundaries, tool history/ID mapping, Responses translation,
credential separation, Google error passthrough, cancellation, redirect refusal,
archive round trips, and refusal to overwrite changed files.

## Contributing

Include your bridge version, Antigravity App version, API mode, and a description
of the problem. Remove API keys, custom header values, local router tokens,
prompts, and private project paths from reports. Use synthetic provider fixtures
for regression tests and run `npm run check` and `npm test` before submitting a PR.

## License and acknowledgements

[MIT](LICENSE). See [NOTICE.md](NOTICE.md) for interoperability references and
trademark information. No Google binaries or account credentials are distributed.
