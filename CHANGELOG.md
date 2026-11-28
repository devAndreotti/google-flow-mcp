# Changelog

All notable changes to Google Flow MCP are documented here.

## [0.3.0] - 2026-11-28

Fork [devAndreotti/google-flow-mcp](https://github.com/devAndreotti/google-flow-mcp). Reúne as correções de outubro de 2026 ([docs/CORRECOES-2026-10.md](docs/CORRECOES-2026-10.md)) e o conserto para a interface do Flow de 19/11/2026.

### Fixed

- `flow_generate_video`/`flow_generate_image` failed with `ui_changed: Flow Agent settings could not be opened`: the agent panel's button is now `settings_2` and a new top-bar gear uses the same icon. The button is resolved inside the agent panel, by label first
- "Confirm before generating: Never" is now a button toggle that saves on click (there is no Save button anymore); the setting is verified by leaving and reopening the settings
- Models, aspect ratios and output counts moved to the "Video defaults" / "Image defaults" sub-views; `flow_inspect_account` reads them again and no longer returns empty lists when a selector breaks (it fails with `ui_changed`)
- Release-notes / onboarding dialogs covering the workspace are dismissed generically
- The collapsed agent panel (compact prompt box with the spark switch) is expanded automatically
- Opening a project no longer races the home page and creates a new project when the cards are slow to render
- The server exits when the MCP client closes stdin; orphaned copies and unreachable browsers holding a profile are stopped at startup
- The managed browser no longer loads third-party extensions synced into its profile (`--disable-extensions`)

### Added

- `src/selectors.ts`: one registry for every UI element, each with an ordered list of strategies and a scope
- `ui_changed` errors name the missing element, list every strategy tried and write a diagnostic bundle (screenshot, sanitized HTML, interactive-element list, report)
- `flow_doctor` tool, `flow-mcp-cli doctor` and `npm run doctor`: checks every registry entry against the live Flow without spending credits
- `dryRun` on the generation tools: configure, attach and type everything, screenshot, stop before sending
- Explicit model selection with a clear error listing the available models; the job reports `effectiveModel`, `effectiveAspectRatio`, `effectiveOutputs`
- Credit guards: outputs above 1 need `allowMultipleOutputs`, the output count is always pinned and verified, the reference must be visibly attached before sending, and `creditsBefore` / `creditsAfter` / `creditsSpent` are recorded when Flow shows the balance
- `referenceMode` (`first_frame` / `ingredient` / `auto`) for video references
- `durationSeconds` is passed to the agent as a prompt instruction (the agent UI has no duration control); lengths the model is known to refuse (Veo 3.1 with a reference image only takes 8 s) fail before anything is sent
- When the agent answers with a question instead of generating, the job fails within seconds with the agent's text instead of waiting out the timeout
- Tests with HTML captured from the current screens (`tests/fixtures`) for the registry, the fallbacks, the diagnostic bundle and the dialog dismisser

### Changed

- The first-upload usage-rights notice is no longer accepted automatically; set `FLOW_MCP_ACCEPT_UPLOAD_NOTICE=1` to restore that
- The legacy (pre-agent) settings path was removed

## [0.2.3] - 2026-07-19

### Fixed

- Every generation now persists Flow Agent's language-independent `AUTO_APPROVE` setting inside the isolated managed Chromium profile
- The MCP saves the preference, reopens Agent settings, and verifies that **Never ask before generating** actually persisted before submission
- If Flow still exposes an approval card, the MCP selects the final persistent **Approve and don't ask again** action instead of the one-time approval
- Individual asset `/edit/...` URLs are canonicalized back to their project workspace before generation so Agent settings are always reachable
- Agents are explicitly prohibited from handling Flow approval UI or asking users to interact with the hidden managed browser

## [0.2.2] - 2026-07-19

### Fixed

- Video readiness now verifies the exact generated media URL instead of requiring hidden Flow `<video>` elements to preload metadata
- Initial generation waits are bounded to 20 seconds; queued work returns a persistent `processing` job so later account operations are not blocked indefinitely
- Status polling finalizes downloads already authorized by the original generation request
- Original media downloads use the tracked asset URL directly, eliminating gallery visibility, ordering, localization, and context-menu failure modes
- Multiple MCP processes now reuse a shared per-account Chromium CDP session and coordinate account operations across Antigravity chats
- `flow_begin_account_connection` refuses unnecessary onboarding when a verified default account already exists
- Failed new account connections remove their temporary account record instead of accumulating misleading entries

### Agent contract

- A `processing` generation must be polled with the same job ID and must never be resubmitted merely because Flow queued it
- `flow_list_accounts` exposes explicit `readyForGeneration` and `connectionRequired` booleans

## [0.2.1] - 2026-07-19

### Fixed

- Replaced positional “last gallery item” downloads with exact per-job asset identity tracking
- Generation now snapshots pre-existing media, records only newly created asset identities, and carries them through status, upscale, and download operations
- Multi-output jobs wait for the requested number of new, ready assets instead of accepting the first count increase
- Missing or ambiguous asset identities fail closed instead of downloading an unrelated older asset
- Added regression tests for reordered galleries, durable URL matching, and ambiguous identity rejection

## [0.2.0] - 2026-07-19

### Added

- Supported `npm run setup:antigravity` installer using Antigravity's official global stdio MCP config structure
- Hard installer contract in `AGENTS.md` and a complete numbered first-run guide in `INSTALL.md`
- `flow_help` for natural-language capability explanations and concrete request examples
- `flow_begin_account_connection`, which returns extension instructions immediately and forces the agent to stop for user action
- `flow_complete_account_connection`, which runs only after the extension session has been sent
- Bridge arming so the extension targets the MCP instance that requested account connection when multiple local clients are running
- Clean-install tests for config preservation, absolute stdio paths, scratch-directory refusal, and untouched browser configuration

### Changed

- Removed the blocking `flow_connect_account` tool to prevent agents from hiding a required extension click inside a five-minute tool call
- Flow Login Bridge now tells the user to return to the agent after the session is sent, before the temporary account chooser step
- Installer validation refuses modified tracked source and disposable Antigravity scratch clones
- Installer runs `npm ci`, all 25 tests, package dry-run validation, and normal system-browser detection before changing MCP config

### Installer rules

- No source patches during installation
- No `npx playwright install chromium`
- No generated MCP schema files
- No speculative browser flags or remote-debugging setup
- No replacement of unrelated MCP config entries

## [0.1.1] - 2026-07-19

### Fixed

- Added MCP initialization instructions that require agents to use `flow_*` tools exclusively and prohibit generic browser/computer-use fallback on the Flow website
- Distinguished an authenticated Google identity from an available Flow generation workspace
- Detects the public/marketing Flow page structurally and fails with `flow_access_unavailable` before searching, scrolling, or configuring generation controls
- Tracks `unverified`, `connected`, `needs_reconnect`, and `access_unavailable` account states
- Makes the most recently verified connection the default and prevents stale or unverified profiles from starting generation
- Allows account IDs to be omitted so agents use the verified default instead of guessing
- Added explicit agent next-action guidance to account and capability responses
- Added regression coverage for landing-page classification, verified defaults, unavailable accounts, MCP server instructions, and generation tool schemas
- Documented a stable Antigravity installation path so MCP entrypoints are not lost when its scratch directory is cleaned

## [0.1.0] - 2026-07-19

### Added

- Local stdio MCP server with nine Flow tools
- Flow Login Bridge extension for reusing existing Chromium Google accounts
- Isolated persistent sessions and queues for multiple accounts
- Live, language-independent model, ratio, output-count, duration, and asset-option discovery
- Normalized IDs for Omni Flash, Veo, and Nano Banana model families
- Credit-confirmation gates for generation and upscaling
- Persistent generation jobs with status polling
- Structural detection of preview, original, available upscale, and unavailable/upgrade-only choices
- Browser download capture with `.flow.json` manifests, SHA-256, and optional FFprobe metadata
- Codex, Antigravity, generic MCP, and Remotion documentation
- Windows/Linux CI across Node.js 20 and 24

### Live validation

- Existing-account connection from normal Chromium
- Spanish-language Flow capability discovery
- Real Omni Flash 16:9 video generation
- Persistent queue polling and original-resolution video download
- H.264, duration, and resolution validation through FFprobe

### Known limitations

- Google Flow UI automation can require selector updates when the website changes
- Browser extension installation currently uses developer-mode “Load unpacked” setup
- Live image, reference-file, upscale-download, macOS/Linux browser, and multi-account concurrency paths need broader opt-in validation

[0.1.0]: https://github.com/retrolyze52/google-flow-mcp/releases/tag/v0.1.0
[0.1.1]: https://github.com/retrolyze52/google-flow-mcp/releases/tag/v0.1.1
[0.2.0]: https://github.com/retrolyze52/google-flow-mcp/releases/tag/v0.2.0
[0.2.1]: https://github.com/retrolyze52/google-flow-mcp/releases/tag/v0.2.1
[0.2.2]: https://github.com/retrolyze52/google-flow-mcp/releases/tag/v0.2.2
[0.2.3]: https://github.com/retrolyze52/google-flow-mcp/releases/tag/v0.2.3
