#!/bin/sh
set -eu

printf '%s' "${VITE_YOTO_CLIENT_ID:-}" > /usr/share/nginx/html/runtime-client-id.txt
