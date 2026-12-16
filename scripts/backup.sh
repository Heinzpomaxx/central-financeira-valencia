#!/bin/sh
# Backup do banco (formato custom do pg_dump, comprimido) + anexos. Mantém os últimos $RETER_DIAS dias.
# Uso: DATABASE_URL=... BACKUP_DIR=./backups STORAGE_DIR=./storage/anexos sh scripts/backup.sh
set -eu
BACKUP_DIR="${BACKUP_DIR:-./backups}"
RETER_DIAS="${RETER_DIAS:-30}"
STORAGE_DIR="${STORAGE_DIR:-./storage/anexos}"
carimbo="$(date +%Y%m%d-%H%M%S)"
# Registra o resultado na central (Saúde do sistema). Falha de backup vira alerta crítico, nunca silêncio.
registrar() {
  psql "$DATABASE_URL" -q -c "INSERT INTO \"ExecucaoRotina\" (id, rotina, inicio, fim, sucesso, detalhe) VALUES (gen_random_uuid()::text, 'backup', now() AT TIME ZONE 'UTC', now() AT TIME ZONE 'UTC', $1, '$2')" || true
}
trap 'st=$?; if [ $st -ne 0 ]; then registrar false "backup falhou (código $st)"; fi' EXIT
mkdir -p "$BACKUP_DIR"
pg_dump --format=custom --no-owner --dbname="$DATABASE_URL" --file="$BACKUP_DIR/banco-$carimbo.dump"
if [ -d "$STORAGE_DIR" ]; then tar -czf "$BACKUP_DIR/anexos-$carimbo.tar.gz" -C "$STORAGE_DIR" .; fi
# confere que o arquivo é legível antes de apagar os antigos
pg_restore --list "$BACKUP_DIR/banco-$carimbo.dump" > /dev/null
find "$BACKUP_DIR" -name 'banco-*.dump' -mtime +"$RETER_DIAS" -delete
find "$BACKUP_DIR" -name 'anexos-*.tar.gz' -mtime +"$RETER_DIAS" -delete
registrar true "banco-$carimbo.dump"
echo "Backup ok: $BACKUP_DIR/banco-$carimbo.dump"
# Envie também uma cópia para fora do servidor (outro provedor ou bucket). Backup no mesmo disco não protege contra perda do servidor.
