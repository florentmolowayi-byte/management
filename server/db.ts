import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const dataDir = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

const dbPath = path.join(dataDir, 'hospital.db');
export const db = new DatabaseSync(dbPath);

db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA journal_mode = WAL;');

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derivedKey = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derivedKey}`;
}

export function verifyPassword(password: string, storedHash: string | null): boolean {
  if (!storedHash || !storedHash.includes(':')) {
    return false;
  }
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

export function initializeDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS roles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT,
      full_name TEXT NOT NULL,
      role_id INTEGER NOT NULL REFERENCES roles(id),
      phone TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      token_hash TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS departments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      code TEXT NOT NULL UNIQUE,
      description TEXT,
      head_doctor_name TEXT,
      floor TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS doctors (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
      department_id INTEGER NOT NULL REFERENCES departments(id),
      license_number TEXT NOT NULL UNIQUE,
      specialty TEXT NOT NULL,
      consultation_fee REAL NOT NULL DEFAULT 150,
      availability_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'Available',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS patients (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      patient_code TEXT NOT NULL UNIQUE,
      user_id INTEGER UNIQUE REFERENCES users(id) ON DELETE SET NULL,
      first_name TEXT NOT NULL,
      last_name TEXT NOT NULL,
      date_of_birth TEXT NOT NULL,
      gender TEXT NOT NULL,
      blood_group TEXT,
      phone TEXT NOT NULL,
      email TEXT,
      address TEXT,
      emergency_contact_name TEXT,
      emergency_contact_phone TEXT,
      allergies TEXT,
      insurance_provider TEXT,
      insurance_number TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS appointments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      appointment_code TEXT NOT NULL UNIQUE,
      patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
      doctor_id INTEGER NOT NULL REFERENCES doctors(id),
      department_id INTEGER NOT NULL REFERENCES departments(id),
      appointment_date TEXT NOT NULL,
      appointment_time TEXT NOT NULL,
      duration_minutes INTEGER NOT NULL DEFAULT 30,
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Pending',
      notes TEXT,
      checked_in_at TEXT,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS medical_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
      doctor_id INTEGER NOT NULL REFERENCES doctors(id),
      appointment_id INTEGER REFERENCES appointments(id) ON DELETE SET NULL,
      visit_date TEXT NOT NULL,
      chief_complaint TEXT NOT NULL,
      consultation_notes TEXT NOT NULL,
      physical_exam TEXT,
      nursing_notes TEXT,
      is_released_to_patient INTEGER NOT NULL DEFAULT 1,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS diagnoses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      medical_record_id INTEGER NOT NULL REFERENCES medical_records(id) ON DELETE CASCADE,
      patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
      doctor_id INTEGER NOT NULL REFERENCES doctors(id),
      icd_code TEXT NOT NULL,
      diagnosis_name TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'Moderate',
      notes TEXT,
      diagnosed_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS medications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      generic_name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'General',
      dosage_form TEXT NOT NULL,
      strength TEXT NOT NULL,
      unit_price REAL NOT NULL DEFAULT 15,
      stock_quantity INTEGER NOT NULL DEFAULT 100,
      reorder_level INTEGER NOT NULL DEFAULT 20,
      stock_status TEXT NOT NULL DEFAULT 'In Stock',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS prescriptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      medical_record_id INTEGER NOT NULL REFERENCES medical_records(id) ON DELETE CASCADE,
      patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
      doctor_id INTEGER NOT NULL REFERENCES doctors(id),
      medication_id INTEGER NOT NULL REFERENCES medications(id),
      dosage TEXT NOT NULL,
      frequency TEXT NOT NULL,
      duration TEXT NOT NULL,
      instructions TEXT,
      status TEXT NOT NULL DEFAULT 'Active',
      prescribed_at TEXT NOT NULL DEFAULT (datetime('now')),
      dispensed_at TEXT,
      dispensed_by INTEGER REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS patient_vitals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
      appointment_id INTEGER REFERENCES appointments(id) ON DELETE SET NULL,
      recorded_by INTEGER NOT NULL REFERENCES users(id),
      temperature_c REAL,
      blood_pressure_systolic INTEGER,
      blood_pressure_diastolic INTEGER,
      heart_rate_bpm INTEGER,
      respiratory_rate INTEGER,
      spo2_percent INTEGER,
      weight_kg REAL,
      height_cm REAL,
      observations TEXT,
      recorded_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS invoices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_number TEXT NOT NULL UNIQUE,
      patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
      appointment_id INTEGER REFERENCES appointments(id) ON DELETE SET NULL,
      items_json TEXT NOT NULL,
      subtotal REAL NOT NULL,
      tax_amount REAL NOT NULL DEFAULT 0,
      discount_amount REAL NOT NULL DEFAULT 0,
      total_amount REAL NOT NULL,
      paid_amount REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'Unpaid',
      due_date TEXT NOT NULL,
      issued_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      receipt_number TEXT NOT NULL UNIQUE,
      invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
      patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
      amount REAL NOT NULL,
      payment_method TEXT NOT NULL,
      reference_code TEXT,
      received_by INTEGER REFERENCES users(id),
      paid_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      user_email TEXT NOT NULL,
      user_role TEXT NOT NULL,
      action TEXT NOT NULL,
      resource_type TEXT NOT NULL,
      resource_id TEXT,
      details TEXT NOT NULL,
      ip_address TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS system_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS appointment_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      appointment_id INTEGER NOT NULL REFERENCES appointments(id) ON DELETE CASCADE,
      sender_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      sender_role TEXT NOT NULL,
      sender_name TEXT NOT NULL,
      message TEXT NOT NULL,
      is_ai_reply INTEGER NOT NULL DEFAULT 0,
      trigger_type TEXT NOT NULL DEFAULT 'human',
      seen_by_doctor INTEGER NOT NULL DEFAULT 0,
      seen_by_doctor_at TEXT,
      ai_auto_replied_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS nurses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      department_id INTEGER NOT NULL REFERENCES departments(id),
      license_number TEXT UNIQUE NOT NULL,
      specialty TEXT NOT NULL DEFAULT 'General Clinical Nursing',
      shift TEXT NOT NULL DEFAULT 'Day (07:00–15:00)',
      status TEXT NOT NULL DEFAULT 'On Duty',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS staff_attendance (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      attendance_date TEXT NOT NULL,
      shift TEXT NOT NULL DEFAULT 'Day (08:00–17:00)',
      check_in_time TEXT,
      check_out_time TEXT,
      status TEXT NOT NULL DEFAULT 'Present',
      notes TEXT,
      verification_method TEXT NOT NULL DEFAULT 'manual',
      face_confidence INTEGER,
      check_in_photo TEXT,
      check_out_photo TEXT,
      recorded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(user_id, attendance_date)
    );

    CREATE TABLE IF NOT EXISTS staff_face_profiles (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      photo_data_url TEXT NOT NULL,
      enrolled_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      enrolled_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS lab_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_code TEXT UNIQUE NOT NULL,
      patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
      doctor_id INTEGER REFERENCES doctors(id) ON DELETE SET NULL,
      test_name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'Biochemistry',
      priority TEXT NOT NULL DEFAULT 'Routine',
      status TEXT NOT NULL DEFAULT 'Ordered',
      specimen_type TEXT,
      result_summary TEXT,
      reference_range TEXT,
      is_abnormal INTEGER NOT NULL DEFAULT 0,
      is_released_to_patient INTEGER NOT NULL DEFAULT 0,
      ordered_at TEXT NOT NULL DEFAULT (datetime('now')),
      completed_at TEXT,
      completed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      notes TEXT
    );

    CREATE TABLE IF NOT EXISTS rooms_beds (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      room_number TEXT NOT NULL,
      bed_code TEXT UNIQUE NOT NULL,
      department_id INTEGER NOT NULL REFERENCES departments(id),
      ward_name TEXT NOT NULL,
      room_type TEXT NOT NULL DEFAULT 'General Ward',
      floor TEXT NOT NULL DEFAULT '2nd Floor',
      daily_rate REAL NOT NULL DEFAULT 250,
      status TEXT NOT NULL DEFAULT 'Available',
      patient_id INTEGER REFERENCES patients(id) ON DELETE SET NULL,
      attending_doctor_id INTEGER REFERENCES doctors(id) ON DELETE SET NULL,
      admitted_at TEXT,
      notes TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS staff_salaries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      payroll_code TEXT UNIQUE NOT NULL,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      pay_period TEXT NOT NULL,
      base_salary REAL NOT NULL,
      allowances REAL NOT NULL DEFAULT 0,
      overtime_pay REAL NOT NULL DEFAULT 0,
      deductions REAL NOT NULL DEFAULT 0,
      net_salary REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'Pending',
      payment_method TEXT,
      paid_at TEXT,
      notes TEXT,
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(user_id, pay_period)
    );
  `);

  migratePharmacySchema();
  migrateAutomationSchema();
  migrateAttendanceFaceSchema();
  db.prepare(
    "UPDATE system_settings SET value = ?, updated_at = datetime('now') WHERE key = 'hospitalName' AND value = ?"
  ).run('NEAR EAST HOSPİTOL', 'Meridian Care Medical Center');
  seedInitialData();
  migrateNursesSchema();
  seedOperationsData();
  seedSampleAppointmentMessage();
}

