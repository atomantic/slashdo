#!/usr/bin/env bash
# Read-only proof for the plan-restricted branch-policy fallback. Never executes
# a repository's code or a workflow; never merges or changes protection.
set -euo pipefail

hold() { printf 'INCOMPLETE — %s\n' "$*" >&2; exit 1; }
[[ $# -eq 6 ]] || hold 'Expected host, repository, PR number, head SHA, base ref and base SHA'
host=$1
repo=$2
pr=$3
head=$4
base=$5
base_sha=$6
is_sha() { [[ "$1" =~ ^[0-9a-f]{40}$ ]]; }
is_repo() { [[ "$1" =~ ^[A-Za-z0-9][A-Za-z0-9-]*/[A-Za-z0-9_.-]+$ ]] && [[ "$1" != */. && "$1" != */.. ]]; }

# The explicit plan-tier error below is from GitHub.com. A different host's
# permission model is not inferred from a similarly worded response.
[[ "$host" = github.com ]] || hold 'Plan-tier fallback is only verified for GitHub.com'
if ! is_repo "$repo" || ! [[ "$pr" =~ ^[1-9][0-9]*$ ]] || ! is_sha "$head" || ! is_sha "$base_sha"; then hold 'Invalid pinned PR identity'; fi
git check-ref-format "refs/heads/$base" >/dev/null || hold 'Invalid base ref'
if ! command -v jq >/dev/null || ! command -v ruby >/dev/null; then hold 'Proof requires jq and Ruby with the standard Psych YAML parser'; fi
gh auth token --hostname "$host" >/dev/null 2>&1 || hold 'GitHub authentication unavailable'
escaped_base=$(jq -nr --arg base "$base" '$base | @uri')
api() { gh api --hostname "$host" "$@"; }
# A successful single-object endpoint must actually contain exactly one object.
single_object() { jq -cse 'if length == 1 and (.[0] | type == "object") then .[0] else error("expected one object") end'; }
api_object() { api "$@" | single_object; }

# Only the documented, exact plan-tier message and HTTP 403 qualify. A
# different 403 (including a credential/SSO refusal), malformed body or rate
# limit does not establish absence of policy.
plan_unavailable() {
  local response status body headers
  if response=$(api --include "$1" 2>/dev/null); then return 1; fi
  status=$(printf '%s\n' "$response" | awk 'NR==1 { sub(/\r$/, ""); print }')
  [[ "$status" =~ ^HTTP/[0-9.]+[[:space:]]403([[:space:]]|$) ]] || return 1
  # Do not confuse plan limits with a retry instruction or SSO authorization.
  headers=$(printf '%s\n' "$response" | awk 'NR>1 { sub(/\r$/, ""); if ($0=="") exit; print tolower($0) }')
  if grep -Eq '^(retry-after:|x-ratelimit-remaining:[[:space:]]*0[[:space:]]*$|x-github-sso:[[:space:]]*required)' <<< "$headers"; then return 1; fi
  body=$(printf '%s\n' "$response" | awk 'NR>1 { sub(/\r$/, ""); if (body) print; else if ($0=="") body=1 }')
  printf '%s\n' "$body" | single_object | jq -e '.message == "Upgrade to GitHub Pro or make this repository public to enable this feature."
    and (.status == null or (.status | tostring) == "403")' >/dev/null
}

check_policy() {
  local branch
  branch=$(api_object "repos/$repo/branches/$escaped_base") || hold 'Base branch metadata unreadable'
  printf '%s\n' "$branch" | jq -e --arg base "$base" --arg sha "$base_sha" '
    type == "object" and .name == $base and .commit.sha == $sha and .protected == false
    and (.protection == null or (.protection | type) == "object")
    and (.protection.enabled == null or .protection.enabled == false)
    and (.protection.required_status_checks == null or (.protection.required_status_checks | type) == "object")
    and (.protection.required_status_checks.contexts == null or .protection.required_status_checks.contexts == [])
    and (.protection.required_status_checks.checks == null or .protection.required_status_checks.checks == [])
    and (.protection.required_status_checks.enforcement_level == null or .protection.required_status_checks.enforcement_level == "off")' >/dev/null ||
    hold 'Base branch is protected, advanced, or did not explicitly establish protected:false'
  plan_unavailable "repos/$repo/branches/$escaped_base/protection/required_status_checks" ||
    hold 'Classic status-check policy did not return the exact plan-tier restriction'
  plan_unavailable "repos/$repo/rules/branches/$escaped_base" ||
    hold 'Branch rules did not return the exact plan-tier restriction'
}

# Verify the REST identity and the PR's unfiltered check rollup. It must be
# explicitly empty; a null, an existing check of any state, dirty merge state
# or draft is not this fallback. Use the exact fork repository for head data.
check_pr() {
  local pr_record rollup head_repo
  pr_record=$(api_object "repos/$repo/pulls/$pr") || hold 'PR identity unreadable'
  printf '%s\n' "$pr_record" | jq -e --arg repo "$repo" --arg head "$head" --arg base "$base" --arg sha "$base_sha" --argjson pr "$pr" '
    type == "object" and .number == $pr and .state == "open" and .draft == false
    and .head.sha == $head and .base.sha == $sha and .base.ref == $base
    and (.base.repo.full_name | ascii_downcase) == ($repo | ascii_downcase)
    and .mergeable == true and .mergeable_state == "clean"' >/dev/null || hold 'PR is not clean or its pinned head/base identity changed'
  head_repo=$(printf '%s\n' "$pr_record" | jq -er '.head.repo.full_name') || hold 'PR head repository unreadable'
  is_repo "$head_repo" || hold 'Invalid PR head repository identity'
  rollup=$(gh pr view "$pr" --repo "$host/$repo" --json number,state,isDraft,headRefOid,baseRefName,baseRefOid,mergeable,mergeStateStatus,statusCheckRollup | single_object) ||
    hold 'Unfiltered PR check rollup unreadable'
  printf '%s\n' "$rollup" | jq -e --arg head "$head" --arg base "$base" --arg sha "$base_sha" --argjson pr "$pr" '
    .number == $pr and .state == "OPEN" and .isDraft == false and .headRefOid == $head and .baseRefOid == $sha and .baseRefName == $base
    and .mergeable == "MERGEABLE" and .mergeStateStatus == "CLEAN" and .statusCheckRollup == []' >/dev/null ||
    hold 'PR or existing hosted checks do not qualify for the empty-CI fallback'
  printf '%s\n' "$head_repo"
}

# Walk the immutable Git tree, not a floating branch or a local checkout.
# Complete nonrecursive listings avoid false negatives from a truncated
# recursive listing of a large repository.
read_tree() {
  local source_repo=$1 sha=$2 result
  is_sha "$sha" || hold 'Invalid Git tree SHA'
  result=$(api_object "repos/$source_repo/git/trees/$sha") || hold 'Git tree unreadable'
  printf '%s\n' "$result" | jq -e --arg sha "$sha" '
    .sha == $sha and .truncated == false and (.tree | type == "array")
    and all(.tree[]; (.path | type == "string" and length > 0)
      and (.sha | type == "string" and test("^[0-9a-f]{40}$"))
      and ((.type == "tree" and .mode == "040000") or (.type == "blob" and (.mode == "100644" or .mode == "100755" or .mode == "120000"))
        or (.type == "commit" and .mode == "160000")))
    and (([.tree[].path] | unique | length) == (.tree | length))' >/dev/null || hold 'Incomplete or malformed Git tree'
  printf '%s\n' "$result"
}

# Parse workflow YAML as syntax only. No YAML object deserialization, aliases,
# custom tags, duplicate trigger keys, or indirect/unknown event declarations
# are accepted as proof. A push workflow might validate the PR head, so even
# if its filters appear exclusive, hold it here. The narrow allowlist covers
# routine scheduled/manual maintenance and release-only automation.
non_pr_workflow() {
  local blob_sha=$1
  ruby -rjson -rbase64 -rdigest -rpsych -e '
    begin
      blob = JSON.parse(STDIN.read)
      raise "blob metadata" unless blob["sha"] == ARGV[0] && blob["encoding"] == "base64" && blob["size"].is_a?(Integer) && blob["content"].is_a?(String)
      source = Base64.strict_decode64(blob["content"].delete("\r\n"))
      raise "incomplete blob" unless source.bytesize == blob["size"] && Digest::SHA1.hexdigest("blob #{source.bytesize}\0" + source) == ARGV[0]
      source.force_encoding(Encoding::UTF_8)
      raise "encoding" unless source.valid_encoding?
      docs = Psych.parse_stream(source).children
      raise "one YAML document required" unless docs.length == 1
      root = docs.first.root
      scalar = ->(node) { raise "ambiguous YAML scalar" unless node.is_a?(Psych::Nodes::Scalar) && node.tag.nil? && node.anchor.nil?; node.value }
      mapping = ->(node) {
        raise "ambiguous YAML map" unless node.is_a?(Psych::Nodes::Mapping) && node.tag.nil? && node.anchor.nil?
        pairs = node.children.each_slice(2).map { |key, value| [scalar.call(key), value] }
        keys = pairs.map(&:first)
        raise "duplicate or merged YAML keys" unless keys.uniq == keys && !keys.include?("<<")
        pairs.to_h
      }
      top = mapping.call(root)
      raise "unsupported workflow shape" unless (top.keys - %w[name run-name on permissions env defaults concurrency jobs]).empty? && top.key?("jobs")
      trigger = top.fetch("on")
      events = case trigger
        when Psych::Nodes::Scalar then [scalar.call(trigger)]
        when Psych::Nodes::Sequence
          raise "ambiguous YAML sequence" unless trigger.tag.nil? && trigger.anchor.nil?
          trigger.children.map { |event| scalar.call(event) }
        when Psych::Nodes::Mapping then mapping.call(trigger).keys
        else raise "unknown workflow trigger"
      end
      raise "possible PR CI" unless !events.empty? && events.uniq == events && (events - %w[schedule workflow_dispatch release]).empty?
      # Reject aliases/tags/anchors anywhere in the workflow instead of guessing
      # at a YAML extension or an alternate interpretation of the source.
      walk = ->(node) {
        raise "ambiguous YAML construct" if node.is_a?(Psych::Nodes::Alias) || (node.respond_to?(:tag) && node.tag) || (node.respond_to?(:anchor) && node.anchor)
        (node.children || []).each { |child| walk.call(child) }
      }
      walk.call(root)
    rescue StandardError
      exit 1
    end
  ' "$blob_sha"
}

walk_revision() {
  local source_repo=$1 revision=$2 commit root github workflows directory entry sha blob path
  commit=$(api_object "repos/$source_repo/git/commits/$revision") || hold 'Pinned Git commit unreadable'
  root=$(printf '%s\n' "$commit" | jq -er --arg sha "$revision" 'select(.sha == $sha) | .tree.sha') || hold 'Pinned Git commit identity changed'
  root=$(read_tree "$source_repo" "$root") || hold 'Root Git tree unavailable'
  # Common external CI configuration is a reason to stop, not evidence of an
  # empty Actions inventory. The caller also checks project-specific CI docs.
  printf '%s\n' "$root" | jq -e '
    all(.tree[]; (.path | ascii_downcase) as $p | ([".circleci",".buildkite",".gitlab-ci.yml",".gitlab-ci.yaml",".travis.yml","azure-pipelines.yml","azure-pipelines.yaml","jenkinsfile",".drone.yml",".drone.yaml",".woodpecker.yml",".woodpecker.yaml","bitrise.yml","appveyor.yml",".appveyor.yml"] | index($p)) == null)' >/dev/null ||
    hold 'Repository has possible external CI configuration'
  github=$(printf '%s\n' "$root" | jq -c '.tree[] | select(.path == ".github")')
  [[ -n "$github" ]] || return 0
  sha=$(printf '%s\n' "$github" | jq -er 'select(.type == "tree" and .mode == "040000") | .sha') || hold 'Workflow directory is not a regular Git tree'
  directory=$(read_tree "$source_repo" "$sha") || hold 'Workflow directory unreadable'
  workflows=$(printf '%s\n' "$directory" | jq -c '.tree[] | select(.path == "workflows")')
  [[ -n "$workflows" ]] || return 0
  sha=$(printf '%s\n' "$workflows" | jq -er 'select(.type == "tree" and .mode == "040000") | .sha') || hold 'Workflow directory is not a regular Git tree'
  directory=$(read_tree "$source_repo" "$sha") || hold 'Workflow directory unreadable'
  # A filename not confidently classifiable as an ordinary YAML workflow is a
  # hold. This also rejects symlinks, submodules and nested directories.
  printf '%s\n' "$directory" | jq -e 'all(.tree[]; .type == "blob" and (.mode == "100644" or .mode == "100755")
    and (.path | test("^[A-Za-z0-9_.-]+\\.(yml|yaml)$"; "i")))' >/dev/null ||
    hold 'Unknown entry in workflow directory'
  while IFS= read -r entry; do
    [[ -n "$entry" ]] || continue
    sha=$(printf '%s\n' "$entry" | jq -er '.sha') || hold 'Workflow SHA unreadable'
    path=$(printf '%s\n' "$entry" | jq -er '.path') || hold 'Workflow path unreadable'
    is_sha "$sha" || hold 'Invalid workflow blob SHA'
    blob=$(api_object "repos/$source_repo/git/blobs/$sha") || hold 'Workflow source unreadable'
    printf '%s\n' "$blob" | non_pr_workflow "$sha" || hold 'Workflow may apply to this PR, or its source is unverified'
    printf '.github/workflows/%s\n' "$path"
  done < <(printf '%s\n' "$directory" | jq -c '.tree[]')
}

# Check both exact revisions and reconcile them with the full authenticated
# Actions inventory, including every page. An unlisted path cannot be assumed
# to be an inactive workflow just because the current checkout has none.
head_repo=$(check_pr) || exit 1
check_policy
base_paths=$(walk_revision "$repo" "$base_sha") || exit 1
head_paths=$(walk_revision "$head_repo" "$head") || exit 1
check_inventory() {
  local source_repo=$1 verified_paths=$2 inventory paths path
  inventory=$(api --paginate "repos/$source_repo/actions/workflows?per_page=100") || hold 'Actions workflow inventory unreadable'
  paths=$(printf '%s\n' "$inventory" | jq -ser '
    length > 0 and all(.[]; (.total_count | type == "number" and . >= 0) and (.workflows | type == "array"))
    and (map(.total_count) | unique | length) == 1
    and (map(.workflows) | flatten | length) == .[0].total_count
    and (map(.workflows) | flatten | map(.id) | unique | length) == .[0].total_count
    and all((map(.workflows) | flatten)[]; (.id | type == "number" and . > 0 and floor == .) and
      (.path | type == "string" and test("^\\.github/workflows/[A-Za-z0-9_.-]+\\.(yml|yaml)$"; "i")))
    and (map(.workflows) | flatten | map(.path) | unique | length) == .[0].total_count
    | select(.)' >/dev/null && printf '%s\n' "$inventory" | jq -sr 'map(.workflows) | flatten | .[].path') ||
    hold 'Actions workflow inventory incomplete or malformed'
  while IFS= read -r path; do
    [[ -n "$path" ]] || continue
    grep -Fxq -- "$path" <<< "$verified_paths" || hold 'Registered Actions workflow could not be verified at the pinned revisions'
  done <<< "$paths"
}
check_inventory "$repo" "$base_paths"$'\n'"$head_paths"
if [[ "$(printf '%s' "$head_repo" | tr '[:upper:]' '[:lower:]')" != "$(printf '%s' "$repo" | tr '[:upper:]' '[:lower:]')" ]]; then
  check_inventory "$head_repo" "$head_paths"
fi
# Recheck the policies and identities at the end, after the potentially slow
# evidence reads. The caller must merge with --match-head-commit and never
# bypass protections; this read-only proof cannot atomically pin the base.
check_policy
[[ "$(check_pr)" == "$head_repo" ]] || hold 'PR head repository changed'
printf 'NO_HOSTED_PR_CI\tHEAD=%s\tBASE_SHA=%s\n' "$head" "$base_sha"
