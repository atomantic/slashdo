## Integrate audited commits

In the original checkout verify the original branch and `START_SHA` are unchanged and no other operation owns it. Otherwise retain the audited worktree and stop. Only if dirty, save local edits immediately before the merge. Record the printed `SAVED_ID` and original checkout before continuing:

```bash
bash ~/.claude/lib/audit-edits.sh save
```

Stop on failure or ambiguous ownership. Empty output with success means there was nothing to save. Recheck cleanliness before merging. On conflict retain both branches, the worktree and any stash, and print the ID and recovery command.

Restore immediately after integration, except for `pr-better` which must wait until Phase B finishes or stops. On every exit including failure restore only in the original checkout on its original branch. If blocked or partially applied, retain the backup, report the state and provide the recovery command. Never pop or drop a moving stash index. After success report the retained backup ID.

```bash
bash ~/.claude/lib/audit-edits.sh restore "$SAVED_ID" "$CURRENT_BRANCH"
```
