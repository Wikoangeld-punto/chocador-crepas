/**
 * Checador Pro 360 - Frontend Application Logic v3.0
 * Incluye restricción de 1 año para vacaciones y autorización por contraseña de supervisor
 */

// URL DEL BACKEND (Google Apps Script)
const GAS_BACKEND_URL = "https://script.google.com/macros/s/AKfycbycIDrStFKb07Er8LYRbn1K_jphcMsNN-dcngNqEYH-VjLnI5NMw2kMSyvyRj2lfIAlbQ/exec";
const API_BASE = GAS_BACKEND_URL;
const MASTER_EMERGENCY_PIN = "Lasmasricas190214";

function showGateFeedback(message, type = 'error') {
  const el = document.getElementById('kioskGateFeedback');
  if (!el) return;
  if (!message) {
    el.classList.add('hidden');
    el.innerHTML = '';
    return;
  }
  const styles = type === 'warning'
    ? 'bg-amber-950/70 border border-amber-500/50 text-amber-200'
    : 'bg-rose-950/80 border border-rose-500/60 text-rose-200';
  const icon = type === 'warning' ? 'fa-triangle-exclamation text-amber-400' : 'fa-circle-xmark text-rose-400';
  el.className = `rounded-xl p-3 text-xs font-semibold flex items-start gap-2 ${styles}`;
  el.innerHTML = `<i class="fa-solid ${icon} mt-0.5 shrink-0"></i><span>${message}</span>`;
  el.classList.remove('hidden');
}

function formatPhotoUrl(url) {
  if (!url) return '';
  const str = String(url).trim();
  const driveMatch = str.match(/drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?.*id=|thumbnail\?.*id=)([a-zA-Z0-9_-]+)/);
  if (driveMatch && driveMatch[1]) {
    return `https://drive.google.com/thumbnail?id=${driveMatch[1]}&sz=w1000`;
  }
  return str;
}

// Application State
let currentTab = 'kiosko';
let employeesList = [];
let mediaStream = null;
let currentFacingMode = 'user';
let capturedSnapshotBase64 = null;
let imssPhotoBase64 = null;
let audioContext = null;
let loadedRecordsCache = [];
let vacationsListCache = [];
let currentSelectedEmployeeStatus = null;
let editingVacationEmpId = null;
let currentResignationPhotoBase64 = null;
let adminPinSession = sessionStorage.getItem('checador_admin_pin') || null;
let gasReportsCache = { key: '', timestamp: 0, data: null };
const GAS_REPORTS_CACHE_TTL_MS = 15000;

function invalidateGasReportsCache() {
  gasReportsCache = { key: '', timestamp: 0, data: null };
}

function hashKioskPin(pinStr) {
  const s = String(pinStr || '');
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isValidDateStr(dateStr) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateStr || '').trim())) return false;
  const [y, m, d] = String(dateStr).trim().split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

function isValidBase64Image(dataUrl) {
  if (typeof dataUrl !== 'string') return false;
  const trimmed = dataUrl.trim();
  if (trimmed.length < 500 || trimmed.length > 7000000) return false;
  return /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=\s]+$/i.test(trimmed);
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 12000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    return res;
  } catch (err) {
    const netErr = new Error(
      err.name === 'AbortError'
        ? 'Tiempo de espera agotado al conectar con el servidor.'
        : (err.message || 'Error de conexión de red.')
    );
    netErr.isNetworkError = true;
    throw netErr;
  } finally {
    clearTimeout(timer);
  }
}

function isAdminLoggedIn() {
  return adminPinSession !== null && adminPinSession.length > 0;
}

function updateAdminStatusUI() {
  const btn = document.getElementById('adminStatusBtn');
  const icon = document.getElementById('adminLockIcon');
  const text = document.getElementById('adminStatusText');
  const lockIcons = document.querySelectorAll('.tab-lock-icon');

  if (isAdminLoggedIn()) {
    if (btn) btn.className = 'text-xs bg-emerald-950/80 hover:bg-emerald-900 text-emerald-300 px-3 py-1.5 rounded-lg border border-emerald-600/60 transition flex items-center gap-1.5 shadow';
    if (icon) icon.className = 'fa-solid fa-lock-open text-emerald-400';
    if (text) text.textContent = 'Admin Activo (Bloquear)';
    lockIcons.forEach(i => i.classList.add('hidden'));
  } else {
    if (btn) btn.className = 'text-xs bg-slate-900/90 hover:bg-slate-700 text-slate-300 px-3 py-1.5 rounded-lg border border-slate-700 transition flex items-center gap-1.5 shadow';
    if (icon) icon.className = 'fa-solid fa-lock text-amber-400';
    if (text) text.textContent = 'Modo Kiosko';
    lockIcons.forEach(i => i.classList.remove('hidden'));
  }
}

async function promptAdminLogin(targetTabId = null) {
  const { value: enteredPin } = await Swal.fire({
    title: '🔒 Acceso de Administrador / Dueño',
    html: `
      <p class="text-xs text-slate-300 mb-2">
        Esta sección contiene reportes confidenciales, fotografías del personal, comprobantes del IMSS y saldos de vacaciones.
      </p>
      <p class="text-[11px] text-amber-300 font-semibold mb-2">Ingresa el PIN Maestro de Administrador:</p>
    `,
    input: 'password',
    inputPlaceholder: 'PIN Maestro...',
    inputAttributes: {
      maxlength: 40,
      autocapitalize: 'off',
      autocorrect: 'off'
    },
    showCancelButton: true,
    confirmButtonText: 'Desbloquear',
    cancelButtonText: 'Cancelar',
    confirmButtonColor: '#2563eb',
    background: '#0f172a',
    color: '#f8fafc'
  });

  if (!enteredPin) return false;

  const storedPin = localStorage.getItem('checador_admin_pin') || MASTER_EMERGENCY_PIN;

  try {
    let authorized = false;
    // PIN Maestro de emergencia ('1234') o PIN guardado localmente para acceso inmediato sin bloqueo
    if (enteredPin === MASTER_EMERGENCY_PIN || enteredPin === storedPin) {
      authorized = true;
    } else {
      const res = await apiRequest('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: enteredPin })
      });
      if (res && res.success) {
        authorized = true;
      } else {
        throw new Error((res && res.error) || 'PIN de Administrador incorrecto.');
      }
    }

    if (authorized) {
      adminPinSession = enteredPin;
      sessionStorage.setItem('checador_admin_pin', enteredPin);
      updateAdminStatusUI();
      showGateFeedback('');
      playBeep(true);
      if (targetTabId) switchTab(targetTabId, true);
      return true;
    }
  } catch (err) {
    playBeep(false);
    const errMsg = err.message || 'PIN de Administrador incorrecto.';
    showGateFeedback(errMsg, 'error');
    Swal.fire({
      icon: 'error',
      title: 'Acceso Denegado',
      text: errMsg,
      background: '#0f172a',
      color: '#f8fafc'
    });
    return false;
  }
}

function toggleAdminAuth() {
  if (isAdminLoggedIn()) {
    adminPinSession = null;
    sessionStorage.removeItem('checador_admin_pin');
    updateAdminStatusUI();
    switchTab('kiosko');
    Swal.fire({
      icon: 'info',
      title: 'Kiosko Bloqueado',
      text: 'Se cerró la sesión de Administrador. Las áreas confidenciales han quedado protegidas.',
      timer: 1500,
      showConfirmButton: false,
      background: '#0f172a',
      color: '#f8fafc'
    });
  } else {
    promptAdminLogin();
  }
}

// Initialize on DOM ready
document.addEventListener('DOMContentLoaded', async () => {
  initLiveClock();
  initLocalStorageSeed();
  updateAdminStatusUI();
  checkKioskGateSession();
  await loadEmployees();
  loadAuthorizedStaff();
  initCamera();
  initDefaultDates();
  loadSummaryStats();

  const today = new Date().toISOString().split('T')[0];
  const justDateEl = document.getElementById('justDate');
  if (justDateEl) justDateEl.value = today;

  const vacStart = document.getElementById('vacStartDate');
  const vacEnd = document.getElementById('vacEndDate');
  if (vacStart) vacStart.value = today;
  if (vacEnd) vacEnd.value = today;
});

/* ============================================================== */
/* LOCAL STORAGE RESILIENCE & OFFLINE ENGINE                     */
/* ============================================================== */
function initLocalStorageSeed() {
  if (!localStorage.getItem('checador_employees')) {
    localStorage.setItem('checador_employees', JSON.stringify([]));
  }
  if (!localStorage.getItem('checador_attendance')) {
    localStorage.setItem('checador_attendance', JSON.stringify([]));
  }
  if (!localStorage.getItem('checador_justifications')) {
    localStorage.setItem('checador_justifications', JSON.stringify([]));
  }
  if (!localStorage.getItem('checador_supervisor_pwd')) {
    localStorage.setItem('checador_supervisor_pwd', 'admin123');
  }
  if (!localStorage.getItem('checador_admin_pin') || localStorage.getItem('checador_admin_pin') === '1234') {
    localStorage.setItem('checador_admin_pin', 'Lasmasricas190214');
  }
}

