#!/bin/sh
set -eu
umask 077
cd "$HOME"
backup=".local/state/herdr-ports/instructions-$(date +%s)-$$"
for file in .codex/AGENTS.md .claude/CLAUDE.md .gemini/GEMINI.md .config/opencode/AGENTS.md; do
  [ -d "${file%/*}" ] || continue
  # OpenCode falls back to Claude guidance on some installations.
  if [ "$file" = .config/opencode/AGENTS.md ] && [ ! -e "$file" ] && [ -f .claude/CLAUDE.md ]; then
    continue
  fi
  if [ -e "$file" ]; then
    [ -f "$file" ] || exit 1
    if grep -Fq '<!-- herdr-ports-v1 -->' "$file"; then continue; fi
    if [ -L "$file" ]; then echo "Check symlink $file" >&2; exit 1; fi
    mkdir -p "$backup/${file%/*}"
    cp -p "$file" "$backup/$file"
  elif [ -L "$file" ]; then exit 1
  fi
  if [ "${1:-}" = mac ]; then
    cat >> "$file" <<'MAC'

<!-- herdr-ports-v1 -->
## Herdr web servers

Whenever you start a dashboard, web app or other user-facing HTTP server on a remote Herdr machine, forward it to this Mac automatically. Run `~/.local/bin/herdr-ports start MACHINE REMOTE_PORT --description "App name"` here, using the name in `hc machine ls`. If the Mac port is busy or below 1024, insert a free high Mac port before `--description`. Check the returned URL locally and give the user the working link with the correct scheme and path. For local apps use their local URL. Keep the remote bind on loopback when possible. Skip internal services, databases, debug ports and temporary test fixtures. Respect explicit requests to skip forwarding. Report any failure.
MAC
  else
    cat >> "$file" <<'REMOTE'

<!-- herdr-ports-v1 -->
## Herdr web servers

Whenever you start a dashboard, web app or other user-facing HTTP server, forward it to the user's Mac automatically. Keep the server bound to loopback when possible and verify it locally. Skip internal services, databases, debug ports and temporary test fixtures. Respect explicit requests to skip forwarding.

In a Herdr terminal run the following, replacing 8080 with the server's actual port and App name with a short description.

```sh
~/.local/bin/hc label "$HC_TERMINAL_ID" ports=request forward=8080 'port-description=App name' port-result=
```

After a few seconds check `~/.local/bin/hc get "$HC_TERMINAL_ID" --json | jq -r '.labels["port-result"]'` (or read the JSON directly). Wait for the result before requesting another port. If the port is in use or below 1024, use `forward=8080:18080` with a free Mac port above 1023. Give the user the returned Mac URL with the correct scheme and path. If HC_TERMINAL_ID is missing or forwarding fails, report it and give the Mac command `herdr-ports start MACHINE REMOTE_PORT --description "App name"`. Never claim the Mac URL works without confirmation.
REMOTE
  fi
  echo "Updated $file"
done
