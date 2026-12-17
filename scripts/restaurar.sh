#!/bin/sh
# Restaura um backup num banco VAZIO. Nunca restaure por cima do banco em uso sem antes parar app e worker.
# Uso: DATABASE_URL=postgresql://.../cfv_restaurado sh scripts/restaurar.sh backups/banco-AAAAMMDD-HHMMSS.dump
set -eu
ARQ="$1"
pg_restore --no-owner --exit-on-error --dbname="$DATABASE_URL" "$ARQ"
echo "Restaurado. Rode 'npx prisma migrate deploy' (se a versão do sistema for mais nova) e confira a trilha em Auditoria > Verificar integridade."
