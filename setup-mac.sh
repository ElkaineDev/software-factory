#!/bin/bash
# Software Factory auf macOS einrichten (Gegenstück zu setup.sh für Ubuntu).
# Braucht: Homebrew und Docker (OrbStack oder Docker Desktop, läuft bereits). Kein sudo nötig.
set -euo pipefail
cd "$(dirname "$0")"
FACTORY_DIR="$(pwd)"
CONF_DIR="$HOME/.software-factory"
DATA_DIR="$HOME/Library/Application Support/software-factory"
BIN_DIR="$(brew --prefix)/bin"
LABEL="com.software-factory.runner"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$HOME/Library/Logs/software-factory.log"
say() { printf '\n▸ %s\n' "$1"; }

# Docker-Desktop-Hilfsprogramme (credsStore "desktop") auch bei Colima/OrbStack finden
export PATH="$PATH:/Applications/Docker.app/Contents/Resources/bin"
[ "$(uname)" = Darwin ] || { echo "Nur für macOS. Auf Linux: ./setup.sh"; exit 1; }
command -v brew >/dev/null || { echo "Homebrew fehlt: https://brew.sh"; exit 1; }
docker info >/dev/null 2>&1 || { echo "Docker läuft nicht. OrbStack, Colima oder Docker Desktop starten."; exit 1; }
# Mehrere Engines (z. B. Colima + Docker Desktop)? Image und Dienst müssen dieselbe nutzen.
export DOCKER_CONTEXT="${DOCKER_CONTEXT:-$(docker context show)}"
echo "  Docker-Kontext: $DOCKER_CONTEXT (anderen wählen: DOCKER_CONTEXT=name ./setup-mac.sh)"

say "Werkzeuge (gh, jq, bun)"
for p in gh jq; do command -v "$p" >/dev/null || brew install -q "$p"; done
command -v bun >/dev/null || brew install -q oven-sh/bun/bun
BUN="$(command -v bun)"

say "Konfiguration unter $CONF_DIR"
install -d -m 700 "$CONF_DIR"
install -d "$DATA_DIR/jobs"
[ -f "$CONF_DIR/config.json" ] || {
  PW=$(openssl rand -base64 18 | tr -d '/+=' | cut -c1-16)
  # maxParallel 1: Docker auf dem Mac hat nur einen Teil des RAMs
  jq --arg d "$DATA_DIR" --arg pw "$PW" '.dataDir = $d | .maxParallel = 1 | .preview.host = "localhost" | .preview.password = $pw' \
    factory.config.example.json > "$CONF_DIR/config.json"
  chmod 600 "$CONF_DIR/config.json"
  echo "  Vorlage angelegt: $CONF_DIR/config.json"
}
[ -f "$CONF_DIR/secrets.env" ] || { touch "$CONF_DIR/secrets.env"; chmod 600 "$CONF_DIR/secrets.env"; }
docker pull -q caddy:2-alpine >/dev/null

say "Job-Image bauen (dauert beim ersten Mal ein paar Minuten)"
docker build -q -t software-factory-job:latest -f image/Dockerfile . >/dev/null
echo "  ✓ software-factory-job:latest"

say "Befehle factory-stats, factory-improve, factory-rollout, factory-logs nach $BIN_DIR"
cat > "$BIN_DIR/factory-stats" <<EOT
#!/bin/sh
FACTORY_METRICS="$DATA_DIR/metrics.jsonl" exec "$BUN" "$FACTORY_DIR/scripts/factory-stats.ts" "\$@"
EOT
cat > "$BIN_DIR/factory-improve" <<EOT
#!/bin/sh
touch "$DATA_DIR/improve-requested" && echo "Verbesserungs-Lauf angefordert. Fortschritt: factory-logs"
EOT
cat > "$BIN_DIR/factory-rollout" <<EOT
#!/bin/sh
set -e
export DOCKER_CONTEXT="$DOCKER_CONTEXT"
cd "$FACTORY_DIR" && git pull --ff-only && docker build -q -t software-factory-job:latest -f image/Dockerfile . >/dev/null
launchctl kickstart -k "gui/\$(id -u)/$LABEL" && echo "Factory aktualisiert: \$(git log -1 --format=%s)"
EOT
cat > "$BIN_DIR/factory-logs" <<EOT
#!/bin/sh
exec tail -f "$LOG"
EOT
chmod +x "$BIN_DIR"/factory-{stats,improve,rollout,logs}