async function apiRequest(endpoint, options = {}) {
  const method = (options.method || 'GET').toUpperCase();
  const emps = JSON.parse(localStorage.getItem('checador_employees') || '[]');
  const atts = JSON.parse(localStorage.getItem('checador_attendance') || '[]');
  const justs = JSON.parse(localStorage.getItem('checador_justifications') || '[]');
  const supervisorPwd = localStorage.getItem('checador_supervisor_pwd') || 'admin123';

  // 1. GET: Cargar personal directamente desde Google Apps Script (?accion=obtenerDatosIniciales)
  if (endpoint.startsWith('/api/employees') && method === 'GET') {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(`${GAS_BACKEND_URL}?accion=obtenerDatosIniciales`, {
        method: 'GET',
        cache: 'no-cache',
        signal: controller.signal
      });
      clearTimeout(timeoutId);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const list = Array.isArray(data.personal) ? data.personal : [];
      const mapped = list.map((e, idx) => {
        const rawId = e.id !== undefined && e.id !== null && String(e.id).trim() !== '' ? e.id : (idx + 1);
        const estatusVal = e.estatus !== undefined && e.estatus !== null ? String(e.estatus).trim() : 'Inactivo';
        const isActivo = estatusVal === 'Activo';
        const nombreVal = e.nombre !== undefined ? String(e.nombre) : (e.name || '');
        const puestoVal = e.puesto !== undefined ? String(e.puesto) : (e.position || '');
        const sucursalVal = e.sucursal !== undefined && e.sucursal !== null ? String(e.sucursal).trim() : '';
        const pinVal = e.pin !== undefined && e.pin !== null ? String(e.pin) : '';
        const rolVal = e.rol !== undefined && e.rol !== null ? String(e.rol) : '';

        return {
          id: rawId,
          code: String(rawId),
          name: nombreVal,
          nombre: nombreVal,
          department: sucursalVal,
          sucursal: sucursalVal,
          position: puestoVal,
          puesto: puestoVal,
          pin: pinVal,
          rol: rolVal,
          estatus: estatusVal,
          active: isActivo ? 1 : 0,
          vacation_days_total: parseInt(e.diasDerechoLFT || e.vacation_days_total || 12),
          diasRestantes: e.diasRestantes !== undefined ? parseInt(e.diasRestantes) : undefined,
          hire_date: e.fechaIngreso || e.hire_date || '',
          kiosk_authorized: (pinVal !== '' || rolVal !== '') ? 1 : 0,
          kiosk_password: pinVal,
          kiosk_pin_hash: pinVal ? hashKioskPin(pinVal) : ''
        };
      });
      const sanitizedForStorage = mapped.map(({ pin, kiosk_password, ...rest }) => rest);
      localStorage.setItem('checador_employees', JSON.stringify(sanitizedForStorage));
      employeesList = mapped;
      showGateFeedback('');
      return { success: true, status: 'success', employees: mapped };
    } catch (err) {
      clearTimeout(timeoutId);
      console.warn('Conexión con Apps Script para personal (fallback local):', err.message);
      showGateFeedback('Sin conexión con Google Sheets (Modo local activo). Puedes entrar como Administrador con tu PIN maestro.', 'warning');
      employeesList = emps;
      return { success: true, employees: emps, offline: true };
    }
  }

  // 2. GET: Validar registros previos directamente con Google Apps Script
  if (endpoint.startsWith('/api/employee_status') && method === 'GET') {
    const urlParams = new URLSearchParams(endpoint.split('?')[1] || '');
    const empId = urlParams.get('employee_id') || '';
    const allEmps = employeesList.length > 0 ? employeesList : emps;
    const emp = allEmps.find(e => String(e.id) === String(empId) || String(e.code) === String(empId));
    const empCode = emp ? String(emp.code || '') : '';
    const matchesTargetEmp = (recEmpId, recCode) => {
      const a = String(recEmpId || '').trim().toLowerCase();
      const b = String(recCode || '').trim().toLowerCase();
      const targetId = String(empId).trim().toLowerCase();
      const targetCode = empCode.trim().toLowerCase();
      return (a && (a === targetId || (targetCode && a === targetCode))) ||
             (b && (b === targetId || (targetCode && b === targetCode)));
    };

    const today = getOperationalDateKey();
    const yesterday = getPreviousCalendarDateKey(today);
    const tomorrow = getNextCalendarDateKey(today);

    let gasStatusData = null;
    let gasVerified = false;
    try {
      const gasUrl = `${GAS_BACKEND_URL}?accion=validarRegistro&employee_id=${encodeURIComponent(empId)}&id=${encodeURIComponent(empId)}&codigo=${encodeURIComponent(empCode)}`;
      const res = await fetch(gasUrl, { method: 'GET', cache: 'no-cache' });
      if (res.ok) {
        const parsed = await res.json().catch(() => null);
        if (parsed && (parsed.last_record !== undefined || parsed.missing_yesterday !== undefined || parsed.status === 'success')) {
          gasStatusData = parsed;
          if (parsed.missing_yesterday !== undefined && parsed.last_record !== undefined) {
            gasVerified = true;
          }
        }
      }
    } catch (err) {
      console.warn('Validación de registros previos en Apps Script (fallback reportes/local):', err.message);
    }

    let remoteAtts = [];
    let remoteJusts = [];
    if (!gasVerified) {
      try {
        const repUrl = `${GAS_BACKEND_URL}?accion=obtenerReportes&date_from=${encodeURIComponent(yesterday)}&date_to=${encodeURIComponent(tomorrow)}`;
        const repRes = await fetch(repUrl, { method: 'GET', cache: 'no-cache' });
        if (repRes.ok) {
          const repData = await repRes.json().catch(() => null);
          if (repData && repData.status === 'success') {
            gasVerified = true;
            const rawAtts = Array.isArray(repData.asistencias) ? repData.asistencias : (Array.isArray(repData.registros) ? repData.registros : []);
            const rawJusts = Array.isArray(repData.incidencias) ? repData.incidencias : [];

            remoteAtts = rawAtts
              .filter(a => matchesTargetEmp(a.idEmpleado || a.employee_id || a.id, a.codigo || a.employee_code))
              .map(a => {
                const rawDate = String(a.fecha || a.record_date || '').split('T')[0];
                const rawTime = String(a.hora || a.record_time || '');
                const ts = a.timestamp || (rawDate && rawTime ? `${rawDate} ${rawTime}` : rawDate);
                return {
                  category: 'ASISTENCIA',
                  record_type: a.tipoEvento || a.tipo || a.record_type || 'ENTRADA',
                  timestamp: ts,
                  record_date: rawDate || (ts ? ts.split(' ')[0] : ''),
                  record_time: rawTime || (ts ? (ts.split(' ')[1] || '') : '')
                };
              });

            remoteJusts = rawJusts
              .filter(j => matchesTargetEmp(j.idEmpleado || j.employee_id || j.id, j.codigo || j.employee_code))
              .map(j => {
                const rawDate = String(j.fecha || j.absence_date || '').split('T')[0];
                return {
                  category: 'JUSTIFICACION',
                  absence_date: rawDate,
                  start_date: String(j.start_date || j.fechaInicio || rawDate).split('T')[0],
                  end_date: String(j.end_date || j.fechaFin || rawDate).split('T')[0],
                  reason: j.motivo || j.tipo || j.reason || 'INCIDENCIA',
                  notes: j.notas || j.notes || ''
                };
              });
          }
        }
      } catch (err) {
        console.warn('Error consultando historial en obtenerReportes:', err.message);
      }
    }

    const localAttsForEmp = atts
      .filter(a => matchesTargetEmp(a.employee_id, a.employee_code))
      .map(a => ({
        category: 'ASISTENCIA',
        record_type: a.record_type,
        timestamp: a.timestamp,
        record_date: String(a.timestamp || '').split('T')[0].split(' ')[0],
        record_time: String(a.timestamp || '').split(' ')[1] || ''
      }));

    const localJustsForEmp = justs
      .filter(j => matchesTargetEmp(j.employee_id, j.employee_code))
      .map(j => ({
        category: 'JUSTIFICACION',
        absence_date: j.absence_date,
        start_date: j.start_date || j.absence_date,
        end_date: j.end_date || j.absence_date,
        reason: j.reason,
        notes: j.notes
      }));

    const mergedAtts = [...remoteAtts, ...localAttsForEmp];
    const mergedJusts = [...remoteJusts, ...localJustsForEmp];

    const todayAtts = mergedAtts
      .filter(a => getRecordOperationalDateKey(a) === today)
      .sort((a, b) => String(b.timestamp || '').localeCompare(String(a.timestamp || '')));

    const lastRecord = (gasStatusData && gasStatusData.last_record) || todayAtts[0] || null;

    const findJustForDate = (targetDate) => mergedJusts.find(j =>
      j.absence_date === targetDate ||
      (j.start_date && j.end_date && j.start_date <= targetDate && j.end_date >= targetDate)
    ) || null;

    const todayJustification = (gasStatusData && gasStatusData.today_justification) || findJustForDate(today);

    const yesterdayAttCount = mergedAtts.filter(a => getRecordOperationalDateKey(a) === yesterday).length;
    const yesterdayJust = findJustForDate(yesterday);

    let missingYesterday = false;
    if (gasStatusData && gasStatusData.missing_yesterday !== undefined) {
      missingYesterday = Boolean(gasStatusData.missing_yesterday);
    } else if (gasVerified || atts.length > 0 || justs.length > 0) {
      missingYesterday = (yesterdayAttCount === 0 && !yesterdayJust);
    }

    const totalVac = emp?.vacation_days_total || 12;
    const usedVac = justs.filter(j => matchesTargetEmp(j.employee_id, j.employee_code) && j.reason === 'VACACIONES').reduce((acc, curr) => acc + (curr.vacation_days_used || 0), 0);
    const eligibility = calcClientEligibility(emp?.hire_date);

    return {
      success: true,
      last_record: lastRecord,
      today_justification: todayJustification,
      missing_yesterday: missingYesterday,
      yesterday_date: yesterday,
      yesterday_display: `Ayer (${yesterday})`,
      yesterday_justification: yesterdayJust,
      vacation_summary: (gasStatusData && gasStatusData.vacation_summary) || {
        total: totalVac,
        used: usedVac,
        available: Math.max(totalVac - usedVac, 0),
        hire_date: emp?.hire_date,
        eligibility: eligibility
      }
    };
  }

  // 3. POST: Checados directamente a Google Apps Script
  if (endpoint === '/api/checkin' && method === 'POST') {
    const body = JSON.parse(options.body || '{}');
    const allEmps = employeesList.length > 0 ? employeesList : emps;
    const empleadoSeleccionado = allEmps.find(e => String(e.id) === String(body.employee_id) || String(e.idEmpleado) === String(body.employee_id));

    const idEmpleadoVal = empleadoSeleccionado ? String(empleadoSeleccionado.id || empleadoSeleccionado.idEmpleado || '').trim() : '';
    const nombreVal = empleadoSeleccionado ? String(empleadoSeleccionado.nombre || empleadoSeleccionado.name || '').trim() : '';

    if (!empleadoSeleccionado || !idEmpleadoVal || idEmpleadoVal === 'undefined' || idEmpleadoVal === 'null' || !nombreVal || nombreVal === 'undefined' || nombreVal === 'null') {
      throw new Error('No se encontraron los datos reales (idEmpleado y nombre) del colaborador seleccionado.');
    }

    const selectedBranch = getSelectedDeviceBranch();
    const sucursalActiva = (selectedBranch && selectedBranch !== 'TODAS')
      ? selectedBranch
      : (empleadoSeleccionado.sucursal || empleadoSeleccionado.department || '928');

    const now = new Date();
    const todayDate = getLocalDateKey(now);
    const timeStr = now.toLocaleTimeString('es-MX', { hour12: false });
    const timestamp = `${todayDate} ${timeStr}`;

    if (!isValidBase64Image(body.photo)) {
      throw new Error('La fotografía capturada está vacía o tiene un formato inválido. Toma la foto nuevamente.');
    }

    const payload = {
      accion: "registrarAsistencia",
      idEmpleado: idEmpleadoVal,
      nombre: nombreVal,
      sucursal: String(sucursalActiva || "928"),
      tipoEvento: String(body.record_type || "Entrada"),
      imagenBase64: body.photo || ""
    };

    let gasRes = {};
    let isBackendError = false;
    try {
      const res = await fetchWithTimeout(GAS_BACKEND_URL, {
        method: "POST",
        headers: {
          "Content-Type": "text/plain;charset=utf-8"
        },
        body: JSON.stringify(payload)
      }, 15000);
      if (!res.ok) {
        const httpErr = new Error(`El servidor respondió con error HTTP ${res.status}.`);
        httpErr.isNetworkError = true;
        throw httpErr;
      }
      gasRes = await res.json().catch(() => ({ status: 'success' }));
      if (gasRes.status === 'error') {
        isBackendError = true;
        throw new Error(gasRes.message || 'Error al registrar asistencia en Google Sheets.');
      }
    } catch (err) {
      if (isBackendError) throw err;
      const netErr = new Error(err.message || 'Sin conexión a internet al enviar el checado.');
      netErr.isNetworkError = true;
      throw netErr;
    }

    invalidateGasReportsCache();

    const emp = empleadoSeleccionado;

    const newRecord = {
      id: Date.now(),
      employee_id: body.employee_id,
      employee_name: emp.name || '',
      employee_code: emp.code || '',
      department: emp.department || '',
      position: emp.position || '',
      record_type: body.record_type,
      timestamp: timestamp,
      photo_path: gasRes.urlFoto || body.photo || '',
      notes: body.notes || ''
    };

    atts.unshift(newRecord);
    localStorage.setItem('checador_attendance', JSON.stringify(atts));

    return {
      success: true,
      status: 'success',
      message: gasRes.message || 'Asistencia registrada con éxito',
      record: newRecord
    };
  }

  // 4. POST: Incidencias directamente a Google Apps Script
  if (endpoint === '/api/justification' && method === 'POST') {
    const body = JSON.parse(options.body || '{}');
    const allEmps = employeesList.length > 0 ? employeesList : emps;
    const emp = allEmps.find(e => String(e.id) === String(body.employee_id));
    if (!emp) {
      throw new Error('No se encontró el colaborador seleccionado.');
    }

    if (!isValidDateStr(body.absence_date)) {
      throw new Error('La fecha de incidencia no es válida.');
    }
    if (body.start_date && !isValidDateStr(body.start_date)) {
      throw new Error('La fecha de inicio no es válida.');
    }
    if (body.end_date && !isValidDateStr(body.end_date)) {
      throw new Error('La fecha de fin no es válida.');
    }
    if (body.start_date && body.end_date && body.end_date < body.start_date) {
      throw new Error('La fecha de fin no puede ser anterior a la fecha de inicio.');
    }
    if (body.imss_photo && !isValidBase64Image(body.imss_photo)) {
      throw new Error('La fotografía del comprobante IMSS tiene un formato inválido o está corrupta.');
    }

    // Candado de 1 año para vacaciones
    if (body.reason === 'VACACIONES') {
      const elig = calcClientEligibility(emp?.hire_date);
      if (!elig.eligible) {
        if (!body.supervisor_password || body.supervisor_password !== supervisorPwd) {
          const err = new Error(`Se requiere contraseña de Recursos Humanos para autorizar vacaciones anticipadas a ${emp?.name || 'este colaborador'} (Ingreso: ${elig.hire_date_display || 'reciente'}).`);
          err.requires_password = true;
          throw err;
        }
      }
    }

    const now = new Date();
    const timestamp = `${now.toISOString().split('T')[0]} ${now.toLocaleTimeString('es-MX', { hour12: false })}`;

    const gasPayload = {
      accion: 'registrarIncidencia',
      action: 'registrarIncidencia',
      id: body.employee_id,
      employee_id: body.employee_id,
      codigo: emp ? emp.code : '',
      employee_code: emp ? emp.code : '',
      nombre: emp ? emp.name : '',
      employee_name: emp ? emp.name : '',
      departamento: emp ? emp.department : '',
      department: emp ? emp.department : '',
      absence_date: body.absence_date,
      fecha: body.absence_date,
      start_date: body.start_date || body.absence_date,
      fecha_inicio: body.start_date || body.absence_date,
      end_date: body.end_date || body.absence_date,
      fecha_fin: body.end_date || body.absence_date,
      reason: body.reason,
      motivo: body.reason,
      tipo: body.reason,
      notes: body.notes || '',
      notas: body.notes || '',
      imss_folio: body.imss_folio || '',
      imss_photo: body.imss_photo || '',
      foto_imss: body.imss_photo || '',
      vacation_days_used: body.vacation_days_used || (body.reason === 'VACACIONES' ? 1 : 0),
      dias_vacaciones: body.vacation_days_used || (body.reason === 'VACACIONES' ? 1 : 0),
      license_type: body.license_type || '',
      tipo_licencia: body.license_type || ''
    };

    let gasRes = {};
    try {
      const res = await fetchWithTimeout(GAS_BACKEND_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(gasPayload)
      }, 15000);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      gasRes = await res.json().catch(() => ({ status: 'success' }));
      invalidateGasReportsCache();
    } catch (err) {
      console.warn('Error al enviar incidencia a Apps Script (guardado en local):', err.message);
    }

    const newJust = {
      id: Date.now(),
      employee_id: body.employee_id,
      employee_name: emp ? emp.name : '',
      employee_code: emp ? emp.code : '',
      department: emp ? emp.department : '',
      position: emp ? emp.position : '',
      absence_date: body.absence_date,
      start_date: body.start_date || body.absence_date,
      end_date: body.end_date || body.absence_date,
      vacation_days_used: body.vacation_days_used || (body.reason === 'VACACIONES' ? 1 : 0),
      license_type: body.license_type || '',
      reason: body.reason,
      confirmed_by_employee: 1,
      confirmed_at: timestamp,
      imss_folio: body.imss_folio || '',
      imss_photo_path: body.imss_photo || null,
      notes: body.notes || ''
    };

    justs.unshift(newJust);
    localStorage.setItem('checador_justifications', JSON.stringify(justs));

    return {
      success: true,
      status: 'success',
      message: gasRes.message || 'Incidencia registrada con éxito',
      justification: newJust
    };
  }

  // 5. POST: Bajas directamente a Google Apps Script
  if (endpoint === '/api/employees/terminate' && method === 'POST') {
    const body = JSON.parse(options.body || '{}');
    const emp = emps.find(e => e.id === body.id);

    const gasPayload = {
      accion: 'registrarBaja',
      action: 'registrarBaja',
      id: body.id,
      employee_id: body.id,
      codigo: emp ? emp.code : '',
      employee_code: emp ? emp.code : '',
      nombre: emp ? emp.name : '',
      employee_name: emp ? emp.name : '',
      departamento: emp ? emp.department : '',
      department: emp ? emp.department : '',
      termination_date: body.termination_date,
      fecha_baja: body.termination_date,
      fecha: body.termination_date,
      termination_reason: body.termination_reason,
      motivo: body.termination_reason,
      motivo_baja: body.termination_reason,
      termination_notes: body.termination_notes || '',
      notas: body.termination_notes || '',
      resignation_photo: body.resignation_photo || '',
      foto_renuncia: body.resignation_photo || ''
    };

    let gasRes = {};
    try {
      const res = await fetch(GAS_BACKEND_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(gasPayload)
      });
      gasRes = await res.json().catch(() => ({ status: 'success' }));
    } catch (err) {
      console.warn('Error al enviar baja a Apps Script (guardado en local):', err.message);
    }

    if (emp) {
      emp.active = 0;
      emp.estatus = 'Inactivo';
      emp.termination_date = body.termination_date;
      emp.termination_reason = body.termination_reason;
      emp.termination_notes = body.termination_notes;
      localStorage.setItem('checador_employees', JSON.stringify(emps));
    }

    return {
      success: true,
      status: 'success',
      message: gasRes.message || 'Colaborador dado de baja correctamente'
    };
  }

  // 5b. POST: Reactivar colaborador existente enviando guardarPersonal con estatus: 'Activo'
  if (endpoint === '/api/employees/reactivate' && method === 'POST') {
    const body = JSON.parse(options.body || '{}');
    const allEmps = employeesList.length > 0 ? employeesList : emps;
    const emp = allEmps.find(e => String(e.id) === String(body.id));
    if (!emp) {
      throw new Error('No se encontró el colaborador para reactivar.');
    }

    const gasPayload = {
      accion: 'guardarPersonal',
      action: 'guardarPersonal',
      idEmpleado: emp.id,
      id: emp.id,
      nombre: emp.nombre || emp.name || '',
      puesto: emp.puesto || emp.position || '',
      sucursal: emp.sucursal || emp.department || '',
      pin: emp.pin !== undefined ? String(emp.pin) : (emp.kiosk_password || ''),
      rol: emp.rol || '',
      estatus: 'Activo'
    };

    const res = await fetch(GAS_BACKEND_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(gasPayload)
    });
    if (!res.ok) {
      throw new Error(`Error HTTP ${res.status} al reactivar en Google Sheets.`);
    }
    const gasRes = await res.json();
    if (gasRes.status !== 'success' && !gasRes.success) {
      throw new Error(gasRes.message || gasRes.error || 'Google Apps Script rechazó la reactivación.');
    }

    emp.active = 1;
    emp.estatus = 'Activo';
    const localIdx = emps.findIndex(e => String(e.id) === String(emp.id));
    if (localIdx >= 0) {
      emps[localIdx].active = 1;
      emps[localIdx].estatus = 'Activo';
      localStorage.setItem('checador_employees', JSON.stringify(emps));
    }

    return {
      success: true,
      status: 'success',
      message: gasRes.message || 'Colaborador reactivado correctamente'
    };
  }

  // 5c. POST: Agregar colaborador enviando guardarPersonal (no agregar al estado local hasta que GAS responda éxito)
  if (endpoint === '/api/employees' && method === 'POST') {
    const body = JSON.parse(options.body || '{}');
    const empId = body.code || body.idEmpleado || body.id || `EMP-${Date.now()}`;
    const gasPayload = {
      accion: 'guardarPersonal',
      action: 'guardarPersonal',
      idEmpleado: empId,
      id: empId,
      nombre: body.name || body.nombre || '',
      puesto: body.position || body.puesto || '',
      sucursal: body.department || body.sucursal || '',
      pin: body.kiosk_password || body.pin || '',
      rol: body.rol || '',
      estatus: 'Activo',
      fechaIngreso: body.hire_date || new Date().toISOString().split('T')[0],
      diasDerechoLFT: body.vacation_days_total || 12
    };

    const res = await fetch(GAS_BACKEND_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(gasPayload)
    });
    if (!res.ok) {
      throw new Error(`Error HTTP ${res.status} al guardar en Google Sheets.`);
    }
    const gasRes = await res.json();
    if (gasRes.status !== 'success' && !gasRes.success) {
      throw new Error(gasRes.message || gasRes.error || 'Google Apps Script rechazó el guardado del colaborador.');
    }

    const newEmp = {
      id: gasRes.id || empId,
      code: String(gasRes.id || empId),
      name: gasPayload.nombre,
      nombre: gasPayload.nombre,
      department: gasPayload.sucursal,
      sucursal: gasPayload.sucursal,
      position: gasPayload.puesto,
      puesto: gasPayload.puesto,
      pin: gasPayload.pin,
      rol: gasPayload.rol,
      estatus: 'Activo',
      active: 1,
      vacation_days_total: gasPayload.diasDerechoLFT,
      hire_date: gasPayload.fechaIngreso,
      kiosk_authorized: gasPayload.pin ? 1 : 0,
      kiosk_password: gasPayload.pin
    };

    emps.push(newEmp);
    localStorage.setItem('checador_employees', JSON.stringify(emps));
    return { success: true, status: 'success', employee: newEmp, message: gasRes.message || 'Colaborador guardado con éxito' };
  }

  // 5d. POST: Actualizar colaborador enviando guardarPersonal
  if (endpoint === '/api/employees/update' && method === 'POST') {
    const body = JSON.parse(options.body || '{}');
    const allEmps = employeesList.length > 0 ? employeesList : emps;
    const existing = allEmps.find(e => String(e.id) === String(body.id));
    const estatusVal = (body.active === 0 || body.active === '0') ? 'Inactivo' : 'Activo';

    const gasPayload = {
      accion: 'guardarPersonal',
      idEmpleado: body.id,
      id: body.id,
      nombre: body.name || '',
      puesto: body.position || '',
      sucursal: body.department || '',
      pin: body.kiosk_password || (existing ? existing.pin : '') || '',
      rol: (existing ? existing.rol : '') || '',
      estatus: estatusVal,
      fechaIngreso: body.hire_date || (existing ? existing.hire_date : '') || '',
      diasDerechoLFT: body.vacation_days_total || 12
    };

    const res = await fetch(GAS_BACKEND_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(gasPayload)
    });
    if (!res.ok) {
      throw new Error(`Error HTTP ${res.status} al actualizar en Google Sheets.`);
    }
    const gasRes = await res.json();
    if (gasRes.status !== 'success' && !gasRes.success) {
      throw new Error(gasRes.message || gasRes.error || 'Google Apps Script rechazó la actualización.');
    }

    const idx = emps.findIndex(e => String(e.id) === String(body.id));
    if (idx >= 0) {
      emps[idx] = {
        ...emps[idx],
        name: gasPayload.nombre,
        nombre: gasPayload.nombre,
        department: gasPayload.sucursal,
        sucursal: gasPayload.sucursal,
        position: gasPayload.puesto,
        puesto: gasPayload.puesto,
        pin: gasPayload.pin,
        kiosk_password: gasPayload.pin,
        kiosk_authorized: gasPayload.pin ? 1 : 0,
        estatus: estatusVal,
        active: estatusVal === 'Activo' ? 1 : 0,
        hire_date: gasPayload.fechaIngreso,
        vacation_days_total: gasPayload.diasDerechoLFT
      };
      localStorage.setItem('checador_employees', JSON.stringify(emps));
    }

    return { success: true, status: 'success', message: gasRes.message || 'Colaborador actualizado con éxito' };
  }

  // 5e. GET: Reportes y Auditoría desde Google Apps Script (si el backend expone asistencias/incidencias)
  if (endpoint.startsWith('/api/reports') && method === 'GET') {
    const localRes = handleOfflineFallback(endpoint, options);
    const localRecords = localRes.records || [];
    try {
      const urlParams = new URLSearchParams(endpoint.split('?')[1] || '');
      const from = urlParams.get('date_from') || '';
      const to = urlParams.get('date_to') || '';
      const empId = urlParams.get('employee_id') || '0';

      const queryTo = to ? getNextCalendarDateKey(to) : '';
      const cacheKey = `${from}|${queryTo}`;
      let data = null;

      if (gasReportsCache.data && gasReportsCache.key === cacheKey && (Date.now() - gasReportsCache.timestamp) < GAS_REPORTS_CACHE_TTL_MS) {
        data = gasReportsCache.data;
      } else {
        const res = await fetchWithTimeout(`${GAS_BACKEND_URL}?accion=obtenerReportes&date_from=${encodeURIComponent(from)}&date_to=${encodeURIComponent(queryTo)}`, {
          method: 'GET',
          cache: 'no-cache'
        }, 12000);
        if (res.ok) {
          data = await res.json().catch(() => null);
          if (data && data.status === 'success') {
            gasReportsCache = { key: cacheKey, timestamp: Date.now(), data };
          }
        }
      }

      if (data && data.status === 'success') {
          const remoteAtts = Array.isArray(data.asistencias) ? data.asistencias : (Array.isArray(data.registros) ? data.registros : []);
          const remoteJusts = Array.isArray(data.incidencias) ? data.incidencias : [];
          const allEmps = employeesList.length > 0 ? employeesList : emps;

          const mappedAtts = remoteAtts.map((a, idx) => {
            const empObj = allEmps.find(e => String(e.id) === String(a.idEmpleado || a.employee_id || a.id));
            const rawDate = String(a.fecha || a.record_date || '').split('T')[0];
            const rawTime = String(a.hora || a.record_time || '');
            const ts = a.timestamp || (rawDate && rawTime ? `${rawDate} ${rawTime}` : rawDate);
            return {
              category: 'ASISTENCIA',
              id: a.id || `gas_att_${idx}`,
              record_type: a.tipoEvento || a.tipo || a.record_type || 'ENTRADA',
              timestamp: ts,
              record_date: rawDate || (ts ? ts.split(' ')[0] : ''),
              record_time: rawTime || (ts ? (ts.split(' ')[1] || '') : ''),
              photo_path: a.urlFoto || a.foto || a.photo_path || '',
              notes: a.notas || a.notes || '',
              employee_id: a.idEmpleado || a.employee_id || '',
              employee_code: String(a.idEmpleado || a.employee_id || (empObj ? empObj.code : '')),
              employee_name: a.nombre || (empObj ? empObj.name : ''),
              department: a.sucursal || (empObj ? empObj.sucursal : ''),
              position: empObj ? empObj.position : ''
            };
          });

          const mappedJusts = remoteJusts.map((j, idx) => {
            const empObj = allEmps.find(e => String(e.id) === String(j.idEmpleado || j.employee_id || j.id));
            const rawDate = String(j.fecha || j.absence_date || '').split('T')[0];
            return {
              category: 'JUSTIFICACION',
              id: j.id || `gas_just_${idx}`,
              record_type: 'JUSTIFICACION_DIA',
              timestamp: j.timestamp || rawDate,
              record_date: rawDate,
              record_time: j.hora || '',
              photo_path: j.urlFoto || j.foto_imss || j.imss_photo_path || '',
              notes: j.notas || j.notes || '',
              employee_id: j.idEmpleado || j.employee_id || '',
              employee_code: String(j.idEmpleado || j.employee_id || (empObj ? empObj.code : '')),
              employee_name: j.nombre || (empObj ? empObj.name : ''),
              department: j.sucursal || (empObj ? empObj.sucursal : ''),
              position: empObj ? empObj.position : '',
              reason: j.motivo || j.tipo || j.reason || 'INCIDENCIA',
              imss_folio: j.imss_folio || '',
              imss_photo_path: j.urlFoto || j.foto_imss || ''
            };
          });

          let combined = [...mappedAtts, ...mappedJusts];
          if (combined.length > 0) {
            if (from || to) {
              combined = combined.filter(r => isRecordInOperationalRange(r, from || to, to || from));
            }
            if (empId && empId !== '0') combined = combined.filter(r => String(r.employee_id) === String(empId));
            combined.sort((a, b) => String(b.timestamp || b.record_date).localeCompare(String(a.timestamp || a.record_date)));
            return { success: true, records: combined };
          }
      }
    } catch (err) {
      console.warn('Error consultando reportes en Apps Script (usando local):', err.message);
    }
    return { success: true, records: localRecords };
  }

  // 5b. GET: Resumen diario en vivo desde Google Sheets + personal cargado (corte 03:00 AM)
  if (endpoint.startsWith('/api/summary') && method === 'GET') {
    const today = getOperationalDateKey();
    const allEmps = employeesList.length > 0 ? employeesList : emps;
    try {
      const reportsRes = await apiRequest(`/api/reports?date_from=${today}&date_to=${today}&employee_id=0`);
      const records = (reportsRes && Array.isArray(reportsRes.records)) ? reportsRes.records : [];
      return {
        success: true,
        stats: computeSummaryFromRecords(records, allEmps, today)
      };
    } catch (err) {
      console.warn('Error calculando resumen desde Apps Script:', err.message);
    }
  }

  // 6. Resto de peticiones administrativas y fallback resiliente
  try {
    options.headers = options.headers || {};
    if (adminPinSession) {
      options.headers['X-Admin-PIN'] = adminPinSession;
    }
  } catch (err) {
    // Continuar
  }

  return handleOfflineFallback(endpoint, options);
}

function calcClientEligibility(hireDateStr) {
  if (!hireDateStr) return { eligible: true, seniority_text: 'Sin fecha' };
  const hire = new Date(hireDateStr);
  const now = new Date();
  const anniversary = new Date(hire);
  anniversary.setFullYear(hire.getFullYear() + 1);

  const eligible = now >= anniversary;
  const diffDays = Math.floor((now - hire) / (1000 * 60 * 60 * 24));
  const diffMonths = Math.floor(diffDays / 30.44);

  let text = '';
  if (diffMonths < 1) text = `Menos de 1 mes (${diffDays} días)`;
  else if (diffMonths < 12) text = `${diffMonths} meses cumplidos`;
  else {
    const years = Math.floor(diffMonths / 12);
    const rem = diffMonths % 12;
    text = rem > 0 ? `${years} año(s) y ${rem} mes(es)` : `${years} año(s)`;
  }

  return {
    eligible: eligible,
    hire_date_display: hire.toLocaleDateString('es-MX'),
    anniversary_date: anniversary.toISOString().split('T')[0],
    anniversary_display: anniversary.toLocaleDateString('es-MX'),
    seniority_text: text,
    requires_authorization: !eligible
  };
}

