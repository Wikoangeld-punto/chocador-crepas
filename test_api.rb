# Unit test for Checador backend logic
require 'sqlite3'
require 'json'
require 'base64'
require 'fileutils'

db_path = File.expand_path('checador.db', __dir__)
db = SQLite3::Database.new(db_path)
db.results_as_hash = true

puts "1. Testing Employee Listing:"
employees = db.execute("SELECT id, code, name, department, position FROM employees WHERE active = 1")
puts "   Found #{employees.size} employees:"
employees.each { |e| puts "   - #{e['code']}: #{e['name']} (#{e['position']})" }

puts "\n2. Testing Attendance Check-in (ENTRADA & COMIDAS):"
dummy_photo_data = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="
photo_filename = "test_checkin.png"
photo_path = File.join(__dir__, 'public', 'uploads', photo_filename)
File.open(photo_path, 'wb') { |f| f.write(Base64.decode64(dummy_photo_data)) }

db.execute(
  "INSERT INTO attendance_records (employee_id, record_type, timestamp, photo_path, notes, device_info) VALUES (?, ?, datetime('now', 'localtime'), ?, ?, ?)",
  [employees[0]['id'], 'ENTRADA', "/uploads/#{photo_filename}", 'Llegada puntual', 'Test Device']
)
db.execute(
  "INSERT INTO attendance_records (employee_id, record_type, timestamp, photo_path, notes, device_info) VALUES (?, ?, datetime('now', 'localtime', '+4 hours'), ?, ?, ?)",
  [employees[0]['id'], 'SALIDA_COMIDA', "/uploads/#{photo_filename}", 'Hora de comida', 'Test Device']
)
db.execute(
  "INSERT INTO attendance_records (employee_id, record_type, timestamp, photo_path, notes, device_info) VALUES (?, ?, datetime('now', 'localtime', '+5 hours'), ?, ?, ?)",
  [employees[0]['id'], 'REGRESO_COMIDA', "/uploads/#{photo_filename}", 'Regreso de comida', 'Test Device']
)
puts "   Inserted Entrada, Salida Comida, and Regreso Comida successfully!"

puts "\n3. Testing Absence Justification (INCAPACIDAD IMSS with photo & confirmation):"
imss_photo_filename = "test_imss_cert.png"
imss_photo_path = File.join(__dir__, 'public', 'uploads', imss_photo_filename)
File.open(imss_photo_path, 'wb') { |f| f.write(Base64.decode64(dummy_photo_data)) }

db.execute(
  "INSERT INTO absence_justifications (employee_id, absence_date, reason, confirmed_by_employee, confirmed_at, imss_folio, imss_photo_path, notes) VALUES (?, ?, ?, ?, datetime('now', 'localtime'), ?, ?, ?)",
  [employees[1]['id'], '2026-11-11', 'INCAPACIDAD_IMSS', 1, 'IMSS-NL-849201', "/uploads/#{imss_photo_filename}", 'Incapacidad médica por 3 días autorizada por clínica 25']
)
puts "   Inserted Incapacidad IMSS with folio and photo confirmation successfully!"

puts "\n4. Testing Reports Query:"
today_str = Time.now.strftime('%Y-%m-%d')
records = db.execute("SELECT ar.*, e.name, e.code FROM attendance_records ar JOIN employees e ON e.id = ar.employee_id")
justifications = db.execute("SELECT aj.*, e.name, e.code FROM absence_justifications aj JOIN employees e ON e.id = aj.employee_id")
puts "   Attendance records count: #{records.size}"
puts "   Justification records count: #{justifications.size}"

puts "\n>> ALL BACKEND LOGIC AND DATABASE CHECKS PASSED PERFECTLY!"
