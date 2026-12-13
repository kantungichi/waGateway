#!/usr/bin/env bash
# Login admin; cookie sesi disimpan di ./jar untuk dipakai curl berikutnya (-b jar).
# Jalankan saja lalu ketik email/password saat ditanya; jangan isi nilai di file ini.
set -euo pipefail
API="${API:-http://127.0.0.1:3100/api}"
JAR="${JAR:-jar}"

read -rp "Email admin: " E </dev/tty
read -rsp "Password: " P </dev/tty; echo

BODY=$(E="$E" P="$P" node -e 'process.stdout.write(JSON.stringify({email:process.env.E,password:process.env.P}))')
unset P

curl -sS -m 15 -c "$JAR" -w '\nHTTP %{http_code}\n' -H content-type:application/json --data-binary @- "$API/auth/login" <<<"$BODY"
unset BODY
chmod 600 "$JAR" 2>/dev/null || true