function handleOfflineFallback(endpoint, options) {
  const method = (options.method || 'GET').toUpperCase();
  const emps = JSON.parse(localStorage.getItem('checador_employees') || '[]');
  const atts = JSON.parse(localStorage.getItem('checador_attendance') || '[]');
  const justs = JSON.parse(localStorage.getItem('checador_justifications') || '[]');
  let supervisorPwd = localStorage.getItem('checador_supervisor_pwd') || 'admin123';

  if (endpoint.startsWith('/api/settings/password')) {
    if (method === 'POST') {
      const body = JSON.parse(options.body || '{}');
      if (body.current_password !== supervisorPwd) {
        throw new Error('Contraseña actual de supervisor incorrecta');
      }
      localStorage.setItem('checador_supervisor_pwd', body.new_password);
      return { success: true, message: 'Contraseña actualizada' };
    }
    return { success: true, default: (supervisorPwd === 'admin123') };
  }

  if (endpoint.startsWith('/api/employees')) {
    if (method === 'GET') {
      return { success: true, employees: emps };
    } else if (method === 'POST') {
      const body = JSON.parse(options.body || '{}');
      const newId = (emps[emps.length - 1]?.id || 0) + 1;
      const newEmp = {
        id: newId,
        code: body.code,
        name: body.name,
        department: body.department,
        position: body.position,
        vacation_days_total: body.vacation_days_total || 12,
        hire_date: body.hire_date || new Date().toISOString().split('T')[0]
      };
      emps.push(newEmp);
      localStorage.setItem('checador_employees', JSON.stringify(emps));
      return { success: true, employee: newEmp };
    }
  }

  if (endpoint.startsWith('/api/employee_status')) {
    const urlParams = new URLSearchParams(endpoint.split('?')[1]);
    const empId = urlParams.get('employee_id') || '';
    const today = getOperationalDateKey();
    const yesterday = getPreviousCalendarDateKey(today);

    const lastRecord = atts
      .filter(a => String(a.employee_id) === String(empId) && getRecordOperationalDateKey({
        category: 'ASISTENCIA',
        timestamp: a.timestamp,
        record_date: String(a.timestamp || '').split(' ')[0],
        record_time: String(a.timestamp || '').split(' ')[1] || ''
      }) === today)
      .sort((a, b) => String(b.timestamp || '').localeCompare(String(a.timestamp || '')))[0] || null;

    const todayJustification = justs
      .find(j => String(j.employee_id) === String(empId) && (j.absence_date === today || (j.start_date <= today && j.end_date >= today))) || null;

    const yesterdayAtt = atts.filter(a => String(a.employee_id) === String(empId) && getRecordOperationalDateKey({
      category: 'ASISTENCIA',
      timestamp: a.timestamp,
      record_date: String(a.timestamp || '').split(' ')[0],
      record_time: String(a.timestamp || '').split(' ')[1] || ''
    }) === yesterday).length;
    const yesterdayJust = justs.find(j => String(j.employee_id) === String(empId) && (j.absence_date === yesterday || (j.start_date <= yesterday && j.end_date >= yesterday)));
    const missingYesterday = (atts.length > 0 || justs.length > 0) ? (yesterdayAtt === 0 && !yesterdayJust) : false;

    const emp = emps.find(e => String(e.id) === String(empId));
    const totalVac = emp?.vacation_days_total || 12;
    const usedVac = justs.filter(j => String(j.employee_id) === String(empId) && j.reason === 'VACACIONES').reduce((acc, curr) => acc + (curr.vacation_days_used || 0), 0);
    const eligibility = calcClientEligibility(emp?.hire_date);

    return {
      success: true,
      last_record: lastRecord,
      today_justification: todayJustification,
      missing_yesterday: missingYesterday,
      yesterday_date: yesterday,
      yesterday_display: `Ayer (${yesterday})`,
      vacation_summary: {
        total: totalVac,
        used: usedVac,
        available: Math.max(totalVac - usedVac, 0),
        hire_date: emp?.hire_date,
        eligibility: eligibility
      }
    };
  }

  if (endpoint === '/api/checkin' && method === 'POST') {
    const body = JSON.parse(options.body || '{}');
    const emp = emps.find(e => String(e.id) === String(body.employee_id));
    const now = new Date();
    const timestamp = `${getLocalDateKey(now)} ${now.toLocaleTimeString('es-MX', { hour12: false })}`;
    const newRecord = {
      id: Date.now(),
      employee_id: body.employee_id,
      employee_name: emp ? emp.name : '',
      employee_code: emp ? emp.code : '',
      department: emp ? emp.department : '',
      position: emp ? emp.position : '',
      record_type: body.record_type,
      timestamp: timestamp,
      photo_path: body.photo,
      notes: body.notes || ''
    };
    atts.unshift(newRecord);
    localStorage.setItem('checador_attendance', JSON.stringify(atts));
    return { success: true, record: newRecord };
  }

  if (endpoint === '/api/justification' && method === 'POST') {
    const body = JSON.parse(options.body || '{}');
    const allEmps = employeesList.length > 0 ? employeesList : emps;
    const emp = allEmps.find(e => String(e.id) === String(body.employee_id));
    if (!emp) {
      throw new Error('No se encontró el colaborador seleccionado.');
    }

    if (!isValidDateStr(body.absence_date)) {
      throw new Error('La fecha de incidencia no es válida.');
    }
    if (body.start_date && !isValidDateStr(body.start_date)) {
      throw new Error('La fecha de inicio no es válida.');
    }
    if (body.end_date && !isValidDateStr(body.end_date)) {
      throw new Error('La fecha de fin no es válida.');
    }
    if (body.start_date && body.end_date && body.end_date < body.start_date) {
      throw new Error('La fecha de fin no puede ser anterior a la fecha de inicio.');
    }
    if (body.imss_photo && !isValidBase64Image(body.imss_photo)) {
      throw new Error('La fotografía del comprobante IMSS tiene un formato inválido o está corrupta.');
    }

    // Check 1 year vacation rule in local mode
    if (body.reason === 'VACACIONES') {
      const elig = calcClientEligibility(emp?.hire_date);
      if (!elig.eligible) {
        if (!body.supervisor_password || body.supervisor_password !== supervisorPwd) {
          const err = new Error(`Se requiere contraseña de Recursos Humanos para autorizar vacaciones anticipadas a ${emp?.name} (Ingreso: ${elig.hire_date_display}).`);
          err.requires_password = true;
          throw err;
        }
      }
    }

    const now = new Date();
    const timestamp = `${now.toISOString().split('T')[0]} ${now.toLocaleTimeString('es-MX', { hour12: false })}`;
    const newJust = {
      id: Date.now(),
      employee_id: body.employee_id,
      employee_name: emp ? emp.name : '',
      employee_code: emp ? emp.code : '',
      department: emp ? emp.department : '',
      position: emp ? emp.position : '',
      absence_date: body.absence_date,
      start_date: body.start_date || body.absence_date,
      end_date: body.end_date || body.absence_date,
      vacation_days_used: body.vacation_days_used || (body.reason === 'VACACIONES' ? 1 : 0),
      license_type: body.license_type || '',
      reason: body.reason,
      confirmed_by_employee: 1,
      confirmed_at: timestamp,
      imss_folio: body.imss_folio || '',
      imss_photo_path: body.imss_photo || null,
      notes: body.notes || ''
    };
    justs.unshift(newJust);
    localStorage.setItem('checador_justifications', JSON.stringify(justs));
    return { success: true, justification: newJust };
  }

  if (endpoint.startsWith('/api/vacations')) {
    if (method === 'GET') {
      const list = emps.map(emp => {
        const history = justs
          .filter(j => j.employee_id === emp.id && j.reason === 'VACACIONES')
          .sort((a, b) => (b.start_date || '').localeCompare(a.start_date || ''));
        const used = history.reduce((sum, h) => sum + (h.vacation_days_used || 0), 0);
        const total = emp.vacation_days_total || 12;
        const eligibility = calcClientEligibility(emp.hire_date);

        return {
          ...emp,
          vacation_days_used: used,
          vacation_days_available: Math.max(total - used, 0),
          eligibility: eligibility,
          history: history
        };
      });
      return { success: true, employees_vacations: list };
    } else if (method === 'POST') {
      const body = JSON.parse(options.body || '{}');
      const emp = emps.find(e => e.id === body.employee_id);
      if (emp) {
        emp.vacation_days_total = body.vacation_days_total;
        localStorage.setItem('checador_employees', JSON.stringify(emps));
      }
      return { success: true, message: 'Días actualizados' };
    }
  }

  if (endpoint.startsWith('/api/reports')) {
    const urlParams = new URLSearchParams(endpoint.split('?')[1]);
    const from = urlParams.get('date_from');
    const to = urlParams.get('date_to');
    const empId = urlParams.get('employee_id') || '0';

    const formattedAtts = atts.map(a => ({
      category: 'ASISTENCIA',
      id: a.id,
      record_type: a.record_type,
      timestamp: a.timestamp,
      record_date: a.timestamp.split(' ')[0],
      record_time: a.timestamp.split(' ')[1] || '',
      photo_path: a.photo_path,
      notes: a.notes,
      employee_id: a.employee_id,
      employee_code: a.employee_code,
      employee_name: a.employee_name,
      department: a.department,
      position: a.position
    }));

    const formattedJusts = justs.map(j => ({
      category: 'JUSTIFICACION',
      id: j.id,
      record_type: 'JUSTIFICACION_DIA',
      timestamp: j.confirmed_at,
      record_date: j.absence_date,
      record_time: j.confirmed_at ? j.confirmed_at.split(' ')[1] : '',
      photo_path: j.imss_photo_path,
      notes: j.notes,
      employee_id: j.employee_id,
      employee_code: j.employee_code,
      employee_name: j.employee_name,
      department: j.department,
      position: j.position,
      reason: j.reason,
      imss_folio: j.imss_folio,
      imss_photo_path: j.imss_photo_path,
      start_date: j.start_date,
      end_date: j.end_date,
      vacation_days_used: j.vacation_days_used,
      license_type: j.license_type
    }));

    let combined = [...formattedAtts, ...formattedJusts];
    if (from || to) {
      combined = combined.filter(r => isRecordInOperationalRange(r, from || to, to || from));
    }
    if (empId && empId !== '0') combined = combined.filter(r => String(r.employee_id) === String(empId));

    combined.sort((a, b) => (b.timestamp || b.record_date).localeCompare(a.timestamp || a.record_date));

    return { success: true, records: combined };
  }

  if (endpoint.startsWith('/api/summary')) {
    const today = getOperationalDateKey();
    const allEmps = employeesList.length > 0 ? employeesList : emps;
    const todayAtts = atts.filter(a => getRecordOperationalDateKey({
      category: 'ASISTENCIA',
      timestamp: a.timestamp,
      record_date: String(a.timestamp || '').split(' ')[0],
      record_time: String(a.timestamp || '').split(' ')[1] || ''
    }) === today);
    const todayJusts = justs.filter(j => j.absence_date === today || (j.start_date <= today && j.end_date >= today));
    const activeCount = allEmps.filter(e => isEmployeeActive(e)).length || allEmps.length;

    return {
      success: true,
      stats: {
        total_employees: activeCount,
        entradas: new Set(todayAtts.filter(a => a.record_type === 'ENTRADA').map(a => String(a.employee_id))).size,
        comidas: todayAtts.filter(a => ['SALIDA_COMIDA', 'REGRESO_COMIDA'].includes(a.record_type)).length,
        salidas: new Set(todayAtts.filter(a => a.record_type === 'SALIDA').map(a => String(a.employee_id))).size,
        imss: todayJusts.filter(j => j.reason === 'INCAPACIDAD_IMSS').length,
        descanso: todayJusts.filter(j => j.reason === 'DESCANSO').length,
        faltas: todayJusts.filter(j => j.reason === 'FALTA').length,
        vacaciones: todayJusts.filter(j => j.reason === 'VACACIONES').length,
        licencias: todayJusts.filter(j => j.reason === 'LICENCIA').length
      }
    };
  }

  if (endpoint === '/api/admin/login' && method === 'POST') {
    const body = JSON.parse(options.body || '{}');
    const storedPin = localStorage.getItem('checador_admin_pin') || MASTER_EMERGENCY_PIN;
    if (body.pin === storedPin || body.pin === MASTER_EMERGENCY_PIN) {
      return { success: true, message: 'Acceso autorizado' };
    }
    throw new Error('PIN de Administrador incorrecto.');
  }

  if (endpoint === '/api/admin/change_pin' && method === 'POST') {
    const body = JSON.parse(options.body || '{}');
    const storedPin = localStorage.getItem('checador_admin_pin') || MASTER_EMERGENCY_PIN;
    if (body.current_pin !== storedPin && body.current_pin !== MASTER_EMERGENCY_PIN) {
      throw new Error('PIN actual incorrecto.');
    }
    localStorage.setItem('checador_admin_pin', body.new_pin);
    return { success: true, message: 'PIN de Administrador actualizado.' };
  }

  if (endpoint === '/api/kiosk/authorized_staff' && method === 'GET') {
    const allEmps = employeesList.length > 0 ? employeesList : emps;
    const staff = allEmps.filter(e =>
      isEmployeeActive(e) &&
      (e.kiosk_authorized === 1 || e.kiosk_authorized === '1' || e.kiosk_authorized === true)
    );
    return { success: true, staff };
  }

  if (endpoint === '/api/kiosk/login' && method === 'POST') {
    const body = JSON.parse(options.body || '{}');
    const storedPin = localStorage.getItem('checador_admin_pin') || MASTER_EMERGENCY_PIN;
    if (String(body.employee_id) === '0') {
      if (body.password === storedPin || body.password === MASTER_EMERGENCY_PIN) {
        return { success: true, authorized_by: 'Administrador General / Dueño' };
      }
      throw new Error('PIN Maestro de Administrador incorrecto.');
    }
    const allEmps = employeesList.length > 0 ? employeesList : emps;
    const emp = allEmps.find(e => String(e.id) === String(body.employee_id));
    if (!emp) {
      throw new Error('Colaborador no encontrado.');
    }
    const matchesPlain = emp.kiosk_password && body.password === emp.kiosk_password;
    const matchesHash = emp.kiosk_pin_hash && hashKioskPin(body.password) === emp.kiosk_pin_hash;
    if (matchesPlain || matchesHash) {
      return { success: true, authorized_by: `${emp.name} (${emp.position})` };
    }
    throw new Error('Contraseña asignada incorrecta.');
  }

  return { success: false, error: 'Endpoint no reconocido' };
}

/* ============================================================== */
/* 1. CLOCK & FEEDBACK                                            */
/* ============================================================== */
function initLiveClock() {
  const clockEl = document.getElementById('liveClock');
  const clockMobile = document.getElementById('liveClockMobile');
  const dateEl = document.getElementById('liveDate');
  let activeOperationalDay = getOperationalDateKey();

  function update() {
    const now = new Date();
    const timeStr = now.toLocaleTimeString('es-MX', { hour12: false });
    if (clockEl) clockEl.textContent = timeStr;
    if (clockMobile) clockMobile.textContent = timeStr.slice(0, 5);
    
    if (dateEl) {
      const options = { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' };
      dateEl.textContent = now.toLocaleDateString('es-MX', options);
    }

    // Reinicio automático a las 03:00 AM cuando cambia el día operativo
    const currentOpDay = getOperationalDateKey(now);
    if (currentOpDay !== activeOperationalDay) {
      activeOperationalDay = currentOpDay;
      initDefaultDates();
      loadSummaryStats();
      if (currentTab === 'reportes') {
        loadReports();
      }
    }
  }

  update();
  setInterval(update, 1000);
}

function playBeep(success = true) {
  try {
    if (!audioContext) {
      audioContext = new (window.AudioContext || window.webkitAudioContext)();
    }
    const osc = audioContext.createOscillator();
    const gain = audioContext.createGain();
    osc.connect(gain);
    gain.connect(audioContext.destination);

    if (success) {
      osc.frequency.setValueAtTime(587.33, audioContext.currentTime);
      osc.frequency.setValueAtTime(880, audioContext.currentTime + 0.1);
      gain.gain.setValueAtTime(0.2, audioContext.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, audioContext.currentTime + 0.3);
      osc.start();
      osc.stop(audioContext.currentTime + 0.3);
    } else {
      osc.frequency.setValueAtTime(300, audioContext.currentTime);
      gain.gain.setValueAtTime(0.25, audioContext.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, audioContext.currentTime + 0.25);
      osc.start();
      osc.stop(audioContext.currentTime + 0.25);
    }
  } catch (e) {}
}

/* ============================================================== */
/* 2. CAMERA MANAGEMENT                                           */
/* ============================================================== */
async function initCamera() {
  const video = document.getElementById('videoFeed');
  const overlay = document.getElementById('camOverlay');
  const overlayText = document.getElementById('camOverlayText');
  const statusEl = document.getElementById('camStatus');

  stopCamera();

  try {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('Navegador no soporta acceso directo a cámara WebRTC');
    }

    const constraints = {
      video: {
        facingMode: currentFacingMode,
        width: { ideal: 1280, min: 640 },
        height: { ideal: 720, min: 480 }
      },
      audio: false
    };

    mediaStream = await navigator.mediaDevices.getUserMedia(constraints);
    video.srcObject = mediaStream;

    if (currentFacingMode === 'user') {
      video.classList.add('mirror-mode');
    } else {
      video.classList.remove('mirror-mode');
    }

    await video.play();

    overlay.classList.add('hidden');
    statusEl.innerHTML = `<i class="fa-solid fa-circle-check text-emerald-400 mr-1"></i> Cámara activa (${currentFacingMode === 'user' ? 'Frontal' : 'Trasera'})`;
    startFaceDetectionLoop();
  } catch (err) {
    console.warn('Camera error:', err);
    overlay.classList.remove('hidden');
    let friendlyReason = 'No se pudo iniciar la cámara del dispositivo.';
    if (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError') {
      friendlyReason = 'Permiso de cámara denegado. Habilita el acceso a la cámara en los ajustes del navegador/iPad.';
    } else if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
      friendlyReason = 'No se detectó ninguna cámara disponible en este dispositivo.';
    } else if (err.name === 'NotReadableError' || err.name === 'TrackStartError') {
      friendlyReason = 'La cámara está siendo utilizada por otra aplicación.';
    } else if (err.message) {
      friendlyReason = escapeHtml(err.message);
    }

    overlayText.innerHTML = `
      <span class="font-semibold text-amber-300">${friendlyReason}</span><br>
      <span class="text-[11px] text-slate-400">Puedes reintentar o usar el botón para capturar una fotografía manualmente.</span>
      <div class="mt-2">
        <button type="button" onclick="initCamera()" class="inline-flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-semibold px-3 py-1.5 rounded-lg border border-slate-600 transition">
          <i class="fa-solid fa-rotate-right"></i> Reintentar cámara
        </button>
      </div>`;
    statusEl.innerHTML = `<i class="fa-solid fa-camera text-amber-400 mr-1"></i> Modo captura manual`;
  }
}

let faceDetectorInstance = null;
let faceDetectorInitPromise = null;
let faceDetectorReady = false;
let faceDetectionRafId = null;
let lastFaceDetectTime = 0;
let lastVideoTime = -1;
let isFaceCentered = false;
let centeredFrameStreak = 0;
let faceGuideMessage = 'Encuadra tu rostro aquí';

function updateFaceGuideUI(state, label) {
  faceGuideMessage = label;
  const guide = document.getElementById('faceGuide');
  if (!guide) return;
  guide.setAttribute('data-label', label);
  guide.classList.remove('is-centered', 'is-adjusting');
  if (state === 'centered') {
    guide.classList.add('is-centered');
  } else if (state === 'adjusting') {
    guide.classList.add('is-adjusting');
  }
}

async function initFaceDetector() {
  if (faceDetectorInstance) return faceDetectorInstance;
  if (faceDetectorInitPromise) return faceDetectorInitPromise;

  faceDetectorInitPromise = (async () => {
    try {
      const vision = await import('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs');
      const filesetResolver = await vision.FilesetResolver.forVisionTasks(
        'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm'
      );
      const modelUrl = 'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite';
      try {
        faceDetectorInstance = await vision.FaceDetector.createFromOptions(filesetResolver, {
          baseOptions: { modelAssetPath: modelUrl, delegate: 'GPU' },
          runningMode: 'VIDEO',
          minDetectionConfidence: 0.6
        });
      } catch (gpuErr) {
        faceDetectorInstance = await vision.FaceDetector.createFromOptions(filesetResolver, {
          baseOptions: { modelAssetPath: modelUrl, delegate: 'CPU' },
          runningMode: 'VIDEO',
          minDetectionConfidence: 0.6
        });
      }
      faceDetectorReady = true;
      return faceDetectorInstance;
    } catch (err) {
      console.warn('Detección facial no disponible (modo manual activo):', err.message);
      faceDetectorReady = false;
      updateFaceGuideUI('idle', 'Encuadra tu rostro aquí');
      return null;
    }
  })();

  return faceDetectorInitPromise;
}

function evaluateFaceCentering(detections, video) {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  const rw = video.clientWidth || vw;
  const rh = video.clientHeight || vh;
  if (!vw || !vh || !rw || !rh) {
    isFaceCentered = false;
    centeredFrameStreak = 0;
    return;
  }

  if (!detections || detections.length === 0) {
    isFaceCentered = false;
    centeredFrameStreak = 0;
    updateFaceGuideUI('idle', 'Coloca tu rostro en el círculo');
    return;
  }

  // Pick largest detected face
  const primary = detections.reduce((best, curr) => {
    const areaBest = (best.boundingBox?.width || 0) * (best.boundingBox?.height || 0);
    const areaCurr = (curr.boundingBox?.width || 0) * (curr.boundingBox?.height || 0);
    return areaCurr > areaBest ? curr : best;
  });

  const box = primary.boundingBox;
  if (!box) {
    isFaceCentered = false;
    centeredFrameStreak = 0;
    return;
  }

  // Map video coordinates through object-fit: cover
  const scale = Math.max(rw / vw, rh / vh);
  const offsetX = (vw * scale - rw) / 2;
  const offsetY = (vh * scale - rh) / 2;
  const isMirrored = video.classList.contains('mirror-mode');

  const rawCx = ((box.originX + box.width / 2) * scale - offsetX) / rw;
  const cx = isMirrored ? (1 - rawCx) : rawCx;
  const cy = ((box.originY + box.height / 2) * scale - offsetY) / rh;
  const faceH = (box.height * scale) / rh;

  if (faceH < 0.22) {
    isFaceCentered = false;
    centeredFrameStreak = 0;
    updateFaceGuideUI('adjusting', 'Acércate un poco más');
    return;
  }
  if (faceH > 0.72) {
    isFaceCentered = false;
    centeredFrameStreak = 0;
    updateFaceGuideUI('adjusting', 'Aléjate un poco');
    return;
  }

  const dx = cx - 0.5;
  const dy = cy - 0.5;
  if (Math.abs(dx) > 0.12 || Math.abs(dy) > 0.14) {
    isFaceCentered = false;
    centeredFrameStreak = 0;
    if (Math.abs(dx) > Math.abs(dy)) {
      updateFaceGuideUI('adjusting', dx < 0 ? 'Muévete a la derecha' : 'Muévete a la izquierda');
    } else {
      updateFaceGuideUI('adjusting', dy < 0 ? 'Baja un poco el rostro' : 'Sube un poco el rostro');
    }
    return;
  }

  centeredFrameStreak += 1;
  if (centeredFrameStreak >= 2) {
    isFaceCentered = true;
    updateFaceGuideUI('centered', '¡Rostro centrado! Listo');
  } else {
    updateFaceGuideUI('adjusting', 'Mantén tu rostro quieto...');
  }
}

