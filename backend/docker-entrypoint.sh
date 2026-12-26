#!/bin/sh
# Migrasi skema, isi nilai awal yang belum ada (tidak menimpa perubahan admin), lalu jalankan server.
set -e
cd /app/backend
./node_modules/.bin/prisma migrate deploy
node dist/seed/seed.js
exec node dist/main.js
