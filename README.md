# Checador Pro 360 - Control de Asistencia y Gestión de Personal

Micro-aplicación web para el control de entradas, salidas, comidas e incidencias del personal con **evidencia fotográfica en tiempo real** y módulo legal para justificación de días no laborados (**Faltas, Incapacidades Médicas del IMSS y Vacaciones**).

---

## 🌟 Características Principales

1. **Checado Facial Obligatorio (Entradas y Salidas Diarias):**
   - Registro de **Entrada Laboral** y **Salida Laboral** con captura fotográfica automática del rostro del colaborador al checar (evita suplantación de identidad).
   - Reloj digital en vivo con sincronización de fecha y segundos.
   - Detección de cámara frontal / trasera y modo de subida manual en caso de requerirse.

2. **Control Completo de Comidas:**
   - Registro de **Salida a Comer** (inicio de pausa de alimentos).
   - Registro de **Regreso de Comer** (retorno a jornada laboral).
   - Medición precisa de tiempos de comida y evidencia fotográfica en cada movimiento.

3. **Justificación de Días No Laborados:**
   - Pregunta y registra el motivo oficial cuando no se hizo el registro de un día entero:
     - ⚠️ **Falta** (Inasistencia por motivos personales o justificada).
     - 🏥 **Incapacidad Médica del IMSS** (Expedida por el Instituto Mexicano del Seguro Social).
     - 🏖️ **Vacaciones** (Periodo de descanso legal autorizado).
   - **Confirmación Obligatoria del Empleado:** El colaborador debe ratificar formalmente el motivo bajo protesta de decir verdad antes de procesar el reporte.

4. **Requisito Estricto para Incapacidades del IMSS:**
   - Para el motivo de **Incapacidad del IMSS**, el sistema exige **capturar o subir obligatoriamente una fotografía clara del Certificado de Incapacidad Médica oficial** y registrar el Folio de la receta/documento para anexarlo al expediente y reporte de nómina.

5. **Panel de Reportes y Auditoría:**
   - Métricas y estadísticas en tiempo real (Entradas de hoy, Comidas, Salidas, Casos IMSS, Faltas y Vacaciones).
   - Filtros por rango de fechas (Desde / Hasta) y por colaborador.
   - Miniaturas de fotografías que se expanden a pantalla completa con auditoría de fecha y hora.
   - **Exportación a CSV compatible con Microsoft Excel** (codificado con UTF-8 BOM).
   - Formato listo para impresión oficial de Recursos Humanos.

6. **Catálogo de Colaboradores:**
   - Registro de nuevos colaboradores (Código, Nombre Completo, Departamento y Puesto).

---

## 🚀 Cómo Iniciar la Aplicación

### Opción 1: Con el script automático (Recomendado)
Abre tu terminal en la carpeta del proyecto y ejecuta:

```bash
cd /Users/luis/.gemini/antigravity/scratch/checador-personal
./start.sh
```

El script iniciará el servidor backend y abrirá automáticamente tu navegador en `http://localhost:4567`.

---

### Opción 2: Ejecutar el servidor Ruby directamente
```bash
cd /Users/luis/.gemini/antigravity/scratch/checador-personal
ruby server.rb
```
Luego entra en tu navegador favorito a: **`http://localhost:4567`**

---

### Opción 3: Modo Kiosko / Standalone en Navegador
También puedes abrir directamente el archivo web en cualquier navegador:
```bash
open /Users/luis/.gemini/antigravity/scratch/checador-personal/public/index.html
```

---

## 📂 Estructura del Proyecto

```
checador-personal/
├── server.rb            # Servidor HTTP WEBrick + Base de datos SQLite3 + API REST
├── checador.db          # Base de datos SQLite (empleados, asistencias, justificaciones)
├── start.sh             # Script de arranque rápido con apertura automática
├── test_api.rb          # Suite de pruebas unitarias
├── README.md            # Documentación completa
└── public/
    ├── index.html       # Interfaz de usuario responsiva (Tailwind CSS, FontAwesome)
    ├── app.js           # Lógica cliente: cámara, capturas, validaciones y exportación
    ├── styles.css       # Estilos visuales, visor facial, flash y print layout
    └── uploads/         # Directorio donde se almacenan las fotografías capturadas
```

---

## 🛠️ Tecnologías Utilizadas
- **Backend:** Ruby (WEBrick estándar, SQLite3 nativo, JSON, Base64).
- **Frontend:** HTML5, JavaScript ES6, Tailwind CSS, FontAwesome 6, SweetAlert2.
- **Hardware / Multimedia:** WebRTC MediaDevices API (Cámara web y móvil con visor guía y marca de agua).
- **Almacenamiento:** Base de datos relacional SQLite3 con fallback offline a LocalStorage.
