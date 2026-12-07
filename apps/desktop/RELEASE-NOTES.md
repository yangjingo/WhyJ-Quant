# WhyJ Quant Desktop 1.5.1

This Windows x64 update makes the research Workbench easier to navigate and adds bilingual interface settings and TSP daily indicators.

## Highlights

- **Use the Workbench in English or Simplified Chinese.** English is the default. Switching languages keeps the active session and draft. Observation gaps, session errors, and report controls use the chosen language. [Language settings](https://github.com/yangjingo/WhyJ-Quant/pull/1021) · [Localization fixes](https://github.com/yangjingo/WhyJ-Quant/pull/1057)
- **Find and manage research sessions.** Search by session name or instrument, and archive, restore, or delete sessions from the sidebar. [Session search](https://github.com/yangjingo/WhyJ-Quant/pull/1039) · [Session actions](https://github.com/yangjingo/WhyJ-Quant/pull/1040)
- **Inspect TSP daily indicators while research streams.** Session displays the indicator groups as they arrive. Canvas shows definitions and units for individual indicators. [TSP daily indicators](https://github.com/yangjingo/WhyJ-Quant/pull/1052)

## What's Changed

- Session and Canvas share market cards. Expanding a chart or table keeps the selected date range. [Market cards](https://github.com/yangjingo/WhyJ-Quant/pull/1035)
- The header, Composer, and Canvas use simpler controls and consistent icons. Gold highlights key controls and metric labels, while answers and calculated values retain neutral text colors. [Header](https://github.com/yangjingo/WhyJ-Quant/pull/1019) · [Composer](https://github.com/yangjingo/WhyJ-Quant/pull/1027) · [Canvas](https://github.com/yangjingo/WhyJ-Quant/pull/1038) · [Accent colors](https://github.com/yangjingo/WhyJ-Quant/pull/1053)

## Installation and Upgrade

Choose `WhyJ-Quant-Setup-1.5.1-win-x64.exe` or `WhyJ-Quant-Online-1.5.1-win-x64.exe` from the Release assets and compare its SHA-256 with `SHA256SUMS.txt`. The online entry downloads and verifies the complete installer. The complete installer is available for offline installation.

The installer uses the existing per-user application identity and keeps the selected installation directory on reinstall. Settings, sessions, and reports are stored separately from the application files. [Windows installer checks](https://github.com/yangjingo/WhyJ-Quant/blob/main/apps/desktop/scripts/test-install.ps1)

## Known Limitations

- The installers are unsigned. Windows can display an unknown-publisher warning, and application-control policies can block installation or startup.
- Live model and market-data calls depend on network access and the selected provider's credentials.
- Installer automation covers a clean install and same-version reinstall. Cross-version and interactive acceptance depend on checks against the exact Windows candidate.

## Verification

Publication requires a successful main-branch CI run and installed-app acceptance of the exact Windows candidate. The publication workflow appends the candidate's Actions run to these notes. [Release and verification procedure](https://github.com/yangjingo/WhyJ-Quant/blob/main/docs/ci-release.md#desktop-release-and-website-handoff)

## Full Changelog

[v1.5.0...v1.5.1](https://github.com/yangjingo/WhyJ-Quant/compare/v1.5.0...v1.5.1)
