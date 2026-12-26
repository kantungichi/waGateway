#!/usr/bin/env bash
# Jalankan semuanya untuk development: Postgres (bila belum jalan), backend (3100), dashboard (4300).
# Pakai: ./dev.sh            → dashboard hanya di laptop (127.0.0.1)
#        ./dev.sh --lan      → dashboard bisa dibuka dari HP di WiFi yang sama
# Hentikan dengan Ctrl+C; backend dan dashboard ikut berhenti.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
NG_HOST=127.0.0.1
[[ "${1:-}" == "--lan" ]] && NG_HOST=0.0.0.0

# 1. Postgres
if pg_isready -h localhost -p 5432 -q 2>/dev/null; then
  echo "✅ Postgres sudah jalan (5432)"
elif [[ -x "$HOME/Projects/appManSekolah/scripts/ensure-db.sh" ]]; then
  "$HOME/Projects/appManSekolah/scripts/ensure-db.sh"
else
  echo "⚠️  Postgres lokal tidak ditemukan; coba docker compose (port 5442)"
  docker compose -f "$ROOT/docker-compose.dev.yml" up -d
fi

# 2. Pasang dependensi bila belum ada
[[ -d "$ROOT/backend/node_modules" ]] || (cd "$ROOT/backend" && npm install)
[[ -d "$ROOT/frontend/node_modules" ]] || (cd "$ROOT/frontend" && npm install)

# 3. Backend dan dashboard berjalan bersamaan; log diberi awalan
pids=()
cleanup() {
  echo; echo "⏹  Menghentikan backend dan dashboard…"
  for p in "${pids[@]}"; do kill -- "-$p" 2>/dev/null || kill "$p" 2>/dev/null || true; done
  wait 2>/dev/null || true
}
trap cleanup INT TERM EXIT

set -m # tiap proses di grupnya sendiri agar anak-anaknya ikut berhenti
(cd "$ROOT/backend" && npm start 2>&1 | sed -u 's/^/[backend]  /') &
pids+=($!)
(cd "$ROOT/frontend" && npx ng serve --host "$NG_HOST" 2>&1 | sed -u 's/^/[dashboard] /') &
pids+=($!)
set +m

echo "🚀 Backend:   http://127.0.0.1:3100/api"
if [[ "$NG_HOST" == 0.0.0.0 ]]; then
  ip=$(hostname -I 2>/dev/null | awk '{print $1}')
  echo "🚀 Dashboard: http://127.0.0.1:4300  (HP: http://${ip:-IP-laptop}:4300)"
else
  echo "🚀 Dashboard: http://127.0.0.1:4300"
fi
echo "   Ctrl+C untuk berhenti."
wait
