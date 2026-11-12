# Test script for 1-year vacation seniority rule and password bypass
require 'sqlite3'
require 'date'

db = SQLite3::Database.new(File.expand_path('checador.db', __dir__))
db.results_as_hash = true

puts "--- PROBANDO REGLA DE 1 AÑO DE ANTIGÜEDAD PARA VACACIONES ---"

# Check Luis Angel Rodriguez Morales (hired today)
emp_new = db.get_first_row("SELECT * FROM employees WHERE code = 'EG 001'")
puts "1. Colaborador nuevo: #{emp_new['name']} (Ingreso: #{emp_new['hire_date']})"

hire_date = Date.parse(emp_new['hire_date'])
today = Date.today
anniversary = Date.new(hire_date.year + 1, hire_date.month, hire_date.day) rescue (hire_date + 365)
eligible = today >= anniversary

puts "   ¿Tiene más de 1 año cumplido? #{eligible ? 'SÍ' : 'NO (BLOQUEADO)'}"
puts "   Fecha de aniversario para vacaciones: #{anniversary}"
raise "Error: Debería estar bloqueado" if eligible

# Check Carlos Mendoza Silva (hired in 2024 or 2023)
emp_old = db.get_first_row("SELECT * FROM employees WHERE code = 'EMP-001'")
puts "\n2. Colaborador antiguo: #{emp_old['name']} (Ingreso: #{emp_old['hire_date']})"
hire_old = Date.parse(emp_old['hire_date'])
anniv_old = Date.new(hire_old.year + 1, hire_old.month, hire_old.day) rescue (hire_old + 365)
eligible_old = today >= anniv_old
puts "   ¿Tiene más de 1 año cumplido? #{eligible_old ? 'SÍ (AUTORIZADO)' : 'NO'}"
raise "Error: Debería estar autorizado" unless eligible_old

# Check Supervisor Password in DB
pwd = db.get_first_value("SELECT value FROM app_settings WHERE key = 'supervisor_password'")
puts "\n3. Contraseña de supervisor en base de datos: #{pwd}"
raise "Error: Clave no encontrada" unless pwd == 'admin123'

puts "\n>> TODAS LAS PRUEBAS DE RESTRICCIÓN DE VACACIONES PASARON EXITOSAMENTE!"
