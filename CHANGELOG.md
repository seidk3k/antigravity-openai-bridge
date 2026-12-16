# Changelog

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
- Categorize Xingchi's `openai_low_cache_paused` response as `cache`, report `cache_pauses` and blocked requests locally, and stop contacting the provider for that credential for 15 minutes. A changed API key bypasses the local pause immediately.
- Upgrade directly from the 0.1.4 runtime.

## 0.1.4 — 2026-12-13

- Keep long Xingchi Responses conversations usable by compressing older model turns once the request reaches 100 turns. The original chat stays in Antigravity.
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