function stopFaceDetectionLoop() {
  if (faceDetectionRafId !== null) {
    cancelAnimationFrame(faceDetectionRafId);
    faceDetectionRafId = null;
  }
  isFaceCentered = false;
  centeredFrameStreak = 0;
  lastVideoTime = -1;
}

async function startFaceDetectionLoop() {
  stopFaceDetectionLoop();
  const detector = await initFaceDetector();
  if (!detector) return;

  const loop = (now) => {
    const video = document.getElementById('videoFeed');
    const overlay = document.getElementById('camOverlay');
    const isLive = video && mediaStream && video.readyState >= 2 && video.videoWidth > 0 &&
      !capturedSnapshotBase64 && (!overlay || overlay.classList.contains('hidden'));

    if (isLive && now - lastFaceDetectTime >= 100 && video.currentTime !== lastVideoTime) {
      lastFaceDetectTime = now;
      lastVideoTime = video.currentTime;
      try {
        const result = detector.detectForVideo(video, now);
        evaluateFaceCentering(result.detections, video);
      } catch (e) {
        // Ignore transient frame errors
      }
    }

    if (mediaStream) {
      faceDetectionRafId = requestAnimationFrame(loop);
    } else {
      faceDetectionRafId = null;
    }
  };

  faceDetectionRafId = requestAnimationFrame(loop);
}

function stopCamera() {
  stopFaceDetectionLoop();
  if (mediaStream) {
    mediaStream.getTracks().forEach(track => track.stop());
    mediaStream = null;
  }
  const video = document.getElementById('videoFeed');
  if (video && video.srcObject) {
    video.srcObject = null;
  }
}

function toggleCameraFacing() {
  currentFacingMode = (currentFacingMode === 'user') ? 'environment' : 'user';
  resetToLiveCamera();
  initCamera();
}

function triggerShutterFlash() {
  const flash = document.getElementById('cameraFlash');
  if (!flash) return;
  flash.classList.remove('trigger');
  void flash.offsetWidth;
  flash.classList.add('trigger');
}

function captureSnapshotFromVideo() {
  const video = document.getElementById('videoFeed');
  const canvas = document.getElementById('snapshotCanvas');

  if (!video || !video.videoWidth) {
    return null;
  }

  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const ctx = canvas.getContext('2d');

  if (currentFacingMode === 'user') {
    ctx.translate(canvas.width, 0);
    ctx.scale(-1, 1);
  }

  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

  if (currentFacingMode === 'user') {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  const now = new Date();
  const stamp = now.toLocaleString('es-MX', { hour12: false });
  ctx.fillStyle = 'rgba(0, 0, 0, 0.7)';
  ctx.fillRect(10, canvas.height - 38, 360, 28);
  ctx.fillStyle = '#10b981';
  ctx.font = 'bold 14px monospace';
  ctx.fillText(`CHECADOR PRO • ${stamp}`, 20, canvas.height - 19);

  triggerShutterFlash();

  const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
  capturedSnapshotBase64 = dataUrl;

  const preview = document.getElementById('snapshotPreview');
  preview.src = dataUrl;
  preview.classList.remove('hidden');
  document.getElementById('btnRetake').classList.remove('hidden');

  return dataUrl;
}

function resetToLiveCamera() {
  capturedSnapshotBase64 = null;
  document.getElementById('snapshotPreview').classList.add('hidden');
  document.getElementById('btnRetake').classList.add('hidden');
}

function handleFallbackPhoto(e) {
  const file = e.target.files[0];
  if (!file) return;

  const allowedMimes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
  if (!allowedMimes.includes(String(file.type || '').toLowerCase())) {
    Swal.fire({
      icon: 'warning',
      title: 'Archivo no válido',
      text: 'Selecciona una fotografía válida en formato JPG, PNG o WEBP.',
      background: '#0f172a',
      color: '#f8fafc'
    });
    e.target.value = '';
    return;
  }

  if (file.size > 10 * 1024 * 1024) {
    Swal.fire({
      icon: 'warning',
      title: 'Imagen demasiado pesada',
      text: 'La fotografía supera los 10 MB permitidos.',
      background: '#0f172a',
      color: '#f8fafc'
    });
    e.target.value = '';
    return;
  }

  const reader = new FileReader();
  reader.onload = function(event) {
    const resultData = event.target.result;
    if (!isValidBase64Image(resultData)) {
      Swal.fire({
        icon: 'error',
        title: 'Fotografía corrupta',
        text: 'No se pudo procesar la imagen seleccionada. Intenta tomar otra fotografía.',
        background: '#0f172a',
        color: '#f8fafc'
      });
      return;
    }
    capturedSnapshotBase64 = resultData;
    const preview = document.getElementById('snapshotPreview');
    preview.src = capturedSnapshotBase64;
    preview.classList.remove('hidden');
    document.getElementById('btnRetake').classList.remove('hidden');
    document.getElementById('camOverlay').classList.add('hidden');
  };
  reader.readAsDataURL(file);
}

/* ============================================================== */
/* 3. EMPLOYEES & ELIGIBILITY                                     */
/* ============================================================== */
async function loadEmployees() {
  try {
    const data = await apiRequest('/api/employees?all=true');
    if (data.success) {
      employeesList = data.employees;
      populateEmployeeSelects();
      renderEmployeeCards();
    }
  } catch (err) {
    console.error('Error loading employees:', err);
  }
}

function isEmployeeActive(emp) {
  if (!emp) return false;
  if (emp.estatus !== undefined && emp.estatus !== null) {
    return emp.estatus === 'Activo';
  }
  return emp.active === 1 || emp.active === '1' || emp.active === true;
}

function getSelectedDeviceBranch() {
  const sel = document.getElementById('deviceBranchSelect');
  if (sel && sel.value) return sel.value;
  return localStorage.getItem('checador_device_branch') || 'TODAS';
}

function populateDeviceBranchSelect() {
  const selBranch = document.getElementById('deviceBranchSelect');
  if (!selBranch) return;
  const savedBranch = localStorage.getItem('checador_device_branch') || 'TODAS';
  const branches = [...new Set(
    employeesList
      .map(e => (e.sucursal || e.department || '').trim())
      .filter(Boolean)
  )];

  selBranch.innerHTML = '<option value="TODAS">Todas las sucursales</option>';
  branches.forEach(b => {
    selBranch.add(new Option(`Sucursal: ${b}`, b));
  });

  if (savedBranch && (savedBranch === 'TODAS' || branches.includes(savedBranch))) {
    selBranch.value = savedBranch;
  } else {
    selBranch.value = 'TODAS';
  }
}

function onDeviceBranchChanged() {
  const selBranch = document.getElementById('deviceBranchSelect');
  if (selBranch) {
    localStorage.setItem('checador_device_branch', selBranch.value);
  }
  const selKiosko = document.getElementById('selectEmployee');
  if (selKiosko) selKiosko.value = '';
  populateEmployeeSelects();
  onEmployeeSelected();
}

function findActiveEmployeeForKiosk(rawInput) {
  const query = String(rawInput || '').trim().toLowerCase();
  if (!query) return null;
  const activeBranch = getSelectedDeviceBranch();

  return employeesList.find(emp => {
    if (!isEmployeeActive(emp)) return false;
    const empBranch = String(emp.sucursal || emp.department || '').trim();
    const matchesBranch = (activeBranch === 'TODAS' || empBranch === activeBranch);
    if (!matchesBranch) return false;
    const idMatch = String(emp.id || '').trim().toLowerCase() === query;
    const codeMatch = String(emp.code || '').trim().toLowerCase() === query;
    return idMatch || codeMatch;
  }) || null;
}

function clearEmployeeInput() {
  const input = document.getElementById('selectEmployee');
  if (input) {
    input.value = '';
    input.focus();
  }
  onEmployeeSelected();
}

function populateEmployeeSelects() {
  populateDeviceBranchSelect();

  const selJust = document.getElementById('justEmployee');
  const selFilter = document.getElementById('filterEmployee');

  const currentJustVal = selJust.value;
  const currentFilterVal = selFilter.value;

  selJust.innerHTML = '<option value="">-- Selecciona el colaborador --</option>';
  selFilter.innerHTML = '<option value="0">Todos los colaboradores</option>';

  employeesList.forEach(emp => {
    const isActive = isEmployeeActive(emp);

    if (isActive) {
      const opt2 = new Option(`${emp.name} (${emp.code}) - ${emp.position}`, emp.id);
      selJust.add(opt2);
    }

    // Reports filter allows auditing both active and inactive employees
    const statusSuffix = !isActive ? ' [Inactivo/Baja]' : '';
    const opt3 = new Option(`${emp.name} (${emp.code})${statusSuffix}`, emp.id);
    selFilter.add(opt3);
  });

  if (currentJustVal) selJust.value = currentJustVal;
  if (currentFilterVal) selFilter.value = currentFilterVal;

  // Re-evaluate typed employee ID if branch or employee list changed
  onEmployeeSelected();
}

async function onEmployeeSelected() {
  const rawInput = (document.getElementById('selectEmployee').value || '').trim();
  const badge = document.getElementById('empBadge');
  const statusBox = document.getElementById('empTodayStatus');
  const statusText = document.getElementById('empTodayStatusText');
  const yAlert = document.getElementById('empYesterdayAlert');
  const yText = document.getElementById('empYesterdayText');
  const vacPill = document.getElementById('empVacationPill');
  const vacDaysAvail = document.getElementById('empVacationDaysAvailable');
  const notFoundHint = document.getElementById('empNotFoundHint');

  if (!rawInput) {
    badge.classList.add('hidden');
    statusBox.classList.add('hidden');
    yAlert.classList.add('hidden');
    if (notFoundHint) notFoundHint.classList.add('hidden');
    currentSelectedEmployeeStatus = null;
    applyCheckinButtonsState([]);
    return;
  }

  const emp = findActiveEmployeeForKiosk(rawInput);
  if (!emp) {
    badge.classList.add('hidden');
    statusBox.classList.add('hidden');
    yAlert.classList.add('hidden');
    if (notFoundHint) {
      notFoundHint.classList.toggle('hidden', employeesList.length === 0 || rawInput.length < 2);
    }
    currentSelectedEmployeeStatus = null;
    applyCheckinButtonsState([]);
    return;
  }

  if (notFoundHint) notFoundHint.classList.add('hidden');
  const empId = String(emp.id);
  const localStage = getDailyProgressForEmployee(empId);
  applyCheckinButtonsState(getDisabledCheckinTypesForStage(localStage));

  document.getElementById('empNameDisplay').textContent = emp.name;
  document.getElementById('empCodeDisplay').textContent = emp.code;
  document.getElementById('empDeptDisplay').textContent = `${emp.position} • ${emp.department}`;
  
  const initials = emp.name.split(' ').map(n => n[0]).slice(0, 2).join('');
  document.getElementById('empInitials').textContent = initials.toUpperCase();
  badge.classList.remove('hidden');

  try {
    const data = await apiRequest(`/api/employee_status?employee_id=${empId}`);
    if (data.success) {
      currentSelectedEmployeeStatus = data;
      const effectiveStage = getEffectiveCheckinStageForEmployee(empId, data.last_record);
      applyCheckinButtonsState(getDisabledCheckinTypesForStage(effectiveStage));

      // Vacation balance pill with 1-year eligibility
      if (data.vacation_summary) {
        const elig = data.vacation_summary.eligibility;
        if (elig && !elig.eligible) {
          vacDaysAvail.innerHTML = `<span class="text-amber-400 font-bold">Bloqueado</span> <span class="text-[9px] text-slate-400">(&lt;1 año)</span>`;
        } else {
          vacDaysAvail.textContent = `${data.vacation_summary.available} disp.`;
        }
        vacPill.classList.remove('hidden');
      }

      // Today's Status
      if (data.today_justification) {
        statusText.innerHTML = `⚠️ <strong>Día justificado hoy:</strong> ${data.today_justification.reason} (${data.today_justification.notes || 'Confirmado'})`;
        statusBox.className = 'mt-3 text-xs p-3 rounded-xl bg-purple-950/50 border border-purple-800 text-purple-200 flex items-center gap-2';
      } else if (data.last_record) {
        const typeMap = {
          'ENTRADA': 'Entrada registrada',
          'SALIDA_COMIDA': 'Salió a comer',
          'REGRESO_COMIDA': 'Regresó de comer',
          'SALIDA': 'Salida de jornada registrada'
        };
        const friendly = typeMap[data.last_record.record_type] || data.last_record.record_type;
        const timePart = data.last_record.timestamp.split(' ')[1] || '';
        statusText.innerHTML = `Último movimiento hoy: <strong>${friendly}</strong> a las <strong>${timePart} hrs</strong>`;
        statusBox.className = 'mt-3 text-xs p-3 rounded-xl bg-blue-950/40 border border-blue-800/40 text-blue-200 flex items-center gap-2';
      } else {
        statusText.innerHTML = `Aún no hay registros hoy para ${emp.name}.`;
        statusBox.className = 'mt-3 text-xs p-3 rounded-xl bg-slate-800/50 border border-slate-700 text-slate-300 flex items-center gap-2';
      }
      statusBox.classList.remove('hidden');

      // Check if missing yesterday
      if (data.missing_yesterday) {
        yText.textContent = `No checaste ayer (${data.yesterday_display}). Por favor justifica si fue Descanso, Falta, Incapacidad IMSS, Vacaciones o Licencia.`;
        yAlert.classList.remove('hidden');
        promptQuickYesterdayJustify(emp, data);
      } else {
        yAlert.classList.add('hidden');
      }
    }
  } catch (e) {
    console.error(e);
  }
}

function promptQuickYesterdayJustify(empParam, dataParam) {
  const empId = document.getElementById('selectEmployee').value;
  const emp = empParam || employeesList.find(e => e.id == empId);
  const data = dataParam || currentSelectedEmployeeStatus;
  if (!emp || !data) return;

  Swal.fire({
    title: '⚠️ ¿Por qué no checaste ayer?',
    html: `
      <div class="text-left text-xs space-y-2 mt-2">
        <p class="text-slate-300">
          Hola <strong class="text-white">${emp.name}</strong>, detectamos que ayer <strong class="text-amber-400">${data.yesterday_display}</strong> no registraste ninguna entrada o salida.
        </p>
        <p class="text-slate-400">Selecciona el motivo oficial de tu inasistencia:</p>
      </div>
    `,
    icon: 'warning',
    showCancelButton: true,
    showDenyButton: true,
    confirmButtonText: '☕ Día de Descanso',
    confirmButtonColor: '#3b82f6',
    denyButtonText: '🏥 Incapacidad IMSS',
    denyButtonColor: '#9333ea',
    cancelButtonText: '📋 Otros (Vacaciones/Falta/Licencia)',
    cancelButtonColor: '#475569',
    background: '#0f172a',
    color: '#f8fafc'
  }).then(async (result) => {
    if (result.isConfirmed) {
      await submitQuickReason(emp.id, data.yesterday_date, 'DESCANSO', 'Día de descanso regular / rol de turnos');
    } else if (result.isDenied) {
      openJustifyForYesterday(emp.id, data.yesterday_date, 'INCAPACIDAD_IMSS');
    } else if (result.dismiss === Swal.DismissReason.cancel) {
      openJustifyForYesterday(emp.id, data.yesterday_date, 'FALTA');
    }
  });
}

async function submitQuickReason(empId, date, reason, notes) {
  try {
    const res = await apiRequest('/api/justification', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        employee_id: empId,
        absence_date: date,
        reason: reason,
        confirmed: true,
        notes: notes
      })
    });

    if (res.success) {
      playBeep(true);
      Swal.fire({
        icon: 'success',
        title: '¡Registrado!',
        text: `Se confirmó ${reason} para la fecha ${date}.`,
        background: '#0f172a',
        color: '#f8fafc',
        confirmButtonColor: '#10b981'
      });
      document.getElementById('empYesterdayAlert').classList.add('hidden');
      loadSummaryStats();
    }
  } catch (err) {
    Swal.fire({ icon: 'error', title: 'Error', text: err.message, background: '#0f172a', color: '#f8fafc' });
  }
}