say "Runner als launchd-Dienst einrichten"
# Start-Skript: Secrets laden, Mac wach halten (caffeinate -s, nur am Netzteil), Runner starten
cat > "$CONF_DIR/run.sh" <<EOT
#!/bin/bash
set -a; . "$CONF_DIR/secrets.env"; set +a
export FACTORY_CONFIG="$CONF_DIR/config.json"
export DOCKER_CONTEXT="$DOCKER_CONTEXT"
export PATH="$BIN_DIR:/usr/local/bin:/usr/bin:/bin:\$HOME/.orbstack/bin:/Applications/Docker.app/Contents/Resources/bin"
exec /usr/bin/caffeinate -s "$BUN" run "$FACTORY_DIR/runner/main.ts"
EOT
chmod 700 "$CONF_DIR/run.sh"
mkdir -p "$(dirname "$PLIST")"
cat > "$PLIST" <<EOT
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>$CONF_DIR/run.sh</string></array>
  <key>WorkingDirectory</key><string>$FACTORY_DIR</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>$LOG</string>
  <key>StandardErrorPath</key><string>$LOG</string>
</dict></plist>
EOT

say "Dashboard als launchd-Dienst (http://localhost:4100, Büro: /office)"
DASH_LABEL="com.software-factory.dashboard"
DASH_PLIST="$HOME/Library/LaunchAgents/$DASH_LABEL.plist"
cat > "$DASH_PLIST" <<EOT
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>$DASH_LABEL</string>
  <key>ProgramArguments</key><array><string>$BUN</string><string>$FACTORY_DIR/dashboard/server.ts</string></array>
  <key>EnvironmentVariables</key><dict><key>FACTORY_CONFIG</key><string>$CONF_DIR/config.json</string><key>FACTORY_LOG</key><string>$LOG</string></dict>
  <key>WorkingDirectory</key><string>$FACTORY_DIR</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$HOME/Library/Logs/software-factory-dashboard.log</string>
  <key>StandardErrorPath</key><string>$HOME/Library/Logs/software-factory-dashboard.log</string>
</dict></plist>
EOT
launchctl bootout "gui/$(id -u)/$DASH_LABEL" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$DASH_PLIST"

# Was fehlt noch?
MISSING=()
grep -qE '^(CLAUDE_CODE_OAUTH_TOKEN|ANTHROPIC_API_KEY)=.' "$CONF_DIR/secrets.env" || MISSING+=("Claude-Login: claude setup-token, dann CLAUDE_CODE_OAUTH_TOKEN=... in $CONF_DIR/secrets.env")
gh auth status >/dev/null 2>&1 || MISSING+=("GitHub-Login: gh auth login -s project")
jq -e '.repos | map(select(. != "DEIN-GITHUB-NAME/dein-repo")) | length > 0' "$CONF_DIR/config.json" >/dev/null || MISSING+=("Repo anbinden: FACTORY_CONFIG=$CONF_DIR/config.json ./scripts/add-repo.sh besitzer/repo")

launchctl bootout "gui/$(id -u)/$LABEL" 2>/dev/null || true
if [ ${#MISSING[@]} -eq 0 ]; then
  launchctl bootstrap "gui/$(id -u)" "$PLIST"
  say "Fertig. Die Factory läuft. Logs: factory-logs"
else
  say "Installiert. Bevor die Factory startet, fehlt noch:"
  for m in "${MISSING[@]}"; do echo "  • $m"; done
  echo "  Danach: ./setup-mac.sh erneut ausführen (startet den Dienst)"
fi
echo "  Stoppen: launchctl bootout gui/\$(id -u)/$LABEL"
