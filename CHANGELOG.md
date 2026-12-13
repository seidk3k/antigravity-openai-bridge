# Changelog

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