function openJustifyForYesterday(empId, date, defaultReason = 'FALTA') {
  switchTab('justificar');
  document.getElementById('justEmployee').value = empId;
  document.getElementById('justDate').value = date;
  
  const radio = document.querySelector(`input[name="absenceReason"][value="${defaultReason}"]`);
  if (radio) {
    radio.checked = true;
    onReasonChanged();
  }

  onJustEmployeeChange();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function onJustEmployeeChange() {
  const empId = document.getElementById('justEmployee').value;
  const vacInfo = document.getElementById('justVacationInfo');
  const vacInfoText = document.getElementById('justVacationInfoText');

  if (!empId) {
    vacInfo.classList.add('hidden');
    document.getElementById('vacEligibilityBlock')?.classList.add('hidden');
    return;
  }

  apiRequest(`/api/employee_status?employee_id=${empId}`).then(data => {
    if (data.success && data.vacation_summary) {
      const elig = data.vacation_summary.eligibility;
      if (elig && !elig.eligible) {
        vacInfoText.innerHTML = `<span class="text-amber-400 font-bold">Bloqueado por Antigüedad:</span> Ingreso ${elig.hire_date_display} (${elig.seniority_text}). Disponibles a partir del ${elig.anniversary_display}.`;
      } else {
        vacInfoText.textContent = `Días de vacaciones: ${data.vacation_summary.available} disponibles de ${data.vacation_summary.total} anuales.`;
      }
      vacInfo.classList.remove('hidden');

      // Update eligibility block if on vacation
      checkVacationEligibilityOnForm(elig);
    }
  });
}

function checkVacationEligibilityOnForm(eligParam) {
  const reason = document.querySelector('input[name="absenceReason"]:checked')?.value;
  const block = document.getElementById('vacEligibilityBlock');
  const text = document.getElementById('vacEligibilityText');

  if (reason !== 'VACACIONES' || !block) return;

  const elig = eligParam || currentSelectedEmployeeStatus?.vacation_summary?.eligibility;
  if (elig && !elig.eligible) {
    text.innerHTML = `
      El colaborador ingresó el <strong>${elig.hire_date_display}</strong> (Antigüedad: <strong>${elig.seniority_text}</strong>).
      Por Ley Federal del Trabajo, las vacaciones son exigibles y disponibles al cumplir <strong>1 año de servicio</strong> (${elig.anniversary_display}).
      <br><span class="text-amber-300 font-semibold">Para autorizar vacaciones anticipadas se requiere la contraseña de Recursos Humanos / Supervisor.</span>
    `;
    block.classList.remove('hidden');
  } else {
    block.classList.add('hidden');
  }
}

function setJustDateYesterday() {
  const d = new Date(Date.now() - 86400000);
  document.getElementById('justDate').value = d.toISOString().split('T')[0];
}

function setJustDateToday() {
  document.getElementById('justDate').value = new Date().toISOString().split('T')[0];
}

/* ============================================================== */
/* 4. CHECK-IN FLOW (ENTRADA, COMIDA, SALIDA)                    */
/* ============================================================== */
let isCheckinSubmitting = false;
const CHECKIN_COOLDOWN_MS = 2 * 60 * 1000;
const BUTTON_RESET_WINDOW_MS = 10 * 60 * 60 * 1000; // 10 horas

function parseRecordTimestampMs(timestampStr) {
  if (!timestampStr) return NaN;
  const normalized = String(timestampStr).trim().replace(' ', 'T');
  const parsed = Date.parse(normalized);
  return Number.isNaN(parsed) ? NaN : parsed;
}

function isRecordWithinResetWindow(timestampStr) {
  const tsMs = parseRecordTimestampMs(timestampStr);
  if (Number.isNaN(tsMs)) return false;
  const elapsed = Date.now() - tsMs;
  return elapsed >= 0 && elapsed < BUTTON_RESET_WINDOW_MS;
}

const CHECKIN_STAGE_ORDER = {
  'ENTRADA': 1,
  'SALIDA_COMIDA': 2,
  'REGRESO_COMIDA': 3,
  'SALIDA': 4
};

function getHigherCheckinStage(stageA, stageB) {
  const a = String(stageA || '').trim().toUpperCase();
  const b = String(stageB || '').trim().toUpperCase();
  return (CHECKIN_STAGE_ORDER[a] || 0) >= (CHECKIN_STAGE_ORDER[b] || 0) ? a : b;
}

function getDailyProgressForEmployee(empId) {
  try {
    const raw = localStorage.getItem('checador_daily_progress');
    if (!raw) return '';
    const map = JSON.parse(raw);
    const key = String(empId);
    const entry = map && map[key];
    if (!entry || typeof entry !== 'object' || !entry.startedAt) {
      return '';
    }
    const elapsed = Date.now() - Number(entry.startedAt);
    if (elapsed < 0 || elapsed >= BUTTON_RESET_WINDOW_MS) {
      delete map[key];
      localStorage.setItem('checador_daily_progress', JSON.stringify(map));
      return '';
    }
    return entry.stage ? String(entry.stage) : '';
  } catch (e) {
    return '';
  }
}

function recordDailyProgressForEmployee(empId, recordType) {
  try {
    const raw = localStorage.getItem('checador_daily_progress');
    const map = raw ? (JSON.parse(raw) || {}) : {};
    const key = String(empId);
    const prev = map[key];
    const now = Date.now();
    const isWindowActive = prev && typeof prev === 'object' && prev.startedAt &&
      (now - Number(prev.startedAt)) >= 0 && (now - Number(prev.startedAt)) < BUTTON_RESET_WINDOW_MS;

    map[key] = {
      stage: isWindowActive ? getHigherCheckinStage(prev.stage, recordType) : String(recordType || '').trim().toUpperCase(),
      startedAt: isWindowActive ? Number(prev.startedAt) : now,
      updatedAt: now
    };
    localStorage.setItem('checador_daily_progress', JSON.stringify(map));
  } catch (e) {
    // Ignore storage quota errors
  }
}

function getEffectiveCheckinStageForEmployee(empId, lastRecord) {
  const localStage = getDailyProgressForEmployee(empId);
  const remoteStage = (lastRecord && isRecordWithinResetWindow(lastRecord.timestamp))
    ? lastRecord.record_type
    : '';
  return getHigherCheckinStage(localStage, remoteStage);
}

function getDisabledCheckinTypesForStage(lastRecordType) {
  const normalized = String(lastRecordType || '').trim().toUpperCase();
  if (normalized === 'ENTRADA') {
    return ['ENTRADA'];
  }
  if (normalized === 'SALIDA_COMIDA') {
    return ['ENTRADA', 'SALIDA_COMIDA'];
  }
  if (normalized === 'REGRESO_COMIDA') {
    return ['ENTRADA', 'SALIDA_COMIDA', 'REGRESO_COMIDA'];
  }
  if (normalized === 'SALIDA') {
    return ['ENTRADA', 'SALIDA_COMIDA', 'REGRESO_COMIDA', 'SALIDA'];
  }
  return [];
}

function applyCheckinButtonsState(disabledTypes = []) {
  const disabledSet = new Set(disabledTypes.map(t => String(t).toUpperCase()));
  const buttons = document.querySelectorAll('button[onclick^="executeCheckin("]');
  buttons.forEach(btn => {
    const match = (btn.getAttribute('onclick') || '').match(/executeCheckin\('([^']+)'\)/);
    const btnType = match ? match[1].toUpperCase() : '';
    const isStageDisabled = disabledSet.has(btnType);
    btn.dataset.stageDisabled = isStageDisabled ? 'true' : 'false';

    const shouldDisable = isStageDisabled || isCheckinSubmitting;
    btn.disabled = shouldDisable;
    btn.classList.toggle('opacity-40', isStageDisabled);
    btn.classList.toggle('grayscale', isStageDisabled);
    btn.classList.toggle('opacity-60', !isStageDisabled && isCheckinSubmitting);
    btn.classList.toggle('cursor-not-allowed', shouldDisable);
    btn.classList.toggle('pointer-events-none', shouldDisable);
    btn.title = isStageDisabled ? 'Ya registrado (se reinicia después de 10 horas)' : '';
  });
}

function getRecentCheckinForEmployee(empId, recordType) {
  try {
    const raw = localStorage.getItem('checador_recent_checkins');
    if (!raw) return null;
    const map = JSON.parse(raw);
    const key = `${String(empId)}_${String(recordType || '')}`;
    return map && map[key] ? map[key] : null;
  } catch (e) {
    return null;
  }
}

function recordRecentCheckinForEmployee(empId, recordType) {
  try {
    const raw = localStorage.getItem('checador_recent_checkins');
    const map = raw ? (JSON.parse(raw) || {}) : {};
    const key = `${String(empId)}_${String(recordType || '')}`;
    map[key] = { timestamp: Date.now(), recordType: String(recordType || '') };
    localStorage.setItem('checador_recent_checkins', JSON.stringify(map));
  } catch (e) {
    // Ignore storage quota errors
  }
}

function setCheckinButtonsDisabled(disabled) {
  const buttons = document.querySelectorAll('button[onclick^="executeCheckin("]');
  buttons.forEach(btn => {
    const isStageDisabled = btn.dataset.stageDisabled === 'true';
    const shouldDisable = isStageDisabled || disabled;
    btn.disabled = shouldDisable;
    btn.classList.toggle('opacity-60', !isStageDisabled && disabled);
    btn.classList.toggle('cursor-not-allowed', shouldDisable);
    btn.classList.toggle('pointer-events-none', shouldDisable);
  });
}

async function waitForCenteredFace(timeoutMs = 15000) {
  return new Promise((resolve) => {
    let settled = false;
    let pollId = null;
    let timerId = null;

    const finish = (ok) => {
      if (settled) return;
      settled = true;
      if (pollId) clearInterval(pollId);
      if (timerId) clearTimeout(timerId);
      if (Swal.isVisible()) {
        Swal.close();
      }
      resolve(ok);
    };

    Swal.fire({
      icon: 'info',
      title: 'Centra tu rostro en el círculo',
      html: `
        <div class="text-xs text-slate-300 space-y-2 mt-1">
          <p>La foto se tomará automáticamente en cuanto tu rostro esté centrado.</p>
          <div id="faceWaitLiveStatus" class="font-bold text-amber-300 text-sm py-1.5 px-3 rounded-lg bg-slate-900 border border-slate-700">
            ${faceGuideMessage}
          </div>
        </div>
      `,
      background: '#0f172a',
      color: '#f8fafc',
      showConfirmButton: false,
      showCancelButton: true,
      cancelButtonText: 'Cancelar',
      cancelButtonColor: '#475569',
      allowOutsideClick: false
    }).then((res) => {
      if (res.dismiss === Swal.DismissReason.cancel || res.dismiss === Swal.DismissReason.esc) {
        finish(false);
      }
    });

    pollId = setInterval(() => {
      if (settled) return;
      const statusEl = document.getElementById('faceWaitLiveStatus');
      if (statusEl) {
        statusEl.textContent = faceGuideMessage;
      }
      if (isFaceCentered) {
        finish(true);
      }
    }, 100);

    timerId = setTimeout(() => {
      finish(false);
      playBeep(false);
      Swal.fire({
        icon: 'warning',
        title: 'Tiempo agotado',
        text: 'No se detectó tu rostro centrado en el círculo. Colócate frente a la cámara e inténtalo de nuevo.',
        background: '#0f172a',
        color: '#f8fafc',
        confirmButtonColor: '#2563eb'
      });
    }, timeoutMs);
  });
}

function escapeHtmlText(str) {
  return String(str || '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch]));
}

async function validateCheckinForEmployee(empId, recordType, knownLastRecord = undefined) {
  let lastRecord = knownLastRecord;
  if (lastRecord === undefined) {
    try {
      const statusRes = await apiRequest(`/api/employee_status?employee_id=${encodeURIComponent(empId)}`);
      lastRecord = statusRes && statusRes.success ? statusRes.last_record : null;
    } catch (_) {
      lastRecord = null;
    }
  }

  const effectiveStage = getEffectiveCheckinStageForEmployee(empId, lastRecord);
  if (getDisabledCheckinTypesForStage(effectiveStage).includes(String(recordType).toUpperCase())) {
    playBeep(false);
    await Swal.fire({
      icon: 'info',
      title: 'Registro ya completado',
      text: 'Este movimiento ya fue registrado hoy para este colaborador.',
      background: '#0f172a',
      color: '#f8fafc',
      confirmButtonColor: '#2563eb'
    });
    return false;
  }

  const recentCheckin = getRecentCheckinForEmployee(empId, recordType);
  if (recentCheckin && recentCheckin.timestamp) {
    const elapsedMs = Date.now() - Number(recentCheckin.timestamp);
    if (elapsedMs >= 0 && elapsedMs < CHECKIN_COOLDOWN_MS) {
      const remainingSec = Math.ceil((CHECKIN_COOLDOWN_MS - elapsedMs) / 1000);
      playBeep(false);
      await Swal.fire({
        icon: 'warning',
        title: 'Registro duplicado bloqueado',
        text: `Ya se registró un checado para este colaborador en este momento. Espera ${remainingSec} segundos antes de realizar otro registro.`,
        background: '#0f172a',
        color: '#f8fafc',
        confirmButtonColor: '#2563eb'
      });
      return false;
    }
  }

  return true;
}

async function promptCorrectEmployeeSelection(previousEmp, recordType, photo, typeLabels) {
  const activeBranch = getSelectedDeviceBranch();
  const candidates = employeesList.filter(emp => {
    if (!isEmployeeActive(emp)) return false;
    const empBranch = String(emp.sucursal || emp.department || '').trim();
    return activeBranch === 'TODAS' || empBranch === activeBranch;
  });

  if (candidates.length === 0) {
    await Swal.fire({
      icon: 'warning',
      title: 'Sin colaboradores disponibles',
      text: 'No hay otros colaboradores activos en esta sucursal.',
      background: '#0f172a',
      color: '#f8fafc'
    });
    return null;
  }

  const optionsHtml = candidates.map(emp => {
    const isPrev = String(emp.id) === String(previousEmp.id);
    const label = `${escapeHtmlText(emp.name)} (${escapeHtmlText(emp.code)})${emp.position ? ' - ' + escapeHtmlText(emp.position) : ''}${isPrev ? ' [Seleccionado antes]' : ''}`;
    return `<option value="${emp.id}">${label}</option>`;
  }).join('');

  const { isConfirmed, value: selectedId } = await Swal.fire({
    title: 'Selecciona el usuario correcto',
    html: `
      <div class="text-left text-xs space-y-3 mt-2">
        <div class="flex items-center gap-3 bg-slate-900 p-3 rounded-xl border border-slate-800">
          <img src="${photo}" class="w-14 h-14 rounded-xl object-cover border-2 border-blue-400 shrink-0" alt="Foto capturada">
          <div>
            <div class="text-slate-400 text-[11px]">Se conservará esta fotografía para:</div>
            <div class="text-emerald-400 font-bold text-sm">${typeLabels[recordType] || escapeHtmlText(recordType)}</div>
          </div>
        </div>
        <div>
          <label for="swalCorrectEmpSelect" class="block font-bold text-slate-200 mb-1.5">
            Elige tu nombre de la lista:
          </label>
          <select id="swalCorrectEmpSelect" class="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-3 text-white text-xs focus:outline-none focus:ring-2 focus:ring-blue-500">
            <option value="">-- Selecciona tu nombre --</option>
            ${optionsHtml}
          </select>
        </div>
      </div>
    `,
    showCancelButton: true,
    confirmButtonText: '<i class="fa-solid fa-check mr-1"></i> Guardar con este usuario',
    cancelButtonText: 'Cancelar todo',
    confirmButtonColor: '#10b981',
    cancelButtonColor: '#475569',
    background: '#0f172a',
    color: '#f8fafc',
    reverseButtons: true,
    allowOutsideClick: false,
    preConfirm: () => {
      const val = document.getElementById('swalCorrectEmpSelect').value;
      if (!val) {
        Swal.showValidationMessage('Por favor selecciona al colaborador correcto');
        return false;
      }
      return val;
    }
  });

  if (!isConfirmed || !selectedId) return null;
  return candidates.find(e => String(e.id) === String(selectedId)) || null;
}

async function executeCheckin(recordType) {
  if (isCheckinSubmitting) {
    return;
  }

  const rawEmpInput = (document.getElementById('selectEmployee').value || '').trim();
  let matchedEmp = findActiveEmployeeForKiosk(rawEmpInput);
  if (!rawEmpInput || !matchedEmp) {
    playBeep(false);
    Swal.fire({
      icon: 'warning',
      title: !rawEmpInput ? 'Ingresa tu ID de empleado' : 'ID de empleado no válido',
      text: !rawEmpInput
        ? 'Por favor escribe tu número o ID de personal en el Paso 1 antes de checar.'
        : 'No se encontró un colaborador activo con ese ID en esta sucursal. Verifica tu número de personal.',
      background: '#0f172a',
      color: '#f8fafc',
      confirmButtonColor: '#2563eb'
    });
    return;
  }
  let empId = String(matchedEmp.id);

  const initialAllowed = await validateCheckinForEmployee(
    empId,
    recordType,
    currentSelectedEmployeeStatus ? currentSelectedEmployeeStatus.last_record : null
  );
  if (!initialAllowed) {
    return;
  }

  let photo = capturedSnapshotBase64;
  if (!photo) {
    const video = document.getElementById('videoFeed');
    if (video && video.videoWidth > 0 && faceDetectorReady && !isFaceCentered) {
      isCheckinSubmitting = true;
      setCheckinButtonsDisabled(true);
      const centered = await waitForCenteredFace(15000);
      if (!centered) {
        isCheckinSubmitting = false;
        setCheckinButtonsDisabled(false);
        return;
      }
    }
    photo = captureSnapshotFromVideo();
  }

  if (!photo) {
    playBeep(false);
    Swal.fire({
      icon: 'error',
      title: 'Fotografía Requerida',
      text: 'El sistema exige capturar tu fotografía para checar. Por favor activa la cámara o sube una fotografía.',
      background: '#0f172a',
      color: '#f8fafc',
      confirmButtonColor: '#2563eb',
      showCancelButton: true,
      confirmButtonText: 'Subir Foto / Tomar Manualmente',
      cancelButtonText: 'Cancelar'
    }).then(result => {
      if (result.isConfirmed) {
        document.getElementById('fallbackPhotoInput').click();
      }
    });
    return;
  }

  const notes = document.getElementById('checkinNotes').value.trim();
  const typeLabels = {
    'ENTRADA': 'Entrada Laboral',
    'SALIDA_COMIDA': 'Salida a Comer',
    'REGRESO_COMIDA': 'Regreso de Comer',
    'SALIDA': 'Salida Laboral'
  };

  const confirmCheckin = await Swal.fire({
    title: '¿Confirmar tu identidad?',
    html: `
      <div class="text-left text-xs space-y-3 mt-2">
        <div class="flex items-center gap-3 bg-slate-900 p-3.5 rounded-xl border border-blue-500/40 shadow-inner">
          <img src="${photo}" class="w-16 h-16 rounded-xl object-cover border-2 border-blue-400 shrink-0 shadow" alt="Foto capturada">
          <div class="min-w-0">
            <div class="text-[10px] uppercase tracking-wider text-blue-400 font-bold">Usuario seleccionado</div>
            <div class="font-extrabold text-white text-base leading-tight">${escapeHtmlText(matchedEmp.name)}</div>
            <div class="text-slate-300 font-mono text-[11px] mt-0.5">${escapeHtmlText(matchedEmp.code)}${matchedEmp.position ? ` &bull; ${escapeHtmlText(matchedEmp.position)}` : ''}</div>
            ${matchedEmp.department ? `<div class="text-slate-400 text-[11px]">${escapeHtmlText(matchedEmp.department)}</div>` : ''}
          </div>
        </div>
        <div class="bg-slate-800/70 border border-slate-700 rounded-xl p-2.5 text-center">
          <span class="text-slate-400">Movimiento a registrar:</span>
          <strong class="text-emerald-400 ml-1">${typeLabels[recordType] || escapeHtmlText(recordType)}</strong>
        </div>
        <p class="text-[11px] text-amber-300 text-center font-medium">
          <i class="fa-solid fa-triangle-exclamation mr-1"></i> Verifica que el nombre y código sean los tuyos antes de continuar.
        </p>
      </div>
    `,
    showCancelButton: true,
    confirmButtonText: '<i class="fa-solid fa-check mr-1"></i> Sí, soy yo — Registrar',
    cancelButtonText: '<i class="fa-solid fa-user-pen mr-1"></i> No, cambiar usuario',
    confirmButtonColor: '#10b981',
    cancelButtonColor: '#475569',
    background: '#0f172a',
    color: '#f8fafc',
    reverseButtons: true,
    allowOutsideClick: false
  });

  if (!confirmCheckin.isConfirmed) {
    if (confirmCheckin.dismiss === Swal.DismissReason.cancel) {
      const correctedEmp = await promptCorrectEmployeeSelection(matchedEmp, recordType, photo, typeLabels);
      if (correctedEmp) {
        matchedEmp = correctedEmp;
        empId = String(correctedEmp.id);

        const empInput = document.getElementById('selectEmployee');
        if (empInput) {
          empInput.value = correctedEmp.code || correctedEmp.id;
        }

        const correctedAllowed = await validateCheckinForEmployee(empId, recordType);
        if (!correctedAllowed) {
          isCheckinSubmitting = false;
          setCheckinButtonsDisabled(false);
          resetToLiveCamera();
          onEmployeeSelected();
          return;
        }
      } else {
        isCheckinSubmitting = false;
        setCheckinButtonsDisabled(false);
        resetToLiveCamera();
        return;
      }
    } else {
      isCheckinSubmitting = false;
      setCheckinButtonsDisabled(false);
      resetToLiveCamera();
      return;
    }
  }

  isCheckinSubmitting = true;
  setCheckinButtonsDisabled(true);

  try {
    const data = await apiRequest('/api/checkin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        employee_id: empId,
        record_type: recordType,
        photo: photo,
        notes: notes,
        device_info: navigator.userAgent
      })
    });

    if (data.success) {
      recordRecentCheckinForEmployee(empId, recordType);
      recordDailyProgressForEmployee(empId, recordType);
      applyCheckinButtonsState(getDisabledCheckinTypesForStage(recordType));
      playBeep(true);
      const record = data.record;

      Swal.fire({
        title: `¡${typeLabels[recordType]} Registrada!`,
        html: `
          <div class="text-left text-xs space-y-2 mt-2">
            <div class="flex items-center gap-3 bg-slate-900 p-3 rounded-lg border border-slate-800">
              <img src="${record.photo_path}" class="w-16 h-16 rounded-lg object-cover border border-emerald-500 shadow" alt="Foto">
              <div>
                <div class="font-bold text-white text-sm">${record.employee_name}</div>
                <div class="text-slate-400 font-mono">${record.employee_code}</div>
                <div class="text-emerald-400 font-bold mt-0.5">${typeLabels[recordType]}</div>
              </div>
            </div>
            <div class="text-slate-400 text-center font-mono pt-1">
              Hora: <span class="text-white font-bold">${record.timestamp}</span>
            </div>
          </div>
        `,
        icon: 'success',
        background: '#0f172a',
        color: '#f8fafc',
        confirmButtonColor: '#10b981',
        confirmButtonText: 'Aceptar'
      });

      document.getElementById('checkinNotes').value = '';
      resetToLiveCamera();
      onEmployeeSelected();
      loadSummaryStats();
    } else {
      playBeep(false);
      Swal.fire({
        icon: 'error',
        title: 'Error al checar',
        text: data.error || 'No se pudo guardar el registro',
        background: '#0f172a',
        color: '#f8fafc'
      });
    }
  } catch (err) {
    playBeep(false);
    isCheckinSubmitting = false;
    setCheckinButtonsDisabled(false);

    if (err.isNetworkError || !navigator.onLine) {
      const retryRes = await Swal.fire({
        icon: 'warning',
        title: 'Sin conexión o tiempo agotado',
        text: `${err.message || 'Se perdió la conexión con el servidor.'} Tu fotografía sigue lista. ¿Deseas reintentar el envío?`,
        background: '#0f172a',
        color: '#f8fafc',
        showCancelButton: true,
        confirmButtonText: '<i class="fa-solid fa-rotate-right mr-1"></i> Reintentar envío',
        cancelButtonText: 'Cancelar',
        confirmButtonColor: '#2563eb',
        cancelButtonColor: '#475569'
      });
      if (retryRes.isConfirmed) {
        return executeCheckin(recordType);
      }
      return;
    }

    Swal.fire({
      icon: 'error',
      title: 'Error al registrar',
      text: err.message,
      background: '#0f172a',
      color: '#f8fafc'
    });
  } finally {
    isCheckinSubmitting = false;
    setCheckinButtonsDisabled(false);
  }
}

/* ============================================================== */
/* 5. JUSTIFICATION & VACATION 1-YEAR RESTRICTION                 */
/* ============================================================== */
function onReasonChanged() {
  const selectedReason = document.querySelector('input[name="absenceReason"]:checked').value;
  const imssSection = document.getElementById('sectionIMSS');
  const vacSection = document.getElementById('sectionVacations');
  const licSection = document.getElementById('sectionLicense');

  imssSection.classList.add('hidden');
  vacSection.classList.add('hidden');
  licSection.classList.add('hidden');

  if (selectedReason === 'INCAPACIDAD_IMSS') {
    imssSection.classList.remove('hidden');
    imssSection.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } else if (selectedReason === 'VACACIONES') {
    vacSection.classList.remove('hidden');
    calcVacationDays();
    onJustEmployeeChange();
    vacSection.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } else if (selectedReason === 'LICENCIA') {
    licSection.classList.remove('hidden');
    licSection.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
}

function calcVacationDays() {
  const startStr = document.getElementById('vacStartDate').value;
  const endStr = document.getElementById('vacEndDate').value;
  const daysInput = document.getElementById('vacDaysUsed');
  const badge = document.getElementById('vacDaysCalcBadge');

  if (!startStr || !endStr) return;

  const d1 = new Date(startStr);
  const d2 = new Date(endStr);

  if (d2 < d1) {
    daysInput.value = 1;
    badge.textContent = 'Fechas inválidas';
    return;
  }

  const diffTime = Math.abs(d2 - d1);
  const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24)) + 1;
  daysInput.value = diffDays;
  badge.textContent = `${diffDays} día(s) a descontar del saldo`;
}

