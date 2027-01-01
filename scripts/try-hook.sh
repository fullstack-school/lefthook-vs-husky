#!/bin/sh
# Does your pre-commit hook run in a fresh worktree? Run it from your repo, with a
# command that plants something the hook should refuse:
#   sh try-hook.sh 'echo "const = ;" > src/broken.js'
# #region try
set -eu
dir=$(mktemp -d)/fresh
git worktree add -q --detach "$dir"
trap 'git worktree remove --force "$dir"' EXIT
(cd "$dir" && sh -c "$1" && git add -A)
if git -C "$dir" commit -qm "hook test" >"$dir.log" 2>&1; then
  echo "COMMITTED: the hook didn't stop it"
  cat "$dir.log"
  exit 1
fi
echo "blocked, and this is why:"
cat "$dir.log"
# #endregion
