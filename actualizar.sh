#!/bin/bash
# ==============================================================
# Script para actualizar el Checador en la Nube automáticamente
# ==============================================================

MENSAJE="${1:-Actualizacion de mejoras en el checador}"

echo "📦 Preparando archivos modificados..."
git add .

# Verificar si hay cambios pendientes
if git diff --cached --quiet; then
  echo "ℹ️ No hay cambios pendientes por enviar."
  exit 0
fi

git commit -m "$MENSAJE"

echo "🚀 Enviando cambios a GitHub..."
git push origin main

echo ""
echo "=========================================================="
echo "  ✅ ¡CAMBIOS ENVIADOS CON ÉXITO!                          "
echo "  ☁️ Render detectará los cambios en automático.           "
echo "  ⏱️ En aproximadamente 1 a 2 minutos tu enlace en vivo   "
echo "     estará actualizado.                                   "
echo "=========================================================="
