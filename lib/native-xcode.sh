#!/usr/bin/env bash
# One per-user native Xcode lane across repositories/worktrees/harnesses on macOS.
# This owns only its direct command and an explicitly booted test simulator.
set -euo pipefail

fail() { printf 'slashdo native-xcode: %s\n' "$*" >&2; exit 64; }
[[ $(uname -s) == Darwin ]] || fail 'Xcode validation requires macOS.'
[[ $# -gt 0 ]] || fail 'Pass xcodebuild arguments (not a shell command).'
command -v lockf >/dev/null || fail 'macOS lockf is required; do not run outside the lane.'
command -v xcodebuild >/dev/null || fail 'xcodebuild is not available.'

# Fixed per-user path deliberately shared across all worktrees and skill installs.
# The inode must never be unlinked or replaced: BSD flock lives on the open file
# description, not the pathname. A killed holder releases only when its final
# descriptor closes (including any foreground child which inherited fd 9).
umask 077
lock="$HOME/.slashdo-native-build.lock"
if [[ -L "$lock" || ( -e "$lock" && ( ! -f "$lock" || ! -O "$lock" ) ) ]]; then
    fail 'Native lane lock is not a regular file owned by this user.'
fi
exec 9>>"$lock"
while true; do
    if lockf -s -t 30 9; then break; else rc=$?; fi
    [[ $rc -eq 75 ]] || fail "Could not acquire native lane (lockf status $rc)."
    printf 'slashdo native-xcode: waiting for the shared native build lane…\n' >&2
done

owned_sim=''
child_pid=''
cleanup() {
    # A prior Booted/Booting device is never owned. Never erase, delete, or
    # enumerate shutdown targets. Keep the lane until cleanup has completed.
    if [[ -n "$owned_sim" ]]; then
        if ! xcrun simctl shutdown "$owned_sim" >&2; then
            printf 'slashdo native-xcode: owned simulator shutdown failed (%s).\n' "$owned_sim" >&2
        fi
    fi
}
cancel() {
    local code=$1
    trap '' INT TERM HUP
    if [[ -n "$child_pid" ]]; then
        # Only the direct child of this invocation, never other Xcode jobs.
        kill -TERM "$child_pid" 2>/dev/null || true
        wait "$child_pid" 2>/dev/null || true
        child_pid=''
    fi
    exit "$code"
}
trap cleanup EXIT
trap 'cancel 130' INT
trap 'cancel 143' TERM
trap 'cancel 129' HUP
run_child() {
    "$@" &
    child_pid=$!
    local rc=0
    wait "$child_pid" || rc=$?
    child_pid=''
    return "$rc"
}

# Accept the ordinary xcodebuild argv directly. Bound only build/test actions;
# discovery and export options still pass through unchanged. Preserve stricter
# explicit job counts, but cap an accidentally raised count across a swarm.
args=("$@")
max_jobs=4
build=0
test_run=0
non_build=0
jobs_index=-1
parallel_index=-1
destinations=()
i=0
while [[ $i -lt ${#args[@]} ]]; do
    case "${args[$i]}" in
        build|build-for-testing|archive|analyze) build=1 ;;
        test|test-without-building) build=1; test_run=1 ;;
        -list|-showBuildSettings|-showdestinations|-showTestPlans|-version|-showsdks|-help|-exportArchive|-resolvePackageDependencies|-create-xcframework|-exportNotarizedApp|-exportLocalizations|-importLocalizations|-showBuildSettingsForIndex|clean) non_build=1 ;;
        -jobs|-parallel-testing-enabled|-destination)
            opt=${args[$i]}
            i=$((i+1))
            [[ $i -lt ${#args[@]} ]] || fail "Missing argument for $opt."
            case "$opt" in
                -jobs)
                    [[ $jobs_index -eq -1 && ${args[$i]} =~ ^[1-9][0-9]*$ && ${#args[$i]} -le 5 ]] || fail 'Invalid or repeated -jobs.'
                    jobs_index=$i ;;
                -parallel-testing-enabled)
                    [[ $parallel_index -eq -1 && ${args[$i]} =~ ^(YES|NO)$ ]] || fail 'Invalid or repeated -parallel-testing-enabled.'
                    parallel_index=$i ;;
                -destination) destinations+=("${args[$i]}") ;;
            esac ;;
        # xcodebuild actions are standalone positional tokens. In particular a
        # scheme, configuration or path may itself be named test/clean/build.
        # Consume documented value options before considering the next token.
        -project|-workspace|-scheme|-target|-configuration|-sdk|-arch|-toolchain|\
        -destination-timeout|-derivedDataPath|-resultBundlePath|-resultBundleVersion|-resultStreamPath|\
        -archivePath|-exportPath|-exportOptionsPlist|-xcconfig|-testPlan|-only-testing|-skip-testing|\
        -testLanguage|-testRegion|-test-iterations|-test-repetition-relaunch-enabled|-test-timeouts-enabled|\
        -default-test-execution-time-allowance|-maximum-test-execution-time-allowance|\
        -parallel-testing-worker-count|-maximum-parallel-testing-workers|\
        -maximum-concurrent-test-device-destinations|-maximum-concurrent-test-simulator-destinations|\
        -enableCodeCoverage|-enableAddressSanitizer|-enableThreadSanitizer|-enableUndefinedBehaviorSanitizer|\
        -clonedSourcePackagesDirPath|-packageCachePath|-localizationPath|-exportLanguage|\
        -authenticationKeyPath|-authenticationKeyID|-authenticationKeyIssuerID|-scmProvider|\
        -packageAuthorizationProvider|-collect-test-diagnostics|-testProductsPath|-xctestrun)
            opt=${args[$i]}
            i=$((i+1))
            [[ $i -lt ${#args[@]} && ${args[$i]} != -* ]] || fail "Missing argument for $opt." ;;
        -quiet|-verbose|-json|-alltargets|-allowProvisioningUpdates|-allowProvisioningDeviceRegistration|\
        -skipUnavailableActions|-skipMacroValidation|-skipPackagePluginValidation|\
        -disableAutomaticPackageResolution|-onlyUsePackageVersionsFromResolvedFile|\
        -skipPackageUpdates|-disablePackageRepositoryCache|-retry-tests-on-failure|-run-tests-until-failure|\
        -disable-concurrent-testing|-dry-run)
            : ;;
        -only-testing:*|-skip-testing:*|-only-test-configuration:*|-skip-test-configuration:*) : ;;
        -jobs=*|-parallel-testing-enabled=*|-destination=*) fail 'Use separate option and value arguments for -jobs, -parallel-testing-enabled and -destination.' ;;
        *=*) : ;; # Xcode build setting or user default, always one token.
        -*) fail "Unrecognized Xcode option ${args[$i]}; cannot safely classify action. Update the native lane parser before using it." ;;
    esac
    i=$((i+1))
done
# xcodebuild defaults to build unless another operation was requested.
# Discovery/export operations are serialized but do not receive compiler flags.
if [[ $build -eq 1 || $non_build -eq 0 ]]; then
    if [[ $jobs_index -eq -1 ]]; then args+=(-jobs "$max_jobs")
    elif [[ ${args[$jobs_index]} -gt $max_jobs ]]; then args[$jobs_index]=$max_jobs; fi
fi
if [[ $test_run -eq 1 ]]; then
    # Disabling parallel testing is what prevents simulator clones; the test
    # suite/target selection and coverage still belong to the repository.
    if [[ $parallel_index -eq -1 ]]; then args+=(-parallel-testing-enabled NO)
    else args[$parallel_index]=NO; fi

    [[ ${#destinations[@]} -eq 1 ]] || fail 'Tests need one explicit -destination (simulator UDID or platform=macOS).'
    destination=${destinations[0]}
    if [[ "$destination" != platform=macOS && "$destination" != platform=macOS,* ]]; then
        # Treat only the exact simulator UUID as an owned/testable device. Do
        # not infer physical device identity or fall back to a name/OS match.
        simulator_id=''
        IFS=',' read -r -a fields <<< "$destination"
        for field in "${fields[@]}"; do
            case "$field" in
                id=*)
                    [[ -z "$simulator_id" ]] || fail 'Multiple simulator IDs in -destination.'
                    simulator_id=${field#id=} ;;
            esac
        done
        [[ "$simulator_id" =~ ^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$ ]] || fail 'Use the simulator UDID from xcrun simctl list devices available -j (not its name).'
        command -v python3 >/dev/null || fail 'python3 is needed to read simulator status safely.'
        state=$(xcrun simctl list devices available -j | python3 -c '
import json, sys
wanted = sys.argv[1].lower()
found = [d for devices in json.load(sys.stdin)["devices"].values() for d in devices
         if d.get("isAvailable") and d.get("udid", "").lower() == wanted]
if len(found) != 1 or found[0].get("state") not in ("Shutdown", "Booted", "Booting"):
    sys.exit(1)
print(found[0]["state"])
' "$simulator_id") || fail 'Simulator is unavailable, not a local simulator, or shutting down. Select an available simulator and retry.'
        if [[ "$state" == Shutdown ]]; then
            # A successful explicit boot, not an initial snapshot alone, owns
            # this device. A competing manual boot that wins the race causes
            # failure here and leaves that device untouched.
            if ! run_child xcrun simctl boot "$simulator_id"; then
                fail 'Could not boot the selected simulator; no shutdown attempted. Retry when it is ready.'
            fi
            owned_sim=$simulator_id
        fi
        run_child xcrun simctl bootstatus "$simulator_id"
    fi
fi
run_child xcodebuild "${args[@]}"
