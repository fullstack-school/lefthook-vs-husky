#!/bin/sh
# Does your pre-commit hook run in a fresh worktree? Run it from your repo, with a
# command that plants something the hook should refuse:
#   sh try-hook.sh 'echo "const = ;" > src/broken.js'
# #region try
set -eu
tmp=$(mktemp -d)
git worktree add -q --detach "$tmp/fresh"
trap 'git worktree remove --force "$tmp/fresh"; rm -rf "$tmp"' EXIT
(cd "$tmp/fresh" && sh -c "$1" && git add -A)
if git -C "$tmp/fresh" commit -qm "hook test" >"$tmp/log" 2>&1; then
  echo "COMMITTED: the hook didn't stop it"
  cat "$tmp/log"
  exit 1
fi
echo "blocked, and this is why:"
cat "$tmp/log"
# #endregion