function snapPhotoIMSSFromWebcam() {
  const snap = captureSnapshotFromVideo();
  if (snap) {
    setIMSSPhoto(snap);
    Swal.fire({
      icon: 'success',
      title: 'Foto capturada',
      text: 'Se tomó la foto desde la cámara y se adjuntó al certificado de incapacidad IMSS.',
      timer: 1600,
      showConfirmButton: false,
      background: '#0f172a',
      color: '#f8fafc'
    });
  } else {
    Swal.fire({
      icon: 'info',
      title: 'Usa el botón de subir foto',
      text: 'La cámara directa no está lista. Sube la foto del certificado IMSS desde tu dispositivo.',
      background: '#0f172a',
      color: '#f8fafc',
      confirmButtonColor: '#9333ea'
    }).then(() => {
      document.getElementById('fileInputIMSS').click();
    });
  }
}

function handleIMSSFileSelect(e) {
  const file = e.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = function(event) {
    setIMSSPhoto(event.target.result);
  };
  reader.readAsDataURL(file);
}

function setIMSSPhoto(dataUrl) {
  imssPhotoBase64 = dataUrl;
  const container = document.getElementById('imssPreviewContainer');
  const img = document.getElementById('imssPreviewImg');
  const placeholder = document.getElementById('imssPlaceholder');

  img.src = dataUrl;
  container.classList.remove('hidden');
  placeholder.classList.add('hidden');
}

function clearIMSSPhoto() {
  imssPhotoBase64 = null;
  document.getElementById('imssPreviewContainer').classList.add('hidden');
  document.getElementById('imssPlaceholder').classList.remove('hidden');
  document.getElementById('fileInputIMSS').value = '';
}

function verifySupervisorPasswordPrompt() {
  Swal.fire({
    title: '🔑 Autorización de Recursos Humanos',
    text: 'Ingresa la contraseña de supervisor para desbloquear vacaciones anticipadas a este colaborador:',
    input: 'password',
    inputPlaceholder: 'Contraseña de supervisor...',
    showCancelButton: true,
    confirmButtonText: 'Validar y Autorizar',
    cancelButtonText: 'Cancelar',
    background: '#0f172a',
    color: '#f8fafc',
    confirmButtonColor: '#d97706'
  }).then(res => {
    if (res.isConfirmed && res.value) {
      document.getElementById('vacSupervisorPasswordInput').value = res.value;
      Swal.fire({
        icon: 'success',
        title: 'Clave Ingresada',
        text: 'La clave se aplicará al confirmar el formulario.',
        timer: 1500,
        showConfirmButton: false,
        background: '#0f172a',
        color: '#f8fafc'
      });
    }
  });
}

async function submitJustification(e) {
  e.preventDefault();

  const empId = document.getElementById('justEmployee').value;
  const absenceDate = document.getElementById('justDate').value;
  const reasonRadio = document.querySelector('input[name="absenceReason"]:checked');
  const reason = reasonRadio ? reasonRadio.value : 'FALTA';
  const confirmed = document.getElementById('checkConfirmReason').checked;

  const imssFolio = document.getElementById('imssFolio').value.trim();
  const imssNotes = document.getElementById('imssNotes').value.trim();
  const vacStartDate = document.getElementById('vacStartDate').value;
  const vacEndDate = document.getElementById('vacEndDate').value;
  const vacDaysUsed = parseInt(document.getElementById('vacDaysUsed').value || '1');
  const licenseType = document.getElementById('licenseTypeSelect').value;
  const generalNotes = document.getElementById('generalNotes').value.trim();
  let supervisorPassword = document.getElementById('vacSupervisorPasswordInput')?.value.trim() || '';

  if (!empId) {
    Swal.fire({ icon: 'warning', title: 'Falta Colaborador', text: 'Por favor selecciona el colaborador.', background: '#0f172a', color: '#f8fafc' });
    return;
  }

  if (!absenceDate) {
    Swal.fire({ icon: 'warning', title: 'Falta Fecha', text: 'Por favor indica la fecha.', background: '#0f172a', color: '#f8fafc' });
    return;
  }

  if (!confirmed) {
    Swal.fire({
      icon: 'warning',
      title: 'Confirmación Obligatoria',
      text: 'El colaborador debe marcar la casilla de confirmación para avalar formalmente el motivo.',
      background: '#0f172a',
      color: '#f8fafc'
    });
    return;
  }

  // Strict check: IMSS REQUIRES PHOTO
  if (reason === 'INCAPACIDAD_IMSS' && !imssPhotoBase64) {
    playBeep(false);
    Swal.fire({
      icon: 'error',
      title: 'Fotografía de Incapacidad IMSS Obligatoria',
      html: `
        <p class="text-sm">Para registrar una <strong>Incapacidad del IMSS</strong> es estrictamente obligatorio tomar o subir la fotografía del certificado médico del IMSS.</p>
      `,
      background: '#0f172a',
      color: '#f8fafc',
      confirmButtonColor: '#9333ea',
      confirmButtonText: 'Tomar/Subir Foto Ahora'
    }).then(() => {
      document.getElementById('sectionIMSS').scrollIntoView({ behavior: 'smooth' });
    });
    return;
  }

  let finalNotes = generalNotes;
  if (reason === 'INCAPACIDAD_IMSS' && imssNotes) finalNotes = [imssNotes, generalNotes].filter(Boolean).join(' | ');
  if (reason === 'LICENCIA') finalNotes = [`Licencia: ${licenseType}`, generalNotes].filter(Boolean).join(' | ');
  if (reason === 'VACACIONES') finalNotes = [`Periodo: ${vacStartDate} al ${vacEndDate} (${vacDaysUsed} días)`, generalNotes].filter(Boolean).join(' | ');

  async function sendPayload(pwdToUse) {
    return await apiRequest('/api/justification', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        employee_id: empId,
        absence_date: absenceDate,
        start_date: (reason === 'VACACIONES' ? vacStartDate : absenceDate),
        end_date: (reason === 'VACACIONES' ? vacEndDate : absenceDate),
        vacation_days_used: (reason === 'VACACIONES' ? vacDaysUsed : 0),
        license_type: (reason === 'LICENCIA' ? licenseType : null),
        reason: reason,
        confirmed: true,
        supervisor_password: pwdToUse,
        imss_folio: imssFolio,
        imss_photo: imssPhotoBase64,
        notes: finalNotes
      })
    });
  }

  try {
    let data;
    try {
      data = await sendPayload(supervisorPassword);
    } catch (err) {
      if (err.requires_password) {
        // Prompt for password interactively
        const { value: pwdPrompt } = await Swal.fire({
          title: '🔒 Autorización de Supervisor Requerida',
          html: `<p class="text-xs text-slate-300 mb-3">${err.message}</p>`,
          input: 'password',
          inputPlaceholder: 'Ingresa contraseña de Recursos Humanos...',
          showCancelButton: true,
          confirmButtonText: 'Autorizar Adelanto',
          cancelButtonText: 'Cancelar',
          background: '#0f172a',
          color: '#f8fafc',
          confirmButtonColor: '#d97706'
        });

        if (!pwdPrompt) return; // User canceled
        supervisorPassword = pwdPrompt;
        data = await sendPayload(pwdPrompt);
      } else {
        throw err;
      }
    }

    if (data.success) {
      playBeep(true);
      const just = data.justification;

      Swal.fire({
        title: '¡Justificación Registrada!',
        html: `
          <div class="text-left text-xs space-y-2 mt-2">
            <p><strong>Colaborador:</strong> ${just.employee_name} (${just.employee_code})</p>
            <p><strong>Motivo:</strong> <span class="text-purple-400 font-bold">${just.reason}</span></p>
            ${just.reason === 'VACACIONES' ? `<p class="text-teal-400 font-bold">Periodo: Del ${just.start_date} al ${just.end_date} (${just.vacation_days_used} días)</p>` : ''}
            ${just.imss_folio ? `<p><strong>Folio IMSS:</strong> ${just.imss_folio}</p>` : ''}
            ${just.imss_photo_path ? `<div class="mt-2 text-center"><img src="${just.imss_photo_path}" class="max-h-24 mx-auto rounded border border-purple-500 shadow"></div>` : ''}
            <div class="p-2 rounded bg-slate-900 border border-slate-800 text-emerald-400 text-center font-semibold mt-2">
              ✓ Confirmación registrada bajo protesta de decir verdad
            </div>
          </div>
        `,
        icon: 'success',
        background: '#0f172a',
        color: '#f8fafc',
        confirmButtonColor: '#9333ea'
      });

      clearIMSSPhoto();
      document.getElementById('imssFolio').value = '';
      document.getElementById('imssNotes').value = '';
      document.getElementById('generalNotes').value = '';
      if (document.getElementById('vacSupervisorPasswordInput')) {
        document.getElementById('vacSupervisorPasswordInput').value = '';
      }
      document.getElementById('checkConfirmReason').checked = false;

      loadSummaryStats();
      loadVacationsData();
      switchTab('reportes');
      loadReports();
    }
  } catch (err) {
    playBeep(false);
    Swal.fire({
      icon: 'error',
      title: 'Error de registro',
      text: err.message,
      background: '#0f172a',
      color: '#f8fafc'
    });
  }
}

/* ============================================================== */
/* 6. VACATIONS MODULE & 1-YEAR CARDS                             */
/* ============================================================== */
async function loadVacationsData() {
  try {
    const data = await apiRequest('/api/vacations');
    if (data.success) {
      vacationsListCache = data.employees_vacations;
      renderVacationsGrid(data.employees_vacations);
      renderVacationsHistory(data.employees_vacations);
    }
  } catch (e) {
    console.error('Error loading vacations:', e);
  }
}

function renderVacationsGrid(list) {
  const grid = document.getElementById('vacationsCardsGrid');
  if (!grid) return;

  if (!list || list.length === 0) {
    grid.innerHTML = '<p class="col-span-3 text-slate-500 text-center p-6">No hay colaboradores registrados.</p>';
    return;
  }

  grid.innerHTML = list.map(emp => {
    const total = emp.vacation_days_total || 12;
    const used = emp.vacation_days_used || 0;
    const available = emp.vacation_days_available !== undefined ? emp.vacation_days_available : Math.max(total - used, 0);
    const pct = Math.min(Math.round((used / total) * 100), 100);

    const elig = emp.eligibility || calcClientEligibility(emp.hire_date);
    const isEligible = elig.eligible;

    return `
      <div class="glass-panel p-5 rounded-2xl border ${isEligible ? 'border-slate-800' : 'border-amber-600/40 bg-amber-950/10'} space-y-4 hover:border-slate-700 transition">
        <div class="flex items-start justify-between">
          <div class="flex items-center gap-3">
            <div class="w-10 h-10 rounded-xl ${isEligible ? 'bg-teal-600/20 text-teal-400 border-teal-500/30' : 'bg-amber-600/20 text-amber-400 border-amber-500/40'} flex items-center justify-center font-bold text-sm border">
              ${emp.code.replace('EMP-', '')}
            </div>
            <div>
              <h4 class="font-bold text-sm text-white">${emp.name}</h4>
              <p class="text-xs text-slate-400">${emp.position}</p>
              <span class="text-[10px] text-slate-500">Ingreso: ${emp.hire_date || 'N/D'} &bull; ${elig.seniority_text}</span>
            </div>
          </div>
          <button onclick="openEditVacationModal('${String(emp.id).replace(/'/g, "\\'")}', '${String(emp.name).replace(/'/g, "\\'")}', ${total})" class="text-[11px] text-slate-400 hover:text-white p-1 rounded hover:bg-slate-800" title="Ajustar días totales por ley">
            <i class="fa-solid fa-pen-to-square"></i>
          </button>
        </div>

        <!-- 1-Year Seniority Status Badge -->
        <div class="p-2.5 rounded-xl ${isEligible ? 'bg-emerald-950/30 border border-emerald-700/40 text-emerald-300' : 'bg-amber-950/40 border border-amber-600/50 text-amber-300'} text-[11px] flex items-center justify-between">
          <div class="flex items-center gap-1.5 font-semibold">
            <i class="fa-solid ${isEligible ? 'fa-circle-check text-emerald-400' : 'fa-lock text-amber-400'}"></i>
            <span>${isEligible ? 'Derecho de Vacaciones Activo' : 'Bloqueado (1er año en curso)'}</span>
          </div>
          <span class="text-[10px] font-mono">${isEligible ? 'Cumplido' : `Disp: ${elig.anniversary_display}`}</span>
        </div>

        <!-- Metrics cards -->
        <div class="grid grid-cols-3 gap-2 text-center">
          <div class="bg-slate-900/80 p-2.5 rounded-xl border border-slate-800">
            <span class="text-[10px] text-slate-400 uppercase font-semibold block">Total Ley</span>
            <span class="text-base font-black text-white">${total}</span>
            <span class="text-[9px] text-slate-500 block">días</span>
          </div>

          <div class="bg-slate-900/80 p-2.5 rounded-xl border border-slate-800">
            <span class="text-[10px] text-amber-400 uppercase font-semibold block">Gozados</span>
            <span class="text-base font-black text-amber-400">${used}</span>
            <span class="text-[9px] text-slate-500 block">tomados</span>
          </div>

          <div class="bg-slate-900/80 p-2.5 rounded-xl border border-slate-800">
            <span class="text-[10px] text-teal-400 uppercase font-semibold block">Disponibles</span>
            <span class="text-base font-black text-teal-400">${available}</span>
            <span class="text-[9px] text-slate-500 block">restantes</span>
          </div>
        </div>

        <!-- Progress bar -->
        <div>
          <div class="flex items-center justify-between text-[10px] text-slate-400 mb-1">
            <span>Uso de saldo</span>
            <span class="font-bold text-slate-300">${pct}%</span>
          </div>
          <div class="w-full bg-slate-900 rounded-full h-2 overflow-hidden border border-slate-800">
            <div class="bg-gradient-to-r ${isEligible ? 'from-teal-500 to-emerald-400' : 'from-amber-500 to-yellow-400'} h-2 rounded-full transition-all duration-500" style="width: ${pct}%"></div>
          </div>
        </div>

        <!-- Action button -->
        <button onclick="registerVacationForEmployee('${String(emp.id).replace(/'/g, "\\'")}')" class="w-full ${isEligible ? 'bg-slate-800 hover:bg-teal-700 hover:text-white text-teal-300' : 'bg-amber-950/40 hover:bg-amber-700 text-amber-200 border-amber-600/40'} text-xs font-semibold py-2 rounded-xl border transition flex items-center justify-center gap-1.5">
          <i class="fa-solid ${isEligible ? 'fa-umbrella-beach' : 'fa-lock'}"></i>
          <span>${isEligible ? 'Registrar Vacaciones' : 'Registrar con Clave de Supervisor'}</span>
        </button>
      </div>
    `;
  }).join('');
}

