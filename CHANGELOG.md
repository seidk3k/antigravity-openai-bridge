# Changelog

## 0.2.2 — 2026-12-17 · unofficial seidk3k fork

Local release of the seidk3k community fork (based on the 0.2.0 changes below).

### Fixed
- Fixed the packaged portable build reading bridge runtime files from inside
  `app.asar` (uses Electron's standard `fs` for own modules; `original-fs` remains
  limited to Antigravity's target `app.asar` and backup/staging operations). This
  fixes `ENOENT` on **Prepare integration** in the portable `.exe`.
- Included all runtime core modules in staged integration archives, including
  `compat-errors.cjs`, `upstream-proxy.cjs`, `dns-router.cjs`, `local-proxy.cjs`,
  and `oauth-url.cjs`.
- Added direct upgrade support from installed `0.2.0` runtimes (in addition to
  `0.1.0`–`0.1.8`).
- Updated the documentation link to the `main` branch and expanded README relay
  usage instructions.

## 0.2.0 — 2026-12-17 · unofficial seidk3k fork

Local experimental development version, based on xroneyaa's MIT project and the
local 0.1.8 compatibility fixes. **No public 0.2.0 release has been published.**
Offline fixtures and syntax checks are not a claim that a live-provider failure,
a complete UI session, or an unreproduced sign-in issue has been fixed.

### Added

- Dark Material 3-inspired desktop interface with Russian/English language
  selection, provider/model search, enabled-state filters, and tabbed editors.
- Provider presets, reusable settings-only custom presets, and explicit
  Provider default / Fast / Balanced / Deep model modes.
- Optional temperature, Top P, reasoning effort and token-limit handling with
  Auto/Manual parameter modes. Blank optional fields retain provider defaults;
  unsupported manual combinations can still be rejected by an API.
- Local Smart setup preview: fill missing model fields conservatively, propose
  a valid mode/timeout when absent or invalid, retain explicit settings, and
  require confirmation. No network discovery, route changes, or automatic save;
  suggested budgets are not provider-discovered limits or capability guarantees.
- Strict settings-only profile import/export. Credentials, API keys, custom
  headers, hints and local IDs are excluded. Unsafe URL paths are rejected;
  imports add new profiles with empty keys rather than overwriting existing ones.
- Optional per-profile loopback relay owned by the Antigravity runtime. It starts
  on demand without keeping the manager open or creating a separate login task.
  Outgoing routes are Direct, existing System proxy, or explicitly configured
  custom HTTP(S) loopback proxy; the bridge provides no external proxy/VPN service.
- Opt-in Responses streaming reconstruction and recognized placeholder filtering.
  Both rewrites are off by default; filtering is limited to known markers.
- Consent-based text, numeric-echo tool, and follow-up sequence diagnostics: at
  most three potentially billable provider calls, with a bounded total run and
  no shell commands, file access, retries, or fallback on failure.
- Read-only local compatibility audit and sign-in signal classification. These
  do not perform login, change Google tokens/cookies, repair every sign-in bug,
  alter third-party installations, or grant access/entitlements.
- Windows source ZIP allowlist and local checksum workflow. The existing CI
  runs check/test on main pushes and pull requests without provider secrets.

### Fixed and retained

- Retain the local 0.1.8 DeepSeek text/tool streaming fixes, including mixed text
  and completed tool calls, reasoning history, terminal validation, and explicit
  rejection of empty or reasoning-only successful responses. No automatic
  Continue or generation replay is added.
- Add offline regression handling for SSE BOM/CR/LF framing, case-insensitive
  response media types, sparse output/content-part completion snapshots, and
  argument completion with optional metadata. Conflicting tool identities and
  crossed protocol formats fail with stable categories rather than empty output.
  These fixture-tested cases do not establish the cause of a particular live
  provider error.
- Decode gzip, Brotli and deflate provider responses with bounded decoded sizes
  for JSON and SSE paths; unsupported or malformed encoding fails explicitly.
- Recognize 0.1.8 for direct installation updates after Antigravity is closed and
  the current archive, prepared archive and original backup pass hash checks.
  Keep verified original restoration available; do not force a manual restore
  before a valid direct update.

### Breaking compatibility and migration

- **Remove legacy OpenCode client impersonation.** Version 0.2.0 does not emit
  that identity header or another client's saved User-Agent. A protected gateway
  that worked in 0.1.8 may deny access in 0.2.0. The relay cannot repair this;
  use only the provider's supported authorized client/API, not route or identity
  changes intended to evade a denial.
- Existing profiles and installed 0.1.8 runtimes are not automatically migrated
  or updated. Legacy Python relays, port-17890 connections and scheduled tasks
  remain untouched. To migrate a permitted connection, explicitly enter its real
  upstream URL, enable the built-in relay, save and restart Antigravity.
- Keep provider routing tied to the configured profile. No alternate protocol,
  endpoint, key, provider, identity or route is tried after **401/403/429**.
  Generation requests are not replayed and relay redirects are not followed.
- No region, entitlement, quota, OAuth, identity, TLS or permission-check bypass
  features are included. Windows portable builds are unsigned and local only;
  no Google binaries or user credentials are included in source archives.

## 0.1.8 — local compatibility baseline

This identifies the local pre-0.2 runtime supported by the migration code, not a
claim of an upstream public release or an automatically installed update.

- Repair DeepSeek-compatible streaming text/tool translation, tool-call history
  and terminal output validation without replaying provider generations.
- Preserve text arriving before tool calls and reject empty or reasoning-only
  terminal output instead of treating it as a successful user-visible answer.

## Earlier upstream history

The entries below describe xroneyaa's earlier versions. Historical features,
including the former client-identity option, do not imply support in this fork.

## 0.1.7 — 2026-12-16

- Support Antigravity App 2.41.1 alongside 2.39.0. Antigravity 2.41.1 keeps the same language-server module anchors and endpoint defaults; its local host transport moved from HTTPS to HTTP, which does not change the bridge runtime patch.
- Upgrade directly from the 0.1.6 runtime.

## 0.1.6 — 2026-12-16

- Report an unreachable Google account or model-catalog service clearly when both the configured proxy and the direct fallback fail, instead of blaming the custom provider settings. Sign-in and catalog requests still fall back directly when only the proxy gateway fails; generation requests are still never replayed.
- Log a separate sanitized diagnostic for Google account metadata failures.
- Fix the desktop manager failing with `ENOENT, not found in ...\resources\app.asar` when inspecting, preparing, backing up, installing, or restoring Antigravity's archive from inside Electron. Archive file operations now bypass Electron's ASAR-aware `fs` wrapper.
- Match original backups case-insensitively on Windows so installations under lowercase `Programs\antigravity` paths can prepare updates from an existing bridge.
- Upgrade directly from the 0.1.5 runtime.

## 0.1.5 — 2026-12-14

- Send a stable per-conversation `prompt_cache_key` on Responses requests, derived from the oldest ordinary user request, then the first tool call, then the summary opening. The key survives new turns, tool results, and Antigravity's own context summaries.
- Move the 100-turn compression boundary in fixed 20-turn blocks. The digest stays byte-identical while the recent tail grows, so the gateway can reuse the cached prefix on every turn.
- Categorize a gateway's cache-pause response as `cache`, report local cache pauses and blocked requests, and stop contacting that provider credential for 15 minutes. A changed API key clears the local credential pause; it does not grant access or evade provider quotas.
- Upgrade directly from the 0.1.4 runtime.

## 0.1.4 — 2026-12-13

- Keep long gateway Responses conversations usable by compressing older model turns once the request reaches 100 turns. The original chat stays in Antigravity.
- Keep the latest 20 turns native, and keep the latest user request native even when a long tool run has pushed it outside that window. Build a bounded digest that prefers user requests and assistant text, dropping older tool detail first. Private reasoning is excluded.
- Apply the same logic to the detached Responses adapter, including native compaction requests. Distinguish the gateway's turn limit from its token limit in local diagnostics.
- Route Google account and model-catalog metadata through the system proxy, with a direct fallback, so a working desktop proxy also covers sign-in.
- Support preparing updates from the 0.1.3 runtime and retain the prepared update after restoring the original archive.

## 0.1.3 — 2026-12-13

- Pass each custom model's configured context limit to Antigravity's native checkpoint/compaction planner, not only the picker catalog.
- Allow updates from the legacy integration using its checksum-verified original backup; prepare first, then restore and install while Antigravity is closed.
- Keep active provider streams alive beyond the overall request timeout; the configured timeout now limits upstream inactivity during streaming.
- Add coverage for small and million-token context limits, legacy archive upgrades, long streaming, and stalled-stream timeouts.
- Clarify that the native context meter displays the prompt budget after reserving the model's maximum output allowance.

## 0.1.2 — 2026-12-12

- Enable Antigravity's native context meter live from the Integration page, with percentage, used tokens, capacity, and the native breakdown.
- Add an OpenCode identity checkbox to every provider profile, for both API modes and custom endpoints.
- Add the `max` reasoning effort option and pass it unchanged to the provider.
- These manager features work with the existing native integration; no Antigravity or adapter restart is required.

## 0.1.1 — 2026-12-12

- Reject stale profile saves that would overwrite repaired URLs, API modes, or model IDs.
- Refresh saved profiles when the manager regains focus.
- Add the optional streaming Responses adapter for coding API gateways, including Windows sign-in startup and removal.
- Keep compatibility with the existing Antigravity App 2.39.0 native integration; no archive reinstallation is needed for this manager update.

## 0.1.0 — 2026-12-11

- Initial Windows desktop manager for OpenAI and custom OpenAI-compatible APIs.
- Multiple encrypted provider profiles and native Antigravity model catalog entries.
- Chat Completions and Responses translation with streaming and native tool calls.
- Google subscription routing alongside custom API models.
- Preparation, original backups, checksum verification, and restoration.
- Version-scoped integration for Antigravity App 2.39.0.
- Local protocol, archive, and desktop smoke tests.