function migrateAttendanceFaceSchema(): void {
  const cols = db.prepare('PRAGMA table_info(staff_attendance)').all() as Array<{ name: string }>;
  const existing = new Set(cols.map((c) => c.name));
  if (!existing.has('verification_method')) {
    db.exec("ALTER TABLE staff_attendance ADD COLUMN verification_method TEXT NOT NULL DEFAULT 'manual';");
  }
  if (!existing.has('face_confidence')) {
    db.exec('ALTER TABLE staff_attendance ADD COLUMN face_confidence INTEGER;');
  }
  if (!existing.has('check_in_photo')) {
    db.exec('ALTER TABLE staff_attendance ADD COLUMN check_in_photo TEXT;');
  }
  if (!existing.has('check_out_photo')) {
    db.exec('ALTER TABLE staff_attendance ADD COLUMN check_out_photo TEXT;');
  }
}

function seedOperationsData(): void {
  const today = isoDateOffset(0);
  const yesterday = isoDateOffset(-1);
  const currentMonth = today.slice(0, 7);
  const prevMonthDate = new Date();
  prevMonthDate.setMonth(prevMonthDate.getMonth() - 1);
  const prevMonth = prevMonthDate.toISOString().slice(0, 7);

  const staffUsers = db
    .prepare(
      `SELECT u.id, u.full_name as fullName, r.name as role
       FROM users u
       JOIN roles r ON r.id = u.role_id
       WHERE r.name IN ('admin', 'doctor', 'receptionist', 'nurse')
       ORDER BY u.id ASC`
    )
    .all() as Array<{ id: number; fullName: string; role: string }>;

  const departments = db
    .prepare('SELECT id, name, code, floor FROM departments ORDER BY id ASC')
    .all() as Array<{ id: number; name: string; code: string; floor: string | null }>;

  const patients = db
    .prepare('SELECT id FROM patients ORDER BY id ASC')
    .all() as Array<{ id: number }>;

  const doctors = db
    .prepare('SELECT id FROM doctors ORDER BY id ASC')
    .all() as Array<{ id: number }>;

  const adminId = staffUsers.find((u) => u.role === 'admin')?.id ?? null;

  // 1. Seed Staff Attendance (if empty)
  const attCount = (
    db.prepare('SELECT COUNT(*) as count FROM staff_attendance').get() as { count: number }
  ).count;
  if (attCount === 0 && staffUsers.length > 0) {
    const insAtt = db.prepare(`
      INSERT OR IGNORE INTO staff_attendance (
        user_id, attendance_date, shift, check_in_time, check_out_time, status, notes, recorded_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    staffUsers.forEach((s, idx) => {
      const shift = s.role === 'nurse' ? 'Day (07:00–15:00)' : 'Day (08:30–17:00)';
      insAtt.run(
        s.id,
        yesterday,
        shift,
        s.role === 'nurse' ? '06:55' : '08:22',
        s.role === 'nurse' ? '15:05' : '17:02',
        'Present',
        'Completed full shift.',
        adminId
      );
      if (idx === 2) {
        insAtt.run(s.id, today, shift, '08:47', null, 'Late', 'Arrived 17 min late due to traffic.', adminId);
      } else {
        insAtt.run(
          s.id,
          today,
          shift,
          s.role === 'nurse' ? '06:58' : '08:20',
          null,
          'Present',
          'Checked in on schedule.',
          adminId
        );
      }
    });
  }

  // 2. Seed Lab Orders (if empty)
  const labCount = (
    db.prepare('SELECT COUNT(*) as count FROM lab_orders').get() as { count: number }
  ).count;
  if (labCount === 0 && patients.length >= 2 && doctors.length >= 1) {
    const insLab = db.prepare(`
      INSERT OR IGNORE INTO lab_orders (
        order_code, patient_id, doctor_id, test_name, category, priority, status,
        specimen_type, result_summary, reference_range, is_abnormal, is_released_to_patient,
        ordered_at, completed_at, completed_by, notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const p1 = patients[0].id;
    const p2 = patients[1].id;
    const p3 = patients[2]?.id ?? p1;
    const d1 = doctors[0].id;
    const d2 = doctors[1]?.id ?? d1;

    insLab.run(
      'LAB-2026-3001', p1, d1, 'Complete Blood Count (CBC)', 'Hematology', 'Routine', 'Completed',
      'EDTA Whole Blood', 'WBC 6.4 K/uL, RBC 4.6 M/uL, Hemoglobin 13.8 g/dL, Platelets 245 K/uL — all within normal limits.',
      'WBC 4.5–11.0 K/uL; Hgb 12.0–15.5 g/dL', 0, 1,
      `${yesterday} 09:15:00`, `${yesterday} 13:40:00`, adminId, 'Annual cardiovascular baseline panel.'
    );
    insLab.run(
      'LAB-2026-3002', p2, d2, 'HbA1c & Fasting Glucose', 'Biochemistry', 'Routine', 'Completed',
      'Venous Blood (Serum)', 'HbA1c 6.8% (down from 7.2%), Fasting Glucose 124 mg/dL — mildly elevated above optimal range.',
      'HbA1c < 5.7%; Glucose 70–99 mg/dL', 1, 1,
      `${yesterday} 10:05:00`, `${yesterday} 15:10:00`, adminId, 'Diabetes follow-up monitoring.'
    );
    insLab.run(
      'LAB-2026-3003', p3, d2, 'Comprehensive Lipid Panel', 'Biochemistry', 'Urgent', 'In Progress',
      'Fasting Serum', null, 'LDL < 100 mg/dL; HDL > 50 mg/dL', 0, 0,
      `${today} 08:30:00`, null, null, 'Requested prior to upcoming endocrinology consult.'
    );
    insLab.run(
      'LAB-2026-3004', p1, d1, 'High-Sensitivity Troponin I', 'Cardiology', 'STAT', 'Sample Collected',
      'Lithium Heparin Plasma', null, '< 14 ng/L', 0, 0,
      `${today} 09:45:00`, null, null, 'Priority cardiac screening panel.'
    );
  }

  // 3. Seed Rooms & Beds (if empty)
  const bedCount = (
    db.prepare('SELECT COUNT(*) as count FROM rooms_beds').get() as { count: number }
  ).count;
  if (bedCount === 0 && departments.length > 0) {
    const dep1 = departments[0];
    const dep2 = departments[1] ?? dep1;
    const dep3 = departments[2] ?? dep1;
    const dep4 = departments[3] ?? dep1;

    const insBed = db.prepare(`
      INSERT OR IGNORE INTO rooms_beds (
        room_number, bed_code, department_id, ward_name, room_type, floor,
        daily_rate, status, patient_id, attending_doctor_id, admitted_at, notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const p2 = patients[1]?.id ?? null;
    const d1 = doctors[0]?.id ?? null;
    const d2 = doctors[1]?.id ?? d1;

    insBed.run('201', 'CAR-201-A', dep1.id, 'Cardiology Observation', 'Private Room', dep1.floor || '2nd Floor', 420, p2 ? 'Occupied' : 'Available', p2, d1, p2 ? `${yesterday} 14:20:00` : null, 'Continuous telemetry monitor active.');
    insBed.run('201', 'CAR-201-B', dep1.id, 'Cardiology Observation', 'Semi-Private', dep1.floor || '2nd Floor', 310, 'Available', null, null, null, 'Telemetry unit tested and ready.');
    insBed.run('204', 'ICU-204-A', dep1.id, 'Cardiac ICU', 'ICU', '2nd Floor, North Wing', 890, 'Available', null, null, null, 'Ventilator & infusion pump prepped.');
    insBed.run('301', 'INT-301-A', dep2.id, 'Internal Medicine Ward', 'General Ward', dep2.floor || '3rd Floor', 220, 'Available', null, null, null, 'Standard inpatient bed.');
    insBed.run('301', 'INT-301-B', dep2.id, 'Internal Medicine Ward', 'General Ward', dep2.floor || '3rd Floor', 220, 'Cleaning', null, null, null, 'Turnover disinfection scheduled.');
    insBed.run('305', 'INT-305-A', dep2.id, 'Internal Medicine Suite', 'Private Room', dep2.floor || '3rd Floor', 410, 'Available', null, null, null, 'Quiet recovery room.');
    insBed.run('402', 'PED-402-A', dep3.id, 'Pediatrics Care', 'Private Room', dep3.floor || '4th Floor', 340, 'Available', null, null, null, 'Includes parent recliner bed.');
    insBed.run('102', 'EMG-102-A', dep4.id, 'Acute Triage Bay', 'Emergency', '1st Floor', 380, 'Maintenance', null, d2 ? null : null, null, 'Call-bell sensor calibration pending.');
  }

  // 4. Seed Staff Salaries / Payroll (if empty)
  const salCount = (
    db.prepare('SELECT COUNT(*) as count FROM staff_salaries').get() as { count: number }
  ).count;
  if (salCount === 0 && staffUsers.length > 0) {
    const insSal = db.prepare(`
      INSERT OR IGNORE INTO staff_salaries (
        payroll_code, user_id, pay_period, base_salary, allowances, overtime_pay,
        deductions, net_salary, status, payment_method, paid_at, notes, created_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const compByRole: Record<string, { base: number; allow: number; ot: number; ded: number }> = {
      admin: { base: 7200, allow: 600, ot: 0, ded: 1180 },
      doctor: { base: 14500, allow: 1500, ot: 650, ded: 2950 },
      nurse: { base: 5600, allow: 450, ot: 380, ded: 920 },
      receptionist: { base: 3900, allow: 300, ot: 120, ded: 580 },
    };

    staffUsers.forEach((s, idx) => {
      const c = compByRole[s.role] ?? { base: 4500, allow: 300, ot: 0, ded: 700 };
      const netPrev = c.base + c.allow - c.ded;
      const netCurr = c.base + c.allow + c.ot - c.ded;

      insSal.run(
        `PAY-${prevMonth.replace('-', '')}-${String(idx + 1).padStart(2, '0')}`,
        s.id,
        prevMonth,
        c.base,
        c.allow,
        0,
        c.ded,
        netPrev,
        'Paid',
        'Direct Deposit',
        `${prevMonth}-28 16:00:00`,
        'Monthly salary disbursed.',
        adminId
      );

      insSal.run(
        `PAY-${currentMonth.replace('-', '')}-${String(idx + 1).padStart(2, '0')}`,
        s.id,
        currentMonth,
        c.base,
        c.allow,
        c.ot,
        c.ded,
        netCurr,
        idx < 2 ? 'Approved' : 'Pending',
        'Direct Deposit',
        null,
        'Current monthly cycle.',
        adminId
      );
    });
  }
}

function migrateNursesSchema(): void {
  const defaultDept = db
    .prepare('SELECT id FROM departments ORDER BY id ASC LIMIT 1')
    .get() as { id: number } | undefined;
  if (!defaultDept) return;

  const missingNurseUsers = db
    .prepare(
      `SELECT u.id, u.full_name as fullName
       FROM users u
       JOIN roles r ON r.id = u.role_id
       LEFT JOIN nurses n ON n.user_id = u.id
       WHERE r.name = 'nurse' AND n.id IS NULL
       ORDER BY u.id ASC`
    )
    .all() as Array<{ id: number; fullName: string }>;

  const insertNurse = db.prepare(
    `INSERT OR IGNORE INTO nurses (user_id, department_id, license_number, specialty, shift, status)
     VALUES (?, ?, ?, ?, ?, ?)`
  );

  for (const nu of missingNurseUsers) {
    const license = `MA-RN-${31000 + nu.id}`;
    insertNurse.run(
      nu.id,
      defaultDept.id,
      license,
      'Outpatient Triage & Vitals',
      'Day (07:00–15:00)',
      'On Duty'
    );
  }
}

function migrateAutomationSchema(): void {
  const apptCols = (
    db.prepare('PRAGMA table_info(appointments)').all() as Array<{ name: string }>
  ).map((c) => c.name);

  if (!apptCols.includes('doctor_acknowledged_at')) {
    db.exec('ALTER TABLE appointments ADD COLUMN doctor_acknowledged_at TEXT;');
    // Existing Confirmed / Checked-In / Completed visits are already acknowledged
    db.exec(
      "UPDATE appointments SET doctor_acknowledged_at = updated_at WHERE status IN ('Confirmed', 'Checked-In', 'Completed') AND doctor_acknowledged_at IS NULL;"
    );
  }
  if (!apptCols.includes('ai_request_ack_sent_at')) {
    db.exec('ALTER TABLE appointments ADD COLUMN ai_request_ack_sent_at TEXT;');
  }

  const msgCols = (
    db.prepare('PRAGMA table_info(appointment_messages)').all() as Array<{ name: string }>
  ).map((c) => c.name);

  if (!msgCols.includes('trigger_type')) {
    db.exec("ALTER TABLE appointment_messages ADD COLUMN trigger_type TEXT NOT NULL DEFAULT 'human';");
    db.exec("UPDATE appointment_messages SET trigger_type = 'manual_ai' WHERE is_ai_reply = 1 AND trigger_type = 'human';");
  }
  if (!msgCols.includes('ai_auto_replied_at')) {
    db.exec('ALTER TABLE appointment_messages ADD COLUMN ai_auto_replied_at TEXT;');
  }

  // Ensure configurable AI auto-reply settings exist on both fresh and existing DBs
  const ensureSetting = db.prepare('INSERT OR IGNORE INTO system_settings (key, value) VALUES (?, ?)');
  ensureSetting.run('aiAutoReplyEnabled', 'true');
  ensureSetting.run('aiAutoReplyDelayMinutes', '15');
  ensureSetting.run('aiAutoReplyForPendingRequests', 'true');
  ensureSetting.run('aiAutoReplyCustomNote', 'Please arrive 15 minutes before your scheduled time with photo ID and any recent lab results.');
}

function seedSampleAppointmentMessage(): void {
  const existingCount = (
    db.prepare('SELECT COUNT(*) as count FROM appointment_messages').get() as { count: number }
  ).count;
  if (existingCount > 0) return;

  const sampleAppt = db
    .prepare(
      `SELECT a.id, p.user_id as patient_user_id, p.first_name || ' ' || p.last_name as patient_name
       FROM appointments a
       JOIN patients p ON p.id = a.patient_id
       WHERE a.status IN ('Pending', 'Confirmed', 'Checked-In')
       ORDER BY a.appointment_date DESC, a.id DESC
       LIMIT 1`
    )
    .get() as { id: number; patient_user_id: number | null; patient_name: string } | undefined;

  if (!sampleAppt) return;

  db.prepare(
    `INSERT INTO appointment_messages (
      appointment_id, sender_user_id, sender_role, sender_name, message, is_ai_reply, seen_by_doctor
    ) VALUES (?, ?, 'patient', ?, ?, 0, 0)`
  ).run(
    sampleAppt.id,
    sampleAppt.patient_user_id,
    sampleAppt.patient_name,
    'Hello Doctor, should I fast or bring my previous lab reports before my upcoming appointment?'
  );
}

function migratePharmacySchema(): void {
  const medCols = (
    db.prepare('PRAGMA table_info(medications)').all() as Array<{ name: string }>
  ).map((c) => c.name);

  let addedMedCols = false;
  if (!medCols.includes('category')) {
    db.exec("ALTER TABLE medications ADD COLUMN category TEXT NOT NULL DEFAULT 'General';");
    addedMedCols = true;
  }
  if (!medCols.includes('stock_quantity')) {
    db.exec('ALTER TABLE medications ADD COLUMN stock_quantity INTEGER NOT NULL DEFAULT 100;');
    addedMedCols = true;
  }
  if (!medCols.includes('reorder_level')) {
    db.exec('ALTER TABLE medications ADD COLUMN reorder_level INTEGER NOT NULL DEFAULT 20;');
    addedMedCols = true;
  }

  if (addedMedCols) {
    const defaults: Array<[string, string, number, number, string]> = [
      ['Lisinopril', 'Cardiovascular', 140, 25, 'In Stock'],
      ['Metformin ER', 'Endocrinology', 180, 30, 'In Stock'],
      ['Atorvastatin', 'Cardiovascular', 95, 25, 'In Stock'],
      ['Amoxicillin', 'Antibiotic', 65, 25, 'In Stock'],
      ['Albuterol Inhaler', 'Respiratory', 12, 15, 'Low Stock'],
      ['Omeprazole', 'Gastrointestinal', 110, 20, 'In Stock'],
      ['Ibuprofen', 'Analgesic', 240, 40, 'In Stock'],
      ['Azithromycin', 'Antibiotic', 14, 20, 'Low Stock'],
    ];
    const upd = db.prepare(
      'UPDATE medications SET category = ?, stock_quantity = ?, reorder_level = ?, stock_status = ? WHERE name = ?'
    );
    for (const [name, cat, qty, reorder, status] of defaults) {
      upd.run(cat, qty, reorder, status, name);
    }
  }

  const rxCols = (
    db.prepare('PRAGMA table_info(prescriptions)').all() as Array<{ name: string }>
  ).map((c) => c.name);

  if (!rxCols.includes('dispensed_at')) {
    db.exec('ALTER TABLE prescriptions ADD COLUMN dispensed_at TEXT;');
  }
  if (!rxCols.includes('dispensed_by')) {
    db.exec('ALTER TABLE prescriptions ADD COLUMN dispensed_by INTEGER REFERENCES users(id);');
  }
}

function isoDateOffset(daysOffset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + daysOffset);
  return d.toISOString().slice(0, 10);
}

function seedInitialData(): void {
  const existingRoles = db.prepare('SELECT COUNT(*) as count FROM roles').get() as { count: number };
  if (existingRoles.count > 0) {
    return;
  }

  // 1. Seed Roles
  const insertRole = db.prepare('INSERT INTO roles (name, description) VALUES (?, ?)');
  insertRole.run('admin', 'Hospital Administrator — manages staff, departments, analytics, and system settings.');
  insertRole.run('doctor', 'Attending Physician — manages appointments, EMR consultations, diagnoses, and prescriptions.');
  insertRole.run('receptionist', 'Front Desk Coordinator — registers patients, schedules appointments, check-ins, and billing.');
  insertRole.run('nurse', 'Clinical Nurse — records patient observations, vital signs, and nursing notes.');
  insertRole.run('patient', 'Patient Portal — views personal profile, appointment history, and released medical records.');

  const roleIdByName = (name: string): number => {
    const row = db.prepare('SELECT id FROM roles WHERE name = ?').get(name) as { id: number };
    return row.id;
  };

  // 2. Seed System Settings
  const insertSetting = db.prepare('INSERT INTO system_settings (key, value) VALUES (?, ?)');
  insertSetting.run('hospitalName', 'NEAR EAST HOSPİTOL');
  insertSetting.run('hospitalAddress', '420 Meridian Avenue, Suite 200, Boston, MA 02116');
  insertSetting.run('hospitalPhone', '(617) 555-0190');
  insertSetting.run('hospitalEmail', 'care@meridian.demo');
  insertSetting.run('appointmentSlotMinutes', '30');
  insertSetting.run('currencySymbol', '$');
  insertSetting.run('taxRatePercent', '0');
  insertSetting.run('dataRetentionDays', '2555');

  // 3. Seed Departments
  const insertDept = db.prepare(
    'INSERT INTO departments (name, code, description, head_doctor_name, floor) VALUES (?, ?, ?, ?, ?)'
  );
  const deptCardio = Number(
    insertDept.run('Cardiology', 'CARD', 'Cardiovascular diagnostics, ECG, and outpatient heart care.', 'Dr. Marcus Chen', '3rd Floor, East Wing').lastInsertRowid
  );
  const deptInternal = Number(
    insertDept.run('Internal Medicine', 'IMED', 'Primary adult care, chronic disease management, and preventive medicine.', 'Dr. Amara Okafor', '2nd Floor, North Wing').lastInsertRowid
  );
  const deptPeds = Number(
    insertDept.run('Pediatrics', 'PEDS', 'Infant, child, and adolescent clinical care and immunizations.', 'Dr. Elena Rossi', '2nd Floor, South Wing').lastInsertRowid
  );
  const deptOrtho = Number(
    insertDept.run('Orthopedics', 'ORTH', 'Musculoskeletal injury assessment, joint care, and rehabilitation.', 'Dr. Samuel Park', '4th Floor, West Wing').lastInsertRowid
  );

  // 4. Seed Users (Fictional Demo Accounts — password hashes remain NULL until workspace setup)
  const insertUser = db.prepare(
    'INSERT INTO users (email, password_hash, full_name, role_id, phone, is_active) VALUES (?, ?, ?, ?, ?, ?)'
  );

  const adminUserId = Number(
    insertUser.run('admin@meridian.demo', null, 'Sarah Jenkins', roleIdByName('admin'), '(617) 555-0101', 1).lastInsertRowid
  );
  const docChenUserId = Number(
    insertUser.run('dr.chen@meridian.demo', null, 'Dr. Marcus Chen', roleIdByName('doctor'), '(617) 555-0112', 1).lastInsertRowid
  );
  const docOkaforUserId = Number(
    insertUser.run('dr.okafor@meridian.demo', null, 'Dr. Amara Okafor', roleIdByName('doctor'), '(617) 555-0115', 1).lastInsertRowid
  );
  const docRossiUserId = Number(
    insertUser.run('dr.rossi@meridian.demo', null, 'Dr. Elena Rossi', roleIdByName('doctor'), '(617) 555-0118', 1).lastInsertRowid
  );
  const recUserId = Number(
    insertUser.run('reception@meridian.demo', null, 'Clara Vance', roleIdByName('receptionist'), '(617) 555-0124', 1).lastInsertRowid
  );
  const nurseUserId = Number(
    insertUser.run('nurse.patel@meridian.demo', null, 'Priya Patel, RN', roleIdByName('nurse'), '(617) 555-0131', 1).lastInsertRowid
  );
  const patientOliviaUserId = Number(
    insertUser.run('patient.olivia@meridian.demo', null, 'Olivia Bennett', roleIdByName('patient'), '(617) 555-0140', 1).lastInsertRowid
  );

  // 5. Seed Doctors
  const insertDoctor = db.prepare(
    'INSERT INTO doctors (user_id, department_id, license_number, specialty, consultation_fee, availability_json, status) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  const standardSchedule = JSON.stringify({
    days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
    startTime: '08:30',
    endTime: '17:00',
  });
  const docChenId = Number(
    insertDoctor.run(docChenUserId, deptCardio, 'MA-MD-48219', 'Interventional Cardiology', 220, standardSchedule, 'Available').lastInsertRowid
  );
  const docOkaforId = Number(
    insertDoctor.run(docOkaforUserId, deptInternal, 'MA-MD-51904', 'Internal Medicine & Endocrinology', 165, standardSchedule, 'Available').lastInsertRowid
  );
  const docRossiId = Number(
    insertDoctor.run(docRossiUserId, deptPeds, 'MA-MD-60372', 'General Pediatrics', 150, JSON.stringify({
      days: ['Mon', 'Tue', 'Thu', 'Fri'],
      startTime: '09:00',
      endTime: '16:30',
    }), 'Available').lastInsertRowid
  );

  // 6. Seed Fictional Patients
  const insertPatient = db.prepare(`
    INSERT INTO patients (
      patient_code, user_id, first_name, last_name, date_of_birth, gender, blood_group,
      phone, email, address, emergency_contact_name, emergency_contact_phone, allergies,
      insurance_provider, insurance_number
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const patOliviaId = Number(
    insertPatient.run(
      'MRN-2026-1001', patientOliviaUserId, 'Olivia', 'Bennett', '1991-05-14', 'Female', 'O+',
      '(617) 555-0140', 'patient.olivia@meridian.demo', '74 Beacon St, Apt 4B, Boston, MA',
      'Daniel Bennett', '(617) 555-0141', 'Penicillin (mild rash)', 'BlueCross Horizon', 'BCH-8829104'
    ).lastInsertRowid
  );
  const patEthanId = Number(
    insertPatient.run(
      'MRN-2026-1002', null, 'Ethan', 'Alvarez', '1978-11-02', 'Male', 'A+',
      '(617) 555-0152', 'ethan.alvarez@example.demo', '118 Commonwealth Ave, Boston, MA',
      'Sofia Alvarez', '(617) 555-0153', 'No known drug allergies', 'Aetna Care Plus', 'AET-4410293'
    ).lastInsertRowid
  );
  const patGraceId = Number(
    insertPatient.run(
      'MRN-2026-1003', null, 'Grace', 'Takahashi', '1986-08-23', 'Female', 'B+',
      '(617) 555-0166', 'grace.takahashi@example.demo', '29 Newbury St, Boston, MA',
      'Kenji Takahashi', '(617) 555-0167', 'Sulfa drugs', 'United Health Shield', 'UHS-7739201'
    ).lastInsertRowid
  );
  const patLiamId = Number(
    insertPatient.run(
      'MRN-2026-1004', null, 'Liam', 'OConnor', '2016-03-19', 'Male', 'O-',
      '(617) 555-0174', 'claire.oconnor@example.demo', '510 Boylston St, Boston, MA',
      'Claire OConnor', '(617) 555-0175', 'Peanuts', 'Cigna Family Care', 'CIG-5519820'
    ).lastInsertRowid
  );

  // 7. Seed Medications Catalog
  const insertMed = db.prepare(
    'INSERT INTO medications (name, generic_name, category, dosage_form, strength, unit_price, stock_quantity, reorder_level, stock_status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  const medLisinopril = Number(insertMed.run('Lisinopril', 'Lisinopril', 'Cardiovascular', 'Tablet', '10 mg', 18.5, 140, 25, 'In Stock').lastInsertRowid);
  const medMetformin = Number(insertMed.run('Metformin ER', 'Metformin Hydrochloride', 'Endocrinology', 'Tablet', '500 mg', 14.0, 180, 30, 'In Stock').lastInsertRowid);
  const medAtorvastatin = Number(insertMed.run('Atorvastatin', 'Atorvastatin Calcium', 'Cardiovascular', 'Tablet', '20 mg', 22.0, 95, 25, 'In Stock').lastInsertRowid);
  insertMed.run('Amoxicillin', 'Amoxicillin Trihydrate', 'Antibiotic', 'Capsule', '500 mg', 16.0, 65, 25, 'In Stock');
  insertMed.run('Albuterol Inhaler', 'Albuterol Sulfate', 'Respiratory', 'HFA Inhaler', '90 mcg/actuation', 45.0, 12, 15, 'Low Stock');
  insertMed.run('Omeprazole', 'Omeprazole Magnesium', 'Gastrointestinal', 'Delayed-Release Capsule', '20 mg', 19.0, 110, 20, 'In Stock');
  insertMed.run('Ibuprofen', 'Ibuprofen', 'Analgesic', 'Tablet', '400 mg', 9.5, 240, 40, 'In Stock');
  const medAzithromycin = Number(insertMed.run('Azithromycin', 'Azithromycin', 'Antibiotic', 'Tablet', '250 mg', 24.0, 14, 20, 'Low Stock').lastInsertRowid);

  // 8. Seed Appointments across past week, today, and upcoming days
  const insertAppt = db.prepare(`
    INSERT INTO appointments (
      appointment_code, patient_id, doctor_id, department_id, appointment_date, appointment_time,
      duration_minutes, reason, status, notes, checked_in_at, created_by
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const today = isoDateOffset(0);
  const yesterday = isoDateOffset(-1);
  const twoDaysAgo = isoDateOffset(-2);
  const threeDaysAgo = isoDateOffset(-3);
  const fourDaysAgo = isoDateOffset(-4);
  const tomorrow = isoDateOffset(1);
  const twoDaysAhead = isoDateOffset(2);

  const appt1 = Number(
    insertAppt.run('APT-2026-0101', patOliviaId, docChenId, deptCardio, threeDaysAgo, '09:30', 30, 'Annual cardiovascular checkup & mild palpitations', 'Completed', 'ECG normal sinus rhythm.', `${threeDaysAgo}T09:22:00Z`, recUserId).lastInsertRowid
  );
  const appt2 = Number(
    insertAppt.run('APT-2026-0102', patEthanId, docOkaforId, deptInternal, twoDaysAgo, '10:30', 30, 'Hypertension and glucose follow-up', 'Completed', 'Reviewed 30-day home BP log.', `${twoDaysAgo}T10:18:00Z`, recUserId).lastInsertRowid
  );
  insertAppt.run('APT-2026-0103', patGraceId, docOkaforId, deptInternal, yesterday, '14:00', 30, 'Persistent seasonal bronchitis', 'Completed', 'Chest clear after nebulizer assessment.', `${yesterday}T13:50:00Z`, recUserId);
  insertAppt.run('APT-2026-0104', patLiamId, docRossiId, deptPeds, fourDaysAgo, '11:00', 30, 'School wellness physical and asthma review', 'Completed', 'Cleared for athletics.', `${fourDaysAgo}T10:55:00Z`, recUserId);

  // Today's appointments
  const apptToday1 = Number(
    insertAppt.run('APT-2026-0105', patOliviaId, docOkaforId, deptInternal, today, '09:00', 30, 'Follow-up lab review & wellness consult', 'Checked-In', 'Patient arrived at front desk, ready for vitals.', `${today}T08:52:00Z`, recUserId).lastInsertRowid
  );
  insertAppt.run('APT-2026-0106', patEthanId, docChenId, deptCardio, today, '10:30', 30, 'Echocardiogram results consultation', 'Confirmed', 'Echo report attached in EMR.', null, recUserId);
  insertAppt.run('APT-2026-0107', patGraceId, docChenId, deptCardio, today, '13:30', 30, 'Blood pressure medication titration', 'Pending', 'Requested morning slot if available.', null, recUserId);
  insertAppt.run('APT-2026-0108', patLiamId, docRossiId, deptPeds, today, '15:00', 30, 'Pediatric cough evaluation', 'Confirmed', 'Parent bringing inhaler spacer.', null, recUserId);

  // Upcoming appointments
  insertAppt.run('APT-2026-0109', patOliviaId, docChenId, deptCardio, tomorrow, '11:00', 30, 'Stress test review', 'Confirmed', null, null, patientOliviaUserId);
  insertAppt.run('APT-2026-0110', patGraceId, docOkaforId, deptInternal, twoDaysAhead, '09:30', 30, 'Lipid panel follow-up', 'Pending', null, null, recUserId);

  // 9. Seed Vitals
  const insertVitals = db.prepare(`
    INSERT INTO patient_vitals (
      patient_id, appointment_id, recorded_by, temperature_c, blood_pressure_systolic,
      blood_pressure_diastolic, heart_rate_bpm, respiratory_rate, spo2_percent,
      weight_kg, height_cm, observations, recorded_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insertVitals.run(patOliviaId, appt1, nurseUserId, 36.7, 118, 76, 72, 16, 99, 63.5, 167, 'Patient alert, comfortable at rest. No distress noted.', `${threeDaysAgo}T09:26:00Z`);
  insertVitals.run(patEthanId, appt2, nurseUserId, 36.9, 138, 86, 78, 17, 98, 84.2, 178, 'Slightly elevated systolic reading; rested 5 minutes prior to recheck.', `${twoDaysAgo}T10:22:00Z`);
  insertVitals.run(patOliviaId, apptToday1, nurseUserId, 36.6, 116, 74, 70, 15, 99, 63.2, 167, 'Checked-in triage vitals stable. Fasting labs completed.', `${today}T08:56:00Z`);

  // 10. Seed Medical Records, Diagnoses, Prescriptions
  const insertRecord = db.prepare(`
    INSERT INTO medical_records (
      patient_id, doctor_id, appointment_id, visit_date, chief_complaint,
      consultation_notes, physical_exam, nursing_notes, is_released_to_patient, created_by
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const rec1 = Number(
    insertRecord.run(
      patOliviaId, docChenId, appt1, threeDaysAgo,
      'Occasional benign palpitations with caffeine intake',
      '12-lead ECG shows normal sinus rhythm at 72 bpm with no ischemic changes. Advised reducing afternoon caffeine intake and maintaining hydration. Schedule follow-up stress test only if symptoms recur.',
      'Heart: Regular rate and rhythm, no murmurs or gallops. Lungs: Clear to auscultation bilaterally.',
      'Baseline vitals stable; patient educated on pulse self-monitoring.',
      1, docChenUserId
    ).lastInsertRowid
  );
  const rec2 = Number(
    insertRecord.run(
      patEthanId, docOkaforId, appt2, twoDaysAgo,
      'Routine hypertension and Type 2 diabetes management',
      'HbA1c improved to 6.8% from 7.2%. Home blood pressure averaging 134/84 mmHg. Continue Lisinopril 10 mg daily and Metformin ER 500 mg with evening meal. Repeat lipid panel in 3 months.',
      'Cardiopulmonary exam unremarkable. No peripheral edema. Pedal pulses 2+ bilaterally.',
      'Reviewed dietary sodium log with patient.',
      1, docOkaforUserId
    ).lastInsertRowid
  );

  const insertDiag = db.prepare(`
    INSERT INTO diagnoses (medical_record_id, patient_id, doctor_id, icd_code, diagnosis_name, severity, notes, diagnosed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insertDiag.run(rec1, patOliviaId, docChenId, 'R00.2', 'Palpitations, benign caffeine-associated', 'Mild', 'Normal 12-lead ECG. Lifestyle modification advised.', `${threeDaysAgo}T09:50:00Z`);
  insertDiag.run(rec2, patEthanId, docOkaforId, 'I10', 'Essential (primary) hypertension', 'Moderate', 'Well-controlled on monotherapy.', `${twoDaysAgo}T10:55:00Z`);
  insertDiag.run(rec2, patEthanId, docOkaforId, 'E11.9', 'Type 2 diabetes mellitus without complications', 'Mild', 'Target HbA1c achieved.', `${twoDaysAgo}T10:55:00Z`);

  const insertRx = db.prepare(`
    INSERT INTO prescriptions (
      medical_record_id, patient_id, doctor_id, medication_id, dosage, frequency, duration, instructions, status, prescribed_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insertRx.run(rec2, patEthanId, docOkaforId, medLisinopril, '1 tablet (10 mg)', 'Once daily', '90 days', 'Take every morning with water. Monitor blood pressure.', 'Active', `${twoDaysAgo}T11:00:00Z`);
  insertRx.run(rec2, patEthanId, docOkaforId, medMetformin, '1 tablet (500 mg)', 'Once daily', '90 days', 'Take with dinner to minimize GI upset.', 'Active', `${twoDaysAgo}T11:00:00Z`);
  insertRx.run(rec1, patOliviaId, docChenId, medAtorvastatin, '1 tablet (20 mg)', 'At bedtime', '30 days', 'Preventive lipid support; review after fasting panel.', 'Completed', `${threeDaysAgo}T09:55:00Z`);

  // 11. Seed Invoices & Payments
  const insertInvoice = db.prepare(`
    INSERT INTO invoices (
      invoice_number, patient_id, appointment_id, items_json, subtotal, tax_amount, discount_amount,
      total_amount, paid_amount, status, due_date, issued_by, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const inv1Id = Number(
    insertInvoice.run(
      'INV-2026-0501', patOliviaId, appt1,
      JSON.stringify([
        { description: 'Cardiology Consultation (Dr. Marcus Chen)', quantity: 1, unitPrice: 220, amount: 220 },
        { description: '12-Lead Electrocardiogram (ECG)', quantity: 1, unitPrice: 85, amount: 85 },
      ]),
      305, 0, 0, 305, 305, 'Paid', threeDaysAgo, recUserId, `${threeDaysAgo}T10:05:00Z`
    ).lastInsertRowid
  );

  const inv2Id = Number(
    insertInvoice.run(
      'INV-2026-0502', patEthanId, appt2,
      JSON.stringify([
        { description: 'Internal Medicine Follow-up (Dr. Amara Okafor)', quantity: 1, unitPrice: 165, amount: 165 },
        { description: 'Comprehensive Metabolic & HbA1c Panel', quantity: 1, unitPrice: 75, amount: 75 },
      ]),
      240, 0, 0, 240, 100, 'Partially Paid', isoDateOffset(14), recUserId, `${twoDaysAgo}T11:10:00Z`
    ).lastInsertRowid
  );

  insertInvoice.run(
    'INV-2026-0503', patOliviaId, apptToday1,
    JSON.stringify([
      { description: 'Internal Medicine Consultation (Dr. Amara Okafor)', quantity: 1, unitPrice: 165, amount: 165 },
      { description: 'Fasting Lipid Panel', quantity: 1, unitPrice: 55, amount: 55 },
    ]),
    220, 0, 0, 220, 0, 'Unpaid', isoDateOffset(15), recUserId, `${today}T09:05:00Z`
  );

  const insertPayment = db.prepare(`
    INSERT INTO payments (receipt_number, invoice_id, patient_id, amount, payment_method, reference_code, received_by, paid_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insertPayment.run('RCP-2026-0901', inv1Id, patOliviaId, 305, 'Card', 'TXN-VISA-4821', recUserId, `${threeDaysAgo}T10:08:00Z`);
  insertPayment.run('RCP-2026-0902', inv2Id, patEthanId, 100, 'Insurance', 'CLM-AET-9910', recUserId, `${twoDaysAgo}T11:15:00Z`);

  // 12. Seed Initial Audit Logs
  const insertAudit = db.prepare(`
    INSERT INTO audit_logs (user_id, user_email, user_role, action, resource_type, resource_id, details, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  insertAudit.run(adminUserId, 'admin@meridian.demo', 'admin', 'SYSTEM_INITIALIZED', 'system', '1', 'Hospital clinical database initialized with core departments and catalog.', `${fourDaysAgo}T08:00:00Z`);
  insertAudit.run(docChenUserId, 'dr.chen@meridian.demo', 'doctor', 'CREATE_MEDICAL_RECORD', 'medical_record', String(rec1), 'Recorded cardiology consultation and ECG interpretation for MRN-2026-1001.', `${threeDaysAgo}T09:50:00Z`);
  insertAudit.run(recUserId, 'reception@meridian.demo', 'receptionist', 'RECORD_PAYMENT', 'invoice', String(inv1Id), 'Recorded $305.00 payment (RCP-2026-0901) for INV-2026-0501.', `${threeDaysAgo}T10:08:00Z`);
  insertAudit.run(nurseUserId, 'nurse.patel@meridian.demo', 'nurse', 'RECORD_VITALS', 'patient_vitals', '3', 'Logged triage vital signs for Olivia Bennett (MRN-2026-1001).', `${today}T08:56:00Z`);
}
