#!/usr/bin/env bash
# Script para iniciar la micro-app de Checador de Personal
DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" >/dev/null 2>&1 && pwd )"
cd "$DIR"

echo "Iniciando Checador Pro 360..."
echo "Servidor en http://localhost:4567"

# Abre el navegador automáticamente en macOS
if which open > /dev/null; then
  (sleep 1 && open "http://localhost:4567") &
fi

ruby server.rb
