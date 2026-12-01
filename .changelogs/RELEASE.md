# Release v4.6.1

Released: 2026-12-01

## Fixed

- **The agy reviewer no longer warns about personal Google sign-ins.** Google updated the Antigravity terms (clause 6): calling the unmodified `agy` harness headless from another harness is now allowed. The pre-flight sign-in check and its warning are gone. In their place, a short note lists what the terms still forbid: using agy's OAuth tokens or entitlements in other software, modifying the runtime or using it as a raw model proxy, and pooling one entitlement across users. The loop still launches only the installed, unmodified `agy` binary with its own sign-in, and never reads or forwards its stored credentials. The README's reviewer table drops the matching sign-in advice.

## Full Changelog

**Full Diff**: https://github.com/atomantic/slashdo/compare/v4.6.0...v4.6.1
