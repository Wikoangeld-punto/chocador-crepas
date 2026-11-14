#!/bin/bash
# ==============================================================
# Script para actualizar el Checador en la Nube automáticamente
# ==============================================================

MENSAJE="${1:-Actualizacion de mejoras en el checador}"

echo "📦 Verificando cambios en los archivos..."
git add .

# Si hay archivos modificados por guardar, hacer el commit
if ! git diff --cached --quiet; then
  echo "💾 Guardando cambios locales..."
  git commit -m "$MENSAJE"
fi

echo "🚀 Enviando actualizaciones a GitHub..."
if git push origin main; then
  echo ""
  echo "=========================================================="
  echo "  ✅ ¡CAMBIOS ENVIADOS CON ÉXITO!                          "
  echo "  ☁️ Render detectará los cambios en automático.           "
  echo "  ⏱️ En aproximadamente 1 a 2 minutos tu enlace en vivo   "
  echo "     estará actualizado.                                   "
  echo "=========================================================="
else
  echo ""
  echo "❌ Hubo un detalle al enviar a GitHub. Verifica tu conexión o permisos."
fi
