#!/bin/sh
# Links the evidence-testing skill from this repo into ~/.claude/skills.
# Refuses when ~/.claude/skills/evidence-testing exists and is not a link.
set -eu
repo="$(cd "$(dirname "$0")/../.." && pwd)"
target="$HOME/.claude/skills/evidence-testing"
mkdir -p "$HOME/.claude/skills"
if [ -e "$target" ] && [ ! -L "$target" ]; then
  echo "install.sh: $target exists and is not a link; move it away first" >&2
  exit 1
fi
ln -sfn "$repo/owner/skills/evidence-testing" "$target"
echo "linked $target -> $repo/owner/skills/evidence-testing"
