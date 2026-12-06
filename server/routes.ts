import type { Express, Response } from 'express';
import { db, hashPassword, verifyPassword } from './db.ts';
import {
  AuthenticatedRequest,
  createSession,
  deleteSession,
  getAuthUserById,
  isAdminPasscodeConfigured,
  isWorkspaceClaimed,
  logAudit,
  requireAuth,
  requireRoles,
  verifyConfiguredAdminPasscode,
} from './auth.ts';
import {
  AppointmentStatus,
  InvoiceLineItem,
  InvoiceStatus,
  UserRole,
} from '../src/shared/types.ts';
import { generateAppointmentAiReply } from './gemini.ts';
import {
  formatDoctorAvailabilityText,
  getAppointmentAutomationStatus,
  getHospitalSettings,
  runAiAutoReplySweep,
} from './autoReply.ts';

function isNonEmptyString(val: unknown): val is string {
  return typeof val === 'string' && val.trim().length > 0;
}

function getSystemSettingsMap() {
  return getHospitalSettings();
}

function generateNextCode(table: 'patients' | 'appointments' | 'invoices' | 'payments', column: string, prefix: string): string {
  const year = new Date().getFullYear();
  const row = db
    .prepare(`SELECT COUNT(*) as count FROM ${table}`)
    .get() as { count: number };
  const seq = 1001 + row.count;
  const candidate = `${prefix}-${year}-${seq}`;
  const existing = db.prepare(`SELECT id FROM ${table} WHERE ${column} = ?`).get(candidate);
  if (!existing) return candidate;
  return `${prefix}-${year}-${seq + Math.floor(Math.random() * 900 + 100)}`;
}

