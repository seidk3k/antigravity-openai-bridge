# Provenance and interoperability notices

## Upstream and unofficial fork

Antigravity OpenAI Bridge was created by
[xroneyaa](https://github.com/xroneyaa/antigravity-openai-bridge).
The original code is distributed under the [MIT license](LICENSE),
**Copyright (c) 2026 xroneyaa**. This fork retains that license and copyright.

The [seidk3k fork](https://github.com/seidk3k/antigravity-openai-bridge) adds local
0.2.0 changes including the RU/EN desktop interface, presets, profile transfer,
built-in per-profile relay, diagnostics, and compatibility work. It is an
**unofficial, experimental community fork**, not an upstream release or a
Google product. Attribution to upstream does not imply endorsement of these
changes by xroneyaa.

## Independent interoperability references

The upstream bridge, desktop manager, and archive-editing implementation studied
the public Cloud Code response envelope, model catalog fields, and placeholder
model naming for interoperability using:

- [Antigravity Custom Model Enabler](https://github.com/Kabroda-Trading/antigravity-add-model)
  by Abdulvahap OGUT and contributors (Apache-2.0).
- [Google Antigravity documentation](https://antigravity.google/docs/models/).
- Locally installed Antigravity App 2.39.0 and 2.41.1 JavaScript files and
  command-line help.

No source files from Antigravity Custom Model Enabler are bundled. The source
repository/archive does not redistribute Google Antigravity binaries, Google
account credentials, or provider API keys. Integration is prepared locally from
the user's installed application and uses verified original backups for recovery.

## Names and access boundaries

Google, Antigravity, OpenAI, DeepSeek and other product names are trademarks of
their respective owners. Names are used to describe interoperability, not
sponsorship, certification, or affiliation.

The bridge does not grant access to a provider, change subscription entitlements
or regional eligibility, or bypass OAuth, identity, permission, quota or TLS
checks. Version 0.2.0 does not send the legacy OpenCode impersonation header.
Previously compatible client-restricted gateways may therefore reject it; only
provider-authorized clients and API routes are supported.
