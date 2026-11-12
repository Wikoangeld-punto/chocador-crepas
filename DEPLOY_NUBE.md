# ☁️ Guía de Despliegue en la Nube (Gratis y Seguro)
## Checador Pro 360 - "Las Crepas"

Esta guía te permite subir el Checador a la nube en **menos de 5 minutos** usando **Render.com** (o **Railway.app**). Al estar en la nube:
1. **Tu iPad en "Las Crepas" funciona de forma autónoma**: Ya no necesitas dejar prendida la computadora Mac ni estar conectado a la misma red WiFi.
2. **Conexión HTTPS segura con candado SSL**: En Safari del iPad ya **NO** aparecerá la leyenda roja *"No seguro"*, y la cámara se activa con máxima fluidez y nitidez.
3. **Privacidad Total de tus Datos**:
   - **PIN de Administrador (`1234`)**: Las fotos de asistencia, comprobantes médicos del IMSS, reportes de horas y nómina están protegidos. Ningún empleado ni usuario en internet puede verlos.
   - **Candado de Vacaciones (`admin123`)**: Empleados con menos de 1 año no pueden tomar vacaciones a menos que el supervisor autorice con contraseña.
   - **Anti-Google / Anti-Indexación**: El servidor tiene directivas `noindex, nofollow` para que ningún buscador de internet lo liste.

---

## 🚀 Método Recomendado: Despliegue en Render.com (100% Gratis)

### Paso 1: Crear un Repositorio en GitHub
1. Abre [GitHub.com](https://github.com) (inicia sesión o crea una cuenta gratuita si no la tienes).
2. Haz clic en el botón verde **"New"** (o en **"Create repository"**).
3. Nombre del repositorio: `checador-crepas`
4. Selecciona **Private** (Privado) para mayor seguridad.
5. Haz clic en **"Create repository"**.

### Paso 2: Subir tu Código a GitHub
Abre tu Terminal en tu Mac y ejecuta los siguientes comandos (reemplaza `TU_USUARIO` con tu usuario de GitHub):

```bash
cd /Users/luis/.gemini/antigravity/scratch/checador-personal

# Conectar con tu repositorio de GitHub
git remote add origin https://github.com/TU_USUARIO/checador-crepas.git
git branch -M main
git push -u origin main
```

*(Si usas GitHub Desktop o la página web de GitHub, también puedes simplemente arrastrar los archivos de la carpeta `checador-personal`)*.

---

### Paso 3: Conectar a Render.com
1. Entra a [render.com](https://render.com) y crea tu cuenta gratuita (puedes iniciar sesión directo con tu cuenta de GitHub).
2. En el panel principal de Render, haz clic en el botón azul **"New +"** en la esquina superior derecha y elige **"Web Service"**.
3. Selecciona **"Build and deploy from a Git repository"** y haz clic en **Next**.
4. Conecta tu cuenta de GitHub y selecciona el repositorio `checador-crepas`.
5. Render detectará automáticamente el archivo `Dockerfile` incluido en el proyecto.
6. Completa estos 3 campos sencillos:
   - **Name:** `checador-crepas` (o el nombre que prefieras).
   - **Region:** `Oregon (US West)` o `Ohio (US East)`.
   - **Instance Type:** Selecciona **"Free"** ($0/mes).
7. Haz clic en el botón al final: **"Create Web Service"**.

¡Listo! Render compilará la aplicación automáticamente. En aproximadamente 2 a 3 minutos verás el mensaje **"Live"** en verde y te dará una URL permanente como:
👉 `https://checador-crepas.onrender.com`

---

## 📱 Paso 4: Configurar en el iPad de "Las Crepas"

Convierte el Checador en una App nativa de pantalla completa en tu iPad:

1. En el iPad, abre la aplicación **Safari**.
2. Ingresa a tu URL generada: `https://checador-crepas.onrender.com`.
3. Safari te pedirá permiso para usar la cámara: presiona **"Permitir"**.
4. En la barra superior de Safari, toca el icono de **Compartir** (el cuadro con una flecha hacia arriba ⎘).
5. Desliza hacia abajo en el menú y selecciona: **"Agregar a pantalla de inicio"** (Add to Home Screen).
6. Ponle de nombre: `Checador Crepas` y presiona **Agregar**.

🎉 **Resultado:**
En la pantalla de tu iPad aparecerá un icono como una aplicación real. Al tocarlo:
- Se abre en **pantalla completa** sin barra de direcciones ni botones de navegación.
- La cámara frontal encuadra de forma centrada e instantánea la cara del colaborador.
- Los empleados solo tienen acceso a checar y justificar inasistencias.
- Las pestañas de **Reportes**, **Vacaciones** y **Personal** requieren el PIN de administrador para abrirse.

---

## 🔐 Credenciales y Contraseñas por Defecto

| Función | Contraseña / PIN | ¿Dónde se usa? |
| :--- | :--- | :--- |
| **PIN Maestro de Administrador** | `1234` | Para desbloquear las pestañas de **Reportes**, **Fotos**, **IMSS** y **Personal**. |
| **Autorización de Vacaciones (< 1 año)** | `admin123` | Cuando un colaborador con menos de un año de antigüedad requiere registrar vacaciones extraordinarias. |

> [!TIP]
> Si deseas cambiar el PIN de Administrador o la clave de autorización, puedes hacerlo directamente desde el archivo `server.rb` en la línea 30 o solicitármelo en cualquier momento.