export function registerApiRoutes(app: Express): void {
  // ============================================================================
  // 1. AUTHENTICATION & WORKSPACE BOOTSTRAP
  // ============================================================================
  app.get('/api/auth/status', (_req, res) => {
    const passcodeConfigured = isAdminPasscodeConfigured();
    const claimed = isWorkspaceClaimed();
    const settings = getSystemSettingsMap();
    res.json({
      requiresSetup: !passcodeConfigured && !claimed,
      adminPasscodeConfigured: passcodeConfigured,
      hospitalName: settings.hospitalName,
    });
  });

  app.post('/api/auth/setup', (req, res) => {
    if (isAdminPasscodeConfigured() || isWorkspaceClaimed()) {
      res.status(409).json({ error: 'Workspace has already been initialized.' });
      return;
    }

    const { password, enableDemoAccounts } = req.body as {
      password?: string;
      enableDemoAccounts?: boolean;
    };

    if (!isNonEmptyString(password) || password.trim().length < 8) {
      res.status(400).json({ error: 'Please choose an administrator password of at least 8 characters.' });
      return;
    }

    const adminRow = db
      .prepare(
        `SELECT u.id, u.email
         FROM users u
         JOIN roles r ON u.role_id = r.id
         WHERE r.name = 'admin'
         LIMIT 1`
      )
      .get() as { id: number; email: string } | undefined;

    if (!adminRow) {
      res.status(500).json({ error: 'Administrator record missing.' });
      return;
    }

    const adminHash = hashPassword(password.trim());
    db.prepare('UPDATE users SET password_hash = ?, updated_at = datetime(\'now\') WHERE id = ?').run(
      adminHash,
      adminRow.id
    );

    if (enableDemoAccounts) {
      const demoRows = db
        .prepare('SELECT id FROM users WHERE password_hash IS NULL')
        .all() as Array<{ id: number }>;
      const updateStmt = db.prepare(
        'UPDATE users SET password_hash = ?, updated_at = datetime(\'now\') WHERE id = ?'
      );
      for (const row of demoRows) {
        updateStmt.run(hashPassword(password.trim()), row.id);
      }
    }

    const token = createSession(adminRow.id);
    const user = getAuthUserById(adminRow.id);

    logAudit({
      user,
      action: 'WORKSPACE_CLAIMED',
      resourceType: 'auth',
      resourceId: adminRow.id,
      details: enableDemoAccounts
        ? 'Administrator claimed workspace and activated fictional demo role credentials.'
        : 'Administrator claimed workspace credentials.',
      ipAddress: req.ip,
    });

    res.json({ token, user });
  });

  app.post('/api/auth/login', (req, res) => {
    const { email, password } = req.body as { email?: string; password?: string };
    if (!isNonEmptyString(email) || !isNonEmptyString(password)) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }

    const normalizedEmail = email.trim().toLowerCase();
    const userRow = db
      .prepare(
        `SELECT u.id, u.email, u.password_hash, u.is_active, r.name as role_name
         FROM users u
         JOIN roles r ON u.role_id = r.id
         WHERE LOWER(u.email) = ?`
      )
      .get(normalizedEmail) as
      | {
          id: number;
          email: string;
          password_hash: string | null;
          is_active: number;
          role_name: UserRole;
        }
      | undefined;

    if (!userRow) {
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    if (userRow.is_active !== 1) {
      res.status(403).json({ error: 'This account has been deactivated by an administrator.' });
      return;
    }

    let valid = false;
    // Configured process.env.ADMIN_PASSCODE always overrides claimed fallback hash for admin
    if (userRow.role_name === UserRole.ADMIN && isAdminPasscodeConfigured()) {
      valid = verifyConfiguredAdminPasscode(password.trim());
    } else {
      valid = verifyPassword(password.trim(), userRow.password_hash);
    }

    if (!valid) {
      logAudit({
        emailFallback: normalizedEmail,
        roleFallback: userRow.role_name,
        action: 'LOGIN_FAILED',
        resourceType: 'auth',
        details: `Failed sign-in attempt for ${normalizedEmail}.`,
        ipAddress: req.ip,
      });
      res.status(401).json({ error: 'Invalid email or password.' });
      return;
    }

    const token = createSession(userRow.id);
    const user = getAuthUserById(userRow.id);

    logAudit({
      user,
      action: 'LOGIN_SUCCESS',
      resourceType: 'auth',
      resourceId: userRow.id,
      details: `${user?.fullName} (${user?.role}) signed in.`,
      ipAddress: req.ip,
    });

    res.json({ token, user });
  });

  app.post('/api/auth/register', (req, res) => {
    const { firstName, lastName, email, password, phone, dateOfBirth, gender } = req.body as {
      firstName?: string;
      lastName?: string;
      email?: string;
      password?: string;
      phone?: string;
      dateOfBirth?: string;
      gender?: string;
    };

    if (
      !isNonEmptyString(firstName) ||
      !isNonEmptyString(lastName) ||
      !isNonEmptyString(email) ||
      !isNonEmptyString(password) ||
      !isNonEmptyString(phone) ||
      !isNonEmptyString(dateOfBirth) ||
      !isNonEmptyString(gender)
    ) {
      res.status(400).json({ error: 'All patient registration fields are required.' });
      return;
    }

    if (password.trim().length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters long.' });
      return;
    }

    const normalizedEmail = email.trim().toLowerCase();
    const existing = db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').get(normalizedEmail);
    if (existing) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const patientRole = db.prepare("SELECT id FROM roles WHERE name = 'patient'").get() as { id: number };
    const fullName = `${firstName.trim()} ${lastName.trim()}`;
    const pwdHash = hashPassword(password.trim());

    const userId = Number(
      db
        .prepare('INSERT INTO users (email, password_hash, full_name, role_id, phone, is_active) VALUES (?, ?, ?, ?, ?, 1)')
        .run(normalizedEmail, pwdHash, fullName, patientRole.id, phone.trim()).lastInsertRowid
    );

    const patientCode = generateNextCode('patients', 'patient_code', 'MRN');
    const patientId = Number(
      db
        .prepare(
          `INSERT INTO patients (patient_code, user_id, first_name, last_name, date_of_birth, gender, phone, email)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          patientCode,
          userId,
          firstName.trim(),
          lastName.trim(),
          dateOfBirth.trim(),
          gender.trim(),
          phone.trim(),
          normalizedEmail
        ).lastInsertRowid
    );

    const token = createSession(userId);
    const user = getAuthUserById(userId);

    logAudit({
      user,
      action: 'PATIENT_SELF_REGISTERED',
      resourceType: 'patient',
      resourceId: patientId,
      details: `New patient portal account created (${patientCode}).`,
      ipAddress: req.ip,
    });

    res.status(201).json({ token, user });
  });

  app.post('/api/auth/logout', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    if (req.authToken) {
      deleteSession(req.authToken);
    }
    logAudit({
      user: req.authUser,
      action: 'LOGOUT',
      resourceType: 'auth',
      resourceId: req.authUser?.id,
      details: `${req.authUser?.fullName} signed out.`,
      ipAddress: req.ip,
    });
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    res.json({ user: req.authUser });
  });

  // ============================================================================
  // 2. DASHBOARD SUMMARY
  // ============================================================================
  app.get('/api/dashboard/summary', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const today = new Date().toISOString().slice(0, 10);

    const totalPatients =
      user.role === UserRole.PATIENT
        ? 1
        : (db.prepare('SELECT COUNT(*) as count FROM patients').get() as { count: number }).count;

    const totalDoctors = (
      db.prepare('SELECT COUNT(*) as count FROM doctors').get() as { count: number }
    ).count;

    let todayWhere = 'WHERE appointment_date = ?';
    const todayParams: Array<string | number> = [today];
    if (user.role === UserRole.DOCTOR && user.doctorId) {
      todayWhere += ' AND doctor_id = ?';
      todayParams.push(user.doctorId);
    } else if (user.role === UserRole.PATIENT && user.patientId) {
      todayWhere += ' AND patient_id = ?';
      todayParams.push(user.patientId);
    }

    const todayAppointments = (
      db.prepare(`SELECT COUNT(*) as count FROM appointments ${todayWhere}`).get(...todayParams) as {
        count: number;
      }
    ).count;

    let pendingQuery = "SELECT COUNT(*) as count FROM appointments WHERE status = 'Pending'";
    const pendingParams: Array<string | number> = [];
    if (user.role === UserRole.DOCTOR && user.doctorId) {
      pendingQuery += ' AND doctor_id = ?';
      pendingParams.push(user.doctorId);
    } else if (user.role === UserRole.PATIENT && user.patientId) {
      pendingQuery += ' AND patient_id = ?';
      pendingParams.push(user.patientId);
    }
    const pendingAppointments = (
      db.prepare(pendingQuery).get(...pendingParams) as { count: number }
    ).count;

    let completedQuery = "SELECT COUNT(*) as count FROM appointments WHERE status = 'Completed'";
    const completedParams: Array<string | number> = [];
    if (user.role === UserRole.DOCTOR && user.doctorId) {
      completedQuery += ' AND doctor_id = ?';
      completedParams.push(user.doctorId);
    } else if (user.role === UserRole.PATIENT && user.patientId) {
      completedQuery += ' AND patient_id = ?';
      completedParams.push(user.patientId);
    }
    const completedConsultations = (
      db.prepare(completedQuery).get(...completedParams) as { count: number }
    ).count;

    let unpaidCount = 0;
    let monthlyRevenue = 0;
    if (user.role === UserRole.ADMIN || user.role === UserRole.RECEPTIONIST) {
      unpaidCount = (
        db
          .prepare("SELECT COUNT(*) as count FROM invoices WHERE status IN ('Unpaid', 'Partially Paid')")
          .get() as { count: number }
      ).count;
      monthlyRevenue = (
        db.prepare('SELECT COALESCE(SUM(paid_amount), 0) as total FROM invoices').get() as {
          total: number;
        }
      ).total;
    } else if (user.role === UserRole.PATIENT && user.patientId) {
      unpaidCount = (
        db
          .prepare(
            "SELECT COUNT(*) as count FROM invoices WHERE patient_id = ? AND status IN ('Unpaid', 'Partially Paid')"
          )
          .get(user.patientId) as { count: number }
      ).count;
      monthlyRevenue = (
        db
          .prepare('SELECT COALESCE(SUM(total_amount - paid_amount), 0) as total FROM invoices WHERE patient_id = ? AND status != \'Void\'')
          .get(user.patientId) as { total: number }
      ).total;
    }

    // 7-day appointment trend (last 4 days + today + next 2 days)
    const appointmentsByDay: Array<{ date: string; label: string; scheduled: number; completed: number }> = [];
    for (let offset = -4; offset <= 2; offset++) {
      const d = new Date();
      d.setDate(d.getDate() + offset);
      const iso = d.toISOString().slice(0, 10);
      const label = d.toLocaleDateString('en-US', { weekday: 'short', month: 'numeric', day: 'numeric' });

      let daySql = "SELECT COUNT(*) as scheduled, SUM(CASE WHEN status = 'Completed' THEN 1 ELSE 0 END) as completed FROM appointments WHERE appointment_date = ? AND status != 'Cancelled'";
      const dayParams: Array<string | number> = [iso];
      if (user.role === UserRole.DOCTOR && user.doctorId) {
        daySql += ' AND doctor_id = ?';
        dayParams.push(user.doctorId);
      } else if (user.role === UserRole.PATIENT && user.patientId) {
        daySql += ' AND patient_id = ?';
        dayParams.push(user.patientId);
      }
      const counts = db.prepare(daySql).get(...dayParams) as {
        scheduled: number;
        completed: number | null;
      };
      appointmentsByDay.push({
        date: iso,
        label,
        scheduled: counts.scheduled || 0,
        completed: counts.completed || 0,
      });
    }

    const appointmentsByDepartment = db
      .prepare(
        `SELECT dep.name as department, COUNT(a.id) as count
         FROM departments dep
         LEFT JOIN appointments a ON a.department_id = dep.id AND a.status != 'Cancelled'
         GROUP BY dep.id, dep.name
         ORDER BY count DESC`
      )
      .all() as Array<{ department: string; count: number }>;

    let recentActivities: Array<Record<string, unknown>> = [];
    if (user.role === UserRole.ADMIN) {
      recentActivities = db
        .prepare(
          `SELECT id, user_id as userId, user_email as userEmail, user_role as userRole,
                  action, resource_type as resourceType, resource_id as resourceId, details, created_at as createdAt
           FROM audit_logs
           ORDER BY id DESC
           LIMIT 8`
        )
        .all() as Array<Record<string, unknown>>;
    } else {
      recentActivities = db
        .prepare(
          `SELECT id, user_id as userId, user_email as userEmail, user_role as userRole,
                  action, resource_type as resourceType, resource_id as resourceId, details, created_at as createdAt
           FROM audit_logs
           WHERE user_id = ? OR resource_type IN ('appointment', 'system')
           ORDER BY id DESC
           LIMIT 6`
        )
        .all(user.id) as Array<Record<string, unknown>>;
    }

    let upcomingSql = `
      SELECT a.id, a.appointment_code as appointmentCode, a.patient_id as patientId,
             p.first_name || ' ' || p.last_name as patientName, p.patient_code as patientCode,
             a.doctor_id as doctorId, du.full_name as doctorName, doc.specialty as doctorSpecialty,
             a.department_id as departmentId, dep.name as departmentName,
             a.appointment_date as appointmentDate, a.appointment_time as appointmentTime,
             a.duration_minutes as durationMinutes, a.reason, a.status, a.notes,
             a.checked_in_at as checkedInAt, a.created_at as createdAt
      FROM appointments a
      JOIN patients p ON p.id = a.patient_id
      JOIN doctors doc ON doc.id = a.doctor_id
      JOIN users du ON du.id = doc.user_id
      JOIN departments dep ON dep.id = a.department_id
      WHERE a.appointment_date >= ? AND a.status IN ('Pending', 'Confirmed', 'Checked-In')
    `;
    const upcomingParams: Array<string | number> = [today];
    if (user.role === UserRole.DOCTOR && user.doctorId) {
      upcomingSql += ' AND a.doctor_id = ?';
      upcomingParams.push(user.doctorId);
    } else if (user.role === UserRole.PATIENT && user.patientId) {
      upcomingSql += ' AND a.patient_id = ?';
      upcomingParams.push(user.patientId);
    }
    upcomingSql += ' ORDER BY a.appointment_date ASC, a.appointment_time ASC LIMIT 6';
    const upcomingAppointments = db.prepare(upcomingSql).all(...upcomingParams);

    res.json({
      metrics: {
        totalPatients,
        totalDoctors,
        todayAppointments,
        pendingAppointments,
        completedConsultations,
        unpaidInvoicesCount: unpaidCount,
        monthlyRevenue,
      },
      appointmentsByDay,
      appointmentsByDepartment,
      recentActivities,
      upcomingAppointments,
    });
  });

  // ============================================================================
  // 3. PATIENTS MANAGEMENT
  // ============================================================================
  app.get('/api/patients', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';

    if (user.role === UserRole.PATIENT) {
      if (!user.patientId) {
        res.json([]);
        return;
      }
      const own = db
        .prepare(
          `SELECT id, patient_code as patientCode, user_id as userId, first_name as firstName,
                  last_name as lastName, date_of_birth as dateOfBirth, gender, blood_group as bloodGroup,
                  phone, email, address, emergency_contact_name as emergencyContactName,
                  emergency_contact_phone as emergencyContactPhone, allergies,
                  insurance_provider as insuranceProvider, insurance_number as insuranceNumber,
                  created_at as createdAt, updated_at as updatedAt
           FROM patients WHERE id = ?`
        )
        .all(user.patientId);
      res.json(own);
      return;
    }

    let sql = `
      SELECT id, patient_code as patientCode, user_id as userId, first_name as firstName,
             last_name as lastName, date_of_birth as dateOfBirth, gender, blood_group as bloodGroup,
             phone, email, address, emergency_contact_name as emergencyContactName,
             emergency_contact_phone as emergencyContactPhone, allergies,
             insurance_provider as insuranceProvider, insurance_number as insuranceNumber,
             created_at as createdAt, updated_at as updatedAt
      FROM patients
    `;
    const params: string[] = [];
    if (search) {
      sql += ` WHERE LOWER(first_name || ' ' || last_name) LIKE ? OR LOWER(patient_code) LIKE ? OR LOWER(phone) LIKE ?`;
      const term = `%${search}%`;
      params.push(term, term, term);
    }
    sql += ' ORDER BY id DESC';
    res.json(db.prepare(sql).all(...params));
  });

  app.post(
    '/api/patients',
    requireAuth,
    requireRoles(UserRole.ADMIN, UserRole.RECEPTIONIST),
    (req: AuthenticatedRequest, res: Response) => {
      const {
        firstName,
        lastName,
        dateOfBirth,
        gender,
        bloodGroup,
        phone,
        email,
        address,
        emergencyContactName,
        emergencyContactPhone,
        allergies,
        insuranceProvider,
        insuranceNumber,
        createPortalAccount,
        portalPassword,
      } = req.body as Record<string, unknown>;

      if (
        !isNonEmptyString(firstName) ||
        !isNonEmptyString(lastName) ||
        !isNonEmptyString(dateOfBirth) ||
        !isNonEmptyString(gender) ||
        !isNonEmptyString(phone)
      ) {
        res.status(400).json({ error: 'First name, last name, date of birth, gender, and phone are required.' });
        return;
      }

      let linkedUserId: number | null = null;
      const cleanEmail = isNonEmptyString(email) ? email.trim().toLowerCase() : null;

      if (createPortalAccount && cleanEmail) {
        if (!isNonEmptyString(portalPassword) || portalPassword.trim().length < 8) {
          res.status(400).json({ error: 'Portal account password must be at least 8 characters.' });
          return;
        }
        const existingUser = db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').get(cleanEmail);
        if (existingUser) {
          res.status(409).json({ error: 'A user account with this email already exists.' });
          return;
        }
        const patientRole = db.prepare("SELECT id FROM roles WHERE name = 'patient'").get() as { id: number };
        linkedUserId = Number(
          db
            .prepare(
              'INSERT INTO users (email, password_hash, full_name, role_id, phone, is_active) VALUES (?, ?, ?, ?, ?, 1)'
            )
            .run(
              cleanEmail,
              hashPassword(portalPassword.trim()),
              `${firstName.trim()} ${lastName.trim()}`,
              patientRole.id,
              phone.trim()
            ).lastInsertRowid
        );
      }

      const patientCode = generateNextCode('patients', 'patient_code', 'MRN');
      const id = Number(
        db
          .prepare(
            `INSERT INTO patients (
              patient_code, user_id, first_name, last_name, date_of_birth, gender, blood_group,
              phone, email, address, emergency_contact_name, emergency_contact_phone,
              allergies, insurance_provider, insurance_number
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            patientCode,
            linkedUserId,
            firstName.trim(),
            lastName.trim(),
            dateOfBirth.trim(),
            gender.trim(),
            isNonEmptyString(bloodGroup) ? bloodGroup.trim() : null,
            phone.trim(),
            cleanEmail,
            isNonEmptyString(address) ? address.trim() : null,
            isNonEmptyString(emergencyContactName) ? emergencyContactName.trim() : null,
            isNonEmptyString(emergencyContactPhone) ? emergencyContactPhone.trim() : null,
            isNonEmptyString(allergies) ? allergies.trim() : 'No known allergies',
            isNonEmptyString(insuranceProvider) ? insuranceProvider.trim() : null,
            isNonEmptyString(insuranceNumber) ? insuranceNumber.trim() : null
          ).lastInsertRowid
      );

      logAudit({
        user: req.authUser,
        action: 'REGISTER_PATIENT',
        resourceType: 'patient',
        resourceId: id,
        details: `Registered new patient ${firstName.trim()} ${lastName.trim()} (${patientCode}).`,
        ipAddress: req.ip,
      });

      const created = db
        .prepare(
          `SELECT id, patient_code as patientCode, user_id as userId, first_name as firstName,
                  last_name as lastName, date_of_birth as dateOfBirth, gender, blood_group as bloodGroup,
                  phone, email, address, emergency_contact_name as emergencyContactName,
                  emergency_contact_phone as emergencyContactPhone, allergies,
                  insurance_provider as insuranceProvider, insurance_number as insuranceNumber,
                  created_at as createdAt, updated_at as updatedAt
           FROM patients WHERE id = ?`
        )
        .get(id);

      res.status(201).json(created);
    }
  );

  app.put('/api/patients/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const patientId = Number(req.params.id);
    const user = req.authUser!;

    if (user.role === UserRole.PATIENT && user.patientId !== patientId) {
      res.status(403).json({ error: 'Patients can only update their own profile.' });
      return;
    }
    if (user.role === UserRole.NURSE) {
      res.status(403).json({ error: 'Nurses cannot modify patient registration demographics.' });
      return;
    }

    const existing = db.prepare('SELECT id FROM patients WHERE id = ?').get(patientId);
    if (!existing) {
      res.status(404).json({ error: 'Patient not found.' });
      return;
    }

    const {
      firstName,
      lastName,
      dateOfBirth,
      gender,
      bloodGroup,
      phone,
      email,
      address,
      emergencyContactName,
      emergencyContactPhone,
      allergies,
      insuranceProvider,
      insuranceNumber,
    } = req.body as Record<string, unknown>;

    if (!isNonEmptyString(firstName) || !isNonEmptyString(lastName) || !isNonEmptyString(phone)) {
      res.status(400).json({ error: 'First name, last name, and phone are required.' });
      return;
    }

    db.prepare(
      `UPDATE patients
       SET first_name = ?, last_name = ?, date_of_birth = COALESCE(?, date_of_birth),
           gender = COALESCE(?, gender), blood_group = ?, phone = ?, email = ?, address = ?,
           emergency_contact_name = ?, emergency_contact_phone = ?, allergies = ?,
           insurance_provider = ?, insurance_number = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).run(
      firstName.trim(),
      lastName.trim(),
      isNonEmptyString(dateOfBirth) ? dateOfBirth.trim() : null,
      isNonEmptyString(gender) ? gender.trim() : null,
      isNonEmptyString(bloodGroup) ? bloodGroup.trim() : null,
      phone.trim(),
      isNonEmptyString(email) ? email.trim().toLowerCase() : null,
      isNonEmptyString(address) ? address.trim() : null,
      isNonEmptyString(emergencyContactName) ? emergencyContactName.trim() : null,
      isNonEmptyString(emergencyContactPhone) ? emergencyContactPhone.trim() : null,
      isNonEmptyString(allergies) ? allergies.trim() : null,
      isNonEmptyString(insuranceProvider) ? insuranceProvider.trim() : null,
      isNonEmptyString(insuranceNumber) ? insuranceNumber.trim() : null,
      patientId
    );

    logAudit({
      user,
      action: 'UPDATE_PATIENT',
      resourceType: 'patient',
      resourceId: patientId,
      details: `Updated profile details for patient ID ${patientId}.`,
      ipAddress: req.ip,
    });

    const updated = db
      .prepare(
        `SELECT id, patient_code as patientCode, user_id as userId, first_name as firstName,
                last_name as lastName, date_of_birth as dateOfBirth, gender, blood_group as bloodGroup,
                phone, email, address, emergency_contact_name as emergencyContactName,
                emergency_contact_phone as emergencyContactPhone, allergies,
                insurance_provider as insuranceProvider, insurance_number as insuranceNumber,
                created_at as createdAt, updated_at as updatedAt
         FROM patients WHERE id = ?`
      )
      .get(patientId);

    res.json(updated);
  });

  // ============================================================================
  // 4. DEPARTMENTS & DOCTORS MANAGEMENT
  // ============================================================================
  app.get('/api/departments', requireAuth, (_req, res) => {
    const rows = db
      .prepare(
        `SELECT dep.id, dep.name, dep.code, dep.description,
                dep.head_doctor_name as headDoctorName, dep.floor, dep.created_at as createdAt,
                (SELECT COUNT(*) FROM doctors d WHERE d.department_id = dep.id) as doctorCount,
                (SELECT COUNT(*) FROM nurses n WHERE n.department_id = dep.id) as nurseCount,
                (SELECT COUNT(*) FROM rooms_beds b WHERE b.department_id = dep.id) as bedCount
         FROM departments dep
         ORDER BY dep.name ASC`
      )
      .all();
    res.json(rows);
  });

  app.post(
    '/api/departments',
    requireAuth,
    requireRoles(UserRole.ADMIN),
    (req: AuthenticatedRequest, res: Response) => {
      const { name, code, description, headDoctorName, floor } = req.body as Record<string, unknown>;
      if (!isNonEmptyString(name) || !isNonEmptyString(code)) {
        res.status(400).json({ error: 'Department name and code are required.' });
        return;
      }

      const cleanName = name.trim();
      const cleanCode = code.trim().toUpperCase().replace(/\s+/g, '-');
      if (cleanCode.length > 16) {
        res.status(400).json({ error: 'Department code must be 16 characters or fewer.' });
        return;
      }

      const duplicate = db
        .prepare('SELECT id FROM departments WHERE LOWER(name) = ? OR LOWER(code) = ?')
        .get(cleanName.toLowerCase(), cleanCode.toLowerCase());
      if (duplicate) {
        res.status(409).json({ error: 'Department name or code already exists.' });
        return;
      }

      const id = Number(
        db
          .prepare(
            'INSERT INTO departments (name, code, description, head_doctor_name, floor) VALUES (?, ?, ?, ?, ?)'
          )
          .run(
            cleanName,
            cleanCode,
            isNonEmptyString(description) ? description.trim() : null,
            isNonEmptyString(headDoctorName) ? headDoctorName.trim() : null,
            isNonEmptyString(floor) ? floor.trim() : null
          ).lastInsertRowid
      );

      logAudit({
        user: req.authUser,
        action: 'CREATE_DEPARTMENT',
        resourceType: 'department',
        resourceId: id,
        details: `Created department ${cleanName} (${cleanCode}).`,
        ipAddress: req.ip,
      });

      const created = db
        .prepare(
          `SELECT id, name, code, description, head_doctor_name as headDoctorName, floor, created_at as createdAt,
                  0 as doctorCount, 0 as nurseCount, 0 as bedCount
           FROM departments WHERE id = ?`
        )
        .get(id);
      res.status(201).json(created);
    }
  );

  app.put(
    '/api/departments/:id',
    requireAuth,
    requireRoles(UserRole.ADMIN),
    (req: AuthenticatedRequest, res: Response) => {
      const deptId = Number(req.params.id);
      if (!Number.isInteger(deptId) || deptId <= 0) {
        res.status(400).json({ error: 'Invalid department ID.' });
        return;
      }

      const existing = db
        .prepare('SELECT id, name, code FROM departments WHERE id = ?')
        .get(deptId) as { id: number; name: string; code: string } | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Department not found.' });
        return;
      }

      const { name, code, description, headDoctorName, floor } = req.body as Record<string, unknown>;
      if (!isNonEmptyString(name) || !isNonEmptyString(code)) {
        res.status(400).json({ error: 'Department name and code are required.' });
        return;
      }

      const cleanName = name.trim();
      const cleanCode = code.trim().toUpperCase().replace(/\s+/g, '-');
      if (cleanCode.length > 16) {
        res.status(400).json({ error: 'Department code must be 16 characters or fewer.' });
        return;
      }

      const duplicate = db
        .prepare('SELECT id FROM departments WHERE (LOWER(name) = ? OR LOWER(code) = ?) AND id != ?')
        .get(cleanName.toLowerCase(), cleanCode.toLowerCase(), deptId);
      if (duplicate) {
        res.status(409).json({ error: 'Another department with this name or code already exists.' });
        return;
      }

      db.prepare(
        `UPDATE departments
         SET name = ?, code = ?, description = ?, head_doctor_name = ?, floor = ?
         WHERE id = ?`
      ).run(
        cleanName,
        cleanCode,
        isNonEmptyString(description) ? description.trim() : null,
        isNonEmptyString(headDoctorName) ? headDoctorName.trim() : null,
        isNonEmptyString(floor) ? floor.trim() : null,
        deptId
      );

      logAudit({
        user: req.authUser,
        action: 'UPDATE_DEPARTMENT',
        resourceType: 'department',
        resourceId: deptId,
        details: `Updated department ${cleanName} (${cleanCode}).`,
        ipAddress: req.ip,
      });

      const updated = db
        .prepare(
          `SELECT dep.id, dep.name, dep.code, dep.description,
                  dep.head_doctor_name as headDoctorName, dep.floor, dep.created_at as createdAt,
                  (SELECT COUNT(*) FROM doctors d WHERE d.department_id = dep.id) as doctorCount,
                  (SELECT COUNT(*) FROM nurses n WHERE n.department_id = dep.id) as nurseCount,
                  (SELECT COUNT(*) FROM rooms_beds b WHERE b.department_id = dep.id) as bedCount
           FROM departments dep WHERE dep.id = ?`
        )
        .get(deptId);
      res.json(updated);
    }
  );

  app.delete(
    '/api/departments/:id',
    requireAuth,
    requireRoles(UserRole.ADMIN),
    (req: AuthenticatedRequest, res: Response) => {
      const deptId = Number(req.params.id);
      if (!Number.isInteger(deptId) || deptId <= 0) {
        res.status(400).json({ error: 'Invalid department ID.' });
        return;
      }

      const existing = db
        .prepare('SELECT id, name, code FROM departments WHERE id = ?')
        .get(deptId) as { id: number; name: string; code: string } | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Department not found.' });
        return;
      }

      const usage = db
        .prepare(
          `SELECT
             (SELECT COUNT(*) FROM doctors WHERE department_id = ?) as doctors,
             (SELECT COUNT(*) FROM nurses WHERE department_id = ?) as nurses,
             (SELECT COUNT(*) FROM appointments WHERE department_id = ?) as appointments,
             (SELECT COUNT(*) FROM rooms_beds WHERE department_id = ?) as beds`
        )
        .get(deptId, deptId, deptId, deptId) as {
        doctors: number;
        nurses: number;
        appointments: number;
        beds: number;
      };

      const reasons: string[] = [];
      if (usage.doctors > 0) reasons.push(`${usage.doctors} doctor${usage.doctors === 1 ? '' : 's'}`);
      if (usage.nurses > 0) reasons.push(`${usage.nurses} nurse${usage.nurses === 1 ? '' : 's'}`);
      if (usage.beds > 0) reasons.push(`${usage.beds} bed${usage.beds === 1 ? '' : 's'}`);
      if (usage.appointments > 0)
        reasons.push(`${usage.appointments} appointment${usage.appointments === 1 ? '' : 's'}`);

      if (reasons.length > 0) {
        res.status(409).json({
          error: `Cannot delete ${existing.name} while linked to ${reasons.join(', ')}. Reassign them first.`,
        });
        return;
      }

      db.prepare('DELETE FROM departments WHERE id = ?').run(deptId);

      logAudit({
        user: req.authUser,
        action: 'DELETE_DEPARTMENT',
        resourceType: 'department',
        resourceId: deptId,
        details: `Deleted department ${existing.name} (${existing.code}).`,
        ipAddress: req.ip,
      });

      res.json({ deleted: true, id: deptId });
    }
  );

  app.get('/api/doctors', requireAuth, (_req, res) => {
    const rows = db
      .prepare(
        `SELECT d.id, d.user_id as userId, u.full_name as fullName, u.email, u.phone,
                d.department_id as departmentId, dep.name as departmentName,
                d.license_number as licenseNumber, d.specialty, d.consultation_fee as consultationFee,
                d.availability_json as availabilityJson, d.status, d.created_at as createdAt
         FROM doctors d
         JOIN users u ON u.id = d.user_id
         JOIN departments dep ON dep.id = d.department_id
         ORDER BY u.full_name ASC`
      )
      .all();
    res.json(rows);
  });

  app.post(
    '/api/doctors',
    requireAuth,
    requireRoles(UserRole.ADMIN),
    (req: AuthenticatedRequest, res: Response) => {
      const {
        fullName,
        email,
        phone,
        password,
        departmentId,
        licenseNumber,
        specialty,
        consultationFee,
        availabilityJson,
      } = req.body as Record<string, unknown>;

      if (
        !isNonEmptyString(fullName) ||
        !isNonEmptyString(email) ||
        !isNonEmptyString(password) ||
        !isNonEmptyString(licenseNumber) ||
        !isNonEmptyString(specialty) ||
        !departmentId
      ) {
        res.status(400).json({ error: 'All doctor registration fields including password are required.' });
        return;
      }

      if (password.trim().length < 8) {
        res.status(400).json({ error: 'Doctor account password must be at least 8 characters.' });
        return;
      }

      const normalizedEmail = email.trim().toLowerCase();
      if (db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').get(normalizedEmail)) {
        res.status(409).json({ error: 'Email already registered.' });
        return;
      }
      if (db.prepare('SELECT id FROM doctors WHERE license_number = ?').get(licenseNumber.trim())) {
        res.status(409).json({ error: 'Medical license number already exists.' });
        return;
      }

      const doctorRole = db.prepare("SELECT id FROM roles WHERE name = 'doctor'").get() as { id: number };
      const userId = Number(
        db
          .prepare(
            'INSERT INTO users (email, password_hash, full_name, role_id, phone, is_active) VALUES (?, ?, ?, ?, ?, 1)'
          )
          .run(
            normalizedEmail,
            hashPassword(password.trim()),
            fullName.trim(),
            doctorRole.id,
            isNonEmptyString(phone) ? phone.trim() : null
          ).lastInsertRowid
      );

      const doctorId = Number(
        db
          .prepare(
            `INSERT INTO doctors (user_id, department_id, license_number, specialty, consultation_fee, availability_json, status)
             VALUES (?, ?, ?, ?, ?, ?, 'Available')`
          )
          .run(
            userId,
            Number(departmentId),
            licenseNumber.trim().toUpperCase(),
            specialty.trim(),
            Number(consultationFee) || 150,
            isNonEmptyString(availabilityJson)
              ? availabilityJson
              : JSON.stringify({ days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], startTime: '09:00', endTime: '17:00' })
          ).lastInsertRowid
      );

      logAudit({
        user: req.authUser,
        action: 'CREATE_DOCTOR',
        resourceType: 'doctor',
        resourceId: doctorId,
        details: `Registered physician ${fullName.trim()} (${specialty.trim()}).`,
        ipAddress: req.ip,
      });

      const created = db
        .prepare(
          `SELECT d.id, d.user_id as userId, u.full_name as fullName, u.email, u.phone,
                  d.department_id as departmentId, dep.name as departmentName,
                  d.license_number as licenseNumber, d.specialty, d.consultation_fee as consultationFee,
                  d.availability_json as availabilityJson, d.status, d.created_at as createdAt
           FROM doctors d
           JOIN users u ON u.id = d.user_id
           JOIN departments dep ON dep.id = d.department_id
           WHERE d.id = ?`
        )
        .get(doctorId);

      res.status(201).json(created);
    }
  );

  app.put('/api/doctors/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const doctorId = Number(req.params.id);
    const user = req.authUser!;

    if (user.role !== UserRole.ADMIN && !(user.role === UserRole.DOCTOR && user.doctorId === doctorId)) {
      res.status(403).json({ error: 'Only administrators or the assigned physician can update this profile.' });
      return;
    }

    const { departmentId, specialty, consultationFee, availabilityJson, status } = req.body as Record<
      string,
      unknown
    >;

    const existing = db.prepare('SELECT id FROM doctors WHERE id = ?').get(doctorId);
    if (!existing) {
      res.status(404).json({ error: 'Doctor not found.' });
      return;
    }

    db.prepare(
      `UPDATE doctors
       SET department_id = COALESCE(?, department_id),
           specialty = COALESCE(?, specialty),
           consultation_fee = COALESCE(?, consultation_fee),
           availability_json = COALESCE(?, availability_json),
           status = COALESCE(?, status),
           updated_at = datetime('now')
       WHERE id = ?`
    ).run(
      departmentId ? Number(departmentId) : null,
      isNonEmptyString(specialty) ? specialty.trim() : null,
      consultationFee !== undefined ? Number(consultationFee) : null,
      isNonEmptyString(availabilityJson) ? availabilityJson : null,
      isNonEmptyString(status) ? status.trim() : null,
      doctorId
    );

    logAudit({
      user,
      action: 'UPDATE_DOCTOR',
      resourceType: 'doctor',
      resourceId: doctorId,
      details: `Updated schedule/profile for doctor ID ${doctorId}.`,
      ipAddress: req.ip,
    });

    const updated = db
      .prepare(
        `SELECT d.id, d.user_id as userId, u.full_name as fullName, u.email, u.phone,
                d.department_id as departmentId, dep.name as departmentName,
                d.license_number as licenseNumber, d.specialty, d.consultation_fee as consultationFee,
                d.availability_json as availabilityJson, d.status, d.created_at as createdAt
         FROM doctors d
         JOIN users u ON u.id = d.user_id
         JOIN departments dep ON dep.id = d.department_id
         WHERE d.id = ?`
      )
      .get(doctorId);

    res.json(updated);
  });

  // Nurses Directory & Management
  app.get('/api/nurses', requireAuth, (_req, res) => {
    const rows = db
      .prepare(
        `SELECT n.id, n.user_id as userId, u.full_name as fullName, u.email, u.phone,
                n.department_id as departmentId, dep.name as departmentName,
                n.license_number as licenseNumber, n.specialty, n.shift, n.status,
                n.created_at as createdAt
         FROM nurses n
         JOIN users u ON u.id = n.user_id
         JOIN departments dep ON dep.id = n.department_id
         ORDER BY u.full_name ASC`
      )
      .all();
    res.json(rows);
  });

  app.post(
    '/api/nurses',
    requireAuth,
    requireRoles(UserRole.ADMIN),
    (req: AuthenticatedRequest, res: Response) => {
      const {
        fullName,
        email,
        phone,
        password,
        departmentId,
        licenseNumber,
        specialty,
        shift,
      } = req.body as Record<string, unknown>;

      if (
        !isNonEmptyString(fullName) ||
        !isNonEmptyString(email) ||
        !isNonEmptyString(password) ||
        !isNonEmptyString(licenseNumber) ||
        !departmentId
      ) {
        res.status(400).json({ error: 'Full name, email, password, license number, and department are required.' });
        return;
      }

      if (password.trim().length < 8) {
        res.status(400).json({ error: 'Nurse account password must be at least 8 characters.' });
        return;
      }

      const normalizedEmail = email.trim().toLowerCase();
      if (db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').get(normalizedEmail)) {
        res.status(409).json({ error: 'Email already registered.' });
        return;
      }
      if (db.prepare('SELECT id FROM nurses WHERE license_number = ?').get(licenseNumber.trim().toUpperCase())) {
        res.status(409).json({ error: 'Nursing license number already exists.' });
        return;
      }

      const deptExists = db.prepare('SELECT id FROM departments WHERE id = ?').get(Number(departmentId));
      if (!deptExists) {
        res.status(400).json({ error: 'Selected department does not exist.' });
        return;
      }

      const nurseRole = db.prepare("SELECT id FROM roles WHERE name = 'nurse'").get() as { id: number };
      const userId = Number(
        db
          .prepare(
            'INSERT INTO users (email, password_hash, full_name, role_id, phone, is_active) VALUES (?, ?, ?, ?, ?, 1)'
          )
          .run(
            normalizedEmail,
            hashPassword(password.trim()),
            fullName.trim(),
            nurseRole.id,
            isNonEmptyString(phone) ? phone.trim() : null
          ).lastInsertRowid
      );

      const nurseId = Number(
        db
          .prepare(
            `INSERT INTO nurses (user_id, department_id, license_number, specialty, shift, status)
             VALUES (?, ?, ?, ?, ?, 'On Duty')`
          )
          .run(
            userId,
            Number(departmentId),
            licenseNumber.trim().toUpperCase(),
            isNonEmptyString(specialty) ? specialty.trim() : 'General Clinical Nursing',
            isNonEmptyString(shift) ? shift.trim() : 'Day (07:00–15:00)'
          ).lastInsertRowid
      );

      logAudit({
        user: req.authUser,
        action: 'CREATE_NURSE',
        resourceType: 'nurse',
        resourceId: nurseId,
        details: `Registered nurse ${fullName.trim()} (${licenseNumber.trim().toUpperCase()}).`,
        ipAddress: req.ip,
      });

      const created = db
        .prepare(
          `SELECT n.id, n.user_id as userId, u.full_name as fullName, u.email, u.phone,
                  n.department_id as departmentId, dep.name as departmentName,
                  n.license_number as licenseNumber, n.specialty, n.shift, n.status,
                  n.created_at as createdAt
           FROM nurses n
           JOIN users u ON u.id = n.user_id
           JOIN departments dep ON dep.id = n.department_id
           WHERE n.id = ?`
        )
        .get(nurseId);

      res.status(201).json(created);
    }
  );

  app.put('/api/nurses/:id', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const nurseId = Number(req.params.id);
    const user = req.authUser!;
    if (!Number.isInteger(nurseId) || nurseId <= 0) {
      res.status(400).json({ error: 'Invalid nurse ID.' });
      return;
    }

    const existing = db
      .prepare('SELECT id, user_id FROM nurses WHERE id = ?')
      .get(nurseId) as { id: number; user_id: number } | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Nurse not found.' });
      return;
    }

    if (user.role !== UserRole.ADMIN && !(user.role === UserRole.NURSE && user.id === existing.user_id)) {
      res.status(403).json({ error: 'Only administrators or the assigned nurse can update this profile.' });
      return;
    }

    const { departmentId, specialty, shift, status, phone } = req.body as Record<string, unknown>;

    if (departmentId !== undefined && departmentId !== null) {
      const deptExists = db.prepare('SELECT id FROM departments WHERE id = ?').get(Number(departmentId));
      if (!deptExists) {
        res.status(400).json({ error: 'Selected department does not exist.' });
        return;
      }
    }

    db.prepare(
      `UPDATE nurses
       SET department_id = COALESCE(?, department_id),
           specialty = COALESCE(?, specialty),
           shift = COALESCE(?, shift),
           status = COALESCE(?, status),
           updated_at = datetime('now')
       WHERE id = ?`
    ).run(
      departmentId ? Number(departmentId) : null,
      isNonEmptyString(specialty) ? specialty.trim() : null,
      isNonEmptyString(shift) ? shift.trim() : null,
      isNonEmptyString(status) ? status.trim() : null,
      nurseId
    );

    if (phone !== undefined) {
      db.prepare('UPDATE users SET phone = ? WHERE id = ?').run(
        isNonEmptyString(phone) ? phone.trim() : null,
        existing.user_id
      );
    }

    logAudit({
      user,
      action: 'UPDATE_NURSE',
      resourceType: 'nurse',
      resourceId: nurseId,
      details: `Updated shift/profile for nurse ID ${nurseId}.`,
      ipAddress: req.ip,
    });

    const updated = db
      .prepare(
        `SELECT n.id, n.user_id as userId, u.full_name as fullName, u.email, u.phone,
                n.department_id as departmentId, dep.name as departmentName,
                n.license_number as licenseNumber, n.specialty, n.shift, n.status,
                n.created_at as createdAt
         FROM nurses n
         JOIN users u ON u.id = n.user_id
         JOIN departments dep ON dep.id = n.department_id
         WHERE n.id = ?`
      )
      .get(nurseId);

    res.json(updated);
  });

  // ============================================================================
  // 5. APPOINTMENTS MANAGEMENT
  // ============================================================================
  app.get('/api/appointments', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const statusFilter = typeof req.query.status === 'string' ? req.query.status.trim() : '';
    const dateFilter = typeof req.query.date === 'string' ? req.query.date.trim() : '';

    let sql = `
      SELECT a.id, a.appointment_code as appointmentCode, a.patient_id as patientId,
             p.first_name || ' ' || p.last_name as patientName, p.patient_code as patientCode,
             a.doctor_id as doctorId, du.full_name as doctorName, doc.specialty as doctorSpecialty,
             a.department_id as departmentId, dep.name as departmentName,
             a.appointment_date as appointmentDate, a.appointment_time as appointmentTime,
             a.duration_minutes as durationMinutes, a.reason, a.status, a.notes,
             a.checked_in_at as checkedInAt, a.doctor_acknowledged_at as doctorAcknowledgedAt,
             a.ai_request_ack_sent_at as aiRequestAckSentAt, a.created_at as createdAt,
             (SELECT COUNT(*) FROM appointment_messages m WHERE m.appointment_id = a.id) as messageCount,
             (SELECT COUNT(*) FROM appointment_messages m WHERE m.appointment_id = a.id AND m.seen_by_doctor = 0 AND m.is_ai_reply = 0 AND m.sender_role != 'doctor') as unseenByDoctorCount,
             (SELECT COUNT(*) FROM appointment_messages m WHERE m.appointment_id = a.id AND m.seen_by_doctor = 0 AND m.is_ai_reply = 0 AND m.sender_role != 'doctor' AND m.ai_auto_replied_at IS NULL) as unrepliedUnseenCount
      FROM appointments a
      JOIN patients p ON p.id = a.patient_id
      JOIN doctors doc ON doc.id = a.doctor_id
      JOIN users du ON du.id = doc.user_id
      JOIN departments dep ON dep.id = a.department_id
      WHERE 1 = 1
    `;
    const params: Array<string | number> = [];

    if (user.role === UserRole.DOCTOR && user.doctorId) {
      sql += ' AND a.doctor_id = ?';
      params.push(user.doctorId);
    } else if (user.role === UserRole.PATIENT) {
      if (!user.patientId) {
        res.json([]);
        return;
      }
      sql += ' AND a.patient_id = ?';
      params.push(user.patientId);
    }

    if (statusFilter && statusFilter !== 'All') {
      sql += ' AND a.status = ?';
      params.push(statusFilter);
    }
    if (dateFilter) {
      sql += ' AND a.appointment_date = ?';
      params.push(dateFilter);
    }

    sql += ' ORDER BY a.appointment_date DESC, a.appointment_time ASC';
    res.json(db.prepare(sql).all(...params));
  });

  app.post('/api/appointments', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (
      user.role !== UserRole.ADMIN &&
      user.role !== UserRole.RECEPTIONIST &&
      user.role !== UserRole.PATIENT
    ) {
      res.status(403).json({ error: 'Only administrators, receptionists, or patients can schedule appointments.' });
      return;
    }

    const { patientId, doctorId, appointmentDate, appointmentTime, durationMinutes, reason, notes, status } =
      req.body as Record<string, unknown>;

    const resolvedPatientId = user.role === UserRole.PATIENT ? user.patientId : Number(patientId);
    if (!resolvedPatientId || !doctorId || !isNonEmptyString(appointmentDate) || !isNonEmptyString(appointmentTime) || !isNonEmptyString(reason)) {
      res.status(400).json({ error: 'Patient, doctor, date, time, and visit reason are required.' });
      return;
    }

    const doctor = db
      .prepare('SELECT id, department_id FROM doctors WHERE id = ?')
      .get(Number(doctorId)) as { id: number; department_id: number } | undefined;
    if (!doctor) {
      res.status(404).json({ error: 'Selected doctor not found.' });
      return;
    }

    const patient = db.prepare('SELECT id FROM patients WHERE id = ?').get(resolvedPatientId);
    if (!patient) {
      res.status(404).json({ error: 'Patient record not found.' });
      return;
    }

    const initialStatus =
      user.role === UserRole.PATIENT
        ? AppointmentStatus.PENDING
        : isNonEmptyString(status) &&
            Object.values(AppointmentStatus).includes(status as AppointmentStatus)
          ? status
          : AppointmentStatus.CONFIRMED;

    const code = generateNextCode('appointments', 'appointment_code', 'APT');
    const id = Number(
      db
        .prepare(
          `INSERT INTO appointments (
            appointment_code, patient_id, doctor_id, department_id, appointment_date,
            appointment_time, duration_minutes, reason, status, notes, created_by
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          code,
          resolvedPatientId,
          doctor.id,
          doctor.department_id,
          appointmentDate.trim(),
          appointmentTime.trim(),
          Number(durationMinutes) || 30,
          reason.trim(),
          initialStatus,
          isNonEmptyString(notes) ? notes.trim() : null,
          user.id
        ).lastInsertRowid
    );

    logAudit({
      user,
      action: user.role === UserRole.PATIENT ? 'REQUEST_APPOINTMENT' : 'SCHEDULE_APPOINTMENT',
      resourceType: 'appointment',
      resourceId: id,
      details: `Booked ${code} for ${appointmentDate.trim()} at ${appointmentTime.trim()} (${initialStatus}).`,
      ipAddress: req.ip,
    });

    const created = db
      .prepare(
        `SELECT a.id, a.appointment_code as appointmentCode, a.patient_id as patientId,
                p.first_name || ' ' || p.last_name as patientName, p.patient_code as patientCode,
                a.doctor_id as doctorId, du.full_name as doctorName, doc.specialty as doctorSpecialty,
                a.department_id as departmentId, dep.name as departmentName,
                a.appointment_date as appointmentDate, a.appointment_time as appointmentTime,
                a.duration_minutes as durationMinutes, a.reason, a.status, a.notes,
                a.checked_in_at as checkedInAt, a.created_at as createdAt
         FROM appointments a
         JOIN patients p ON p.id = a.patient_id
         JOIN doctors doc ON doc.id = a.doctor_id
         JOIN users du ON du.id = doc.user_id
         JOIN departments dep ON dep.id = a.department_id
         WHERE a.id = ?`
      )
      .get(id);

    res.status(201).json(created);
  });

  app.patch('/api/appointments/:id/status', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const appointmentId = Number(req.params.id);
    const user = req.authUser!;
    const { status, notes } = req.body as { status?: string; notes?: string };

    if (!isNonEmptyString(status) || !Object.values(AppointmentStatus).includes(status as AppointmentStatus)) {
      res.status(400).json({ error: 'Valid appointment status is required.' });
      return;
    }

    const appt = db
      .prepare('SELECT id, patient_id, doctor_id, appointment_code, status FROM appointments WHERE id = ?')
      .get(appointmentId) as
      | { id: number; patient_id: number; doctor_id: number; appointment_code: string; status: string }
      | undefined;

    if (!appt) {
      res.status(404).json({ error: 'Appointment not found.' });
      return;
    }

    if (user.role === UserRole.PATIENT) {
      if (appt.patient_id !== user.patientId || status !== AppointmentStatus.CANCELLED) {
        res.status(403).json({ error: 'Patients may only cancel their own appointments.' });
        return;
      }
    } else if (user.role === UserRole.DOCTOR && user.doctorId !== appt.doctor_id) {
      res.status(403).json({ error: 'Doctors can only update their assigned appointments.' });
      return;
    }

    const checkedInAt =
      status === AppointmentStatus.CHECKED_IN ? new Date().toISOString() : null;
    const isDoctorOrConfirmedAck =
      (user.role === UserRole.DOCTOR && user.doctorId === appt.doctor_id) ||
      status === AppointmentStatus.CONFIRMED ||
      status === AppointmentStatus.COMPLETED;
    const doctorAcknowledgedAt = isDoctorOrConfirmedAck ? new Date().toISOString() : null;

    db.prepare(
      `UPDATE appointments
       SET status = ?,
           notes = COALESCE(?, notes),
           checked_in_at = COALESCE(?, checked_in_at),
           doctor_acknowledged_at = COALESCE(doctor_acknowledged_at, ?),
           updated_at = datetime('now')
       WHERE id = ?`
    ).run(
      status,
      isNonEmptyString(notes) ? notes.trim() : null,
      checkedInAt,
      doctorAcknowledgedAt,
      appointmentId
    );

    logAudit({
      user,
      action: 'UPDATE_APPOINTMENT_STATUS',
      resourceType: 'appointment',
      resourceId: appointmentId,
      details: `Updated ${appt.appointment_code} from ${appt.status} to ${status}.`,
      ipAddress: req.ip,
    });

    res.json({ ok: true, status });
  });

  app.patch(
    '/api/appointments/:id/acknowledge',
    requireAuth,
    requireRoles(UserRole.ADMIN, UserRole.DOCTOR),
    (req: AuthenticatedRequest, res: Response) => {
      const appointmentId = Number(req.params.id);
      const user = req.authUser!;
      if (!Number.isInteger(appointmentId) || appointmentId <= 0) {
        res.status(400).json({ error: 'Invalid appointment ID.' });
        return;
      }

      const appt = db
        .prepare('SELECT id, appointment_code, doctor_id FROM appointments WHERE id = ?')
        .get(appointmentId) as { id: number; appointment_code: string; doctor_id: number } | undefined;

      if (!appt) {
        res.status(404).json({ error: 'Appointment not found.' });
        return;
      }

      if (user.role === UserRole.DOCTOR && user.doctorId !== appt.doctor_id) {
        res.status(403).json({ error: 'Doctors can only acknowledge their assigned appointments.' });
        return;
      }

      db.prepare(
        `UPDATE appointments
         SET doctor_acknowledged_at = COALESCE(doctor_acknowledged_at, datetime('now')),
             updated_at = datetime('now')
         WHERE id = ?`
      ).run(appointmentId);

      db.prepare(
        `UPDATE appointment_messages
         SET seen_by_doctor = 1, seen_by_doctor_at = datetime('now')
         WHERE appointment_id = ? AND seen_by_doctor = 0`
      ).run(appointmentId);

      logAudit({
        user,
        action: 'ACKNOWLEDGE_APPOINTMENT',
        resourceType: 'appointment',
        resourceId: appointmentId,
        details: `Acknowledged ${appt.appointment_code} and marked unseen messages as seen.`,
        ipAddress: req.ip,
      });

      res.json({ ok: true });
    }
  );

  app.get(
    '/api/appointments/automation/status',
    requireAuth,
    requireRoles(UserRole.ADMIN, UserRole.DOCTOR, UserRole.RECEPTIONIST, UserRole.NURSE),
    (req: AuthenticatedRequest, res: Response) => {
      const user = req.authUser!;
      const doctorIdFilter = user.role === UserRole.DOCTOR ? user.doctorId ?? null : null;
      res.json(getAppointmentAutomationStatus(doctorIdFilter));
    }
  );

  app.put(
    '/api/appointments/automation/config',
    requireAuth,
    requireRoles(UserRole.ADMIN),
    (req: AuthenticatedRequest, res: Response) => {
      const body = req.body as {
        aiAutoReplyEnabled?: boolean;
        aiAutoReplyDelayMinutes?: number | string;
        aiAutoReplyForPendingRequests?: boolean;
        aiAutoReplyCustomNote?: string;
      };

      const delayNum = Number(body.aiAutoReplyDelayMinutes);
      if (!Number.isFinite(delayNum) || !Number.isInteger(delayNum) || delayNum < 1 || delayNum > 1440) {
        res.status(400).json({ error: 'Response wait time must be a whole number between 1 and 1,440 minutes.' });
        return;
      }

      const customNote =
        typeof body.aiAutoReplyCustomNote === 'string' ? body.aiAutoReplyCustomNote.trim() : '';
      if (customNote.length > 400) {
        res.status(400).json({ error: 'Clinic note must be 400 characters or fewer.' });
        return;
      }

      const enabled = body.aiAutoReplyEnabled !== false;
      const forPending = body.aiAutoReplyForPendingRequests !== false;

      const upsert = db.prepare(`
        INSERT INTO system_settings (key, value, updated_at)
        VALUES (?, ?, datetime('now'))
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')
      `);

      upsert.run('aiAutoReplyEnabled', String(enabled));
      upsert.run('aiAutoReplyDelayMinutes', String(delayNum));
      upsert.run('aiAutoReplyForPendingRequests', String(forPending));
      upsert.run('aiAutoReplyCustomNote', customNote);

      logAudit({
        user: req.authUser,
        action: 'UPDATE_AUTOMATION_SETTINGS',
        resourceType: 'system_settings',
        details: `AI auto-reply ${enabled ? 'enabled' : 'disabled'} (${delayNum} min window, pending requests: ${forPending ? 'on' : 'off'}).`,
        ipAddress: req.ip,
      });

      res.json(getAppointmentAutomationStatus());
    }
  );

  app.post(
    '/api/appointments/automation/run',
    requireAuth,
    requireRoles(UserRole.ADMIN, UserRole.DOCTOR, UserRole.RECEPTIONIST),
    async (req: AuthenticatedRequest, res: Response) => {
      const user = req.authUser!;
      const doctorIdFilter = user.role === UserRole.DOCTOR ? user.doctorId ?? null : null;
      const result = await runAiAutoReplySweep({
        triggeredBy: user,
        ipAddress: req.ip,
        doctorIdFilter,
        ignoreEnabledFlag: true,
      });
      res.json({
        ...result,
        status: getAppointmentAutomationStatus(doctorIdFilter),
      });
    }
  );

  function loadAppointmentForMessaging(appointmentId: number) {
    return db
      .prepare(
        `SELECT a.id, a.appointment_code as appointmentCode, a.patient_id as patientId,
                p.first_name || ' ' || p.last_name as patientName, p.patient_code as patientCode,
                a.doctor_id as doctorId, du.full_name as doctorName, doc.specialty as doctorSpecialty,
                doc.availability_json as doctorAvailabilityJson,
                dep.name as departmentName,
                a.appointment_date as appointmentDate, a.appointment_time as appointmentTime,
                a.duration_minutes as durationMinutes, a.reason, a.status, a.notes,
                a.doctor_acknowledged_at as doctorAcknowledgedAt
         FROM appointments a
         JOIN patients p ON p.id = a.patient_id
         JOIN doctors doc ON doc.id = a.doctor_id
         JOIN users du ON du.id = doc.user_id
         JOIN departments dep ON dep.id = a.department_id
         WHERE a.id = ?`
      )
      .get(appointmentId) as
      | {
          id: number;
          appointmentCode: string;
          patientId: number;
          patientName: string;
          patientCode: string;
          doctorId: number;
          doctorName: string;
          doctorSpecialty: string;
          doctorAvailabilityJson: string;
          departmentName: string;
          appointmentDate: string;
          appointmentTime: string;
          durationMinutes: number;
          reason: string;
          status: string;
          notes: string | null;
          doctorAcknowledgedAt: string | null;
        }
      | undefined;
  }

  function hasAppointmentAccess(
    user: { role: UserRole; patientId?: number | null; doctorId?: number | null },
    appt: { patientId: number; doctorId: number }
  ): boolean {
    if (user.role === UserRole.ADMIN || user.role === UserRole.RECEPTIONIST || user.role === UserRole.NURSE) {
      return true;
    }
    if (user.role === UserRole.DOCTOR) {
      return Boolean(user.doctorId && user.doctorId === appt.doctorId);
    }
    if (user.role === UserRole.PATIENT) {
      return Boolean(user.patientId && user.patientId === appt.patientId);
    }
    return false;
  }

  function listAppointmentMessages(appointmentId: number) {
    const rows = db
      .prepare(
        `SELECT id, appointment_id as appointmentId, sender_user_id as senderUserId,
                sender_role as senderRole, sender_name as senderName, message,
                is_ai_reply as isAiReply, trigger_type as triggerType,
                seen_by_doctor as seenByDoctor, seen_by_doctor_at as seenByDoctorAt,
                ai_auto_replied_at as aiAutoRepliedAt, created_at as createdAt
         FROM appointment_messages
         WHERE appointment_id = ?
         ORDER BY id ASC`
      )
      .all(appointmentId) as Array<{
      id: number;
      appointmentId: number;
      senderUserId: number | null;
      senderRole: string;
      senderName: string;
      message: string;
      isAiReply: number;
      triggerType: string;
      seenByDoctor: number;
      seenByDoctorAt: string | null;
      aiAutoRepliedAt: string | null;
      createdAt: string;
    }>;

    return rows.map((r) => ({
      ...r,
      isAiReply: r.isAiReply === 1,
      seenByDoctor: r.seenByDoctor === 1,
    }));
  }

  app.get('/api/appointments/:id/messages', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const appointmentId = Number(req.params.id);
    const user = req.authUser!;
    const appt = loadAppointmentForMessaging(appointmentId);

    if (!appt) {
      res.status(404).json({ error: 'Appointment not found.' });
      return;
    }
    if (!hasAppointmentAccess(user, appt)) {
      res.status(403).json({ error: 'Access denied to this appointment thread.' });
      return;
    }

    // When the assigned doctor opens the thread, mark unseen patient/staff messages as seen and acknowledge
    if (user.role === UserRole.DOCTOR && user.doctorId === appt.doctorId) {
      db.prepare(
        `UPDATE appointment_messages
         SET seen_by_doctor = 1, seen_by_doctor_at = datetime('now')
         WHERE appointment_id = ? AND seen_by_doctor = 0`
      ).run(appointmentId);
      db.prepare(
        `UPDATE appointments
         SET doctor_acknowledged_at = COALESCE(doctor_acknowledged_at, datetime('now'))
         WHERE id = ?`
      ).run(appointmentId);
    }

    res.json(listAppointmentMessages(appointmentId));
  });

  app.post('/api/appointments/:id/messages', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const appointmentId = Number(req.params.id);
    const user = req.authUser!;
    const { message, autoReplyIfUnseen } = req.body as {
      message?: string;
      autoReplyIfUnseen?: boolean;
    };

    if (!isNonEmptyString(message) || message.trim().length > 2000) {
      res.status(400).json({ error: 'Please enter a message (max 2,000 characters).' });
      return;
    }

    const appt = loadAppointmentForMessaging(appointmentId);
    if (!appt) {
      res.status(404).json({ error: 'Appointment not found.' });
      return;
    }
    if (!hasAppointmentAccess(user, appt)) {
      res.status(403).json({ error: 'Access denied to this appointment thread.' });
      return;
    }

    const isDoctorSender = user.role === UserRole.DOCTOR && user.doctorId === appt.doctorId;
    const seenFlag = isDoctorSender ? 1 : 0;
    const seenAt = isDoctorSender ? new Date().toISOString() : null;

    if (isDoctorSender) {
      db.prepare(
        `UPDATE appointment_messages
         SET seen_by_doctor = 1, seen_by_doctor_at = datetime('now')
         WHERE appointment_id = ? AND seen_by_doctor = 0`
      ).run(appointmentId);
      db.prepare(
        `UPDATE appointments
         SET doctor_acknowledged_at = COALESCE(doctor_acknowledged_at, datetime('now'))
         WHERE id = ?`
      ).run(appointmentId);
    }

    const msgId = Number(
      db
        .prepare(
          `INSERT INTO appointment_messages (
            appointment_id, sender_user_id, sender_role, sender_name, message,
            is_ai_reply, seen_by_doctor, seen_by_doctor_at
          ) VALUES (?, ?, ?, ?, ?, 0, ?, ?)`
        )
        .run(
          appointmentId,
          user.id,
          user.role,
          user.fullName,
          message.trim(),
          seenFlag,
          seenAt
        ).lastInsertRowid
    );

    logAudit({
      user,
      action: 'SEND_APPOINTMENT_MESSAGE',
      resourceType: 'appointment',
      resourceId: appointmentId,
      details: `Sent message on ${appt.appointmentCode}.`,
      ipAddress: req.ip,
    });

    let aiError: string | null = null;
    if (!isDoctorSender && autoReplyIfUnseen) {
      try {
        const settings = getSystemSettingsMap();
        const history = listAppointmentMessages(appointmentId) as Array<{
          senderName: string;
          senderRole: string;
          message: string;
          createdAt: string;
        }>;
        const aiText = await generateAppointmentAiReply({
          hospitalName: settings.hospitalName,
          hospitalPhone: settings.hospitalPhone,
          hospitalAddress: settings.hospitalAddress,
          appointmentCode: appt.appointmentCode,
          appointmentDate: appt.appointmentDate,
          appointmentTime: appt.appointmentTime,
          durationMinutes: appt.durationMinutes,
          status: appt.status,
          reason: appt.reason,
          notes: appt.notes,
          patientName: appt.patientName,
          doctorName: appt.doctorName,
          doctorSpecialty: appt.doctorSpecialty,
          departmentName: appt.departmentName,
          doctorAvailability: formatDoctorAvailabilityText(appt.doctorAvailabilityJson),
          conversation: history.slice(-12),
          triggerKind: 'instant_or_manual',
          customClinicNote: settings.aiAutoReplyCustomNote,
        });

        const aiMsgId = Number(
          db
            .prepare(
              `INSERT INTO appointment_messages (
                appointment_id, sender_user_id, sender_role, sender_name, message,
                is_ai_reply, trigger_type, seen_by_doctor
              ) VALUES (?, NULL, 'ai_assistant', ?, ?, 1, 'instant_ai', 0)`
            )
            .run(appointmentId, `${settings.hospitalName} AI Assistant`, aiText).lastInsertRowid
        );

        db.prepare(
          `UPDATE appointment_messages
           SET ai_auto_replied_at = datetime('now')
           WHERE appointment_id = ? AND seen_by_doctor = 0 AND is_ai_reply = 0 AND sender_role != 'doctor' AND ai_auto_replied_at IS NULL`
        ).run(appointmentId);

        if (appt.status === AppointmentStatus.PENDING) {
          db.prepare(
            "UPDATE appointments SET ai_request_ack_sent_at = COALESCE(ai_request_ack_sent_at, datetime('now')) WHERE id = ?"
          ).run(appointmentId);
        }

        logAudit({
          user,
          action: 'AI_APPOINTMENT_REPLY',
          resourceType: 'appointment_message',
          resourceId: aiMsgId,
          details: `AI auto-replied to unseen message #${msgId} on ${appt.appointmentCode}.`,
          ipAddress: req.ip,
        });
      } catch (err) {
        aiError = err instanceof Error ? err.message : 'Unable to generate AI reply.';
      }
    }

    res.status(201).json({
      messages: listAppointmentMessages(appointmentId),
      aiError,
    });
  });

  app.post('/api/appointments/:id/messages/ai-reply', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const appointmentId = Number(req.params.id);
    const user = req.authUser!;
    const appt = loadAppointmentForMessaging(appointmentId);

    if (!appt) {
      res.status(404).json({ error: 'Appointment not found.' });
      return;
    }
    if (!hasAppointmentAccess(user, appt)) {
      res.status(403).json({ error: 'Access denied to this appointment thread.' });
      return;
    }

    const unseenRow = db
      .prepare(
        `SELECT COUNT(*) as count
         FROM appointment_messages
         WHERE appointment_id = ? AND seen_by_doctor = 0 AND is_ai_reply = 0 AND sender_role != 'doctor'`
      )
      .get(appointmentId) as { count: number };

    const isUnackPending =
      appt.status === AppointmentStatus.PENDING && !appt.doctorAcknowledgedAt;

    if (unseenRow.count === 0 && !isUnackPending) {
      res.status(409).json({ error: 'The doctor has already acknowledged this appointment and seen all messages.' });
      return;
    }

    try {
      const settings = getSystemSettingsMap();
      const history = listAppointmentMessages(appointmentId) as Array<{
        senderName: string;
        senderRole: string;
        message: string;
        createdAt: string;
      }>;

      const aiText = await generateAppointmentAiReply({
        hospitalName: settings.hospitalName,
        hospitalPhone: settings.hospitalPhone,
        hospitalAddress: settings.hospitalAddress,
        appointmentCode: appt.appointmentCode,
        appointmentDate: appt.appointmentDate,
        appointmentTime: appt.appointmentTime,
        durationMinutes: appt.durationMinutes,
        status: appt.status,
        reason: appt.reason,
        notes: appt.notes,
        patientName: appt.patientName,
        doctorName: appt.doctorName,
        doctorSpecialty: appt.doctorSpecialty,
        departmentName: appt.departmentName,
        doctorAvailability: formatDoctorAvailabilityText(appt.doctorAvailabilityJson),
        conversation: history.slice(-12),
        triggerKind: unseenRow.count === 0 ? 'unacknowledged_request' : 'instant_or_manual',
        customClinicNote: settings.aiAutoReplyCustomNote,
      });

      const aiMsgId = Number(
        db
          .prepare(
            `INSERT INTO appointment_messages (
              appointment_id, sender_user_id, sender_role, sender_name, message,
              is_ai_reply, trigger_type, seen_by_doctor
            ) VALUES (?, NULL, 'ai_assistant', ?, ?, 1, 'manual_ai', 0)`
          )
          .run(appointmentId, `${settings.hospitalName} AI Assistant`, aiText).lastInsertRowid
      );

      if (appt.status === AppointmentStatus.PENDING) {
        db.prepare(
          "UPDATE appointments SET ai_request_ack_sent_at = COALESCE(ai_request_ack_sent_at, datetime('now')) WHERE id = ?"
        ).run(appointmentId);
      }

      db.prepare(
        `UPDATE appointment_messages
         SET ai_auto_replied_at = datetime('now')
         WHERE appointment_id = ? AND seen_by_doctor = 0 AND is_ai_reply = 0 AND sender_role != 'doctor' AND ai_auto_replied_at IS NULL`
      ).run(appointmentId);

      logAudit({
        user,
        action: 'AI_APPOINTMENT_REPLY',
        resourceType: 'appointment_message',
        resourceId: aiMsgId,
        details: `Generated AI reply for unseen message(s) on ${appt.appointmentCode}.`,
        ipAddress: req.ip,
      });

      res.status(201).json({ messages: listAppointmentMessages(appointmentId) });
    } catch (err) {
      const errMessage = err instanceof Error ? err.message : 'Unable to generate AI reply.';
      res.status(502).json({ error: errMessage });
    }
  });

  // ============================================================================
  // 6. VITALS & CLINICAL OBSERVATIONS
  // ============================================================================
  app.get('/api/vitals', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const patientIdQuery = req.query.patientId ? Number(req.query.patientId) : null;

    if (user.role === UserRole.RECEPTIONIST) {
      res.status(403).json({ error: 'Receptionists do not have access to clinical vital signs.' });
      return;
    }

    let sql = `
      SELECT v.id, v.patient_id as patientId, p.first_name || ' ' || p.last_name as patientName,
             v.appointment_id as appointmentId, v.recorded_by as recordedBy, u.full_name as recordedByName,
             v.temperature_c as temperatureC, v.blood_pressure_systolic as bloodPressureSystolic,
             v.blood_pressure_diastolic as bloodPressureDiastolic, v.heart_rate_bpm as heartRateBpm,
             v.respiratory_rate as respiratoryRate, v.spo2_percent as spo2Percent,
             v.weight_kg as weightKg, v.height_cm as heightCm, v.observations,
             v.recorded_at as recordedAt
      FROM patient_vitals v
      JOIN patients p ON p.id = v.patient_id
      JOIN users u ON u.id = v.recorded_by
      WHERE 1 = 1
    `;
    const params: number[] = [];

    if (user.role === UserRole.PATIENT) {
      if (!user.patientId) {
        res.json([]);
        return;
      }
      sql += ' AND v.patient_id = ?';
      params.push(user.patientId);
    } else if (patientIdQuery) {
      sql += ' AND v.patient_id = ?';
      params.push(patientIdQuery);
    }

    sql += ' ORDER BY v.recorded_at DESC';
    res.json(db.prepare(sql).all(...params));
  });

  app.post(
    '/api/vitals',
    requireAuth,
    requireRoles(UserRole.NURSE, UserRole.DOCTOR, UserRole.ADMIN),
    (req: AuthenticatedRequest, res: Response) => {
      const {
        patientId,
        appointmentId,
        temperatureC,
        bloodPressureSystolic,
        bloodPressureDiastolic,
        heartRateBpm,
        respiratoryRate,
        spo2Percent,
        weightKg,
        heightCm,
        observations,
      } = req.body as Record<string, unknown>;

      const numericPatientId = Number(patientId);
      if (!Number.isInteger(numericPatientId) || numericPatientId <= 0) {
        res.status(400).json({ error: 'Valid patient selection is required.' });
        return;
      }

      const patientExists = db.prepare('SELECT id FROM patients WHERE id = ?').get(numericPatientId);
      if (!patientExists) {
        res.status(404).json({ error: 'Selected patient was not found.' });
        return;
      }

      const numericAppointmentId = appointmentId ? Number(appointmentId) : null;
      if (numericAppointmentId !== null) {
        if (!Number.isInteger(numericAppointmentId) || numericAppointmentId <= 0) {
          res.status(400).json({ error: 'Invalid appointment reference.' });
          return;
        }
        const apptExists = db.prepare('SELECT id FROM appointments WHERE id = ?').get(numericAppointmentId);
        if (!apptExists) {
          res.status(404).json({ error: 'Linked appointment was not found.' });
          return;
        }
      }

      const toOptionalNumber = (val: unknown): number | null => {
        if (val === '' || val === null || val === undefined) return null;
        const parsed = Number(val);
        return Number.isFinite(parsed) ? parsed : null;
      };

      const id = Number(
        db
          .prepare(
            `INSERT INTO patient_vitals (
              patient_id, appointment_id, recorded_by, temperature_c, blood_pressure_systolic,
              blood_pressure_diastolic, heart_rate_bpm, respiratory_rate, spo2_percent,
              weight_kg, height_cm, observations
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            numericPatientId,
            numericAppointmentId,
            req.authUser!.id,
            toOptionalNumber(temperatureC),
            toOptionalNumber(bloodPressureSystolic),
            toOptionalNumber(bloodPressureDiastolic),
            toOptionalNumber(heartRateBpm),
            toOptionalNumber(respiratoryRate),
            toOptionalNumber(spo2Percent),
            toOptionalNumber(weightKg),
            toOptionalNumber(heightCm),
            isNonEmptyString(observations) ? observations.trim() : null
          ).lastInsertRowid
      );

      logAudit({
        user: req.authUser,
        action: 'RECORD_VITALS',
        resourceType: 'patient_vitals',
        resourceId: id,
        details: `Recorded vital signs for patient ID ${patientId}.`,
        ipAddress: req.ip,
      });

      const created = db
        .prepare(
          `SELECT v.id, v.patient_id as patientId, p.first_name || ' ' || p.last_name as patientName,
                  v.appointment_id as appointmentId, v.recorded_by as recordedBy, u.full_name as recordedByName,
                  v.temperature_c as temperatureC, v.blood_pressure_systolic as bloodPressureSystolic,
                  v.blood_pressure_diastolic as bloodPressureDiastolic, v.heart_rate_bpm as heartRateBpm,
                  v.respiratory_rate as respiratoryRate, v.spo2_percent as spo2Percent,
                  v.weight_kg as weightKg, v.height_cm as heightCm, v.observations,
                  v.recorded_at as recordedAt
           FROM patient_vitals v
           JOIN patients p ON p.id = v.patient_id
           JOIN users u ON u.id = v.recorded_by
           WHERE v.id = ?`
        )
        .get(id);

      res.status(201).json(created);
    }
  );

  // ============================================================================
  // 7. ELECTRONIC MEDICAL RECORDS (EMR), DIAGNOSES, MEDICATIONS & PRESCRIPTIONS
  // ============================================================================
  function computeStockStatus(quantity: number, reorderLevel: number): string {
    if (quantity <= 0) return 'Out of Stock';
    if (quantity <= reorderLevel) return 'Low Stock';
    return 'In Stock';
  }

  app.get('/api/medications', requireAuth, (_req, res) => {
    const meds = db
      .prepare(
        `SELECT id, name, generic_name as genericName, category, dosage_form as dosageForm,
                strength, unit_price as unitPrice, stock_quantity as stockQuantity,
                reorder_level as reorderLevel, stock_status as stockStatus
         FROM medications ORDER BY name ASC`
      )
      .all();
    res.json(meds);
  });

  app.post(
    '/api/medications',
    requireAuth,
    requireRoles(UserRole.ADMIN),
    (req: AuthenticatedRequest, res: Response) => {
      const { name, genericName, category, dosageForm, strength, unitPrice, stockQuantity, reorderLevel } =
        req.body as Record<string, unknown>;

      if (
        !isNonEmptyString(name) ||
        !isNonEmptyString(genericName) ||
        !isNonEmptyString(dosageForm) ||
        !isNonEmptyString(strength)
      ) {
        res.status(400).json({ error: 'Medication name, generic name, dosage form, and strength are required.' });
        return;
      }

      const duplicate = db
        .prepare('SELECT id FROM medications WHERE LOWER(name) = ?')
        .get(name.trim().toLowerCase());
      if (duplicate) {
        res.status(409).json({ error: 'A medication with this name already exists in inventory.' });
        return;
      }

      const price = Math.max(0, Number(unitPrice) || 0);
      const qty = Math.max(0, Math.floor(Number(stockQuantity) || 0));
      const reorder = Math.max(0, Math.floor(Number(reorderLevel) || 20));
      const stockStatus = computeStockStatus(qty, reorder);

      const id = Number(
        db
          .prepare(
            `INSERT INTO medications (name, generic_name, category, dosage_form, strength, unit_price, stock_quantity, reorder_level, stock_status)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            name.trim(),
            genericName.trim(),
            isNonEmptyString(category) ? category.trim() : 'General',
            dosageForm.trim(),
            strength.trim(),
            price,
            qty,
            reorder,
            stockStatus
          ).lastInsertRowid
      );

      logAudit({
        user: req.authUser,
        action: 'CREATE_MEDICATION',
        resourceType: 'medication',
        resourceId: id,
        details: `Added ${name.trim()} (${strength.trim()}) to pharmacy inventory (qty: ${qty}).`,
        ipAddress: req.ip,
      });

      const created = db
        .prepare(
          `SELECT id, name, generic_name as genericName, category, dosage_form as dosageForm,
                  strength, unit_price as unitPrice, stock_quantity as stockQuantity,
                  reorder_level as reorderLevel, stock_status as stockStatus
           FROM medications WHERE id = ?`
        )
        .get(id);
      res.status(201).json(created);
    }
  );

  app.put(
    '/api/medications/:id',
    requireAuth,
    requireRoles(UserRole.ADMIN),
    (req: AuthenticatedRequest, res: Response) => {
      const medId = Number(req.params.id);
      const existing = db
        .prepare('SELECT id, name, stock_quantity, reorder_level FROM medications WHERE id = ?')
        .get(medId) as { id: number; name: string; stock_quantity: number; reorder_level: number } | undefined;

      if (!existing) {
        res.status(404).json({ error: 'Medication not found.' });
        return;
      }

      const { name, genericName, category, dosageForm, strength, unitPrice, stockQuantity, reorderLevel } =
        req.body as Record<string, unknown>;

      if (
        !isNonEmptyString(name) ||
        !isNonEmptyString(genericName) ||
        !isNonEmptyString(dosageForm) ||
        !isNonEmptyString(strength)
      ) {
        res.status(400).json({ error: 'Medication name, generic name, dosage form, and strength are required.' });
        return;
      }

      const qty =
        stockQuantity !== undefined && stockQuantity !== ''
          ? Math.max(0, Math.floor(Number(stockQuantity)))
          : existing.stock_quantity;
      const reorder =
        reorderLevel !== undefined && reorderLevel !== ''
          ? Math.max(0, Math.floor(Number(reorderLevel)))
          : existing.reorder_level;
      const price = Math.max(0, Number(unitPrice) || 0);
      const stockStatus = computeStockStatus(qty, reorder);

      db.prepare(
        `UPDATE medications
         SET name = ?, generic_name = ?, category = ?, dosage_form = ?, strength = ?,
             unit_price = ?, stock_quantity = ?, reorder_level = ?, stock_status = ?
         WHERE id = ?`
      ).run(
        name.trim(),
        genericName.trim(),
        isNonEmptyString(category) ? category.trim() : 'General',
        dosageForm.trim(),
        strength.trim(),
        price,
        qty,
        reorder,
        stockStatus,
        medId
      );

      logAudit({
        user: req.authUser,
        action: 'UPDATE_MEDICATION',
        resourceType: 'medication',
        resourceId: medId,
        details: `Updated ${name.trim()} in pharmacy inventory (qty: ${qty}, status: ${stockStatus}).`,
        ipAddress: req.ip,
      });

      const updated = db
        .prepare(
          `SELECT id, name, generic_name as genericName, category, dosage_form as dosageForm,
                  strength, unit_price as unitPrice, stock_quantity as stockQuantity,
                  reorder_level as reorderLevel, stock_status as stockStatus
           FROM medications WHERE id = ?`
        )
        .get(medId);
      res.json(updated);
    }
  );

  app.patch(
    '/api/medications/:id/stock',
    requireAuth,
    requireRoles(UserRole.ADMIN, UserRole.NURSE),
    (req: AuthenticatedRequest, res: Response) => {
      const medId = Number(req.params.id);
      const { mode, quantity } = req.body as { mode?: string; quantity?: number };
      const existing = db
        .prepare('SELECT id, name, stock_quantity, reorder_level FROM medications WHERE id = ?')
        .get(medId) as { id: number; name: string; stock_quantity: number; reorder_level: number } | undefined;

      if (!existing) {
        res.status(404).json({ error: 'Medication not found.' });
        return;
      }

      const parsedQty = Math.floor(Number(quantity));
      if (Number.isNaN(parsedQty) || parsedQty < 0) {
        res.status(400).json({ error: 'Quantity must be a valid non-negative integer.' });
        return;
      }

      const nextQty = mode === 'set' ? parsedQty : existing.stock_quantity + parsedQty;
      const nextStatus = computeStockStatus(nextQty, existing.reorder_level);

      db.prepare('UPDATE medications SET stock_quantity = ?, stock_status = ? WHERE id = ?').run(
        nextQty,
        nextStatus,
        medId
      );

      logAudit({
        user: req.authUser,
        action: 'ADJUST_MEDICATION_STOCK',
        resourceType: 'medication',
        resourceId: medId,
        details: `${mode === 'set' ? 'Set' : 'Added'} stock for ${existing.name}: ${existing.stock_quantity} -> ${nextQty} (${nextStatus}).`,
        ipAddress: req.ip,
      });

      res.json({ id: medId, stockQuantity: nextQty, stockStatus: nextStatus });
    }
  );

  app.get('/api/pharmacy/prescriptions', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (user.role === UserRole.RECEPTIONIST) {
      logAudit({
        user,
        action: 'PHARMACY_ACCESS_BLOCKED',
        resourceType: 'prescription',
        details: 'Receptionist attempted to access confidential pharmacy prescriptions queue.',
        ipAddress: req.ip,
      });
      res.status(403).json({ error: 'Access restricted: Receptionists cannot view clinical prescriptions.' });
      return;
    }

    let sql = `
      SELECT rx.id, rx.medical_record_id as medicalRecordId, rx.patient_id as patientId,
             p.first_name || ' ' || p.last_name as patientName, p.patient_code as patientCode,
             rx.doctor_id as doctorId, du.full_name as doctorName,
             rx.medication_id as medicationId, med.name as medicationName,
             med.strength, med.dosage_form as dosageForm, med.unit_price as unitPrice,
             med.stock_quantity as medicationStockQuantity, med.stock_status as medicationStockStatus,
             rx.dosage, rx.frequency, rx.duration, rx.instructions, rx.status,
             rx.prescribed_at as prescribedAt, rx.dispensed_at as dispensedAt,
             disp.full_name as dispensedByName
      FROM prescriptions rx
      JOIN patients p ON p.id = rx.patient_id
      JOIN medications med ON med.id = rx.medication_id
      JOIN doctors doc ON doc.id = rx.doctor_id
      JOIN users du ON du.id = doc.user_id
      LEFT JOIN users disp ON disp.id = rx.dispensed_by
      WHERE 1 = 1
    `;
    const params: number[] = [];

    if (user.role === UserRole.PATIENT) {
      if (!user.patientId) {
        res.json([]);
        return;
      }
      sql += ' AND rx.patient_id = ?';
      params.push(user.patientId);
    }

    sql += ' ORDER BY rx.prescribed_at DESC, rx.id DESC';
    res.json(db.prepare(sql).all(...params));
  });

  app.patch(
    '/api/pharmacy/prescriptions/:id/dispense',
    requireAuth,
    requireRoles(UserRole.ADMIN, UserRole.NURSE),
    (req: AuthenticatedRequest, res: Response) => {
      const rxId = Number(req.params.id);
      const { quantityDispensed } = req.body as { quantityDispensed?: number };
      const qtyToDispense = quantityDispensed !== undefined ? Math.floor(Number(quantityDispensed)) : 1;

      if (Number.isNaN(qtyToDispense) || qtyToDispense <= 0) {
        res.status(400).json({ error: 'Quantity to dispense must be at least 1.' });
        return;
      }

      const rx = db
        .prepare(
          `SELECT rx.id, rx.status, rx.medication_id, p.patient_code,
                  med.name as medication_name, med.stock_quantity, med.reorder_level
           FROM prescriptions rx
           JOIN patients p ON p.id = rx.patient_id
           JOIN medications med ON med.id = rx.medication_id
           WHERE rx.id = ?`
        )
        .get(rxId) as
        | {
            id: number;
            status: string;
            medication_id: number;
            patient_code: string;
            medication_name: string;
            stock_quantity: number;
            reorder_level: number;
          }
        | undefined;

      if (!rx) {
        res.status(404).json({ error: 'Prescription not found.' });
        return;
      }

      if (rx.status === 'Dispensed') {
        res.status(409).json({ error: 'This prescription has already been dispensed.' });
        return;
      }

      if (rx.stock_quantity < qtyToDispense) {
        res.status(400).json({
          error: `Insufficient stock for ${rx.medication_name} (${rx.stock_quantity} unit(s) available).`,
        });
        return;
      }

      const nextQty = rx.stock_quantity - qtyToDispense;
      const nextStockStatus = computeStockStatus(nextQty, rx.reorder_level);

      db.prepare('UPDATE medications SET stock_quantity = ?, stock_status = ? WHERE id = ?').run(
        nextQty,
        nextStockStatus,
        rx.medication_id
      );

      db.prepare(
        "UPDATE prescriptions SET status = 'Dispensed', dispensed_at = datetime('now'), dispensed_by = ? WHERE id = ?"
      ).run(req.authUser!.id, rxId);

      logAudit({
        user: req.authUser,
        action: 'DISPENSE_PRESCRIPTION',
        resourceType: 'prescription',
        resourceId: rxId,
        details: `Dispensed ${qtyToDispense} unit(s) of ${rx.medication_name} for ${rx.patient_code} (remaining stock: ${nextQty}).`,
        ipAddress: req.ip,
      });

      res.json({ ok: true, status: 'Dispensed', remainingStock: nextQty, stockStatus: nextStockStatus });
    }
  );

  app.get('/api/medical-records', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (user.role === UserRole.RECEPTIONIST) {
      logAudit({
        user,
        action: 'EMR_ACCESS_BLOCKED',
        resourceType: 'medical_record',
        details: 'Receptionist attempted to access confidential EMR records.',
        ipAddress: req.ip,
      });
      res.status(403).json({ error: 'Access restricted: Receptionists cannot view clinical medical records.' });
      return;
    }

    const patientIdQuery = req.query.patientId ? Number(req.query.patientId) : null;

    let sql = `
      SELECT m.id, m.patient_id as patientId, p.first_name || ' ' || p.last_name as patientName,
             p.patient_code as patientCode, m.doctor_id as doctorId, du.full_name as doctorName,
             m.appointment_id as appointmentId, m.visit_date as visitDate,
             m.chief_complaint as chiefComplaint, m.consultation_notes as consultationNotes,
             m.physical_exam as physicalExam, m.nursing_notes as nursingNotes,
             m.is_released_to_patient as isReleasedToPatient, m.created_at as createdAt
      FROM medical_records m
      JOIN patients p ON p.id = m.patient_id
      JOIN doctors doc ON doc.id = m.doctor_id
      JOIN users du ON du.id = doc.user_id
      WHERE 1 = 1
    `;
    const params: number[] = [];

    if (user.role === UserRole.PATIENT) {
      if (!user.patientId) {
        res.json([]);
        return;
      }
      sql += ' AND m.patient_id = ? AND m.is_released_to_patient = 1';
      params.push(user.patientId);
    } else if (patientIdQuery) {
      sql += ' AND m.patient_id = ?';
      params.push(patientIdQuery);
    }

    sql += ' ORDER BY m.visit_date DESC, m.id DESC';
    const records = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;

    const diagStmt = db.prepare(`
      SELECT d.id, d.medical_record_id as medicalRecordId, d.patient_id as patientId,
             d.doctor_id as doctorId, du.full_name as doctorName,
             d.icd_code as icdCode, d.diagnosis_name as diagnosisName, d.severity,
             d.notes, d.diagnosed_at as diagnosedAt
      FROM diagnoses d
      JOIN doctors doc ON doc.id = d.doctor_id
      JOIN users du ON du.id = doc.user_id
      WHERE d.medical_record_id = ?
      ORDER BY d.id ASC
    `);

    const rxStmt = db.prepare(`
      SELECT rx.id, rx.medical_record_id as medicalRecordId, rx.patient_id as patientId,
             rx.doctor_id as doctorId, du.full_name as doctorName,
             rx.medication_id as medicationId, med.name as medicationName,
             med.strength, med.dosage_form as dosageForm,
             rx.dosage, rx.frequency, rx.duration, rx.instructions, rx.status,
             rx.prescribed_at as prescribedAt
      FROM prescriptions rx
      JOIN medications med ON med.id = rx.medication_id
      JOIN doctors doc ON doc.id = rx.doctor_id
      JOIN users du ON du.id = doc.user_id
      WHERE rx.medical_record_id = ?
      ORDER BY rx.id ASC
    `);

    const enriched = records.map((rec) => ({
      ...rec,
      isReleasedToPatient: rec.isReleasedToPatient === 1,
      diagnoses: diagStmt.all(Number(rec.id)),
      prescriptions: rxStmt.all(Number(rec.id)),
    }));

    res.json(enriched);
  });

  app.post(
    '/api/medical-records',
    requireAuth,
    requireRoles(UserRole.DOCTOR, UserRole.ADMIN),
    (req: AuthenticatedRequest, res: Response) => {
      const user = req.authUser!;
      const {
        patientId,
        doctorId,
        appointmentId,
        visitDate,
        chiefComplaint,
        consultationNotes,
        physicalExam,
        nursingNotes,
        isReleasedToPatient,
        diagnosis,
        prescription,
      } = req.body as Record<string, unknown>;

      const numericPatientId = Number(patientId);
      const resolvedDoctorId = user.role === UserRole.DOCTOR && user.doctorId ? user.doctorId : Number(doctorId);
      if (
        !Number.isInteger(numericPatientId) ||
        numericPatientId <= 0 ||
        !Number.isInteger(resolvedDoctorId) ||
        resolvedDoctorId <= 0 ||
        !isNonEmptyString(chiefComplaint) ||
        !isNonEmptyString(consultationNotes)
      ) {
        res.status(400).json({ error: 'Patient, physician, chief complaint, and consultation notes are required.' });
        return;
      }

      if (!db.prepare('SELECT id FROM patients WHERE id = ?').get(numericPatientId)) {
        res.status(404).json({ error: 'Selected patient was not found.' });
        return;
      }
      if (!db.prepare('SELECT id FROM doctors WHERE id = ?').get(resolvedDoctorId)) {
        res.status(404).json({ error: 'Selected physician was not found.' });
        return;
      }
      if (appointmentId && !db.prepare('SELECT id FROM appointments WHERE id = ?').get(Number(appointmentId))) {
        res.status(404).json({ error: 'Linked appointment was not found.' });
        return;
      }
      if (prescription && typeof prescription === 'object') {
        const rxCheck = prescription as Record<string, unknown>;
        if (rxCheck.medicationId) {
          const medId = Number(rxCheck.medicationId);
          if (!Number.isInteger(medId) || !db.prepare('SELECT id FROM medications WHERE id = ?').get(medId)) {
            res.status(404).json({ error: 'Selected medication was not found in the formulary.' });
            return;
          }
          if (!isNonEmptyString(rxCheck.dosage)) {
            res.status(400).json({ error: 'Please specify a dosage for the selected medication.' });
            return;
          }
        }
      }

      const recordId = Number(
        db
          .prepare(
            `INSERT INTO medical_records (
              patient_id, doctor_id, appointment_id, visit_date, chief_complaint,
              consultation_notes, physical_exam, nursing_notes, is_released_to_patient, created_by
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            Number(patientId),
            resolvedDoctorId,
            appointmentId ? Number(appointmentId) : null,
            isNonEmptyString(visitDate) ? visitDate.trim() : new Date().toISOString().slice(0, 10),
            chiefComplaint.trim(),
            consultationNotes.trim(),
            isNonEmptyString(physicalExam) ? physicalExam.trim() : null,
            isNonEmptyString(nursingNotes) ? nursingNotes.trim() : null,
            isReleasedToPatient === false ? 0 : 1,
            user.id
          ).lastInsertRowid
      );

      if (diagnosis && typeof diagnosis === 'object') {
        const d = diagnosis as Record<string, unknown>;
        if (isNonEmptyString(d.diagnosisName)) {
          db.prepare(
            `INSERT INTO diagnoses (medical_record_id, patient_id, doctor_id, icd_code, diagnosis_name, severity, notes)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
          ).run(
            recordId,
            Number(patientId),
            resolvedDoctorId,
            isNonEmptyString(d.icdCode) ? d.icdCode.trim().toUpperCase() : 'R69',
            d.diagnosisName.trim(),
            isNonEmptyString(d.severity) ? d.severity.trim() : 'Moderate',
            isNonEmptyString(d.notes) ? d.notes.trim() : null
          );
        }
      }

      if (prescription && typeof prescription === 'object') {
        const rx = prescription as Record<string, unknown>;
        if (rx.medicationId && isNonEmptyString(rx.dosage) && isNonEmptyString(rx.frequency)) {
          db.prepare(
            `INSERT INTO prescriptions (
              medical_record_id, patient_id, doctor_id, medication_id, dosage, frequency, duration, instructions
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            recordId,
            Number(patientId),
            resolvedDoctorId,
            Number(rx.medicationId),
            rx.dosage.trim(),
            rx.frequency.trim(),
            isNonEmptyString(rx.duration) ? rx.duration.trim() : '7 days',
            isNonEmptyString(rx.instructions) ? rx.instructions.trim() : null
          );
        }
      }

      if (appointmentId) {
        db.prepare("UPDATE appointments SET status = 'Completed', updated_at = datetime('now') WHERE id = ?").run(
          Number(appointmentId)
        );
      }

      logAudit({
        user,
        action: 'CREATE_MEDICAL_RECORD',
        resourceType: 'medical_record',
        resourceId: recordId,
        details: `Created consultation note for patient ID ${patientId}.`,
        ipAddress: req.ip,
      });

      res.status(201).json({ id: recordId });
    }
  );

  app.put(
    '/api/medical-records/:id',
    requireAuth,
    requireRoles(UserRole.DOCTOR, UserRole.ADMIN),
    (req: AuthenticatedRequest, res: Response) => {
      const recordId = Number(req.params.id);
      if (!Number.isInteger(recordId) || recordId <= 0) {
        res.status(400).json({ error: 'Invalid medical record ID.' });
        return;
      }

      const existing = db
        .prepare('SELECT id, doctor_id FROM medical_records WHERE id = ?')
        .get(recordId) as { id: number; doctor_id: number } | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Medical record not found.' });
        return;
      }

      const user = req.authUser!;
      if (user.role === UserRole.DOCTOR && user.doctorId && existing.doctor_id !== user.doctorId) {
        res.status(403).json({ error: 'Doctors may only edit consultation notes they authored.' });
        return;
      }

      const { visitDate, chiefComplaint, consultationNotes, physicalExam, nursingNotes, isReleasedToPatient } =
        req.body as Record<string, unknown>;

      if (!isNonEmptyString(chiefComplaint) || !isNonEmptyString(consultationNotes)) {
        res.status(400).json({ error: 'Chief complaint and consultation notes are required.' });
        return;
      }

      db.prepare(
        `UPDATE medical_records
         SET visit_date = COALESCE(?, visit_date),
             chief_complaint = ?,
             consultation_notes = ?,
             physical_exam = ?,
             nursing_notes = ?,
             is_released_to_patient = ?,
             updated_at = datetime('now')
         WHERE id = ?`
      ).run(
        isNonEmptyString(visitDate) ? visitDate.trim() : null,
        chiefComplaint.trim(),
        consultationNotes.trim(),
        isNonEmptyString(physicalExam) ? physicalExam.trim() : null,
        isNonEmptyString(nursingNotes) ? nursingNotes.trim() : null,
        isReleasedToPatient === false ? 0 : 1,
        recordId
      );

      logAudit({
        user,
        action: 'UPDATE_MEDICAL_RECORD',
        resourceType: 'medical_record',
        resourceId: recordId,
        details: `Updated consultation note #${recordId}.`,
        ipAddress: req.ip,
      });

      res.json({ ok: true, id: recordId });
    }
  );

  app.patch(
    '/api/medical-records/:id/release',
    requireAuth,
    requireRoles(UserRole.DOCTOR, UserRole.ADMIN),
    (req: AuthenticatedRequest, res: Response) => {
      const recordId = Number(req.params.id);
      if (!Number.isInteger(recordId) || recordId <= 0) {
        res.status(400).json({ error: 'Invalid medical record ID.' });
        return;
      }

      const existing = db
        .prepare('SELECT id, doctor_id FROM medical_records WHERE id = ?')
        .get(recordId) as { id: number; doctor_id: number } | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Medical record not found.' });
        return;
      }

      const user = req.authUser!;
      if (user.role === UserRole.DOCTOR && user.doctorId && existing.doctor_id !== user.doctorId) {
        res.status(403).json({ error: 'Doctors may only change release status on their own notes.' });
        return;
      }

      const { isReleasedToPatient } = req.body as { isReleasedToPatient?: unknown };
      if (typeof isReleasedToPatient !== 'boolean') {
        res.status(400).json({ error: 'isReleasedToPatient boolean is required.' });
        return;
      }

      db.prepare(
        "UPDATE medical_records SET is_released_to_patient = ?, updated_at = datetime('now') WHERE id = ?"
      ).run(isReleasedToPatient ? 1 : 0, recordId);

      logAudit({
        user,
        action: isReleasedToPatient ? 'RELEASE_MEDICAL_RECORD' : 'UNRELEASE_MEDICAL_RECORD',
        resourceType: 'medical_record',
        resourceId: recordId,
        details: `${isReleasedToPatient ? 'Released' : 'Reverted to draft'} medical record #${recordId}.`,
        ipAddress: req.ip,
      });

      res.json({ ok: true, id: recordId, isReleasedToPatient });
    }
  );

  app.patch(
    '/api/patients/:id/allergies',
    requireAuth,
    requireRoles(UserRole.DOCTOR, UserRole.NURSE, UserRole.ADMIN),
    (req: AuthenticatedRequest, res: Response) => {
      const patientId = Number(req.params.id);
      if (!Number.isInteger(patientId) || patientId <= 0) {
        res.status(400).json({ error: 'Invalid patient ID.' });
        return;
      }

      const existing = db.prepare('SELECT id FROM patients WHERE id = ?').get(patientId);
      if (!existing) {
        res.status(404).json({ error: 'Patient not found.' });
        return;
      }

      const { allergies } = req.body as { allergies?: unknown };
      const cleanAllergies = isNonEmptyString(allergies) ? allergies.trim() : 'No known allergies';

      db.prepare("UPDATE patients SET allergies = ?, updated_at = datetime('now') WHERE id = ?").run(
        cleanAllergies,
        patientId
      );

      logAudit({
        user: req.authUser,
        action: 'UPDATE_PATIENT_ALLERGIES',
        resourceType: 'patient',
        resourceId: patientId,
        details: `Updated allergies for patient ID ${patientId}.`,
        ipAddress: req.ip,
      });

      res.json({ ok: true, id: patientId, allergies: cleanAllergies });
    }
  );

  app.patch(
    '/api/medical-records/:id/nursing-notes',
    requireAuth,
    requireRoles(UserRole.NURSE, UserRole.DOCTOR, UserRole.ADMIN),
    (req: AuthenticatedRequest, res: Response) => {
      const recordId = Number(req.params.id);
      const { nursingNotes } = req.body as { nursingNotes?: string };
      if (!isNonEmptyString(nursingNotes)) {
        res.status(400).json({ error: 'Nursing notes cannot be empty.' });
        return;
      }

      const existing = db.prepare('SELECT id FROM medical_records WHERE id = ?').get(recordId);
      if (!existing) {
        res.status(404).json({ error: 'Medical record not found.' });
        return;
      }

      db.prepare("UPDATE medical_records SET nursing_notes = ?, updated_at = datetime('now') WHERE id = ?").run(
        nursingNotes.trim(),
        recordId
      );

      logAudit({
        user: req.authUser,
        action: 'UPDATE_NURSING_NOTES',
        resourceType: 'medical_record',
        resourceId: recordId,
        details: `Updated nursing notes on medical record #${recordId}.`,
        ipAddress: req.ip,
      });

      res.json({ ok: true });
    }
  );

  app.post(
    '/api/medical-records/:id/diagnoses',
    requireAuth,
    requireRoles(UserRole.DOCTOR, UserRole.ADMIN),
    (req: AuthenticatedRequest, res: Response) => {
      const recordId = Number(req.params.id);
      const user = req.authUser!;
      const { icdCode, diagnosisName, severity, notes } = req.body as Record<string, unknown>;

      if (!isNonEmptyString(diagnosisName)) {
        res.status(400).json({ error: 'Diagnosis name is required.' });
        return;
      }

      const record = db
        .prepare('SELECT id, patient_id, doctor_id FROM medical_records WHERE id = ?')
        .get(recordId) as { id: number; patient_id: number; doctor_id: number } | undefined;

      if (!record) {
        res.status(404).json({ error: 'Medical record not found.' });
        return;
      }

      const doctorId = user.role === UserRole.DOCTOR && user.doctorId ? user.doctorId : record.doctor_id;
      const diagId = Number(
        db
          .prepare(
            `INSERT INTO diagnoses (medical_record_id, patient_id, doctor_id, icd_code, diagnosis_name, severity, notes)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            recordId,
            record.patient_id,
            doctorId,
            isNonEmptyString(icdCode) ? icdCode.trim().toUpperCase() : 'R69',
            diagnosisName.trim(),
            isNonEmptyString(severity) ? severity.trim() : 'Moderate',
            isNonEmptyString(notes) ? notes.trim() : null
          ).lastInsertRowid
      );

      logAudit({
        user,
        action: 'ADD_DIAGNOSIS',
        resourceType: 'diagnosis',
        resourceId: diagId,
        details: `Added diagnosis "${diagnosisName.trim()}" to record #${recordId}.`,
        ipAddress: req.ip,
      });

      res.status(201).json({ id: diagId });
    }
  );

  app.post(
    '/api/medical-records/:id/prescriptions',
    requireAuth,
    requireRoles(UserRole.DOCTOR, UserRole.ADMIN),
    (req: AuthenticatedRequest, res: Response) => {
      const recordId = Number(req.params.id);
      const user = req.authUser!;
      const { medicationId, dosage, frequency, duration, instructions } = req.body as Record<string, unknown>;

      if (!medicationId || !isNonEmptyString(dosage) || !isNonEmptyString(frequency) || !isNonEmptyString(duration)) {
        res.status(400).json({ error: 'Medication, dosage, frequency, and duration are required.' });
        return;
      }

      const medId = Number(medicationId);
      if (!Number.isInteger(medId) || !db.prepare('SELECT id FROM medications WHERE id = ?').get(medId)) {
        res.status(404).json({ error: 'Selected medication was not found in the formulary.' });
        return;
      }

      const record = db
        .prepare('SELECT id, patient_id, doctor_id FROM medical_records WHERE id = ?')
        .get(recordId) as { id: number; patient_id: number; doctor_id: number } | undefined;
      if (!record) {
        res.status(404).json({ error: 'Medical record not found.' });
        return;
      }

      const doctorId = user.role === UserRole.DOCTOR && user.doctorId ? user.doctorId : record.doctor_id;
      const rxId = Number(
        db
          .prepare(
            `INSERT INTO prescriptions (
              medical_record_id, patient_id, doctor_id, medication_id, dosage, frequency, duration, instructions
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            recordId,
            record.patient_id,
            doctorId,
            Number(medicationId),
            dosage.trim(),
            frequency.trim(),
            duration.trim(),
            isNonEmptyString(instructions) ? instructions.trim() : null
          ).lastInsertRowid
      );

      logAudit({
        user,
        action: 'CREATE_PRESCRIPTION',
        resourceType: 'prescription',
        resourceId: rxId,
        details: `Prescribed medication ID ${medicationId} on record #${recordId}.`,
        ipAddress: req.ip,
      });

      res.status(201).json({ id: rxId });
    }
  );

  // ============================================================================
  // 8. BILLING, INVOICES & PAYMENTS
  // ============================================================================
  app.get('/api/invoices', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    if (
      user.role !== UserRole.ADMIN &&
      user.role !== UserRole.RECEPTIONIST &&
      user.role !== UserRole.PATIENT
    ) {
      res.status(403).json({ error: 'Billing records are restricted to administration, front desk, and the patient.' });
      return;
    }

    let sql = `
      SELECT i.id, i.invoice_number as invoiceNumber, i.patient_id as patientId,
             p.first_name || ' ' || p.last_name as patientName, p.patient_code as patientCode,
             i.appointment_id as appointmentId, i.items_json as itemsJson,
             i.subtotal, i.tax_amount as taxAmount, i.discount_amount as discountAmount,
             i.total_amount as totalAmount, i.paid_amount as paidAmount,
             i.status, i.due_date as dueDate, i.created_at as createdAt
      FROM invoices i
      JOIN patients p ON p.id = i.patient_id
      WHERE 1 = 1
    `;
    const params: number[] = [];
    if (user.role === UserRole.PATIENT) {
      if (!user.patientId) {
        res.json([]);
        return;
      }
      sql += ' AND i.patient_id = ?';
      params.push(user.patientId);
    }

    sql += ' ORDER BY i.id DESC';
    const rows = db.prepare(sql).all(...params) as Array<Record<string, unknown>>;

    const payStmt = db.prepare(`
      SELECT pay.id, pay.receipt_number as receiptNumber, pay.invoice_id as invoiceId,
             pay.patient_id as patientId, pay.amount, pay.payment_method as paymentMethod,
             pay.reference_code as referenceCode, COALESCE(u.full_name, 'Front Desk') as receivedByName,
             pay.paid_at as paidAt
      FROM payments pay
      LEFT JOIN users u ON u.id = pay.received_by
      WHERE pay.invoice_id = ?
      ORDER BY pay.paid_at DESC
    `);

    const formatted = rows.map((r) => ({
      ...r,
      items: JSON.parse(String(r.itemsJson || '[]')) as InvoiceLineItem[],
      payments: payStmt.all(Number(r.id)),
    }));

    res.json(formatted);
  });

  app.post(
    '/api/invoices',
    requireAuth,
    requireRoles(UserRole.ADMIN, UserRole.RECEPTIONIST),
    (req: AuthenticatedRequest, res: Response) => {
      const { patientId, appointmentId, items, discountAmount, dueDate } = req.body as {
        patientId?: number;
        appointmentId?: number | null;
        items?: Array<{ description: string; quantity: number; unitPrice: number }>;
        discountAmount?: number;
        dueDate?: string;
      };

      if (!patientId || !Array.isArray(items) || items.length === 0) {
        res.status(400).json({ error: 'Patient and at least one invoice line item are required.' });
        return;
      }

      const cleanItems: InvoiceLineItem[] = items
        .filter((it) => isNonEmptyString(it.description) && Number(it.quantity) > 0 && Number(it.unitPrice) >= 0)
        .map((it) => {
          const qty = Number(it.quantity);
          const unitPrice = Number(it.unitPrice);
          return {
            description: it.description.trim(),
            quantity: qty,
            unitPrice,
            amount: Number((qty * unitPrice).toFixed(2)),
          };
        });

      if (cleanItems.length === 0) {
        res.status(400).json({ error: 'Valid line items are required.' });
        return;
      }

      const settings = getSystemSettingsMap();
      const subtotal = Number(cleanItems.reduce((sum, item) => sum + item.amount, 0).toFixed(2));
      const discount = Math.max(0, Number(discountAmount || 0));
      const taxable = Math.max(0, subtotal - discount);
      const taxAmount = Number(((taxable * settings.taxRatePercent) / 100).toFixed(2));
      const totalAmount = Number((taxable + taxAmount).toFixed(2));
      const invoiceNumber = generateNextCode('invoices', 'invoice_number', 'INV');
      const fallbackDue = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);

      const id = Number(
        db
          .prepare(
            `INSERT INTO invoices (
              invoice_number, patient_id, appointment_id, items_json, subtotal, tax_amount,
              discount_amount, total_amount, paid_amount, status, due_date, issued_by
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
          )
          .run(
            invoiceNumber,
            Number(patientId),
            appointmentId ? Number(appointmentId) : null,
            JSON.stringify(cleanItems),
            subtotal,
            taxAmount,
            discount,
            totalAmount,
            totalAmount === 0 ? InvoiceStatus.PAID : InvoiceStatus.UNPAID,
            isNonEmptyString(dueDate) ? dueDate.trim() : fallbackDue,
            req.authUser!.id
          ).lastInsertRowid
      );

      logAudit({
        user: req.authUser,
        action: 'CREATE_INVOICE',
        resourceType: 'invoice',
        resourceId: id,
        details: `Generated ${invoiceNumber} for patient ID ${patientId} (${settings.currencySymbol}${totalAmount.toFixed(2)}).`,
        ipAddress: req.ip,
      });

      res.status(201).json({ id, invoiceNumber });
    }
  );

  app.post(
    '/api/invoices/:id/payments',
    requireAuth,
    requireRoles(UserRole.ADMIN, UserRole.RECEPTIONIST),
    (req: AuthenticatedRequest, res: Response) => {
      const invoiceId = Number(req.params.id);
      const { amount, paymentMethod, referenceCode } = req.body as {
        amount?: number;
        paymentMethod?: string;
        referenceCode?: string;
      };

      const invoice = db
        .prepare('SELECT id, invoice_number, patient_id, total_amount, paid_amount, status FROM invoices WHERE id = ?')
        .get(invoiceId) as
        | {
            id: number;
            invoice_number: string;
            patient_id: number;
            total_amount: number;
            paid_amount: number;
            status: string;
          }
        | undefined;

      if (!invoice) {
        res.status(404).json({ error: 'Invoice not found.' });
        return;
      }

      const payAmount = Number(amount);
      if (!payAmount || payAmount <= 0) {
        res.status(400).json({ error: 'Payment amount must be greater than zero.' });
        return;
      }

      const remaining = Number((invoice.total_amount - invoice.paid_amount).toFixed(2));
      if (payAmount > remaining + 0.01) {
        res.status(400).json({ error: `Payment exceeds remaining balance (${remaining.toFixed(2)}).` });
        return;
      }

      const newPaid = Number((invoice.paid_amount + payAmount).toFixed(2));
      const newStatus =
        newPaid >= invoice.total_amount - 0.01
          ? InvoiceStatus.PAID
          : InvoiceStatus.PARTIALLY_PAID;

      const receiptNumber = generateNextCode('payments', 'receipt_number', 'RCP');
      const paymentId = Number(
        db
          .prepare(
            `INSERT INTO payments (receipt_number, invoice_id, patient_id, amount, payment_method, reference_code, received_by)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            receiptNumber,
            invoiceId,
            invoice.patient_id,
            payAmount,
            isNonEmptyString(paymentMethod) ? paymentMethod.trim() : 'Card',
            isNonEmptyString(referenceCode) ? referenceCode.trim() : null,
            req.authUser!.id
          ).lastInsertRowid
      );

      db.prepare("UPDATE invoices SET paid_amount = ?, status = ?, updated_at = datetime('now') WHERE id = ?").run(
        newPaid,
        newStatus,
        invoiceId
      );

      logAudit({
        user: req.authUser,
        action: 'RECORD_PAYMENT',
        resourceType: 'payment',
        resourceId: paymentId,
        details: `Recorded payment ${receiptNumber} (${payAmount.toFixed(2)}) for ${invoice.invoice_number}.`,
        ipAddress: req.ip,
      });

      res.status(201).json({ id: paymentId, receiptNumber, status: newStatus });
    }
  );

  // ============================================================================
  // 9. ADMIN: USERS, AUDIT LOGS & SYSTEM SETTINGS
  // ============================================================================
  app.get(
    '/api/admin/users',
    requireAuth,
    requireRoles(UserRole.ADMIN),
    (_req, res) => {
      const rows = db
        .prepare(
          `SELECT u.id, u.email, u.full_name as fullName, r.name as role, u.role_id as roleId,
                  u.phone, u.is_active as isActive, (u.password_hash IS NOT NULL) as hasPassword,
                  u.created_at as createdAt
           FROM users u
           JOIN roles r ON r.id = u.role_id
           ORDER BY u.id ASC`
        )
        .all() as Array<Record<string, unknown>>;

      res.json(
        rows.map((r) => ({
          ...r,
          isActive: r.isActive === 1,
          hasPassword: r.hasPassword === 1,
        }))
      );
    }
  );

  app.post(
    '/api/admin/users',
    requireAuth,
    requireRoles(UserRole.ADMIN),
    (req: AuthenticatedRequest, res: Response) => {
      const { email, fullName, role, phone, password } = req.body as Record<string, unknown>;
      if (
        !isNonEmptyString(email) ||
        !isNonEmptyString(fullName) ||
        !isNonEmptyString(role) ||
        !isNonEmptyString(password)
      ) {
        res.status(400).json({ error: 'Full name, email, role, and password are required.' });
        return;
      }

      if (password.trim().length < 8) {
        res.status(400).json({ error: 'Password must be at least 8 characters.' });
        return;
      }

      const normalizedEmail = email.trim().toLowerCase();
      if (db.prepare('SELECT id FROM users WHERE LOWER(email) = ?').get(normalizedEmail)) {
        res.status(409).json({ error: 'A user with this email already exists.' });
        return;
      }

      const roleRow = db.prepare('SELECT id, name FROM roles WHERE name = ?').get(role.trim()) as
        | { id: number; name: string }
        | undefined;
      if (!roleRow) {
        res.status(400).json({ error: 'Invalid role selected.' });
        return;
      }

      const userId = Number(
        db
          .prepare(
            'INSERT INTO users (email, password_hash, full_name, role_id, phone, is_active) VALUES (?, ?, ?, ?, ?, 1)'
          )
          .run(
            normalizedEmail,
            hashPassword(password.trim()),
            fullName.trim(),
            roleRow.id,
            isNonEmptyString(phone) ? phone.trim() : null
          ).lastInsertRowid
      );

      logAudit({
        user: req.authUser,
        action: 'CREATE_USER',
        resourceType: 'user',
        resourceId: userId,
        details: `Created ${roleRow.name} account for ${fullName.trim()} (${normalizedEmail}).`,
        ipAddress: req.ip,
      });

      res.status(201).json({ id: userId });
    }
  );

  app.patch(
    '/api/admin/users/:id',
    requireAuth,
    requireRoles(UserRole.ADMIN),
    (req: AuthenticatedRequest, res: Response) => {
      const targetId = Number(req.params.id);
      const { isActive, role, password } = req.body as {
        isActive?: boolean;
        role?: string;
        password?: string;
      };

      const target = db.prepare('SELECT id, email FROM users WHERE id = ?').get(targetId) as
        | { id: number; email: string }
        | undefined;
      if (!target) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }

      if (typeof isActive === 'boolean') {
        if (targetId === req.authUser!.id && !isActive) {
          res.status(400).json({ error: 'You cannot deactivate your own active administrator account.' });
          return;
        }
        db.prepare("UPDATE users SET is_active = ?, updated_at = datetime('now') WHERE id = ?").run(
          isActive ? 1 : 0,
          targetId
        );
      }

      if (isNonEmptyString(role)) {
        const roleRow = db.prepare('SELECT id FROM roles WHERE name = ?').get(role.trim()) as
          | { id: number }
          | undefined;
        if (!roleRow) {
          res.status(400).json({ error: 'Invalid role.' });
          return;
        }
        db.prepare("UPDATE users SET role_id = ?, updated_at = datetime('now') WHERE id = ?").run(
          roleRow.id,
          targetId
        );
      }

      if (isNonEmptyString(password)) {
        if (password.trim().length < 8) {
          res.status(400).json({ error: 'Password must be at least 8 characters.' });
          return;
        }
        db.prepare("UPDATE users SET password_hash = ?, updated_at = datetime('now') WHERE id = ?").run(
          hashPassword(password.trim()),
          targetId
        );
      }

      logAudit({
        user: req.authUser,
        action: 'UPDATE_USER',
        resourceType: 'user',
        resourceId: targetId,
        details: `Updated user account settings for ${target.email}.`,
        ipAddress: req.ip,
      });

      res.json({ ok: true });
    }
  );

  app.get(
    '/api/admin/audit-logs',
    requireAuth,
    requireRoles(UserRole.ADMIN),
    (_req, res) => {
      const logs = db
        .prepare(
          `SELECT id, user_id as userId, user_email as userEmail, user_role as userRole,
                  action, resource_type as resourceType, resource_id as resourceId,
                  details, created_at as createdAt
           FROM audit_logs
           ORDER BY id DESC
           LIMIT 150`
        )
        .all();
      res.json(logs);
    }
  );

  app.get('/api/settings', requireAuth, (_req, res) => {
    res.json(getSystemSettingsMap());
  });

  app.put(
    '/api/settings',
    requireAuth,
    requireRoles(UserRole.ADMIN),
    (req: AuthenticatedRequest, res: Response) => {
      const body = req.body as Record<string, unknown>;
      const allowedKeys = [
        'hospitalName',
        'hospitalAddress',
        'hospitalPhone',
        'hospitalEmail',
        'appointmentSlotMinutes',
        'currencySymbol',
        'taxRatePercent',
        'dataRetentionDays',
        'aiAutoReplyEnabled',
        'aiAutoReplyDelayMinutes',
        'aiAutoReplyForPendingRequests',
        'aiAutoReplyCustomNote',
      ];
      const upsert = db.prepare(`
        INSERT INTO system_settings (key, value, updated_at)
        VALUES (?, ?, datetime('now'))
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')
      `);

      for (const key of allowedKeys) {
        if (body[key] !== undefined && body[key] !== null) {
          let val = String(body[key]).trim();
          if (key === 'aiAutoReplyDelayMinutes') {
            const parsed = Number(val);
            if (!Number.isFinite(parsed)) continue;
            val = String(Math.min(1440, Math.max(1, Math.round(parsed))));
          } else if (key === 'aiAutoReplyCustomNote') {
            val = val.slice(0, 400);
          }
          upsert.run(key, val);
        }
      }

      logAudit({
        user: req.authUser,
        action: 'UPDATE_SETTINGS',
        resourceType: 'system_settings',
        details: 'Updated hospital configuration and retention policies.',
        ipAddress: req.ip,
      });

      res.json(getSystemSettingsMap());
    }
  );
}
