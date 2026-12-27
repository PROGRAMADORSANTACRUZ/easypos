#!/bin/bash
# Aplica labels de Traefik por SSH/Swarm para POS (por si Dokploy no
# conserva los labels del docker-compose.yml sobre el servicio real).
#
# Uso:
#   ./deploy.sh [SERVICE_NAME DOMINIO RUTA]
# Sin argumentos aplica Malambo. Para otra sede se pasan los tres, con una RUTA distinta, por ejemplo:
#   ./deploy.sh <servicio-en-dokploy> pos43.grupo-santacruz.com pos43

set -euo pipefail

SERVICE_NAME="${1:-posgruposantacruz-5wzjke}"
DOMINIO="${2:-pos.grupo-santacruz.com}"
RUTA="${3:-pos}"

if [ "$#" -ne 0 ] && [ "$#" -ne 3 ]; then
  echo "Usa los tres argumentos (SERVICE_NAME DOMINIO RUTA) o ninguno (Malambo)." >&2
  exit 1
fi

docker service update \
  --label-add 'traefik.enable=true' \
  --label-add 'traefik.docker.network=dokploy-network' \
  --label-add "traefik.http.routers.$RUTA.rule=Host(\`$DOMINIO\`)" \
  --label-add "traefik.http.routers.$RUTA.entrypoints=websecure" \
  --label-add "traefik.http.routers.$RUTA.tls=true" \
  --label-add "traefik.http.routers.$RUTA.tls.certresolver=letsencrypt" \
  --label-add "traefik.http.routers.$RUTA.service=$RUTA" \
  --label-add "traefik.http.services.$RUTA.loadbalancer.server.port=80" \
  --label-add "traefik.http.routers.$RUTA-web.rule=Host(\`$DOMINIO\`)" \
  --label-add "traefik.http.routers.$RUTA-web.entrypoints=web" \
  --label-add "traefik.http.routers.$RUTA-web.middlewares=$RUTA-redirect-https" \
  --label-add "traefik.http.routers.$RUTA-web.service=$RUTA" \
  --label-add "traefik.http.middlewares.$RUTA-redirect-https.redirectscheme.scheme=https" \
  --label-add "traefik.http.middlewares.$RUTA-redirect-https.redirectscheme.permanent=true" \
  "$SERVICE_NAME"

echo "Labels aplicados correctamente a $SERVICE_NAME"

# La sede 43 (servicio creado a mano, con su base pos_43) usa la misma imagen que Malambo: se renueva con cada despliegue.
if [ "$#" -eq 0 ] && docker service inspect posgruposantacruz-43 >/dev/null 2>&1; then
  docker service update --force --no-resolve-image --image "$SERVICE_NAME:latest" posgruposantacruz-43
  echo "Sede 43 actualizada"
fi
