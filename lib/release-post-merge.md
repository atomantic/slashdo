## Post-Merge

Do not infer completion from the merge command's exit status, a local commit, or a pushed tag. Read each fact back from the remote, in order, and when one cannot be verified — empty, malformed, failed, queued or timed out — report INCOMPLETE naming that checkpoint, leave the prepared state as it is, and stop.

**Checkpoint 3 — merged release {CR_NOUN}.** Read back the {CR_NOUN} and require a merged state, a non-empty merge timestamp and a non-empty merge commit: `gh pr view {PR_NUMBER} --json state,mergedAt,mergeCommit,url`; on GitLab capture `glab api "projects/:id/merge_requests/{PR_NUMBER}"` and read `state` (`merged`), `merged_at`, `merge_commit_sha` and `web_url`. Record the merge commit as `{MERGE_COMMIT}`.

**Checkpoints 4 and 5 — target branch and version tag.** The {CR_NOUN} state alone would miss a queued or incomplete target update, so verify the target ref itself, then the tag. Run this as one shell invocation, allowing it at least six minutes:

```bash
incomplete() {
  echo "INCOMPLETE — $WHAT is unverified; $WHY Preserve the prepared release state and retry."
  exit 1
}
# The commit the remote tag points at: the peeled entry of an annotated tag, else the lightweight ref.
remote_tag_commit() {
  TAG_REFS="$(git ls-remote origin "refs/tags/{tag}" "refs/tags/{tag}^{}")" || return 1
  printf '%s\n' "$TAG_REFS" | sort -k2 | tail -n1 | cut -f1 | grep -E '^[0-9a-f]{40}$'
}
on_release_lineage() {
  git merge-base --is-ancestor "{PREPARED_RELEASE_SHA}" "$TAG_COMMIT" && git merge-base --is-ancestor "$TAG_COMMIT" "$TARGET_SHA"
}

# Checkpoint 4. FETCH_HEAD pins the exact target ref fetched; do not resolve a second moving tip with ls-remote.
refresh_target() {
  git fetch origin "refs/heads/{target}" || WHAT="Target branch tree" WHY="fetching {target} failed." incomplete
  TARGET_SHA="$(git rev-parse --verify --quiet 'FETCH_HEAD^{commit}')"
  { [ -n "$TARGET_SHA" ] && git merge-base --is-ancestor "{MERGE_COMMIT}" "$TARGET_SHA"; } \
    || WHAT="Target branch tree" WHY="expected {target} to contain {MERGE_COMMIT}, got ${TARGET_SHA:-nothing}." incomplete
}
refresh_target

# Checkpoint 5. The tag must sit on the merged-release lineage: at or after the preparation commit, and
# reachable from the target (a workflow may add housekeeping commits after the merge). An existing tag
# anywhere else is reported, never moved.
TAG_COMMIT="$(remote_tag_commit)"
if [ -z "$TAG_COMMIT" ]; then
  case "{tag_owner}" in
  automation)
    # The project's pipeline creates the tag. Creating it here can make that pipeline skip publication.
    for ATTEMPT in $(seq 1 30); do
      TAG_COMMIT="$(remote_tag_commit)" && break
      [ "$ATTEMPT" -lt 30 ] && sleep 10
    done
    [ -n "$TAG_COMMIT" ] || WHAT="Version tag {tag}" WHY="the project's automation creates it and it did not appear within five minutes; it was not created here." incomplete
    ;;
  command)
    if TAG_COMMIT="$(git rev-parse --verify --quiet 'refs/tags/{tag}^{commit}')"; then
      on_release_lineage || WHAT="Version tag {tag}" WHY="a local tag of that name is not on the merged release lineage and was not overwritten." incomplete
    else
      git tag "{tag}" "{MERGE_COMMIT}" || WHAT="Version tag {tag}" WHY="local tag creation failed." incomplete
    fi
    # A rejected push may have lost a race with another publisher, so the read-back decides, not the exit status.
    git push origin "refs/tags/{tag}" || true
    TAG_COMMIT="$(remote_tag_commit)"
    ;;
  *) WHAT="Version tag {tag}" WHY="the tag owner was not resolved." incomplete ;;
  esac
fi
if [ "{tag_owner}" = automation ]; then refresh_target; fi
{ [ -n "$TAG_COMMIT" ] && on_release_lineage; } \
  || WHAT="Version tag {tag}" WHY="expected a tag on the merged release lineage, got ${TAG_COMMIT:-nothing}; an existing tag is never overwritten." incomplete
printf 'RELEASE_TAG_HANDOFF\tTARGET_SHA=%s\tTAG_COMMIT=%s\n' "$TARGET_SHA" "$TAG_COMMIT"
```

**Checkpoint 6 — release object.** Only when `{publishes_release}=true`; otherwise say it was skipped because the project publishes none. The pipeline may need time after the tag, so poll every 10 seconds for up to five minutes for a published release whose tag is `{tag}`: `gh release view "{tag}" --json tagName,isDraft,isPrerelease,publishedAt` must show the tag, `isDraft` and `isPrerelease` false, and a publish time. On GitLab, `glab release view "{tag}" -F json` must show `tag_name`, a `released_at` time and `upcoming_release` not true (GitLab has no draft state). If the project documents its releases as prereleases, accept that flag. No published release after the wait is INCOMPLETE.

**Report.** Once every applicable checkpoint has passed, report the release as complete with the source SHA, the {CR_NOUN} URL and merge commit, the target SHA, the tag and its commit, and the release URL when one was published. Then switch back: `git checkout {source} && git pull --rebase --autostash`.
