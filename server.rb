# encoding: utf-8
require 'webrick'
require 'webrick/https'
require 'openssl'
require 'sqlite3'
require 'json'
require 'base64'
require 'fileutils'
require 'time'
require 'socket'
require 'date'
require 'net/http'
require 'uri'

PORT_HTTP = (ENV['PORT'] || 4567).to_i
PORT_HTTPS = (ENV['PORT_HTTPS'] || 4568).to_i
IS_CLOUD = ENV['PORT'] != nil || ENV['RENDER'] != nil || ENV['RAILWAY_ENVIRONMENT'] != nil

BASE_DIR = File.expand_path(File.dirname(__FILE__))
DATA_DIR = ENV['DATA_DIR'] || BASE_DIR
PUBLIC_DIR = File.join(BASE_DIR, 'public')
UPLOADS_DIR = File.join(DATA_DIR, 'uploads')
DB_PATH = File.join(DATA_DIR, 'checador.db')
GAS_BACKEND_URL = ENV['GAS_BACKEND_URL'] || 'https://script.google.com/macros/s/AKfycbycIDrStFKb07Er8LYRbn1K_jphcMsNN-dcngNqEYH-VjLnI5NMw2kMSyvyRj2lfIAlbQ/exec'

def sync_to_google_apps_script(payload)
  Thread.new do
    begin
      uri = URI.parse(GAS_BACKEND_URL)
      http = Net::HTTP.new(uri.host, uri.port)
      http.use_ssl = (uri.scheme == 'https')
      http.open_timeout = 5
      http.read_timeout = 8
      req = Net::HTTP::Post.new(uri.request_uri, { 'Content-Type' => 'text/plain;charset=utf-8' })
      req.body = payload.to_json
      res = http.request(req)
      if res.is_a?(Net::HTTPRedirection) && res['location']
        redir_uri = URI.parse(res['location'])
        redir_http = Net::HTTP.new(redir_uri.host, redir_uri.port)
        redir_http.use_ssl = (redir_uri.scheme == 'https')
        redir_req = Net::HTTP::Get.new(redir_uri.request_uri)
        redir_http.request(redir_req)
      end
    rescue => e
      puts "⚠️ Error sincronizando con Google Apps Script: #{e.message}"
    end
  end
end

FileUtils.mkdir_p(UPLOADS_DIR)
FileUtils.mkdir_p(File.join(PUBLIC_DIR, 'uploads')) unless File.exist?(File.join(PUBLIC_DIR, 'uploads'))

def local_ip
  orig = Socket.do_not_reverse_lookup
  Socket.do_not_reverse_lookup = true
  UDPSocket.open do |s|
    s.connect '8.8.8.8', 1
    s.addr.last
  end
rescue => e
  '192.168.31.99'
ensure
  Socket.do_not_reverse_lookup = orig
end

LOCAL_IP = local_ip

db = SQLite3::Database.new(DB_PATH)
db.results_as_hash = true

# Create Base Tables
db.execute <<-SQL
  CREATE TABLE IF NOT EXISTS employees (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    department TEXT NOT NULL,
    position TEXT NOT NULL,
    vacation_days_total INTEGER DEFAULT 12,
    hire_date TEXT DEFAULT '2024-01-01',
    active INTEGER DEFAULT 1,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
  );
SQL

db.execute <<-SQL
  CREATE TABLE IF NOT EXISTS attendance_records (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    employee_id INTEGER NOT NULL,
    record_type TEXT NOT NULL,
    timestamp DATETIME DEFAULT CURRENT_TIMESTAMP,
    photo_path TEXT NOT NULL,
    notes TEXT,
    device_info TEXT,
    FOREIGN KEY(employee_id) REFERENCES employees(id)
  );
SQL

db.execute <<-SQL
  CREATE TABLE IF NOT EXISTS absence_justifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    employee_id INTEGER NOT NULL,
    absence_date TEXT NOT NULL,
    start_date TEXT,
    end_date TEXT,
    vacation_days_used INTEGER DEFAULT 0,
    license_type TEXT,
    reason TEXT NOT NULL,
    confirmed_by_employee INTEGER DEFAULT 1,
    confirmed_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    imss_folio TEXT,
    imss_photo_path TEXT,
    notes TEXT,
    FOREIGN KEY(employee_id) REFERENCES employees(id)
  );
SQL

db.execute <<-SQL
  CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
SQL

# Default credentials
db.execute("INSERT OR IGNORE INTO app_settings (key, value) VALUES ('admin_pin', 'Lasmasricas190214');")
db.execute("UPDATE app_settings SET value = 'Lasmasricas190214' WHERE key = 'admin_pin' AND value = '1234';")
db.execute("INSERT OR IGNORE INTO app_settings (key, value) VALUES ('supervisor_password', 'admin123');")

# Migrations
[
  "ALTER TABLE employees ADD COLUMN vacation_days_total INTEGER DEFAULT 12",
  "ALTER TABLE employees ADD COLUMN hire_date TEXT DEFAULT '2024-01-01'",
  "ALTER TABLE employees ADD COLUMN kiosk_authorized INTEGER DEFAULT 0",
  "ALTER TABLE employees ADD COLUMN kiosk_password TEXT",
  "ALTER TABLE employees ADD COLUMN termination_date TEXT",
  "ALTER TABLE employees ADD COLUMN termination_reason TEXT",
  "ALTER TABLE employees ADD COLUMN termination_notes TEXT",
  "ALTER TABLE employees ADD COLUMN resignation_photo_path TEXT",
  "ALTER TABLE absence_justifications ADD COLUMN start_date TEXT",
  "ALTER TABLE absence_justifications ADD COLUMN end_date TEXT",
  "ALTER TABLE absence_justifications ADD COLUMN vacation_days_used INTEGER DEFAULT 0",
  "ALTER TABLE absence_justifications ADD COLUMN license_type TEXT"
].each do |mig|
  begin
    db.execute(mig)
  rescue SQLite3::SQLException
  end
end

