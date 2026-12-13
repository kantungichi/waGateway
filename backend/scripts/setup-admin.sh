#!/usr/bin/env bash
# Setup awal: buat admin pertama + simpan API key Claude (terenkripsi di DB).
# Password dan key dibaca tanpa ditampilkan dan tidak masuk riwayat shell.
# JANGAN ubah file ini untuk mengisi email/password/key: jalankan saja, lalu
# ketik nilainya saat ditanya.
set -euo pipefail
API="${API:-http://127.0.0.1:3100/api}"

read -rp "Email admin: " E </dev/tty
read -rsp "Password (min 12 karakter): " P </dev/tty; echo
read -rsp "API key Claude (sk-ant-api03-...): " K </dev/tty; echo

if [ -z "$E" ] || [ -z "$P" ]; then
  echo "Email dan password tidak boleh kosong." >&2
  exit 1
fi

BODY=$(E="$E" P="$P" K="$K" node -e 'process.stdout.write(JSON.stringify({email:process.env.E,password:process.env.P,apiKey:process.env.K}))')
unset P K

echo "Mengirim ke $API/setup ..."
curl -sS -m 15 -w '\nHTTP %{http_code}\n' -H content-type:application/json --data-binary @- "$API/setup" <<<"$BODY"
unset BODY