function renderVacationsHistory(list) {
  const tbody = document.getElementById('vacationsHistoryTableBody');
  if (!tbody) return;

  const allHistory = [];
  list.forEach(emp => {
    (emp.history || []).forEach(h => {
      allHistory.push({
        ...h,
        employee_name: emp.name,
        employee_code: emp.code,
        department: emp.department
      });
    });
  });

  if (allHistory.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="5" class="p-8 text-center text-slate-500">
          <i class="fa-solid fa-umbrella-beach text-2xl text-slate-600 mb-2"></i>
          <p>Aún no se han registrado periodos vacacionales tomados.</p>
        </td>
      </tr>
    `;
    return;
  }

  allHistory.sort((a, b) => (b.start_date || '').localeCompare(a.start_date || ''));

  tbody.innerHTML = allHistory.map(h => `
    <tr class="hover:bg-slate-900/60 transition">
      <td class="p-3.5">
        <div class="font-bold text-white">${h.employee_name}</div>
        <div class="text-[11px] text-blue-400 font-mono">${h.employee_code} &bull; ${h.department}</div>
      </td>
      <td class="p-3.5 whitespace-nowrap">
        <span class="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-teal-500/10 text-teal-300 font-bold border border-teal-500/30">
          <i class="fa-solid fa-calendar-range"></i> Del ${h.start_date || 'N/D'} al ${h.end_date || 'N/D'}
        </span>
      </td>
      <td class="p-3.5 text-center whitespace-nowrap">
        <span class="text-sm font-black text-amber-400">${h.vacation_days_used || 1} días</span>
      </td>
      <td class="p-3.5 whitespace-nowrap text-slate-400">
        ${h.confirmed_at || 'Registrado'}
      </td>
      <td class="p-3.5 text-slate-400 max-w-xs truncate">
        ${h.notes || 'Periodo regular autorizado'}
      </td>
    </tr>
  `).join('');
}

function filterVacationsList() {
  const query = document.getElementById('vacSearchInput').value.toLowerCase().trim();
  if (!query) {
    renderVacationsGrid(vacationsListCache);
    return;
  }
  const filtered = vacationsListCache.filter(e => 
    e.name.toLowerCase().includes(query) || e.code.toLowerCase().includes(query) || (e.department || '').toLowerCase().includes(query)
  );
  renderVacationsGrid(filtered);
}

function registerVacationForEmployee(empId) {
  switchTab('justificar');
  document.getElementById('justEmployee').value = empId;
  const radio = document.querySelector('input[name="absenceReason"][value="VACACIONES"]');
  if (radio) {
    radio.checked = true;
    onReasonChanged();
  }
  onJustEmployeeChange();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function openRegisterVacationModal() {
  switchTab('justificar');
  const radio = document.querySelector('input[name="absenceReason"][value="VACACIONES"]');
  if (radio) {
    radio.checked = true;
    onReasonChanged();
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function openEditVacationModal(empId, name, currentTotal) {
  editingVacationEmpId = empId;
  document.getElementById('editVacEmpName').textContent = name;
  document.getElementById('editVacTotalInput').value = currentTotal || 12;
  document.getElementById('editVacationModal').classList.remove('hidden');
}

function closeEditVacationModal() {
  document.getElementById('editVacationModal').classList.add('hidden');
  editingVacationEmpId = null;
}

async function saveEditVacationDays() {
  if (!editingVacationEmpId) return;
  const total = parseInt(document.getElementById('editVacTotalInput').value);
  if (!total || total < 1) return;

  try {
    const res = await apiRequest('/api/vacations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        employee_id: editingVacationEmpId,
        vacation_days_total: total
      })
    });

    if (res.success) {
      closeEditVacationModal();
      loadVacationsData();
      loadEmployees();
    }
  } catch (e) {
    alert(e.message);
  }
}

/* ============================================================== */
/* 7. SUPERVISOR PASSWORD MANAGEMENT                              */
/* ============================================================== */
function openChangePasswordModal() {
  document.getElementById('inputCurrentPwd').value = '';
  document.getElementById('inputNewPwd').value = '';
  document.getElementById('changePasswordModal').classList.remove('hidden');
}

function closeChangePasswordModal() {
  document.getElementById('changePasswordModal').classList.add('hidden');
}

async function handleSaveSupervisorPassword(e) {
  e.preventDefault();
  const current_password = document.getElementById('inputCurrentPwd').value;
  const new_password = document.getElementById('inputNewPwd').value;

  try {
    const res = await apiRequest('/api/settings/password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ current_password, new_password })
    });

    if (res.success) {
      Swal.fire({
        icon: 'success',
        title: 'Contraseña Actualizada',
        text: 'La nueva clave de autorización de supervisor ha sido guardada.',
        background: '#0f172a',
        color: '#f8fafc',
        confirmButtonColor: '#2563eb'
      });
      closeChangePasswordModal();
    }
  } catch (err) {
    Swal.fire({ icon: 'error', title: 'Error', text: err.message, background: '#0f172a', color: '#f8fafc' });
  }
}

/* ============================================================== */
/* 8. REPORTS & SUMMARY DASHBOARD                                 */
/* ============================================================== */
function getLocalDateKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getOperationalDateKey(date = new Date()) {
  const shifted = new Date(date.getTime());
  // Corte y reinicio diario a las 03:00 AM (antes de las 03:00 AM pertenece al día operativo anterior)
  if (shifted.getHours() < 3) {
    shifted.setDate(shifted.getDate() - 1);
  }
  return getLocalDateKey(shifted);
}

function shiftCalendarDateKey(dateKey, deltaDays) {
  if (!dateKey || !/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) return dateKey || '';
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(y, m - 1, d + deltaDays);
  return getLocalDateKey(dt);
}

function getNextCalendarDateKey(dateKey) {
  return shiftCalendarDateKey(dateKey, 1);
}

function getPreviousCalendarDateKey(dateKey) {
  return shiftCalendarDateKey(dateKey, -1);
}

function getRecordOperationalDateKey(record) {
  if (!record) return '';
  const rd = String(record.record_date || '').trim().split('T')[0];
  const rt = String(record.record_time || '').trim();
  const ts = String(record.timestamp || '').trim();

  if (record.category === 'JUSTIFICACION') {
    return rd || (ts ? ts.split('T')[0].split(' ')[0] : '');
  }

  let datePart = rd;
  let hour = null;

  if (rt && /^\d{1,2}:\d{2}/.test(rt)) {
    hour = parseInt(rt.split(':')[0], 10);
  } else if (ts) {
    if (ts.includes('T')) {
      const parsed = new Date(ts);
      if (!Number.isNaN(parsed.getTime())) {
        return getOperationalDateKey(parsed);
      }
    }
    const parts = ts.split(' ');
    if (!datePart && parts[0]) datePart = parts[0];
    if (parts[1] && /^\d{1,2}:\d{2}/.test(parts[1])) {
      hour = parseInt(parts[1].split(':')[0], 10);
    }
  }

  if (!datePart) return '';
  if (hour !== null && !Number.isNaN(hour) && hour < 3) {
    return getPreviousCalendarDateKey(datePart);
  }
  return datePart;
}

function isRecordInOperationalRange(record, fromDate, toDate) {
  const opDate = getRecordOperationalDateKey(record);
  if (!opDate) return false;
  if (fromDate && opDate < fromDate) return false;
  if (toDate && opDate > toDate) return false;
  return true;
}

function initDefaultDates() {
  const today = getOperationalDateKey();
  const firstDayOfMonth = today.slice(0, 8) + '01';

  const fromEl = document.getElementById('filterDateFrom');
  const toEl = document.getElementById('filterDateTo');

  if (fromEl) fromEl.value = isAdminLoggedIn() ? firstDayOfMonth : today;
  if (toEl) toEl.value = today;
  syncReportsAccessMode();
}

function syncReportsAccessMode() {
  const isAdmin = isAdminLoggedIn();
  const today = getOperationalDateKey();
  const fromEl = document.getElementById('filterDateFrom');
  const toEl = document.getElementById('filterDateTo');
  const noticeEl = document.getElementById('kioskReportsNotice');
  const dateLabelEl = document.getElementById('kioskReportsDateLabel');
  const backupBtn = document.querySelector('button[onclick="downloadDbBackup()"]');

  if (dateLabelEl) dateLabelEl.textContent = `${today} (08:00 AM - 03:00 AM)`;
  if (noticeEl) noticeEl.classList.toggle('hidden', isAdmin);
  if (backupBtn) backupBtn.classList.toggle('hidden', !isAdmin);

  if (fromEl) {
    if (!isAdmin) fromEl.value = today;
    fromEl.disabled = !isAdmin;
    fromEl.classList.toggle('opacity-60', !isAdmin);
    fromEl.classList.toggle('cursor-not-allowed', !isAdmin);
    fromEl.title = isAdmin ? '' : 'Vista de kiosko: jornada operativa en curso (reinicio 03:00 AM)';
  }
  if (toEl) {
    if (!isAdmin) toEl.value = today;
    toEl.disabled = !isAdmin;
    toEl.classList.toggle('opacity-60', !isAdmin);
    toEl.classList.toggle('cursor-not-allowed', !isAdmin);
    toEl.title = isAdmin ? '' : 'Vista de kiosko: jornada operativa en curso (reinicio 03:00 AM)';
  }
}

function computeSummaryFromRecords(records, allEmps, today) {
  const list = Array.isArray(records) ? records : [];
  const empsSource = Array.isArray(allEmps) ? allEmps : [];
  const activeCount = empsSource.filter(e => isEmployeeActive(e)).length || empsSource.length;

  const isTodayRecord = (r) => getRecordOperationalDateKey(r) === today;

  const todayAtts = list.filter(r => r.category === 'ASISTENCIA' && isTodayRecord(r));
  const todayJusts = list.filter(r => r.category === 'JUSTIFICACION' && isTodayRecord(r));

  const normType = (t) => String(t || '').trim().toUpperCase();
  const normReason = (r) => String(r || '').trim().toUpperCase();

  return {
    total_employees: activeCount,
    entradas: new Set(todayAtts.filter(a => normType(a.record_type) === 'ENTRADA').map(a => String(a.employee_id || a.employee_code))).size,
    comidas: todayAtts.filter(a => ['SALIDA_COMIDA', 'REGRESO_COMIDA'].includes(normType(a.record_type))).length,
    salidas: new Set(todayAtts.filter(a => normType(a.record_type) === 'SALIDA').map(a => String(a.employee_id || a.employee_code))).size,
    imss: todayJusts.filter(j => normReason(j.reason).includes('IMSS')).length,
    descanso: todayJusts.filter(j => normReason(j.reason).includes('DESCANSO')).length,
    faltas: todayJusts.filter(j => normReason(j.reason).includes('FALTA')).length,
    vacaciones: todayJusts.filter(j => normReason(j.reason).includes('VACACION')).length,
    licencias: todayJusts.filter(j => normReason(j.reason).includes('LICENCIA')).length
  };
}

function renderSummaryStats(stats) {
  if (!stats) return;
  document.getElementById('statTotalEmployees').textContent = stats.total_employees ?? 0;
  document.getElementById('statEntradas').textContent = stats.entradas ?? 0;
  document.getElementById('statComidas').textContent = stats.comidas ?? 0;
  document.getElementById('statSalidas').textContent = stats.salidas ?? 0;
  document.getElementById('statIMSS').textContent = stats.imss ?? 0;
  document.getElementById('statVacaciones').textContent = stats.vacaciones ?? 0;
}

async function loadSummaryStats() {
  try {
    const data = await apiRequest('/api/summary');
    if (data.success) {
      renderSummaryStats(data.stats);
    }
  } catch (e) {
    console.error('Error loading summary:', e);
  }
}

async function loadReports() {
  syncReportsAccessMode();
  const today = getOperationalDateKey();
  const from = isAdminLoggedIn() ? document.getElementById('filterDateFrom').value : today;
  const to = isAdminLoggedIn() ? document.getElementById('filterDateTo').value : today;
  const empId = document.getElementById('filterEmployee').value;
  const tbody = document.getElementById('reportsTableBody');

  tbody.innerHTML = `
    <tr>
      <td colspan="6" class="p-8 text-center text-slate-500">
        <i class="fa-solid fa-spinner fa-spin text-xl mb-2"></i>
        <p>Cargando registros...</p>
      </td>
    </tr>
  `;

  try {
    const url = `/api/reports?date_from=${from}&date_to=${to}&employee_id=${empId}`;
    const data = await apiRequest(url);

    if (data.success) {
      loadedRecordsCache = data.records;
      renderReportsTable(data.records);
      if ((!empId || empId === '0') && (!from || from <= today) && (!to || to >= today)) {
        const empsSource = employeesList.length > 0 ? employeesList : JSON.parse(localStorage.getItem('checador_employees') || '[]');
        renderSummaryStats(computeSummaryFromRecords(data.records, empsSource, today));
      }
    }
  } catch (err) {
    tbody.innerHTML = `
      <tr>
        <td colspan="6" class="p-6 text-red-400 text-center">Error al cargar reportes: ${err.message}</td>
      </tr>
    `;
  }
}

function renderReportsTable(records) {
  const tbody = document.getElementById('reportsTableBody');

  if (!records || records.length === 0) {
    tbody.innerHTML = `
      <tr>
        <td colspan="6" class="p-10 text-center text-slate-500">
          <i class="fa-regular fa-folder-open text-3xl mb-2"></i>
          <p>No se encontraron registros para los filtros seleccionados.</p>
        </td>
      </tr>
    `;
    return;
  }

  tbody.innerHTML = records.map((r, idx) => {
    let badgeHtml = '';
    let categoryBadge = '';

    if (r.category === 'ASISTENCIA') {
      const typeConfig = {
        'ENTRADA': { label: 'Entrada', color: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40', icon: 'fa-arrow-right-to-bracket' },
        'SALIDA_COMIDA': { label: 'Salida Comida', color: 'bg-amber-500/20 text-amber-300 border-amber-500/40', icon: 'fa-burger' },
        'REGRESO_COMIDA': { label: 'Regreso Comida', color: 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40', icon: 'fa-circle-check' },
        'SALIDA': { label: 'Salida Laboral', color: 'bg-rose-500/20 text-rose-300 border-rose-500/40', icon: 'fa-arrow-right-from-bracket' }
      };
      const cfg = typeConfig[r.record_type] || { label: r.record_type, color: 'bg-slate-700 text-slate-300 border-slate-600', icon: 'fa-clock' };
      badgeHtml = `
        <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-bold border ${cfg.color}">
          <i class="fa-solid ${cfg.icon}"></i> ${cfg.label}
        </span>
      `;
      categoryBadge = `<span class="text-[9px] uppercase px-1.5 py-0.5 rounded bg-blue-900/40 text-blue-300 border border-blue-700/40 font-mono">Checado</span>`;
    } else {
      const reasonConfig = {
        'DESCANSO': { label: 'Día de Descanso', color: 'bg-blue-500/20 text-blue-300 border-blue-500/40', icon: 'fa-couch' },
        'FALTA': { label: 'Falta Inasistencia', color: 'bg-amber-500/20 text-amber-300 border-amber-500/40', icon: 'fa-user-xmark' },
        'INCAPACIDAD_IMSS': { label: 'Incapacidad IMSS', color: 'bg-purple-500/20 text-purple-300 border-purple-500/40', icon: 'fa-hospital-user' },
        'VACACIONES': { label: 'Vacaciones', color: 'bg-teal-500/20 text-teal-300 border-teal-500/40', icon: 'fa-umbrella-beach' },
        'LICENCIA': { label: 'Licencia / Permiso', color: 'bg-indigo-500/20 text-indigo-300 border-indigo-500/40', icon: 'fa-id-card-clip' }
      };
      const cfg = reasonConfig[r.reason] || { label: r.reason, color: 'bg-purple-700 text-purple-300 border-purple-600', icon: 'fa-circle-exclamation' };
      badgeHtml = `
        <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-bold border ${cfg.color}">
          <i class="fa-solid ${cfg.icon}"></i> ${cfg.label}
        </span>
      `;
      categoryBadge = `<span class="text-[9px] uppercase px-1.5 py-0.5 rounded bg-purple-900/40 text-purple-300 border border-purple-700/40 font-mono">Justificación</span>`;
    }

    let photoCell = '<span class="text-slate-600 italic">Sin foto</span>';
    if (r.photo_path) {
      const displayPhotoUrl = formatPhotoUrl(r.photo_path);
      const isIMSS = r.reason === 'INCAPACIDAD_IMSS';
      photoCell = `
        <div class="flex flex-col items-center gap-1 cursor-pointer group" onclick="openPhotoModal(${idx})">
          <div class="relative w-12 h-12 rounded-lg overflow-hidden border ${isIMSS ? 'border-purple-500' : 'border-blue-500'} group-hover:scale-105 transition shadow">
            <img src="${displayPhotoUrl}" referrerpolicy="no-referrer" class="w-full h-full object-cover" alt="Foto">
            <div class="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center text-white text-xs transition">
              <i class="fa-solid fa-magnifying-glass-plus"></i>
            </div>
          </div>
          <span class="text-[9px] ${isIMSS ? 'text-purple-300 font-bold' : 'text-blue-300'}">${isIMSS ? 'Doc. IMSS' : 'Ver Rostro'}</span>
        </div>
      `;
    }

    let detailsHtml = '';
    if (r.reason === 'VACACIONES') {
      detailsHtml += `<div class="font-bold text-teal-400">Del ${r.start_date || r.record_date} al ${r.end_date || r.record_date}</div>`;
      if (r.vacation_days_used) detailsHtml += `<div class="text-[11px] text-amber-300 font-semibold">${r.vacation_days_used} día(s) gozado(s)</div>`;
    }
    if (r.reason === 'INCAPACIDAD_IMSS' && r.imss_folio) {
      detailsHtml += `<div class="font-mono text-purple-300 font-bold">Folio: ${r.imss_folio}</div>`;
    }
    if (r.reason === 'LICENCIA' && r.license_type) {
      detailsHtml += `<div class="font-semibold text-indigo-300">${r.license_type}</div>`;
    }
    if (r.notes) {
      detailsHtml += `<div class="text-slate-400 truncate max-w-xs">${r.notes}</div>`;
    }
    if (!detailsHtml) detailsHtml = '<span class="text-slate-600 italic">-</span>';

    let confirmHtml = '';
    if (r.category === 'JUSTIFICACION') {
      confirmHtml = `
        <div class="flex items-center gap-1.5 text-emerald-400 font-semibold text-[11px]">
          <i class="fa-solid fa-square-check text-emerald-400"></i>
          <span>Confirmado por colaborador</span>
        </div>
      `;
    } else {
      confirmHtml = `
        <div class="flex items-center gap-1 text-slate-400 text-[11px]">
          <i class="fa-solid fa-circle-check text-emerald-400"></i>
          <span>Checado facial</span>
        </div>
      `;
    }

    return `
      <tr class="hover:bg-slate-900/60 transition">
        <td class="p-3.5 whitespace-nowrap">
          <div class="font-bold text-white">${r.record_date}</div>
          <div class="font-mono text-[11px] text-slate-400">${r.record_time || ''}</div>
          <div class="mt-1">${categoryBadge}</div>
        </td>
        <td class="p-3.5">
          <div class="font-bold text-white text-sm">${r.employee_name}</div>
          <div class="font-mono text-[11px] text-blue-400">${r.employee_code}</div>
          <div class="text-[11px] text-slate-400">${r.position} &bull; ${r.department}</div>
        </td>
        <td class="p-3.5 whitespace-nowrap">
          ${badgeHtml}
        </td>
        <td class="p-3.5 text-center whitespace-nowrap">
          ${photoCell}
        </td>
        <td class="p-3.5">
          ${detailsHtml}
        </td>
        <td class="p-3.5 whitespace-nowrap">
          ${confirmHtml}
        </td>
      </tr>
    `;
  }).join('');
}

/* ============================================================== */
/* 9. PHOTO VIEWER MODAL & EXPORT                                 */
/* ============================================================== */
function openPhotoModal(recordIndex) {
  const r = loadedRecordsCache[recordIndex];
  if (!r || !r.photo_path) return;

  const modal = document.getElementById('photoModal');
  const img = document.getElementById('photoModalImg');
  const title = document.getElementById('photoModalTitle');
  const meta = document.getElementById('photoModalMeta');

  img.referrerPolicy = 'no-referrer';
  img.src = formatPhotoUrl(r.photo_path);

  if (r.reason === 'INCAPACIDAD_IMSS') {
    title.innerHTML = `<span class="text-purple-400"><i class="fa-solid fa-hospital-user mr-1.5"></i> Comprobante Médico Oficial IMSS</span>`;
    meta.innerHTML = `
      <strong>${r.employee_name}</strong> (${r.employee_code}) &bull; Folio IMSS: <span class="font-mono text-purple-300 font-bold">${r.imss_folio || 'Sin folio'}</span> &bull; Fecha: ${r.record_date}
    `;
  } else {
    title.innerHTML = `<span class="text-blue-400"><i class="fa-solid fa-camera mr-1.5"></i> Evidencia Fotográfica Facial</span>`;
    meta.innerHTML = `
      <strong>${r.employee_name}</strong> (${r.employee_code}) &bull; Evento: <span class="text-emerald-400 font-bold">${r.record_type}</span> &bull; ${r.timestamp}
    `;
  }

  modal.classList.remove('hidden');
}

function closePhotoModal() {
  document.getElementById('photoModal').classList.add('hidden');
}

function exportToCSV() {
  if (!loadedRecordsCache || loadedRecordsCache.length === 0) {
    Swal.fire({
      icon: 'info',
      title: 'Sin datos',
      text: 'No hay registros cargados para exportar.',
      background: '#0f172a',
      color: '#f8fafc'
    });
    return;
  }

  const headers = [
    'Categoria', 'ID', 'Tipo / Motivo', 'Fecha', 'Hora', 'Periodo Inicio', 'Periodo Fin', 'Dias Vacaciones Gozados', 'Licencia', 'Codigo Empleado', 'Nombre Empleado', 'Departamento', 'Puesto', 'Folio IMSS', 'Notas / Diagnostico', 'Confirmacion', 'Ruta Fotografia'
  ];

  const escapeCSV = (val) => {
    if (val === null || val === undefined) return '""';
    const str = String(val).replace(/"/g, '""');
    return `"${str}"`;
  };

  const rows = loadedRecordsCache.map(r => {
    const tipo = r.category === 'ASISTENCIA' ? r.record_type : (r.reason || 'JUSTIFICACION');
    const confirmText = r.category === 'JUSTIFICACION' ? 'Confirmado por Empleado' : 'Checado Facial';
    return [
      escapeCSV(r.category),
      escapeCSV(r.id),
      escapeCSV(tipo),
      escapeCSV(r.record_date),
      escapeCSV(r.record_time),
      escapeCSV(r.start_date || ''),
      escapeCSV(r.end_date || ''),
      escapeCSV(r.vacation_days_used || ''),
      escapeCSV(r.license_type || ''),
      escapeCSV(r.employee_code),
      escapeCSV(r.employee_name),
      escapeCSV(r.department),
      escapeCSV(r.position),
      escapeCSV(r.imss_folio || ''),
      escapeCSV(r.notes || ''),
      escapeCSV(confirmText),
      escapeCSV(r.photo_path || '')
    ].join(',');
  });

  const csvContent = '\uFEFF' + [headers.join(','), ...rows].join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', `reporte_asistencia_vacaciones_${new Date().toISOString().slice(0, 10)}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

async function downloadDbBackup() {
  if (!isAdminLoggedIn()) {
    promptAdminLogin();
    return;
  }

  try {
    const pin = adminPinSession || '';
    const res = await fetch('/api/admin/backup', {
      headers: {
        'X-Admin-PIN': pin
      }
    });

    if (!res.ok) {
      throw new Error('Error al descargar el respaldo: ' + res.statusText);
    }

    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const now = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    link.setAttribute('download', `checador_respaldo_${now}.db`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);

    Swal.fire({
      icon: 'success',
      title: 'Respaldo Descargado',
      text: 'Se ha descargado la copia completa y exacta de la base de datos (SQLite).',
      background: '#0f172a',
      color: '#f8fafc',
      confirmButtonColor: '#2563eb'
    });
  } catch (err) {
    Swal.fire({
      icon: 'error',
      title: 'Error de Descarga',
      text: err.message,
      background: '#0f172a',
      color: '#f8fafc'
    });
  }
}

function renderEmployeeCards() {
  const grid = document.getElementById('employeeCardsGrid');
  if (!grid) return;

  if (!employeesList || employeesList.length === 0) {
    grid.innerHTML = `
      <div class="col-span-full text-center py-12 text-slate-500">
        <i class="fa-solid fa-users-slash text-4xl mb-3 text-slate-600"></i>
        <p class="text-sm">No hay colaboradores registrados.</p>
      </div>
    `;
    return;
  }

  grid.innerHTML = employeesList.map(emp => {
    const isActive = isEmployeeActive(emp);
    const isKioskAuth = emp.kiosk_authorized === 1 || emp.kiosk_authorized === '1' || emp.kiosk_authorized === true;

    const statusBadge = isActive
      ? `<span class="bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 text-[10px] font-bold px-2 py-0.5 rounded-full inline-flex items-center gap-1"><span class="w-1.5 h-1.5 rounded-full bg-emerald-400"></span> Activo</span>`
      : `<span class="bg-rose-500/15 text-rose-400 border border-rose-500/30 text-[10px] font-bold px-2 py-0.5 rounded-full inline-flex items-center gap-1"><span class="w-1.5 h-1.5 rounded-full bg-rose-400"></span> Dado de Baja</span>`;

    const authBadge = isKioskAuth
      ? `<span class="bg-blue-500/20 text-blue-300 border border-blue-500/30 text-[9px] font-bold px-1.5 py-0.5 rounded flex items-center gap-1" title="Colaborador autorizado para abrir el checador"><i class="fa-solid fa-key text-[9px] text-amber-400"></i> Abre Kiosko</span>`
      : '';

    const codeLabel = emp.code ? emp.code.replace('EMP-', '') : 'ID';

    return `
      <div class="glass-panel p-4 rounded-2xl border ${isActive ? 'border-slate-800' : 'border-rose-950/40 bg-rose-950/10'} flex flex-col justify-between gap-3 shadow transition hover:border-slate-700">
        <div class="flex items-start justify-between gap-2">
          <div class="flex items-center gap-3">
            <div class="w-11 h-11 rounded-xl ${isActive ? 'bg-blue-950 text-blue-400 border-blue-800/60' : 'bg-slate-900 text-slate-500 border-slate-800'} border flex items-center justify-center font-bold text-sm shrink-0 shadow-inner">
              ${codeLabel}
            </div>
            <div>
              <div class="flex items-center gap-1.5 flex-wrap">
                <h4 class="font-bold text-sm text-white">${emp.name}</h4>
                ${statusBadge}
                ${authBadge}
              </div>
              <p class="text-xs text-slate-400 font-medium">${emp.position}</p>
              
              <div class="text-[11px] text-slate-500 mt-0.5 flex items-center gap-2 flex-wrap">
                <span><i class="fa-solid fa-building text-[10px] mr-1"></i>${emp.department}</span>
                <span>&bull;</span>
                <span><i class="fa-solid fa-umbrella-beach text-[10px] text-teal-400 mr-1"></i>${emp.vacation_days_total || 12} días vac.</span>
                ${emp.hire_date ? `<span>&bull;</span><span><i class="fa-solid fa-calendar text-[10px] mr-1"></i>Ingreso: ${emp.hire_date}</span>` : ''}
              </div>

              ${!isActive ? `
                <div class="mt-2 p-2 bg-slate-950/60 rounded-lg border border-rose-900/30 text-[10px] text-slate-300 space-y-1">
                  <div class="text-rose-300 font-semibold flex items-center gap-1">
                    <i class="fa-solid fa-calendar-xmark text-rose-400"></i> Fecha de baja: <strong>${emp.termination_date || 'No registrada'}</strong>
                  </div>
                  <div>Motivo: <strong class="text-amber-300">${emp.termination_reason || 'Sin motivo registrado'}</strong></div>
                  ${emp.termination_notes ? `<div class="text-slate-400 italic truncate max-w-xs">"${emp.termination_notes}"</div>` : ''}
                  ${emp.resignation_photo_path ? `
                    <button type="button" onclick="openPhotoModal('${emp.resignation_photo_path}', 'Carta de Renuncia Firmada - ${emp.name}')" class="mt-1 text-[10px] bg-rose-950 hover:bg-rose-900 text-rose-300 px-2 py-1 rounded border border-rose-700/50 flex items-center gap-1 transition">
                      <i class="fa-solid fa-file-contract text-rose-400"></i> Ver Hoja de Renuncia
                    </button>
                  ` : ''}
                </div>
              ` : ''}

            </div>
          </div>
        </div>

        <!-- Action Buttons -->
        <div class="flex items-center justify-between pt-2 border-t border-slate-800/60 gap-2 flex-wrap">
          <div class="flex items-center gap-1.5 flex-wrap">
            <button onclick="openEditEmployeeModal('${String(emp.id).replace(/'/g, "\\'")}')" class="text-xs bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 px-2.5 py-1.5 rounded-lg border border-amber-500/30 transition flex items-center gap-1" title="Editar datos del colaborador">
              <i class="fa-solid fa-user-pen"></i> <span>Editar</span>
            </button>
            
            ${isActive ? `
              <button onclick="openTerminateModal('${String(emp.id).replace(/'/g, "\\'")}')" class="text-xs bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 px-2.5 py-1.5 rounded-lg border border-rose-500/30 transition flex items-center gap-1" title="Dar de baja con motivo y carta de renuncia">
                <i class="fa-solid fa-user-slash"></i> <span>Dar de Baja</span>
              </button>
            ` : `
              <button onclick="handleReactivateEmployee('${String(emp.id).replace(/'/g, "\\'")}')" class="text-xs bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-300 px-2.5 py-1.5 rounded-lg border border-emerald-500/30 transition flex items-center gap-1" title="Reactivar a este colaborador">
                <i class="fa-solid fa-rotate-left"></i> <span>Reactivar</span>
              </button>
            `}

            <button onclick="confirmPermanentDelete('${String(emp.id).replace(/'/g, "\\'")}')" class="text-xs bg-slate-800/80 hover:bg-rose-950 text-slate-400 hover:text-rose-300 px-2.5 py-1.5 rounded-lg border border-slate-700 transition" title="Eliminar definitivamente del sistema">
              <i class="fa-solid fa-trash-can"></i>
            </button>
          </div>

          ${isActive ? `
            <button onclick="quickSelectEmployee('${String(emp.id).replace(/'/g, "\\'")}')" class="text-xs bg-slate-800 hover:bg-slate-700 text-slate-200 px-3 py-1.5 rounded-lg border border-slate-700 transition flex items-center gap-1 shadow-sm">
              <i class="fa-solid fa-camera text-blue-400"></i> <span>Checar</span>
            </button>
          ` : ''}
        </div>
      </div>
    `;
  }).join('');
}