def parse_json_body(req)
  JSON.parse(req.body)
rescue => e
  {}
end

def save_base64_image(base64_data, prefix = 'photo')
  return nil if base64_data.nil? || base64_data.empty?

  allowed_types = { 'jpeg' => 'jpg', 'jpg' => 'jpg', 'png' => 'png', 'webp' => 'webp' }
  if base64_data =~ /^data:image\/([a-zA-Z0-9]+);base64,(.+)$/m
    mime_ext = $1.downcase
    return nil unless allowed_types.key?(mime_ext)
    extension = allowed_types[mime_ext]
    raw_b64 = $2.gsub(/\s+/, '')
  else
    extension = 'jpg'
    raw_b64 = base64_data.gsub(/\s+/, '')
  end

  raw_data = Base64.strict_decode64(raw_b64)
  return nil if raw_data.bytesize < 512 || raw_data.bytesize > (6 * 1024 * 1024)

  filename = "#{prefix}_#{Time.now.strftime('%Y%m%d_%H%M%S')}_#{rand(1000..9999)}.#{extension}"
  
  # Save in UPLOADS_DIR
  filepath = File.join(UPLOADS_DIR, filename)
  File.open(filepath, 'wb') { |f| f.write(raw_data) }
  
  # Ensure mirrored in public uploads if separate
  if UPLOADS_DIR != File.join(PUBLIC_DIR, 'uploads')
    public_target = File.join(PUBLIC_DIR, 'uploads', filename)
    File.open(public_target, 'wb') { |f| f.write(raw_data) } rescue nil
  end

  "/uploads/#{filename}"
rescue ArgumentError => e
  puts "Invalid base64 image: #{e.message}"
  nil
rescue => e
  puts "Error saving image: #{e.message}"
  nil
end

