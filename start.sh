#!/bin/zsh
# Admissions Portal launcher.
#   ./start.sh          build the UI and start the portal at http://localhost:4317
#   ./start.sh dev      development mode with hot reload (UI at http://localhost:5173)
#   ./start.sh demo     start with the fictional demo database (data/demo.db)
cd "$(dirname "$0")"
export PATH="$HOME/.local/node/bin:$PATH"
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js not found. See README.md → Setup." >&2; exit 1
fi
[ -d node_modules ] || npm install
case "$1" in
  dev)  exec npm run dev ;;
  demo) [ -f data/demo.db ] || npm run seed:demo; DATABASE_PATH=./data/demo.db exec npm run start ;;
  *)    exec npm run start ;;
esac