function openEditEmployeeModal(empId) {
  if (!isAdminLoggedIn()) {
    promptAdminLogin().then(ok => {
      if (ok) openEditEmployeeModal(empId);
    });
    return;
  }

  const emp = employeesList.find(e => String(e.id) === String(empId));
  if (!emp) return;

  document.getElementById('editEmpId').value = emp.id;
  document.getElementById('editEmpCode').value = emp.code || '';
  document.getElementById('editEmpName').value = emp.name || '';
  document.getElementById('editEmpDept').value = emp.department || '';
  document.getElementById('editEmpPos').value = emp.position || '';
  document.getElementById('editEmpHireDate').value = emp.hire_date || new Date().toISOString().split('T')[0];
  document.getElementById('editEmpVacDays').value = emp.vacation_days_total || 12;
  document.getElementById('editEmpActive').value = (emp.active === 0 || emp.active === '0') ? '0' : '1';

  const isAuth = emp.kiosk_authorized === 1 || emp.kiosk_authorized === '1' || emp.kiosk_authorized === true;
  document.getElementById('editEmpKioskAuth').checked = isAuth;
  toggleKioskPasswordVisibility(isAuth, 'edit');
  document.getElementById('editEmpKioskPassword').value = emp.kiosk_password || '';

  document.getElementById('editEmployeeModal').classList.remove('hidden');
}

function closeEditEmployeeModal() {
  document.getElementById('editEmployeeModal').classList.add('hidden');
}

async function handleUpdateEmployee(e) {
  e.preventDefault();
  if (!isAdminLoggedIn()) {
    const ok = await promptAdminLogin();
    if (!ok) return;
  }

  const id = document.getElementById('editEmpId').value;
  const code = document.getElementById('editEmpCode').value.trim();
  const name = document.getElementById('editEmpName').value.trim();
  const department = document.getElementById('editEmpDept').value.trim();
  const position = document.getElementById('editEmpPos').value.trim();
  const hire_date = document.getElementById('editEmpHireDate').value;
  const vacation_days_total = parseInt(document.getElementById('editEmpVacDays').value || '12');
  const active = parseInt(document.getElementById('editEmpActive').value || '1');
  const kiosk_authorized = document.getElementById('editEmpKioskAuth').checked ? 1 : 0;
  const kiosk_password = document.getElementById('editEmpKioskPassword').value.trim();

  try {
    const res = await apiRequest('/api/employees/update', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, code, name, department, position, hire_date, vacation_days_total, active, kiosk_authorized, kiosk_password })
    });

    if (res.success) {
      playBeep(true);
      Swal.fire({
        icon: 'success',
        title: 'Colaborador Actualizado',
        text: `Los datos de ${name} fueron guardados con éxito.`,
        background: '#0f172a',
        color: '#f8fafc',
        confirmButtonColor: '#2563eb'
      });
      closeEditEmployeeModal();
      loadEmployees();
      loadVacationsData();
    }
  } catch (err) {
    playBeep(false);
    Swal.fire({
      icon: 'error',
      title: 'Error al Actualizar',
      text: err.message || 'No se pudo guardar la información.',
      background: '#0f172a',
      color: '#f8fafc'
    });
  }
}

/* ============================================================== */
/* BAJA FORMAL DE PERSONAL (CARTA DE RENUNCIA / MOTIVO)           */
/* ============================================================== */
function openTerminateModal(empId) {
  if (!isAdminLoggedIn()) {
    promptAdminLogin().then(ok => {
      if (ok) openTerminateModal(empId);
    });
    return;
  }

  const emp = employeesList.find(e => String(e.id) === String(empId));
  if (!emp) return;

  document.getElementById('termEmpId').value = emp.id;
  document.getElementById('termEmpName').textContent = `${emp.name} (${emp.code})`;
  document.getElementById('termEmpDetails').textContent = `${emp.position} • ${emp.department}`;
  document.getElementById('termDate').value = new Date().toISOString().split('T')[0];
  document.getElementById('termReason').value = 'RENUNCIA';
  document.getElementById('termNotes').value = '';

  currentResignationPhotoBase64 = null;
  const imgPrev = document.getElementById('termResignationImgPreview');
  const placeholder = document.getElementById('termResignationPlaceholder');
  if (imgPrev) {
    imgPrev.src = '';
    imgPrev.classList.add('hidden');
  }
  if (placeholder) placeholder.classList.remove('hidden');

  onTermReasonChanged();
  document.getElementById('terminateEmployeeModal').classList.remove('hidden');
}

function closeTerminateModal() {
  document.getElementById('terminateEmployeeModal').classList.add('hidden');
}

function onTermReasonChanged() {
  const reason = document.getElementById('termReason').value;
  const section = document.getElementById('termResignationPhotoSection');
  if (reason === 'RENUNCIA') {
    section.classList.remove('hidden');
  } else {
    section.classList.add('hidden');
  }
}

function handleResignationFileSelected(e) {
  const file = e.target.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = function(event) {
    currentResignationPhotoBase64 = event.target.result;
    const imgPrev = document.getElementById('termResignationImgPreview');
    const placeholder = document.getElementById('termResignationPlaceholder');
    if (imgPrev) {
      imgPrev.src = currentResignationPhotoBase64;
      imgPrev.classList.remove('hidden');
    }
    if (placeholder) placeholder.classList.add('hidden');
  };
  reader.readAsDataURL(file);
}

async function handleProcessTermination(e) {
  e.preventDefault();
  if (!isAdminLoggedIn()) {
    const ok = await promptAdminLogin();
    if (!ok) return;
  }

  const empId = parseInt(document.getElementById('termEmpId').value);
  const termDate = document.getElementById('termDate').value;
  const reason = document.getElementById('termReason').value;
  const notes = document.getElementById('termNotes').value.trim();

  if (reason === 'RENUNCIA' && !currentResignationPhotoBase64) {
    Swal.fire({
      icon: 'warning',
      title: 'Fotografía Requerida',
      text: 'Por política laboral, para dar de baja por Renuncia Voluntaria es obligatorio adjuntar la fotografía de la carta de renuncia firmada.',
      background: '#0f172a',
      color: '#f8fafc',
      confirmButtonColor: '#2563eb'
    });
    return;
  }

  const confirm = await Swal.fire({
    title: '¿Confirmar Baja de Personal?',
    text: `Se aplicará la baja oficial con fecha ${termDate}. El colaborador quedará inactivo.`,
    icon: 'warning',
    showCancelButton: true,
    confirmButtonText: 'Sí, Aplicar Baja',
    cancelButtonText: 'Cancelar',
    confirmButtonColor: '#dc2626',
    background: '#0f172a',
    color: '#f8fafc'
  });

  if (!confirm.isConfirmed) return;

  try {
    const res = await apiRequest('/api/employees/terminate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: empId,
        termination_date: termDate,
        termination_reason: reason,
        termination_notes: notes,
        resignation_photo: currentResignationPhotoBase64
      })
    });

    if (res.success) {
      playBeep(true);
      Swal.fire({
        icon: 'success',
        title: 'Baja Aplicada con Éxito',
        text: 'El colaborador ha sido dado de baja. Su expediente e historial han quedado archivados.',
        background: '#0f172a',
        color: '#f8fafc',
        confirmButtonColor: '#2563eb'
      });
      closeTerminateModal();
      loadEmployees();
      loadVacationsData();
      loadSummaryStats();
    }
  } catch (err) {
    playBeep(false);
    Swal.fire({
      icon: 'error',
      title: 'Error al Procesar Baja',
      text: err.message,
      background: '#0f172a',
      color: '#f8fafc'
    });
  }
}

async function handleReactivateEmployee(empId) {
  if (!isAdminLoggedIn()) {
    const ok = await promptAdminLogin();
    if (!ok) return;
  }

  const emp = employeesList.find(e => String(e.id) === String(empId));
  if (!emp) return;

  const confirm = await Swal.fire({
    title: '¿Reactivar Colaborador?',
    text: `¿Deseas volver a dar de alta a ${emp.name}? Volverá a aparecer activo en el kiosko checador.`,
    icon: 'question',
    showCancelButton: true,
    confirmButtonText: 'Sí, Reactivar',
    cancelButtonText: 'Cancelar',
    confirmButtonColor: '#10b981',
    background: '#0f172a',
    color: '#f8fafc'
  });

  if (!confirm.isConfirmed) return;

  try {
    const res = await apiRequest('/api/employees/reactivate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: empId })
    });

    if (res.success) {
      playBeep(true);
      Swal.fire({
        icon: 'success',
        title: 'Colaborador Reactivado',
        text: `${emp.name} ha sido reincorporado al sistema.`,
        background: '#0f172a',
        color: '#f8fafc'
      });
      loadEmployees();
      loadVacationsData();
      loadSummaryStats();
    }
  } catch (err) {
    playBeep(false);
    Swal.fire({ icon: 'error', title: 'Error', text: err.message, background: '#0f172a', color: '#f8fafc' });
  }
}

async function confirmPermanentDelete(empId) {
  if (!isAdminLoggedIn()) {
    const ok = await promptAdminLogin();
    if (!ok) return;
  }

  const emp = employeesList.find(e => String(e.id) === String(empId));
  if (!emp) return;

  const confirm = await Swal.fire({
    title: '⚠️ ¿Eliminar Definitivamente?',
    html: `
      <p class="text-xs text-rose-300 font-semibold mb-2">¡ESTA ACCIÓN ES TOTALMENTE IRREVERSIBLE!</p>
      <p class="text-xs text-slate-300">
        Se borrará por completo a <b>${emp.name} (${emp.code})</b> junto con todas sus fotografías de checadas, horas trabajadas y registros de incapacidad.
      </p>
    `,
    icon: 'warning',
    showCancelButton: true,
    confirmButtonText: 'Sí, Eliminar Todo',
    cancelButtonText: 'Cancelar',
    confirmButtonColor: '#dc2626',
    background: '#0f172a',
    color: '#f8fafc'
  });

  if (!confirm.isConfirmed) return;

  try {
    const res = await apiRequest('/api/employees/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: empId })
    });

    if (res.success) {
      Swal.fire({
        icon: 'success',
        title: 'Colaborador Eliminado',
        text: 'Se eliminó el colaborador y su historial del sistema.',
        background: '#0f172a',
        color: '#f8fafc'
      });
      loadEmployees();
      loadVacationsData();
      loadSummaryStats();
    }
  } catch (err) {
    Swal.fire({ icon: 'error', title: 'Error', text: err.message, background: '#0f172a', color: '#f8fafc' });
  }
}

function quickSelectEmployee(empId) {
  switchTab('kiosko');
  const sel = document.getElementById('selectEmployee');
  sel.value = empId;
  onEmployeeSelected();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function openNewEmployeeModal() {
  document.getElementById('newEmployeeModal').classList.remove('hidden');
  document.getElementById('newEmpKioskAuth').checked = false;
  toggleKioskPasswordVisibility(false, 'new');
  document.getElementById('newEmpKioskPassword').value = '';
}

function closeNewEmployeeModal() {
  document.getElementById('newEmployeeModal').classList.add('hidden');
}

async function handleCreateEmployee(e) {
  e.preventDefault();
  const code = document.getElementById('newEmpCode').value.trim();
  const name = document.getElementById('newEmpName').value.trim();
  const department = document.getElementById('newEmpDept').value.trim();
  const position = document.getElementById('newEmpPos').value.trim();
  const hire_date = document.getElementById('newEmpHireDate').value;
  const vac_days = parseInt(document.getElementById('newEmpVacDays').value || '12');
  const kiosk_authorized = document.getElementById('newEmpKioskAuth').checked ? 1 : 0;
  const kiosk_password = document.getElementById('newEmpKioskPassword').value.trim();

  try {
    const data = await apiRequest('/api/employees', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, name, department, position, hire_date, vacation_days_total: vac_days, kiosk_authorized, kiosk_password })
    });
    if (data.success) {
      Swal.fire({
        icon: 'success',
        title: 'Colaborador Registrado',
        text: `${name} (${code}) ha sido agregado.`,
        background: '#0f172a',
        color: '#f8fafc',
        confirmButtonColor: '#2563eb'
      });
      closeNewEmployeeModal();
      loadEmployees();
      loadVacationsData();
    }
  } catch (err) {
    Swal.fire({ icon: 'error', title: 'Error', text: err.message, background: '#0f172a', color: '#f8fafc' });
  }
}

/* ============================================================== */
/* GESTIÓN DE ACCESO AL SISTEMA / BLOQUEO DE TURNO                */
/* ============================================================== */
function checkKioskGateSession() {
  const shiftActive = sessionStorage.getItem('checador_shift_active') === 'true';
  const authorizer = sessionStorage.getItem('checador_shift_authorizer') || 'Personal Autorizado';
  const overlay = document.getElementById('kioskGateOverlay');
  const shiftBadge = document.getElementById('activeShiftBadge');
  const shiftAuthorizer = document.getElementById('activeShiftAuthorizer');

  if (shiftActive) {
    if (overlay) overlay.classList.add('hidden');
    if (shiftBadge) shiftBadge.classList.remove('hidden');
    if (shiftAuthorizer) shiftAuthorizer.textContent = authorizer;
  } else {
    if (overlay) overlay.classList.remove('hidden');
    if (shiftBadge) shiftBadge.classList.add('hidden');
    loadAuthorizedStaff();
  }
}

async function loadAuthorizedStaff() {
  const sel = document.getElementById('kioskGateStaffSelect');
  if (!sel) return;
  sel.innerHTML = '<option value="">-- Elige tu ID de empleado --</option>';

  try {
    const res = await apiRequest('/api/kiosk/authorized_staff');
    if (res.success && res.staff) {
      res.staff.forEach(s => {
        sel.add(new Option(String(s.id), s.id));
      });
    }
  } catch (err) {
    console.warn('Error loading authorized staff:', err);
  }

  sel.add(new Option('🔑 Administrador General / Dueño', '0'));
}

async function handleKioskGateLogin(e) {
  e.preventDefault();
  showGateFeedback('');
  const empId = document.getElementById('kioskGateStaffSelect').value;
  const password = document.getElementById('kioskGatePassword').value.trim();

  if (!empId) {
    showGateFeedback('Debes elegir tu nombre de la lista de personal autorizado.', 'warning');
    Swal.fire({
      icon: 'warning',
      title: 'Selecciona Colaborador',
      text: 'Debes elegir tu nombre de la lista de personal autorizado.',
      background: '#0f172a',
      color: '#f8fafc'
    });
    return;
  }

  try {
    const res = await apiRequest('/api/kiosk/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ employee_id: empId, password: password })
    });

    if (res && res.success) {
      if (String(empId) === '0') {
        adminPinSession = password;
        sessionStorage.setItem('checador_admin_pin', password);
        updateAdminStatusUI();
      }
      sessionStorage.setItem('checador_shift_active', 'true');
      sessionStorage.setItem('checador_shift_authorizer', res.authorized_by);
      document.getElementById('kioskGatePassword').value = '';
      showGateFeedback('');
      checkKioskGateSession();
      playBeep(true);
      initCamera();

      Swal.fire({
        icon: 'success',
        title: '¡Turno Habilitado!',
        text: `Sistema checador abierto por: ${res.authorized_by}`,
        timer: 2000,
        showConfirmButton: false,
        background: '#0f172a',
        color: '#f8fafc'
      });
    } else {
      throw new Error((res && res.error) || 'Contraseña o PIN incorrecto.');
    }
  } catch (err) {
    playBeep(false);
    const errMsg = err.message || 'Contraseña asignada o PIN incorrecto.';
    showGateFeedback(errMsg, 'error');
    Swal.fire({
      icon: 'error',
      title: 'Acceso Denegado',
      text: errMsg,
      background: '#0f172a',
      color: '#f8fafc'
    });
  }
}

function lockKioskShift() {
  Swal.fire({
    title: '¿Cerrar Turno y Bloquear?',
    text: 'El sistema checador se bloqueará hasta que otro personal autorizado ingrese con su contraseña.',
    icon: 'question',
    showCancelButton: true,
    confirmButtonText: 'Sí, Bloquear',
    cancelButtonText: 'Cancelar',
    confirmButtonColor: '#dc2626',
    background: '#0f172a',
    color: '#f8fafc'
  }).then(result => {
    if (result.isConfirmed) {
      sessionStorage.removeItem('checador_shift_active');
      sessionStorage.removeItem('checador_shift_authorizer');
      checkKioskGateSession();
      stopCamera();
      switchTab('kiosko');
    }
  });
}

async function openMasterAdminLoginFromGate() {
  const ok = await promptAdminLogin();
  if (ok) {
    sessionStorage.setItem('checador_shift_active', 'true');
    sessionStorage.setItem('checador_shift_authorizer', 'Administrador General / Dueño');
    checkKioskGateSession();
    initCamera();
  }
}

function togglePasswordVisibility(inputId, btn) {
  const inp = document.getElementById(inputId);
  if (!inp) return;
  if (inp.type === 'password') {
    inp.type = 'text';
    btn.innerHTML = '<i class="fa-solid fa-eye-slash text-sm"></i>';
  } else {
    inp.type = 'password';
    btn.innerHTML = '<i class="fa-solid fa-eye text-sm"></i>';
  }
}

function generateRandomPassword(targetInputId) {
  const num = Math.floor(1000 + Math.random() * 9000);
  const pwd = `CREPAS-${num}`;
  const inp = document.getElementById(targetInputId);
  if (inp) {
    inp.value = pwd;
    inp.type = 'text';
  }
}

function toggleKioskPasswordVisibility(checked, prefix) {
  const c = document.getElementById(`${prefix}EmpKioskPasswordContainer`);
  const inp = document.getElementById(`${prefix}EmpKioskPassword`);
  if (c) {
    if (checked) {
      c.classList.remove('hidden');
      if (inp && !inp.value) generateRandomPassword(`${prefix}EmpKioskPassword`);
    } else {
      c.classList.add('hidden');
    }
  }
}

/* ============================================================== */
/* 10. TAB SWITCHING                                              */
/* ============================================================== */
function switchTab(tabId, bypassAuth = false) {
  const restrictedTabs = ['vacaciones', 'colaboradores'];
  if (restrictedTabs.includes(tabId) && !isAdminLoggedIn() && !bypassAuth) {
    promptAdminLogin(tabId);
    return;
  }

  currentTab = tabId;

  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.className = 'tab-btn shrink-0 whitespace-nowrap px-3 sm:px-4 py-2 rounded-xl font-medium text-xs sm:text-sm flex items-center gap-1.5 transition-all text-slate-400 hover:text-white hover:bg-slate-800';
  });

  const activeBtn = document.getElementById(`tab-btn-${tabId}`);
  if (activeBtn) {
    activeBtn.className = 'tab-btn active shrink-0 whitespace-nowrap px-3 sm:px-4 py-2 rounded-xl font-bold text-xs sm:text-sm flex items-center gap-1.5 transition-all bg-blue-600 text-white shadow-md shadow-blue-600/30';
  }

  document.querySelectorAll('.tab-content').forEach(section => {
    section.classList.add('hidden');
    section.classList.remove('block');
  });

  const targetSection = document.getElementById(`tab-${tabId}`);
  if (targetSection) {
    targetSection.classList.remove('hidden');
    targetSection.classList.add('block');
  }

  if (tabId === 'kiosko') {
    initCamera();
  } else {
    stopCamera();
  }

  if (tabId === 'reportes') {
    loadReports();
    loadSummaryStats();
  }

  if (tabId === 'vacaciones') {
    loadVacationsData();
  }

  if (tabId === 'colaboradores') {
    loadEmployees();
  }
}