def json_response(res, data, status = 200)
  res.status = status
  res['Content-Type'] = 'application/json; charset=utf-8'
  res['Access-Control-Allow-Origin'] = '*'
  res['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS'
  res['Access-Control-Allow-Headers'] = 'Content-Type, X-Admin-PIN, X-Requested-With'
  res['X-Robots-Tag'] = 'noindex, nofollow, noarchive'
  res['X-Content-Type-Options'] = 'nosniff'
  res['X-Frame-Options'] = 'SAMEORIGIN'
  res.body = data.to_json
end

def authenticate_admin(req, db)
  pin_header = req.header['x-admin-pin']
  pin = pin_header.is_a?(Array) ? pin_header.first : pin_header

  stored_pin = db.get_first_value("SELECT value FROM app_settings WHERE key = 'admin_pin'") || 'Lasmasricas190214'
  pin.to_s.strip == stored_pin.to_s.strip
end

def check_vacation_eligibility(hire_date_str, target_date_str = nil)
  return { eligible: false, message: 'Fecha de ingreso no especificada' } if hire_date_str.nil? || hire_date_str.empty?
  
  hire_date = Date.parse(hire_date_str) rescue nil
  return { eligible: false, message: 'Fecha de ingreso no válida' } unless hire_date

  target_date = target_date_str ? (Date.parse(target_date_str) rescue Date.today) : Date.today
  anniversary_date = Date.new(hire_date.year + 1, hire_date.month, [hire_date.day, 28].min) rescue (hire_date + 365)
  eligible = target_date >= anniversary_date
  
  days_worked = (target_date - hire_date).to_i
  months_worked = (days_worked / 30.44).round

  seniority_text = if months_worked < 1
                     "Menos de 1 mes (#{days_worked} días)"
                   elsif months_worked < 12
                     "#{months_worked} meses cumplidos"
                   else
                     years = (months_worked / 12).floor
                     rem_months = months_worked % 12
                     rem_months > 0 ? "#{years} año(s) y #{rem_months} mes(es)" : "#{years} año(s)"
                   end

  {
    eligible: eligible,
    hire_date: hire_date.strftime('%Y-%m-%d'),
    hire_date_display: hire_date.strftime('%d/%m/%Y'),
    anniversary_date: anniversary_date.strftime('%Y-%m-%d'),
    anniversary_display: anniversary_date.strftime('%d/%m/%Y'),
    seniority_text: seniority_text,
    days_worked: days_worked,
    requires_authorization: !eligible
  }
end

class SafeFileHandler < WEBrick::HTTPServlet::FileHandler
  def do_GET(req, res)
    super
    if res.body.is_a?(IO) || res.body.is_a?(File)
      content = res.body.read
      res.body.close rescue nil
      res.body = content
    end
    res['X-Robots-Tag'] = 'noindex, nofollow, noarchive'
    res['X-Content-Type-Options'] = 'nosniff'
  end
end

def setup_server_routes(server, db)
  server.mount('/', SafeFileHandler, PUBLIC_DIR, { FancyIndexing: false })

  # API: Admin Login & PIN validation
  server.mount_proc '/api/admin/login' do |req, res|
    if req.request_method == 'POST'
      data = parse_json_body(req)
      entered_pin = data['pin'].to_s.strip
      stored_pin = db.get_first_value("SELECT value FROM app_settings WHERE key = 'admin_pin'") || 'Lasmasricas190214'

      if entered_pin == stored_pin
        json_response(res, { success: true, message: 'Acceso autorizado como Administrador.' })
      else
        json_response(res, { success: false, error: 'PIN de Administrador incorrecto.' }, 401)
      end
    elsif req.request_method == 'OPTIONS'
      json_response(res, {})
    end
  end

  # API: Change Admin PIN
  server.mount_proc '/api/admin/change_pin' do |req, res|
    if req.request_method == 'POST'
      data = parse_json_body(req)
      current_pin = data['current_pin'].to_s.strip
      new_pin = data['new_pin'].to_s.strip
      stored_pin = db.get_first_value("SELECT value FROM app_settings WHERE key = 'admin_pin'") || 'Lasmasricas190214'

      if current_pin != stored_pin
        json_response(res, { success: false, error: 'El PIN actual es incorrecto.' }, 401)
        next
      end

      if new_pin.length < 4
        json_response(res, { success: false, error: 'El nuevo PIN debe tener al menos 4 dígitos.' }, 400)
        next
      end

      db.execute("UPDATE app_settings SET value = ? WHERE key = 'admin_pin'", [new_pin])
      json_response(res, { success: true, message: 'PIN de Administrador actualizado con éxito.' })
    elsif req.request_method == 'OPTIONS'
      json_response(res, {})
    end
  end

  # API: Password Settings for Supervisor
  server.mount_proc '/api/settings/password' do |req, res|
    if req.request_method == 'GET'
      pwd = db.get_first_value("SELECT value FROM app_settings WHERE key = 'supervisor_password'") || 'admin123'
      json_response(res, { success: true, default: (pwd == 'admin123') })
    elsif req.request_method == 'POST'
      data = parse_json_body(req)
      new_pwd = data['new_password'].to_s.strip
      current_pwd = data['current_password'].to_s.strip
      
      stored_pwd = db.get_first_value("SELECT value FROM app_settings WHERE key = 'supervisor_password'") || 'admin123'
      if current_pwd != stored_pwd
        json_response(res, { success: false, error: 'La contraseña actual de supervisor es incorrecta.' }, 401)
        next
      end

      if new_pwd.length < 4
        json_response(res, { success: false, error: 'La nueva contraseña debe tener al menos 4 caracteres.' }, 400)
        next
      end

      db.execute("UPDATE app_settings SET value = ? WHERE key = 'supervisor_password'", [new_pwd])
      json_response(res, { success: true, message: 'Contraseña de supervisor actualizada.' })
    elsif req.request_method == 'OPTIONS'
      json_response(res, {})
    end
  end

  # API: Employees
  server.mount_proc '/api/employees' do |req, res|
    if req.request_method == 'GET'
      include_all = req.query['all'] == 'true' || authenticate_admin(req, db)
      sql = include_all ?
        "SELECT id, code, name, department, position, vacation_days_total, hire_date, active, kiosk_authorized, termination_date, termination_reason, termination_notes, resignation_photo_path FROM employees ORDER BY active DESC, name ASC" :
        "SELECT id, code, name, department, position, vacation_days_total, hire_date, active, kiosk_authorized FROM employees WHERE active = 1 ORDER BY name ASC"
      rows = db.execute(sql)
      json_response(res, { success: true, employees: rows })
    elsif req.request_method == 'POST'
      # Employee creation requires admin authorization in cloud mode
      unless authenticate_admin(req, db)
        json_response(res, { success: false, error: 'Acceso restringido. Se requiere PIN de Administrador para agregar colaboradores.' }, 401)
        next
      end

      data = parse_json_body(req)
      code = data['code'].to_s.strip
      name = data['name'].to_s.strip
      dept = data['department'].to_s.strip
      pos = data['position'].to_s.strip
      vac_days = data['vacation_days_total'] ? data['vacation_days_total'].to_i : 12
      hire_date = data['hire_date'].to_s.strip
      hire_date = Time.now.strftime('%Y-%m-%d') if hire_date.empty?
      kiosk_auth = (data['kiosk_authorized'].to_s == '1' || data['kiosk_authorized'] == 1 || data['kiosk_authorized'] == true) ? 1 : 0
      kiosk_pwd = data['kiosk_password'].to_s.strip
      
      if code.empty? || name.empty?
        json_response(res, { success: false, error: 'Código y Nombre son requeridos' }, 400)
      else
        begin
          db.execute(
            "INSERT INTO employees (code, name, department, position, vacation_days_total, hire_date, kiosk_authorized, kiosk_password) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            [code, name, dept, pos, vac_days, hire_date, kiosk_auth, kiosk_pwd]
          )
          new_id = db.last_insert_row_id
          json_response(res, { success: true, employee: { id: new_id, code: code, name: name, department: dept, position: pos, vacation_days_total: vac_days, hire_date: hire_date, kiosk_authorized: kiosk_auth } })
        rescue SQLite3::ConstraintException
          json_response(res, { success: false, error: 'El código de empleado ya está registrado.' }, 400)
        end
      end
    elsif req.request_method == 'OPTIONS'
      json_response(res, {})
    end
  end

  # API: Update Employee (Admin Protected)
  server.mount_proc '/api/employees/update' do |req, res|
    unless authenticate_admin(req, db)
      json_response(res, { success: false, error: 'Acceso restringido. Se requiere PIN de Administrador.' }, 401)
      next
    end

    data = parse_json_body(req)
    emp_id = data['id'].to_i
    code = data['code'].to_s.strip
    name = data['name'].to_s.strip
    dept = data['department'].to_s.strip
    pos = data['position'].to_s.strip
    hire_date = data['hire_date'].to_s.strip
    vac_days = data['vacation_days_total'] ? data['vacation_days_total'].to_i : 12
    active = data.key?('active') ? (data['active'].to_s == '1' || data['active'] == 1 || data['active'] == true ? 1 : 0) : 1
    kiosk_auth = (data['kiosk_authorized'].to_s == '1' || data['kiosk_authorized'] == 1 || data['kiosk_authorized'] == true) ? 1 : 0
    kiosk_pwd = data['kiosk_password'].to_s.strip

    if emp_id <= 0 || code.empty? || name.empty?
      json_response(res, { success: false, error: 'ID, Código y Nombre son requeridos.' }, 400)
      next
    end

    begin
      db.execute(
        "UPDATE employees SET code = ?, name = ?, department = ?, position = ?, hire_date = ?, vacation_days_total = ?, active = ?, kiosk_authorized = ?, kiosk_password = ? WHERE id = ?",
        [code, name, dept, pos, hire_date, vac_days, active, kiosk_auth, kiosk_pwd, emp_id]
      )
      json_response(res, { success: true, message: 'Colaborador actualizado correctamente.' })
    rescue SQLite3::ConstraintException
      json_response(res, { success: false, error: 'El código ya está en uso por otro colaborador.' }, 400)
    rescue => e
      json_response(res, { success: false, error: e.message }, 500)
    end
  end

  # API: Delete Employee (Permanent Delete)
  server.mount_proc '/api/employees/delete' do |req, res|
    unless authenticate_admin(req, db)
      json_response(res, { success: false, error: 'Acceso restringido. Se requiere PIN de Administrador.' }, 401)
      next
    end

    data = parse_json_body(req)
    emp_id = data['id'].to_i

    if emp_id <= 0
      json_response(res, { success: false, error: 'ID de colaborador inválido.' }, 400)
      next
    end

    begin
      # Delete associated records first to preserve integrity
      db.execute("DELETE FROM attendance_records WHERE employee_id = ?", [emp_id])
      db.execute("DELETE FROM absence_justifications WHERE employee_id = ?", [emp_id])
      db.execute("DELETE FROM employees WHERE id = ?", [emp_id])
      json_response(res, { success: true, message: 'Colaborador e historial eliminados definitivamente.' })
    rescue => e
      json_response(res, { success: false, error: e.message }, 500)
    end
  end

  # API: Terminate Employee (Baja formal con fecha, motivo y carta de renuncia)
  server.mount_proc '/api/employees/terminate' do |req, res|
    unless authenticate_admin(req, db)
      json_response(res, { success: false, error: 'Acceso restringido. Se requiere PIN de Administrador.' }, 401)
      next
    end

    data = parse_json_body(req)
    emp_id = data['id'].to_i
    term_date = data['termination_date'].to_s.strip
    term_date = Time.now.strftime('%Y-%m-%d') if term_date.empty?
    reason = data['termination_reason'].to_s.strip
    notes = data['termination_notes'].to_s.strip

    resignation_path = nil
    if data['resignation_photo'] && !data['resignation_photo'].empty?
      resignation_path = save_base64_image(data['resignation_photo'], "renuncia_emp_#{emp_id}")
    end

    if emp_id <= 0 || reason.empty?
      json_response(res, { success: false, error: 'ID de colaborador y motivo de baja son requeridos.' }, 400)
      next
    end

    begin
      db.execute(
        "UPDATE employees SET active = 0, termination_date = ?, termination_reason = ?, termination_notes = ?, resignation_photo_path = ? WHERE id = ?",
        [term_date, reason, notes, resignation_path, emp_id]
      )
      emp = db.get_first_row("SELECT name, code, department FROM employees WHERE id = ?", [emp_id])
      sync_to_google_apps_script({
        accion: 'registrarBaja',
        action: 'registrarBaja',
        id: emp_id,
        employee_id: emp_id,
        codigo: emp ? emp['code'] : '',
        nombre: emp ? emp['name'] : '',
        departamento: emp ? emp['department'] : '',
        termination_date: term_date,
        fecha_baja: term_date,
        fecha: term_date,
        termination_reason: reason,
        motivo: reason,
        termination_notes: notes,
        notas: notes,
        resignation_photo: data['resignation_photo']
      })
      json_response(res, {
        success: true,
        message: 'Colaborador dado de baja correctamente.',
        resignation_photo_path: resignation_path
      })
    rescue => e
      json_response(res, { success: false, error: e.message }, 500)
    end
  end

  # API: Reactivate Employee
  server.mount_proc '/api/employees/reactivate' do |req, res|
    unless authenticate_admin(req, db)
      json_response(res, { success: false, error: 'Acceso restringido. Se requiere PIN de Administrador.' }, 401)
      next
    end

    data = parse_json_body(req)
    emp_id = data['id'].to_i

    begin
      db.execute(
        "UPDATE employees SET active = 1, termination_date = NULL, termination_reason = NULL, termination_notes = NULL WHERE id = ?",
        [emp_id]
      )
      json_response(res, { success: true, message: 'Colaborador reactivado con éxito.' })
    rescue => e
      json_response(res, { success: false, error: e.message }, 500)
    end
  end

  # API: Kiosk Authorized Staff (for System Shift Gate)
  server.mount_proc '/api/kiosk/authorized_staff' do |req, res|
    rows = db.execute("SELECT id, code, name, department, position FROM employees WHERE active = 1 AND kiosk_authorized = 1 ORDER BY name ASC")
    json_response(res, { success: true, staff: rows })
  end

  # API: Kiosk Shift Login (System Gate Unlock)
  server.mount_proc '/api/kiosk/login' do |req, res|
    data = parse_json_body(req)
    emp_id = data['employee_id'].to_i
    password = data['password'].to_s.strip
    stored_admin_pin = db.get_first_value("SELECT value FROM app_settings WHERE key = 'admin_pin'") || 'Lasmasricas190214'

    if emp_id == 0
      if password == stored_admin_pin
        json_response(res, {
          success: true,
          authorized_by: 'Administrador General / Dueño',
          role: 'admin',
          timestamp: Time.now.strftime('%Y-%m-%d %H:%M:%S')
        })
      else
        json_response(res, { success: false, error: 'PIN de Administrador incorrecto.' }, 401)
      end
      next
    end

    emp = db.get_first_row(
      "SELECT id, code, name, position, kiosk_authorized, kiosk_password, active FROM employees WHERE id = ?",
      [emp_id]
    )

    if emp.nil? || emp['active'] != 1
      json_response(res, { success: false, error: 'Colaborador no encontrado o inactivo.' }, 404)
    elsif emp['kiosk_authorized'] != 1
      json_response(res, { success: false, error: 'Este colaborador no cuenta con permiso del administrador para abrir el sistema.' }, 403)
    elsif emp['kiosk_password'].to_s.strip.downcase != password.downcase
      json_response(res, { success: false, error: 'Contraseña asignada incorrecta.' }, 401)
    else
      json_response(res, {
        success: true,
        authorized_by: emp['name'],
        code: emp['code'],
        position: emp['position'],
        role: 'supervisor',
        employee_id: emp['id'],
        timestamp: Time.now.strftime('%Y-%m-%d %H:%M:%S')
      })
    end
  end

  # API: Employee Status (corte operativo 03:00 AM)
  server.mount_proc '/api/employee_status' do |req, res|
    emp_id = req.query['employee_id'].to_i
    now = Time.now
    op_today_time = now.hour < 3 ? (now - 86400) : now
    today_str = op_today_time.strftime('%Y-%m-%d')
    yesterday_time = op_today_time - 86400
    yesterday_str = yesterday_time.strftime('%Y-%m-%d')
    tomorrow_str = (op_today_time + 86400).strftime('%Y-%m-%d')

    today_win_start = "#{today_str} 03:00:00"
    today_win_end = "#{tomorrow_str} 03:00:00"
    yest_win_start = "#{yesterday_str} 03:00:00"
    yest_win_end = "#{today_str} 03:00:00"
    
    day_names = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado']
    yesterday_day_name = day_names[yesterday_time.wday]

    last_record = db.get_first_row(
      "SELECT record_type, timestamp FROM attendance_records WHERE employee_id = ? AND datetime(timestamp, 'localtime') >= ? AND datetime(timestamp, 'localtime') < ? ORDER BY timestamp DESC LIMIT 1",
      [emp_id, today_win_start, today_win_end]
    )

    today_justification = db.get_first_row(
      "SELECT reason, absence_date, notes FROM absence_justifications WHERE employee_id = ? AND (absence_date = ? OR (? BETWEEN start_date AND end_date)) LIMIT 1",
      [emp_id, today_str, today_str]
    )

    yesterday_att_count = db.get_first_value(
      "SELECT COUNT(*) FROM attendance_records WHERE employee_id = ? AND datetime(timestamp, 'localtime') >= ? AND datetime(timestamp, 'localtime') < ?",
      [emp_id, yest_win_start, yest_win_end]
    ) || 0

    yesterday_justification = db.get_first_row(
      "SELECT reason, notes FROM absence_justifications WHERE employee_id = ? AND (absence_date = ? OR (? BETWEEN start_date AND end_date)) LIMIT 1",
      [emp_id, yesterday_str, yesterday_str]
    )

    missing_yesterday = (yesterday_att_count == 0 && yesterday_justification.nil?)

    emp_data = db.get_first_row("SELECT vacation_days_total, hire_date FROM employees WHERE id = ?", [emp_id])
    total_vac = emp_data ? (emp_data['vacation_days_total'] || 12) : 12
    hire_date = emp_data ? emp_data['hire_date'] : nil
    
    eligibility = check_vacation_eligibility(hire_date, today_str)
    used_vac = db.get_first_value("SELECT COALESCE(SUM(vacation_days_used), 0) FROM absence_justifications WHERE employee_id = ? AND reason = 'VACACIONES'", [emp_id]) || 0
    available_vac = [total_vac - used_vac, 0].max

    json_response(res, {
      success: true,
      last_record: last_record,
      today_justification: today_justification,
      missing_yesterday: missing_yesterday,
      yesterday_date: yesterday_str,
      yesterday_display: "#{yesterday_day_name}, #{yesterday_time.strftime('%d/%m/%Y')}",
      yesterday_justification: yesterday_justification,
      vacation_summary: {
        total: total_vac,
        used: used_vac,
        available: available_vac,
        hire_date: hire_date,
        eligibility: eligibility
      }
    })
  end

  # API: Check-in (Public Kiosk endpoint - no PIN required)
  server.mount_proc '/api/checkin' do |req, res|
    if req.request_method == 'POST'
      data = parse_json_body(req)
      emp_id = data['employee_id'].to_i
      record_type = data['record_type'].to_s.strip.upcase
      photo_base64 = data['photo']
      notes = data['notes'].to_s.strip
      device_info = data['device_info'].to_s.strip

      valid_types = ['ENTRADA', 'SALIDA_COMIDA', 'REGRESO_COMIDA', 'SALIDA']
      unless valid_types.include?(record_type)
        json_response(res, { success: false, error: 'Tipo de registro inválido.' }, 400)
        next
      end

      if emp_id <= 0
        json_response(res, { success: false, error: 'ID de colaborador inválido.' }, 400)
        next
      end

      emp = db.get_first_row("SELECT name, code, department, active FROM employees WHERE id = ?", [emp_id])
      unless emp
        json_response(res, { success: false, error: 'Colaborador no encontrado.' }, 404)
        next
      end

      if photo_base64.nil? || photo_base64.empty?
        json_response(res, { success: false, error: 'La fotografía del colaborador es obligatoria.' }, 400)
        next
      end

      photo_path = save_base64_image(photo_base64, "checkin_#{record_type.downcase}")
      unless photo_path
        json_response(res, { success: false, error: 'Fotografía inválida o corrupta (Base64).' }, 400)
        next
      end

      timestamp = Time.now.strftime('%Y-%m-%d %H:%M:%S')
      db.execute(
        "INSERT INTO attendance_records (employee_id, record_type, timestamp, photo_path, notes, device_info) VALUES (?, ?, ?, ?, ?, ?)",
        [emp_id, record_type, timestamp, photo_path, notes, device_info]
      )
      rec_id = db.last_insert_row_id

      sync_to_google_apps_script({
        accion: 'registrarAsistencia',
        idEmpleado: (emp && emp['code']) ? emp['code'].to_s : emp_id.to_s,
        nombre: emp ? emp['name'].to_s : '',
        sucursal: emp ? emp['department'].to_s : '928',
        tipoEvento: record_type.to_s,
        imagenBase64: photo_base64.to_s
      })

      json_response(res, {
        success: true,
        message: "Registro guardado con éxito.",
        record: {
          id: rec_id,
          employee_name: emp ? emp['name'] : '',
          employee_code: emp ? emp['code'] : '',
          record_type: record_type,
          timestamp: timestamp,
          photo_path: photo_path
        }
      })
    elsif req.request_method == 'OPTIONS'
      json_response(res, {})
    end
  end

  # API: Justifications (Public Kiosk endpoint with employee confirmation)
  server.mount_proc '/api/justification' do |req, res|
    if req.request_method == 'POST'
      data = parse_json_body(req)
      emp_id = data['employee_id'].to_i
      absence_date = data['absence_date'].to_s.strip
      reason = data['reason'].to_s.strip.upcase
      confirmed = data['confirmed'] ? 1 : 0
      
      start_date = data['start_date'].to_s.strip
      end_date = data['end_date'].to_s.strip
      vac_days_used = data['vacation_days_used'] ? data['vacation_days_used'].to_i : 0
      license_type = data['license_type'].to_s.strip
      supervisor_password = data['supervisor_password'].to_s.strip

      imss_folio = data['imss_folio'].to_s.strip
      imss_photo_base64 = data['imss_photo']
      notes = data['notes'].to_s.strip

      valid_reasons = ['FALTA', 'INCAPACIDAD_IMSS', 'VACACIONES', 'DESCANSO', 'LICENCIA']
      unless valid_reasons.include?(reason)
        json_response(res, { success: false, error: 'Motivo de inasistencia inválido.' }, 400)
        next
      end

      if emp_id <= 0
        json_response(res, { success: false, error: 'ID de colaborador inválido.' }, 400)
        next
      end

      emp_record = db.get_first_row("SELECT name, code, hire_date FROM employees WHERE id = ?", [emp_id])
      unless emp_record
        json_response(res, { success: false, error: 'Colaborador no encontrado.' }, 404)
        next
      end

      parsed_absence = (Date.strptime(absence_date, '%Y-%m-%d') rescue nil)
      unless parsed_absence
        json_response(res, { success: false, error: 'Fecha de incidencia inválida (use YYYY-MM-DD).' }, 400)
        next
      end

      unless start_date.empty?
        parsed_start = (Date.strptime(start_date, '%Y-%m-%d') rescue nil)
        unless parsed_start
          json_response(res, { success: false, error: 'Fecha de inicio inválida (use YYYY-MM-DD).' }, 400)
          next
        end
      end

      unless end_date.empty?
        parsed_end = (Date.strptime(end_date, '%Y-%m-%d') rescue nil)
        unless parsed_end
          json_response(res, { success: false, error: 'Fecha de fin inválida (use YYYY-MM-DD).' }, 400)
          next
        end
        if !start_date.empty? && parsed_end < Date.strptime(start_date, '%Y-%m-%d')
          json_response(res, { success: false, error: 'La fecha de fin no puede ser anterior a la fecha de inicio.' }, 400)
          next
        end
      end

      if confirmed != 1
        json_response(res, { success: false, error: 'El empleado debe confirmar el motivo para procesar la justificación.' }, 400)
        next
      end

      if reason == 'VACACIONES'
        emp = emp_record
        start_date = absence_date if start_date.empty?
        end_date = start_date if end_date.empty?

        eligibility = check_vacation_eligibility(emp['hire_date'], start_date)

        if !eligibility[:eligible]
          stored_pwd = db.get_first_value("SELECT value FROM app_settings WHERE key = 'supervisor_password'") || 'admin123'
          if supervisor_password.empty?
            json_response(res, {
              success: false,
              requires_password: true,
              error: "El colaborador #{emp['name']} ingresó el #{eligibility[:hire_date_display]} (#{eligibility[:seniority_text]}) y aún NO cumple su primer año. Para autorizar vacaciones anticipadas se requiere contraseña de Recursos Humanos."
            }, 403)
            next
          elsif supervisor_password != stored_pwd
            json_response(res, {
              success: false,
              requires_password: true,
              error: "Contraseña de Recursos Humanos incorrecta."
            }, 401)
            next
          else
            notes = "[AUTORIZACIÓN ESPECIAL: Vacaciones anticipadas antes de 1 año cumplido (Ingreso: #{eligibility[:hire_date_display]}) autorizadas con contraseña de supervisor] #{notes}".strip
          end
        end

        if vac_days_used <= 0
          begin
            d1 = Date.parse(start_date)
            d2 = Date.parse(end_date)
            vac_days_used = [((d2 - d1).to_i + 1), 1].max
          rescue
            vac_days_used = 1
          end
        end
      end

      imss_photo_path = nil
      if reason == 'INCAPACIDAD_IMSS'
        if imss_photo_base64.nil? || imss_photo_base64.empty?
          json_response(res, { success: false, error: 'Para Incapacidad del IMSS es obligatorio adjuntar la fotografía del certificado médico del IMSS.' }, 400)
          next
        end
        imss_photo_path = save_base64_image(imss_photo_base64, 'imss_cert')
        unless imss_photo_path
          json_response(res, { success: false, error: 'Error al procesar la fotografía de incapacidad IMSS.' }, 500)
          next
        end
      end

      confirmed_at = Time.now.strftime('%Y-%m-%d %H:%M:%S')
      db.execute(
        "INSERT INTO absence_justifications (employee_id, absence_date, start_date, end_date, vacation_days_used, license_type, reason, confirmed_by_employee, confirmed_at, imss_folio, imss_photo_path, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [emp_id, absence_date, start_date, end_date, vac_days_used, license_type, reason, confirmed, confirmed_at, imss_folio, imss_photo_path, notes]
      )
      just_id = db.last_insert_row_id
      emp = db.get_first_row("SELECT name, code FROM employees WHERE id = ?", [emp_id])

      sync_to_google_apps_script({
        accion: 'registrarIncidencia',
        action: 'registrarIncidencia',
        id: emp_id,
        employee_id: emp_id,
        codigo: emp ? emp['code'] : '',
        nombre: emp ? emp['name'] : '',
        absence_date: absence_date,
        fecha: absence_date,
        start_date: start_date,
        fecha_inicio: start_date,
        end_date: end_date,
        fecha_fin: end_date,
        reason: reason,
        motivo: reason,
        tipo: reason,
        notes: notes,
        notas: notes,
        imss_folio: imss_folio,
        imss_photo: imss_photo_base64,
        vacation_days_used: vac_days_used,
        dias_vacaciones: vac_days_used,
        license_type: license_type
      })

      json_response(res, {
        success: true,
        message: "Justificación por #{reason} confirmada y guardada.",
        justification: {
          id: just_id,
          employee_name: emp ? emp['name'] : '',
          employee_code: emp ? emp['code'] : '',
          absence_date: absence_date,
          start_date: start_date,
          end_date: end_date,
          vacation_days_used: vac_days_used,
          license_type: license_type,
          reason: reason,
          imss_photo_path: imss_photo_path,
          imss_folio: imss_folio,
          confirmed_at: confirmed_at
        }
      })
    elsif req.request_method == 'OPTIONS'
      json_response(res, {})
    end
  end

  # API: Vacations Module (PROTECTED BY ADMIN PIN)
  server.mount_proc '/api/vacations' do |req, res|
    unless authenticate_admin(req, db)
      json_response(res, { success: false, error: 'Acceso restringido. Se requiere PIN de Administrador para ver o modificar saldos de vacaciones.' }, 401)
      next
    end

    if req.request_method == 'GET'
      employees = db.execute("SELECT id, code, name, department, position, vacation_days_total, hire_date FROM employees WHERE active = 1 ORDER BY name ASC")
      today_str = Time.now.strftime('%Y-%m-%d')

      list = employees.map do |emp|
        used = db.get_first_value(
          "SELECT COALESCE(SUM(vacation_days_used), 0) FROM absence_justifications WHERE employee_id = ? AND reason = 'VACACIONES'",
          [emp['id']]
        ) || 0
        total = emp['vacation_days_total'] || 12
        available = [total - used, 0].max

        eligibility = check_vacation_eligibility(emp['hire_date'], today_str)

        history = db.execute(
          "SELECT id, start_date, end_date, vacation_days_used, confirmed_at, notes FROM absence_justifications WHERE employee_id = ? AND reason = 'VACACIONES' ORDER BY start_date DESC",
          [emp['id']]
        )

        emp.merge({
          'vacation_days_used' => used,
          'vacation_days_available' => available,
          'eligibility' => eligibility,
          'history' => history
        })
      end

      json_response(res, { success: true, employees_vacations: list })
    elsif req.request_method == 'POST'
      data = parse_json_body(req)
      emp_id = data['employee_id'].to_i
      new_total = data['vacation_days_total'].to_i

      db.execute("UPDATE employees SET vacation_days_total = ? WHERE id = ?", [new_total, emp_id])
      json_response(res, { success: true, message: 'Días totales de vacaciones actualizados.' })
    elsif req.request_method == 'OPTIONS'
      json_response(res, {})
    end
  end

  # Helper: Operational Date (Jornada 08:00 AM a 03:00 AM del día siguiente, reinicio a las 03:00 AM)
  current_operational_date = lambda do |now = Time.now|
    (now.hour < 3 ? (now - 86400) : now).strftime('%Y-%m-%d')
  end

  # API: Reports (PROTECTED BY ADMIN PIN - Confidential Employee Photos & IMSS slips)
  server.mount_proc '/api/reports' do |req, res|
    unless authenticate_admin(req, db)
      json_response(res, { success: false, error: 'Acceso restringido. Se requiere PIN de Administrador para auditar registros fotográficos e incapacidades IMSS.' }, 401)
      next
    end

    op_today = current_operational_date.call
    date_from = (req.query['date_from'] && !req.query['date_from'].empty?) ? req.query['date_from'] : op_today
    date_to = (req.query['date_to'] && !req.query['date_to'].empty?) ? req.query['date_to'] : op_today
    emp_id = req.query['employee_id'] ? req.query['employee_id'].to_i : 0

    next_day_after_to = (Date.parse(date_to) + 1).strftime('%Y-%m-%d') rescue date_to
    window_start = "#{date_from} 03:00:00"
    window_end = "#{next_day_after_to} 03:00:00"

    att_query = <<-SQL
      SELECT 
        'ASISTENCIA' AS category,
        ar.id,
        ar.record_type,
        ar.timestamp,
        date(ar.timestamp, 'localtime') AS record_date,
        time(ar.timestamp, 'localtime') AS record_time,
        ar.photo_path,
        ar.notes,
        e.id AS employee_id,
        e.code AS employee_code,
        e.name AS employee_name,
        e.department,
        e.position,
        NULL AS reason,
        NULL AS imss_folio,
        NULL AS imss_photo_path,
        NULL AS start_date,
        NULL AS end_date,
        NULL AS vacation_days_used,
        NULL AS license_type,
        NULL AS confirmed_at
      FROM attendance_records ar
      JOIN employees e ON e.id = ar.employee_id
      WHERE datetime(ar.timestamp, 'localtime') >= ? AND datetime(ar.timestamp, 'localtime') < ?
    SQL

    params = [window_start, window_end]
    if emp_id > 0
      att_query += " AND e.id = ?"
      params << emp_id
    end

    abs_query = <<-SQL
      SELECT 
        'JUSTIFICACION' AS category,
        aj.id,
        'JUSTIFICACION_DIA' AS record_type,
        aj.confirmed_at AS timestamp,
        aj.absence_date AS record_date,
        time(aj.confirmed_at, 'localtime') AS record_time,
        aj.imss_photo_path AS photo_path,
        aj.notes,
        e.id AS employee_id,
        e.code AS employee_code,
        e.name AS employee_name,
        e.department,
        e.position,
        aj.reason,
        aj.imss_folio,
        aj.imss_photo_path,
        aj.start_date,
        aj.end_date,
        aj.vacation_days_used,
        aj.license_type,
        aj.confirmed_at
      FROM absence_justifications aj
      JOIN employees e ON e.id = aj.employee_id
      WHERE aj.absence_date BETWEEN ? AND ? OR aj.start_date BETWEEN ? AND ?
    SQL

    abs_params = [date_from, date_to, date_from, date_to]
    if emp_id > 0
      abs_query += " AND e.id = ?"
      abs_params << emp_id
    end

    att_records = db.execute(att_query, params)
    abs_records = db.execute(abs_query, abs_params)

    combined = (att_records + abs_records).sort_by { |r| r['timestamp'] || r['record_date'] }.reverse

    json_response(res, {
      success: true,
      records: combined,
      date_from: date_from,
      date_to: date_to,
      operational_today: op_today
    })
  end

  # API: Summary (Accessible for Kiosk metrics - corte diario 03:00 AM)
  server.mount_proc '/api/summary' do |req, res|
    today = current_operational_date.call
    next_day = (Date.parse(today) + 1).strftime('%Y-%m-%d')
    window_start = "#{today} 03:00:00"
    window_end = "#{next_day} 03:00:00"

    total_employees = db.get_first_value("SELECT COUNT(*) FROM employees WHERE active = 1") || 0
    today_entradas = db.get_first_value(
      "SELECT COUNT(DISTINCT employee_id) FROM attendance_records WHERE record_type = 'ENTRADA' AND datetime(timestamp, 'localtime') >= ? AND datetime(timestamp, 'localtime') < ?",
      [window_start, window_end]
    ) || 0
    today_comidas = db.get_first_value(
      "SELECT COUNT(*) FROM attendance_records WHERE record_type IN ('SALIDA_COMIDA', 'REGRESO_COMIDA') AND datetime(timestamp, 'localtime') >= ? AND datetime(timestamp, 'localtime') < ?",
      [window_start, window_end]
    ) || 0
    today_salidas = db.get_first_value(
      "SELECT COUNT(DISTINCT employee_id) FROM attendance_records WHERE record_type = 'SALIDA' AND datetime(timestamp, 'localtime') >= ? AND datetime(timestamp, 'localtime') < ?",
      [window_start, window_end]
    ) || 0
    today_imss = db.get_first_value(
      "SELECT COUNT(*) FROM absence_justifications WHERE reason = 'INCAPACIDAD_IMSS' AND absence_date = ?",
      [today]
    ) || 0
    today_descanso = db.get_first_value(
      "SELECT COUNT(*) FROM absence_justifications WHERE reason = 'DESCANSO' AND absence_date = ?",
      [today]
    ) || 0
    today_faltas = db.get_first_value(
      "SELECT COUNT(*) FROM absence_justifications WHERE reason = 'FALTA' AND absence_date = ?",
      [today]
    ) || 0
    today_vacaciones = db.get_first_value(
      "SELECT COUNT(*) FROM absence_justifications WHERE reason = 'VACACIONES' AND (absence_date = ? OR (? BETWEEN start_date AND end_date))",
      [today, today]
    ) || 0
    today_licencias = db.get_first_value(
      "SELECT COUNT(*) FROM absence_justifications WHERE reason = 'LICENCIA' AND absence_date = ?",
      [today]
    ) || 0

    json_response(res, {
      success: true,
      today: today,
      stats: {
        total_employees: total_employees,
        entradas: today_entradas,
        comidas: today_comidas,
        salidas: today_salidas,
        imss: today_imss,
        descanso: today_descanso,
        faltas: today_faltas,
        vacaciones: today_vacaciones,
        licencias: today_licencias
      }
    })
  end

  # API: Admin Backup Database Download (Protected with PIN)
  server.mount_proc '/api/admin/backup' do |req, res|
    client_pin = req['X-Admin-PIN'] || req.query['pin']
    if client_pin != ADMIN_PIN
      json_response(res, { error: 'No autorizado. Se requiere PIN de Administrador.' }, 401)
      next
    end

    if File.exist?(DB_PATH)
      res.status = 200
      res['Content-Type'] = 'application/x-sqlite3'
      res['Content-Disposition'] = "attachment; filename=\"checador_respaldo_#{Time.now.strftime('%Y%m%d_%H%M%S')}.db\""
      res.body = File.binread(DB_PATH)
    else
      json_response(res, { error: 'Base de datos no encontrada.' }, 404)
    end
  end
end

def build_server(base_port, options = {})
  port = base_port
  5.times do |i|
    begin
      server = WEBrick::HTTPServer.new(options.merge(
        Port: port,
        BindAddress: '0.0.0.0',
        AccessLog: [],
        Logger: WEBrick::Log.new($stdout, WEBrick::Log::WARN)
      ))
      return [server, port]
    rescue Errno::EADDRINUSE
      raise if IS_CLOUD
      port += 2
    end
  end
  raise "No se pudo enlazar el servidor a los puertos probados"
end

http_server, actual_http_port = build_server(PORT_HTTP)
setup_server_routes(http_server, db)

if IS_CLOUD
  puts "=========================================================="
  puts "  CHECADOR PRO 360 - MODO NUBE (CLOUD DEPLOY)             "
  puts "  Puerto: #{actual_http_port}                             "
  puts "  🔒 PIN de Administrador por defecto: 1234              "
  puts "=========================================================="
  http_server.start
else
  https_server, actual_https_port = build_server(PORT_HTTPS, SSLEnable: true, SSLCertName: [['CN', LOCAL_IP]])
  setup_server_routes(https_server, db)

  trap('INT') do
    http_server.shutdown
    https_server.shutdown
  end
  trap('TERM') do
    http_server.shutdown
    https_server.shutdown
  end

  puts "=========================================================="
  puts "  CHECADOR PRO 360 - SERVIDOR EN LÍNEA                    "
  puts "  📍 Local (Mac):    http://localhost:#{actual_http_port}  "
  puts "  📱 Móvil / iPad:   https://#{LOCAL_IP}:#{actual_https_port} "
  puts "  🔒 PIN de Administrador (Áreas sensibles): 1234        "
  puts "  🔑 Clave Vacaciones Supervisor: admin123                "
  puts "=========================================================="

  t1 = Thread.new { http_server.start }
  t2 = Thread.new { https_server.start }

  t1.join
  t2.join
end
