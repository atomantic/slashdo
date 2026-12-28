## Native build lane (macOS)

All local Xcode build/test validation in a claim or audit worker, including review corrections, goes through the same installed wrapper. Do not run several raw `xcodebuild` processes from independent worktrees or choose a second simulator because one command is waiting. Coding/analysis work can continue independently while the native lane queues.

Use the repository's declared schemes, configurations, test selection, signing settings, and local validation/release gates. Only the invocation is bounded; test selection and success criteria are unchanged. For a direct command, replace `xcodebuild` with the following installed helper (the actual path is written for this harness):

```bash
bash ~/.claude/lib/native-xcode.sh -project App.xcodeproj -scheme App_iOS \
  -destination 'platform=iOS Simulator,id=<selected-UDID>' \
  -derivedDataPath "$PWD/.build/TestDerivedData" test CODE_SIGNING_ALLOWED=NO
```

For a native Mac test pass `-destination 'platform=macOS'`; a compile-only iOS build can use `generic/platform=iOS Simulator`. Keep DerivedData in the current worktree (or a separate, stable worktree-specific location); reuse it for follow-up builds and `build-for-testing` / `test-without-building` of the same exact source/configuration, not between concurrent worktrees. Follow the target repository's documented pre-push test gate; don't substitute a compile-only or narrow test for required tests.

The wrapper uses a per-user BSD advisory file lock (`$HOME/.slashdo-native-build.lock`) with a persistent inode, not a lock-directory/PID guess. All callers must cooperate: the lane serializes its own commands, not arbitrary Xcode launches by a person or external process. Waiting emits periodic progress and is not a test failure. Never remove the lock file or start a second build to clear the queue. Local builds default to four compiler jobs, cap larger explicit `-jobs`, preserve smaller values, and disable parallel testing for test actions so the test runner does not create parallel simulator clones. There is no change to hosted CI or to the tests required for release.

Choose one available simulator by exact UDID from `xcrun simctl list devices available -j`. Prefer an eligible already-booted device rather than starting another unnecessarily. The wrapper verifies the device inside the lane. It preserves devices already booted or booting; only a device it successfully boots itself is shut down on success, failure or a handled cancellation. A racing manual boot is not treated as ownership. It never erases or deletes a device or shuts down all simulators. A force-killed wrapper may leave a device booted; do not perform blanket cleanup. Signed physical-device acceptance and special multi-device UI/CloudKit validation still follow their dedicated, explicitly authorized workflows; they are not replaced by this simulator gate.

When the project provides a script instead of a direct Xcode invocation, preserve its complete test/release gate. Prefer its documented native lane support if present. A script that launches `xcodebuild` directly does not automatically inherit the lane or its simulator ownership contract: for shared/scheduled Swift work, migrate the script through the project's normal reviewed change to use the helper for its Xcode invocations (and remove any independent simulator preboot); report when a protocol is not yet integrated rather than claiming serialization. Do not bypass its tests or start release/upload steps as a test shortcut. A developer without slashdo must still be able to run the project's own tools; don't make the script's normal standalone workflow depend on an unavailable global package.
