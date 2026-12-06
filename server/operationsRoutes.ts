import type { Express, Response } from 'express';
import { db } from './db.ts';
import {
  AuthenticatedRequest,
  logAudit,
  requireAuth,
  requireRoles,
} from './auth.ts';
import { UserRole } from '../src/shared/types.ts';
import {
  parseFaceImageDataUrl,
  validateSingleFaceEnrollment,
  verifyStaffFaceWithGemini,
} from './gemini.ts';

function isNonEmptyString(val: unknown): val is string {
  return typeof val === 'string' && val.trim().length > 0;
}

const VALID_ATTENDANCE_STATUSES = ['Present', 'Late', 'Absent', 'On Leave'];
const VALID_LAB_STATUSES = ['Ordered', 'Sample Collected', 'In Progress', 'Completed', 'Cancelled'];
const VALID_LAB_PRIORITIES = ['Routine', 'Urgent', 'STAT'];
const VALID_BED_STATUSES = ['Available', 'Occupied', 'Cleaning', 'Maintenance'];
const VALID_SALARY_STATUSES = ['Pending', 'Approved', 'Paid'];

function generateLabOrderCode(): string {
  const year = new Date().getFullYear();
  const row = db.prepare('SELECT COUNT(*) as count FROM lab_orders').get() as { count: number };
  const seq = 3001 + row.count;
  const candidate = `LAB-${year}-${seq}`;
  if (!db.prepare('SELECT id FROM lab_orders WHERE order_code = ?').get(candidate)) {
    return candidate;
  }
  return `LAB-${year}-${seq + Math.floor(Math.random() * 900 + 100)}`;
}

function generatePayrollCode(payPeriod: string): string {
  const periodCompact = payPeriod.replace(/[^0-9]/g, '').slice(0, 6) || '000000';
  const row = db
    .prepare('SELECT COUNT(*) as count FROM staff_salaries WHERE pay_period = ?')
    .get(payPeriod) as { count: number };
  const seq = String(row.count + 1).padStart(2, '0');
  const candidate = `PAY-${periodCompact}-${seq}`;
  if (!db.prepare('SELECT id FROM staff_salaries WHERE payroll_code = ?').get(candidate)) {
    return candidate;
  }
  return `PAY-${periodCompact}-${Math.floor(Math.random() * 900 + 100)}`;
}

function mapLabOrder(row: Record<string, unknown>) {
  return {
    ...row,
    isAbnormal: row.isAbnormal === 1,
    isReleasedToPatient: row.isReleasedToPatient === 1,
  };
}

export function registerOperationsRoutes(app: Express): void {
  // ============================================================================
  // A. STAFF ATTENDANCE
  // ============================================================================
  app.get(
    '/api/attendance/staff',
    requireAuth,
    requireRoles(UserRole.ADMIN, UserRole.RECEPTIONIST),
    (_req: AuthenticatedRequest, res: Response) => {
      const rows = db
        .prepare(
          `SELECT u.id, u.full_name as fullName, u.email, r.name as role, u.phone
           FROM users u
           JOIN roles r ON r.id = u.role_id
           WHERE r.name IN ('admin', 'doctor', 'receptionist', 'nurse')
             AND u.is_active = 1
           ORDER BY u.full_name ASC`
        )
        .all();
      res.json(rows);
    }
  );

  app.get(
    '/api/attendance',
    requireAuth,
    requireRoles(UserRole.ADMIN, UserRole.DOCTOR, UserRole.RECEPTIONIST, UserRole.NURSE),
    (req: AuthenticatedRequest, res: Response) => {
      const user = req.authUser!;
      const dateFilter = typeof req.query.date === 'string' ? req.query.date.trim() : '';
      const statusFilter = typeof req.query.status === 'string' ? req.query.status.trim() : '';

      let sql = `
        SELECT a.id, a.user_id as userId, u.full_name as staffName, u.email as staffEmail,
               r.name as staffRole, a.attendance_date as attendanceDate, a.shift,
               a.check_in_time as checkInTime, a.check_out_time as checkOutTime,
               a.status, a.notes, a.verification_method as verificationMethod,
               a.face_confidence as faceConfidence, a.check_in_photo as checkInPhoto,
               a.check_out_photo as checkOutPhoto,
               a.created_at as createdAt, a.updated_at as updatedAt
        FROM staff_attendance a
        JOIN users u ON u.id = a.user_id
        JOIN roles r ON r.id = u.role_id
        WHERE 1 = 1
      `;
      const params: Array<string | number> = [];

      if (user.role === UserRole.DOCTOR || user.role === UserRole.NURSE) {
        sql += ' AND a.user_id = ?';
        params.push(user.id);
      }

      if (dateFilter && /^\d{4}-\d{2}-\d{2}$/.test(dateFilter)) {
        sql += ' AND a.attendance_date = ?';
        params.push(dateFilter);
      }

      if (statusFilter && statusFilter !== 'All' && VALID_ATTENDANCE_STATUSES.includes(statusFilter)) {
        sql += ' AND a.status = ?';
        params.push(statusFilter);
      }

      sql += ' ORDER BY a.attendance_date DESC, u.full_name ASC LIMIT 250';
      res.json(db.prepare(sql).all(...params));
    }
  );

  app.post(
    '/api/attendance/clock',
    requireAuth,
    requireRoles(UserRole.ADMIN, UserRole.DOCTOR, UserRole.RECEPTIONIST, UserRole.NURSE),
    (req: AuthenticatedRequest, res: Response) => {
      const user = req.authUser!;
      const { action, shift, notes } = req.body as {
        action?: string;
        shift?: string;
        notes?: string;
      };

      if (action !== 'in' && action !== 'out') {
        res.status(400).json({ error: 'Clock action must be "in" or "out".' });
        return;
      }

      const now = new Date();
      const today = now.toISOString().slice(0, 10);
      const timeStr = now.toTimeString().slice(0, 5);

      const existing = db
        .prepare('SELECT id, check_in_time, check_out_time FROM staff_attendance WHERE user_id = ? AND attendance_date = ?')
        .get(user.id, today) as { id: number; check_in_time: string | null; check_out_time: string | null } | undefined;

      if (action === 'in') {
        if (existing?.check_in_time) {
          res.status(409).json({ error: `Already clocked in today at ${existing.check_in_time}.` });
          return;
        }
        const defaultShift = user.role === UserRole.NURSE ? 'Day (07:00–15:00)' : 'Day (08:30–17:00)';
        const chosenShift = isNonEmptyString(shift) ? shift.trim().slice(0, 60) : defaultShift;
        if (existing) {
          db.prepare(
            `UPDATE staff_attendance
             SET check_in_time = ?, status = 'Present', shift = ?, verification_method = 'clock',
                 notes = COALESCE(?, notes), updated_at = datetime('now')
             WHERE id = ?`
          ).run(timeStr, chosenShift, isNonEmptyString(notes) ? notes.trim().slice(0, 300) : null, existing.id);
        } else {
          db.prepare(
            `INSERT INTO staff_attendance (user_id, attendance_date, shift, check_in_time, status, verification_method, notes, recorded_by)
             VALUES (?, ?, ?, ?, 'Present', 'clock', ?, ?)`
          ).run(user.id, today, chosenShift, timeStr, isNonEmptyString(notes) ? notes.trim().slice(0, 300) : null, user.id);
        }

        logAudit({
          user,
          action: 'ATTENDANCE_CLOCK_IN',
          resourceType: 'staff_attendance',
          details: `${user.fullName} clocked in at ${timeStr} (${today}).`,
          ipAddress: req.ip,
        });
      } else {
        if (!existing || !existing.check_in_time) {
          res.status(409).json({ error: 'You must clock in before clocking out.' });
          return;
        }
        db.prepare(
          `UPDATE staff_attendance
           SET check_out_time = ?, notes = COALESCE(?, notes), updated_at = datetime('now')
           WHERE id = ?`
        ).run(timeStr, isNonEmptyString(notes) ? notes.trim().slice(0, 300) : null, existing.id);

        logAudit({
          user,
          action: 'ATTENDANCE_CLOCK_OUT',
          resourceType: 'staff_attendance',
          resourceId: existing.id,
          details: `${user.fullName} clocked out at ${timeStr} (${today}).`,
          ipAddress: req.ip,
        });
      }

      const record = db
        .prepare(
          `SELECT a.id, a.user_id as userId, u.full_name as staffName, u.email as staffEmail,
                  r.name as staffRole, a.attendance_date as attendanceDate, a.shift,
                  a.check_in_time as checkInTime, a.check_out_time as checkOutTime,
                  a.status, a.notes, a.verification_method as verificationMethod,
                  a.face_confidence as faceConfidence, a.check_in_photo as checkInPhoto,
                  a.check_out_photo as checkOutPhoto,
                  a.created_at as createdAt, a.updated_at as updatedAt
           FROM staff_attendance a
           JOIN users u ON u.id = a.user_id
           JOIN roles r ON r.id = u.role_id
           WHERE a.user_id = ? AND a.attendance_date = ?`
        )
        .get(user.id, today);

      res.json(record);
    }
  );

  // Face ID Profiles for Attendance Camera
  app.get(
    '/api/attendance/face-profiles',
    requireAuth,
    requireRoles(UserRole.ADMIN, UserRole.DOCTOR, UserRole.RECEPTIONIST, UserRole.NURSE),
    (req: AuthenticatedRequest, res: Response) => {
      const user = req.authUser!;
      const canManageAll = user.role === UserRole.ADMIN || user.role === UserRole.RECEPTIONIST;

      let sql = `
        SELECT fp.user_id as userId, u.full_name as staffName, r.name as staffRole,
               fp.photo_data_url as photoDataUrl, fp.enrolled_at as enrolledAt,
               fp.updated_at as updatedAt
        FROM staff_face_profiles fp
        JOIN users u ON u.id = fp.user_id
        JOIN roles r ON r.id = u.role_id
      `;
      const params: number[] = [];
      if (!canManageAll) {
        sql += ' WHERE fp.user_id = ?';
        params.push(user.id);
      }
      sql += ' ORDER BY u.full_name ASC';
      res.json(db.prepare(sql).all(...params));
    }
  );

  app.post(
    '/api/attendance/face-enroll',
    requireAuth,
    requireRoles(UserRole.ADMIN, UserRole.DOCTOR, UserRole.RECEPTIONIST, UserRole.NURSE),
    async (req: AuthenticatedRequest, res: Response) => {
      const user = req.authUser!;
      const canManageAll = user.role === UserRole.ADMIN || user.role === UserRole.RECEPTIONIST;
      const { targetUserId, photoDataUrl } = req.body as {
        targetUserId?: unknown;
        photoDataUrl?: unknown;
      };

      const resolvedUserId =
        targetUserId !== undefined && targetUserId !== null && targetUserId !== ''
          ? Number(targetUserId)
          : user.id;

      if (!Number.isInteger(resolvedUserId) || resolvedUserId <= 0) {
        res.status(400).json({ error: 'Invalid staff member selected.' });
        return;
      }

      if (!canManageAll && resolvedUserId !== user.id) {
        res.status(403).json({ error: 'You may only enroll your own face profile.' });
        return;
      }

      const staffRow = db
        .prepare(
          `SELECT u.id, u.full_name as fullName, r.name as role
           FROM users u
           JOIN roles r ON r.id = u.role_id
           WHERE u.id = ? AND u.is_active = 1 AND r.name != 'patient'`
        )
        .get(resolvedUserId) as { id: number; fullName: string; role: string } | undefined;

      if (!staffRow) {
        res.status(404).json({ error: 'Active staff member not found.' });
        return;
      }

      try {
        parseFaceImageDataUrl(photoDataUrl);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid photo.' });
        return;
      }

      try {
        const check = await validateSingleFaceEnrollment(String(photoDataUrl).trim());
        if (!check.valid) {
          res.status(422).json({
            error:
              check.faceCount > 1
                ? 'Multiple faces detected. Please capture a photo with only one staff member in frame.'
                : check.qualityNote,
          });
          return;
        }
      } catch (err) {
        res.status(503).json({
          error: err instanceof Error ? err.message : 'Face quality check failed. Please try again.',
        });
        return;
      }

      const cleanPhoto = String(photoDataUrl).trim();
      db.prepare(
        `INSERT INTO staff_face_profiles (user_id, photo_data_url, enrolled_by, enrolled_at, updated_at)
         VALUES (?, ?, ?, datetime('now'), datetime('now'))
         ON CONFLICT(user_id) DO UPDATE SET
           photo_data_url = excluded.photo_data_url,
           enrolled_by = excluded.enrolled_by,
           updated_at = datetime('now')`
      ).run(resolvedUserId, cleanPhoto, user.id);

      logAudit({
        user,
        action: 'FACE_PROFILE_ENROLLED',
        resourceType: 'staff_face_profiles',
        resourceId: resolvedUserId,
        details: `Enrolled Face ID reference photo for ${staffRow.fullName}.`,
        ipAddress: req.ip,
      });

      const saved = db
        .prepare(
          `SELECT fp.user_id as userId, u.full_name as staffName, r.name as staffRole,
                  fp.photo_data_url as photoDataUrl, fp.enrolled_at as enrolledAt,
                  fp.updated_at as updatedAt
           FROM staff_face_profiles fp
           JOIN users u ON u.id = fp.user_id
           JOIN roles r ON r.id = u.role_id
           WHERE fp.user_id = ?`
        )
        .get(resolvedUserId);

      res.status(201).json(saved);
    }
  );

  app.delete(
    '/api/attendance/face-enroll/:userId',
    requireAuth,
    requireRoles(UserRole.ADMIN, UserRole.DOCTOR, UserRole.RECEPTIONIST, UserRole.NURSE),
    (req: AuthenticatedRequest, res: Response) => {
      const user = req.authUser!;
      const targetUserId = Number(req.params.userId);
      if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
        res.status(400).json({ error: 'Invalid user ID.' });
        return;
      }
      if (user.role !== UserRole.ADMIN && targetUserId !== user.id) {
        res.status(403).json({ error: 'Only administrators or the staff member may remove this face profile.' });
        return;
      }

      const result = db.prepare('DELETE FROM staff_face_profiles WHERE user_id = ?').run(targetUserId);
      if (result.changes === 0) {
        res.status(404).json({ error: 'Face profile not found.' });
        return;
      }

      logAudit({
        user,
        action: 'FACE_PROFILE_REMOVED',
        resourceType: 'staff_face_profiles',
        resourceId: targetUserId,
        details: `Removed Face ID profile for user ID ${targetUserId}.`,
        ipAddress: req.ip,
      });

      res.json({ deleted: true, userId: targetUserId });
    }
  );

  app.post(
    '/api/attendance/face-clock',
    requireAuth,
    requireRoles(UserRole.ADMIN, UserRole.DOCTOR, UserRole.RECEPTIONIST, UserRole.NURSE),
    async (req: AuthenticatedRequest, res: Response) => {
      const user = req.authUser!;
      const canManageAll = user.role === UserRole.ADMIN || user.role === UserRole.RECEPTIONIST;
      const { action, targetUserId, photoDataUrl, shift, notes } = req.body as {
        action?: unknown;
        targetUserId?: unknown;
        photoDataUrl?: unknown;
        shift?: unknown;
        notes?: unknown;
      };

      if (action !== 'in' && action !== 'out') {
        res.status(400).json({ error: 'Clock action must be "in" or "out".' });
        return;
      }

      const resolvedUserId =
        targetUserId !== undefined && targetUserId !== null && targetUserId !== ''
          ? Number(targetUserId)
          : user.id;

      if (!Number.isInteger(resolvedUserId) || resolvedUserId <= 0) {
        res.status(400).json({ error: 'Invalid staff member selected.' });
        return;
      }

      if (!canManageAll && resolvedUserId !== user.id) {
        res.status(403).json({ error: 'You may only record face attendance for your own account.' });
        return;
      }

      try {
        parseFaceImageDataUrl(photoDataUrl);
      } catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Invalid photo.' });
        return;
      }

      const staffRow = db
        .prepare(
          `SELECT u.id, u.full_name as fullName, r.name as role
           FROM users u
           JOIN roles r ON r.id = u.role_id
           WHERE u.id = ? AND u.is_active = 1 AND r.name != 'patient'`
        )
        .get(resolvedUserId) as { id: number; fullName: string; role: string } | undefined;

      if (!staffRow) {
        res.status(404).json({ error: 'Active staff member not found.' });
        return;
      }

      const profile = db
        .prepare('SELECT photo_data_url as photoDataUrl FROM staff_face_profiles WHERE user_id = ?')
        .get(resolvedUserId) as { photoDataUrl: string } | undefined;

      if (!profile) {
        res.status(409).json({
          error: `${staffRow.fullName} does not have an enrolled Face ID yet. Switch to the Enroll Face ID tab first.`,
        });
        return;
      }

      const now = new Date();
      const today = now.toISOString().slice(0, 10);
      const timeStr = now.toTimeString().slice(0, 5);

      const existing = db
        .prepare(
          'SELECT id, check_in_time, check_out_time FROM staff_attendance WHERE user_id = ? AND attendance_date = ?'
        )
        .get(resolvedUserId, today) as
        | { id: number; check_in_time: string | null; check_out_time: string | null }
        | undefined;

      if (action === 'in' && existing?.check_in_time) {
        res.status(409).json({
          error: `${staffRow.fullName} already clocked in today at ${existing.check_in_time}.`,
        });
        return;
      }
      if (action === 'out' && (!existing || !existing.check_in_time)) {
        res.status(409).json({
          error: `${staffRow.fullName} must clock in before clocking out.`,
        });
        return;
      }

      const cleanCapture = String(photoDataUrl).trim();
      let verification;
      try {
        verification = await verifyStaffFaceWithGemini(
          profile.photoDataUrl,
          cleanCapture,
          staffRow.fullName
        );
      } catch (err) {
        res.status(503).json({
          error: err instanceof Error ? err.message : 'Face verification service unavailable.',
        });
        return;
      }

      if (!verification.faceDetected) {
        res.status(422).json({
          error: verification.reason || 'No clear face detected in the camera snapshot.',
          verification,
        });
        return;
      }

      if (!verification.matched) {
        logAudit({
          user,
          action: 'ATTENDANCE_FACE_REJECTED',
          resourceType: 'staff_attendance',
          resourceId: resolvedUserId,
          details: `Face ${action} rejected for ${staffRow.fullName} (${verification.confidence}% confidence): ${verification.reason}`,
          ipAddress: req.ip,
        });
        res.status(403).json({
          error: `Face verification failed (${verification.confidence}% match). ${verification.reason}`,
          verification,
        });
        return;
      }

      const noteText = isNonEmptyString(notes)
        ? notes.trim().slice(0, 260)
        : `Face camera verified (${verification.confidence}%)`;

      if (action === 'in') {
        const defaultShift =
          staffRow.role === UserRole.NURSE ? 'Day (07:00–15:00)' : 'Day (08:30–17:00)';
        const chosenShift = isNonEmptyString(shift) ? shift.trim().slice(0, 60) : defaultShift;

        if (existing) {
          db.prepare(
            `UPDATE staff_attendance
             SET check_in_time = ?, status = 'Present', shift = ?,
                 verification_method = 'face_camera', face_confidence = ?,
                 check_in_photo = ?, notes = ?, recorded_by = ?, updated_at = datetime('now')
             WHERE id = ?`
          ).run(
            timeStr,
            chosenShift,
            verification.confidence,
            cleanCapture,
            noteText,
            user.id,
            existing.id
          );
        } else {
          db.prepare(
            `INSERT INTO staff_attendance (
               user_id, attendance_date, shift, check_in_time, status,
               verification_method, face_confidence, check_in_photo, notes, recorded_by
             ) VALUES (?, ?, ?, ?, 'Present', 'face_camera', ?, ?, ?, ?)`
          ).run(
            resolvedUserId,
            today,
            chosenShift,
            timeStr,
            verification.confidence,
            cleanCapture,
            noteText,
            user.id
          );
        }

        logAudit({
          user,
          action: 'ATTENDANCE_FACE_CLOCK_IN',
          resourceType: 'staff_attendance',
          resourceId: resolvedUserId,
          details: `${staffRow.fullName} clocked in via Face Camera at ${timeStr} (${verification.confidence}% confidence).`,
          ipAddress: req.ip,
        });
      } else {
        db.prepare(
          `UPDATE staff_attendance
           SET check_out_time = ?, verification_method = 'face_camera',
               face_confidence = COALESCE(?, face_confidence),
               check_out_photo = ?, notes = COALESCE(notes, ?),
               updated_at = datetime('now')
           WHERE id = ?`
        ).run(timeStr, verification.confidence, cleanCapture, noteText, existing!.id);

        logAudit({
          user,
          action: 'ATTENDANCE_FACE_CLOCK_OUT',
          resourceType: 'staff_attendance',
          resourceId: existing!.id,
          details: `${staffRow.fullName} clocked out via Face Camera at ${timeStr} (${verification.confidence}% confidence).`,
          ipAddress: req.ip,
        });
      }

      const record = db
        .prepare(
          `SELECT a.id, a.user_id as userId, u.full_name as staffName, u.email as staffEmail,
                  r.name as staffRole, a.attendance_date as attendanceDate, a.shift,
                  a.check_in_time as checkInTime, a.check_out_time as checkOutTime,
                  a.status, a.notes, a.verification_method as verificationMethod,
                  a.face_confidence as faceConfidence, a.check_in_photo as checkInPhoto,
                  a.check_out_photo as checkOutPhoto,
                  a.created_at as createdAt, a.updated_at as updatedAt
           FROM staff_attendance a
           JOIN users u ON u.id = a.user_id
           JOIN roles r ON r.id = u.role_id
           WHERE a.user_id = ? AND a.attendance_date = ?`
        )
        .get(resolvedUserId, today);

      res.json({ record, verification });
    }
  );

  app.post(
    '/api/attendance',
    requireAuth,
    requireRoles(UserRole.ADMIN, UserRole.RECEPTIONIST),
    (req: AuthenticatedRequest, res: Response) => {
      const { userId, attendanceDate, shift, checkInTime, checkOutTime, status, notes } =
        req.body as Record<string, unknown>;

      const targetUserId = Number(userId);
      if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
        res.status(400).json({ error: 'Please select a valid staff member.' });
        return;
      }
      if (!isNonEmptyString(attendanceDate) || !/^\d{4}-\d{2}-\d{2}$/.test(attendanceDate.trim())) {
        res.status(400).json({ error: 'Valid attendance date (YYYY-MM-DD) is required.' });
        return;
      }
      const chosenStatus = isNonEmptyString(status) ? status.trim() : 'Present';
      if (!VALID_ATTENDANCE_STATUSES.includes(chosenStatus)) {
        res.status(400).json({ error: 'Invalid attendance status.' });
        return;
      }

      const targetUser = db
        .prepare(
          `SELECT u.id, u.full_name FROM users u
           JOIN roles r ON r.id = u.role_id
           WHERE u.id = ? AND r.name != 'patient'`
        )
        .get(targetUserId) as { id: number; full_name: string } | undefined;
      if (!targetUser) {
        res.status(404).json({ error: 'Staff member not found.' });
        return;
      }

      const cleanDate = attendanceDate.trim();
      const cleanShift = isNonEmptyString(shift) ? shift.trim().slice(0, 60) : 'Day (08:30–17:00)';
      const cleanIn = isNonEmptyString(checkInTime) ? checkInTime.trim().slice(0, 10) : null;
      const cleanOut = isNonEmptyString(checkOutTime) ? checkOutTime.trim().slice(0, 10) : null;
      const cleanNotes = isNonEmptyString(notes) ? notes.trim().slice(0, 300) : null;

      db.prepare(
        `INSERT INTO staff_attendance (
          user_id, attendance_date, shift, check_in_time, check_out_time, status, notes, recorded_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(user_id, attendance_date) DO UPDATE SET
          shift = excluded.shift,
          check_in_time = excluded.check_in_time,
          check_out_time = excluded.check_out_time,
          status = excluded.status,
          notes = excluded.notes,
          recorded_by = excluded.recorded_by,
          updated_at = datetime('now')`
      ).run(targetUserId, cleanDate, cleanShift, cleanIn, cleanOut, chosenStatus, cleanNotes, req.authUser!.id);

      const saved = db
        .prepare(
          `SELECT a.id, a.user_id as userId, u.full_name as staffName, u.email as staffEmail,
                  r.name as staffRole, a.attendance_date as attendanceDate, a.shift,
                  a.check_in_time as checkInTime, a.check_out_time as checkOutTime,
                  a.status, a.notes, a.created_at as createdAt, a.updated_at as updatedAt
           FROM staff_attendance a
           JOIN users u ON u.id = a.user_id
           JOIN roles r ON r.id = u.role_id
           WHERE a.user_id = ? AND a.attendance_date = ?`
        )
        .get(targetUserId, cleanDate) as { id: number };

      logAudit({
        user: req.authUser,
        action: 'RECORD_ATTENDANCE',
        resourceType: 'staff_attendance',
        resourceId: saved.id,
        details: `Recorded ${chosenStatus} for ${targetUser.full_name} on ${cleanDate}.`,
        ipAddress: req.ip,
      });

      res.status(201).json(saved);
    }
  );

  app.patch(
    '/api/attendance/:id',
    requireAuth,
    requireRoles(UserRole.ADMIN, UserRole.RECEPTIONIST),
    (req: AuthenticatedRequest, res: Response) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid attendance record ID.' });
        return;
      }
      const existing = db.prepare('SELECT id FROM staff_attendance WHERE id = ?').get(id);
      if (!existing) {
        res.status(404).json({ error: 'Attendance record not found.' });
        return;
      }

      const { shift, checkInTime, checkOutTime, status, notes } = req.body as Record<string, unknown>;
      if (status !== undefined && (!isNonEmptyString(status) || !VALID_ATTENDANCE_STATUSES.includes(status.trim()))) {
        res.status(400).json({ error: 'Invalid attendance status.' });
        return;
      }

      db.prepare(
        `UPDATE staff_attendance
         SET shift = COALESCE(?, shift),
             check_in_time = ?,
             check_out_time = ?,
             status = COALESCE(?, status),
             notes = ?,
             updated_at = datetime('now')
         WHERE id = ?`
      ).run(
        isNonEmptyString(shift) ? shift.trim().slice(0, 60) : null,
        isNonEmptyString(checkInTime) ? checkInTime.trim().slice(0, 10) : null,
        isNonEmptyString(checkOutTime) ? checkOutTime.trim().slice(0, 10) : null,
        isNonEmptyString(status) ? status.trim() : null,
        isNonEmptyString(notes) ? notes.trim().slice(0, 300) : null,
        id
      );

      logAudit({
        user: req.authUser,
        action: 'UPDATE_ATTENDANCE',
        resourceType: 'staff_attendance',
        resourceId: id,
        details: `Updated attendance record #${id}.`,
        ipAddress: req.ip,
      });

      res.json({ ok: true });
    }
  );

  // ============================================================================
  // B. LABORATORY ORDERS & RESULTS
  // ============================================================================
  app.get('/api/lab-orders', requireAuth, (req: AuthenticatedRequest, res: Response) => {
    const user = req.authUser!;
    const statusFilter = typeof req.query.status === 'string' ? req.query.status.trim() : '';
    const priorityFilter = typeof req.query.priority === 'string' ? req.query.priority.trim() : '';

    let sql = `
      SELECT l.id, l.order_code as orderCode, l.patient_id as patientId,
             p.first_name || ' ' || p.last_name as patientName, p.patient_code as patientCode,
             l.doctor_id as doctorId, du.full_name as doctorName,
             l.test_name as testName, l.category, l.priority, l.status,
             l.specimen_type as specimenType, l.result_summary as resultSummary,
             l.reference_range as referenceRange, l.is_abnormal as isAbnormal,
             l.is_released_to_patient as isReleasedToPatient,
             l.ordered_at as orderedAt, l.completed_at as completedAt,
             cu.full_name as completedByName, l.notes
      FROM lab_orders l
      JOIN patients p ON p.id = l.patient_id
      LEFT JOIN doctors doc ON doc.id = l.doctor_id
      LEFT JOIN users du ON du.id = doc.user_id
      LEFT JOIN users cu ON cu.id = l.completed_by
      WHERE 1 = 1
    `;
    const params: Array<string | number> = [];

    if (user.role === UserRole.PATIENT) {
      if (!user.patientId) {
        res.json([]);
        return;
      }
      sql += ' AND l.patient_id = ? AND l.is_released_to_patient = 1';
      params.push(user.patientId);
    }

    if (statusFilter && statusFilter !== 'All' && VALID_LAB_STATUSES.includes(statusFilter)) {
      sql += ' AND l.status = ?';
      params.push(statusFilter);
    }
    if (priorityFilter && priorityFilter !== 'All' && VALID_LAB_PRIORITIES.includes(priorityFilter)) {
      sql += ' AND l.priority = ?';
      params.push(priorityFilter);
    }

    sql += ' ORDER BY l.id DESC LIMIT 250';
    const rows = db.prepare(sql).all(...params) as Record<string, unknown>[];
    res.json(rows.map(mapLabOrder));
  });

  app.post(
    '/api/lab-orders',
    requireAuth,
    requireRoles(UserRole.ADMIN, UserRole.DOCTOR, UserRole.NURSE),
    (req: AuthenticatedRequest, res: Response) => {
      const user = req.authUser!;
      const { patientId, doctorId, testName, category, priority, specimenType, referenceRange, notes } =
        req.body as Record<string, unknown>;

      const pid = Number(patientId);
      if (!Number.isInteger(pid) || pid <= 0 || !isNonEmptyString(testName)) {
        res.status(400).json({ error: 'Patient and test name are required.' });
        return;
      }

      const patient = db
        .prepare("SELECT id, first_name || ' ' || last_name as fullName FROM patients WHERE id = ?")
        .get(pid) as { id: number; fullName: string } | undefined;
      if (!patient) {
        res.status(404).json({ error: 'Patient not found.' });
        return;
      }

      const resolvedDoctorId =
        doctorId && Number(doctorId) > 0
          ? Number(doctorId)
          : user.role === UserRole.DOCTOR && user.doctorId
            ? user.doctorId
            : null;

      if (resolvedDoctorId) {
        const docExists = db.prepare('SELECT id FROM doctors WHERE id = ?').get(resolvedDoctorId);
        if (!docExists) {
          res.status(400).json({ error: 'Selected ordering doctor does not exist.' });
          return;
        }
      }

      const chosenPriority = isNonEmptyString(priority) ? priority.trim() : 'Routine';
      if (!VALID_LAB_PRIORITIES.includes(chosenPriority)) {
        res.status(400).json({ error: 'Invalid priority level.' });
        return;
      }

      const orderCode = generateLabOrderCode();
      const orderId = Number(
        db
          .prepare(
            `INSERT INTO lab_orders (
              order_code, patient_id, doctor_id, test_name, category, priority,
              status, specimen_type, reference_range, notes
            ) VALUES (?, ?, ?, ?, ?, ?, 'Ordered', ?, ?, ?)`
          )
          .run(
            orderCode,
            pid,
            resolvedDoctorId,
            testName.trim().slice(0, 160),
            isNonEmptyString(category) ? category.trim().slice(0, 60) : 'Biochemistry',
            chosenPriority,
            isNonEmptyString(specimenType) ? specimenType.trim().slice(0, 100) : null,
            isNonEmptyString(referenceRange) ? referenceRange.trim().slice(0, 160) : null,
            isNonEmptyString(notes) ? notes.trim().slice(0, 500) : null
          ).lastInsertRowid
      );

      logAudit({
        user,
        action: 'CREATE_LAB_ORDER',
        resourceType: 'lab_order',
        resourceId: orderId,
        details: `Ordered ${testName.trim()} (${orderCode}, ${chosenPriority}) for ${patient.fullName}.`,
        ipAddress: req.ip,
      });

      const created = db
        .prepare(
          `SELECT l.id, l.order_code as orderCode, l.patient_id as patientId,
                  p.first_name || ' ' || p.last_name as patientName, p.patient_code as patientCode,
                  l.doctor_id as doctorId, du.full_name as doctorName,
                  l.test_name as testName, l.category, l.priority, l.status,
                  l.specimen_type as specimenType, l.result_summary as resultSummary,
                  l.reference_range as referenceRange, l.is_abnormal as isAbnormal,
                  l.is_released_to_patient as isReleasedToPatient,
                  l.ordered_at as orderedAt, l.completed_at as completedAt,
                  cu.full_name as completedByName, l.notes
           FROM lab_orders l
           JOIN patients p ON p.id = l.patient_id
           LEFT JOIN doctors doc ON doc.id = l.doctor_id
           LEFT JOIN users du ON du.id = doc.user_id
           LEFT JOIN users cu ON cu.id = l.completed_by
           WHERE l.id = ?`
        )
        .get(orderId) as Record<string, unknown>;

      res.status(201).json(mapLabOrder(created));
    }
  );

  app.patch(
    '/api/lab-orders/:id',
    requireAuth,
    requireRoles(UserRole.ADMIN, UserRole.DOCTOR, UserRole.NURSE),
    (req: AuthenticatedRequest, res: Response) => {
      const orderId = Number(req.params.id);
      if (!Number.isInteger(orderId) || orderId <= 0) {
        res.status(400).json({ error: 'Invalid lab order ID.' });
        return;
      }

      const existing = db
        .prepare('SELECT id, order_code, status, completed_at FROM lab_orders WHERE id = ?')
        .get(orderId) as { id: number; order_code: string; status: string; completed_at: string | null } | undefined;
      if (!existing) {
        res.status(404).json({ error: 'Lab order not found.' });
        return;
      }

      const { status, specimenType, resultSummary, referenceRange, isAbnormal, isReleasedToPatient, notes } =
        req.body as Record<string, unknown>;

      const nextStatus = isNonEmptyString(status) ? status.trim() : existing.status;
      if (!VALID_LAB_STATUSES.includes(nextStatus)) {
        res.status(400).json({ error: 'Invalid lab order status.' });
        return;
      }

      const markCompleted = nextStatus === 'Completed' && !existing.completed_at;
      const completedAt = markCompleted ? new Date().toISOString().replace('T', ' ').slice(0, 19) : existing.completed_at;
      const completedBy = nextStatus === 'Completed' ? req.authUser!.id : null;

      db.prepare(
        `UPDATE lab_orders
         SET status = ?,
             specimen_type = COALESCE(?, specimen_type),
             result_summary = ?,
             reference_range = ?,
             is_abnormal = ?,
             is_released_to_patient = ?,
             completed_at = ?,
             completed_by = COALESCE(?, completed_by),
             notes = ?
         WHERE id = ?`
      ).run(
        nextStatus,
        isNonEmptyString(specimenType) ? specimenType.trim().slice(0, 100) : null,
        isNonEmptyString(resultSummary) ? resultSummary.trim().slice(0, 2000) : null,
        isNonEmptyString(referenceRange) ? referenceRange.trim().slice(0, 160) : null,
        isAbnormal ? 1 : 0,
        isReleasedToPatient ? 1 : 0,
        completedAt,
        completedBy,
        isNonEmptyString(notes) ? notes.trim().slice(0, 500) : null,
        orderId
      );

      logAudit({
        user: req.authUser,
        action: 'UPDATE_LAB_ORDER',
        resourceType: 'lab_order',
        resourceId: orderId,
        details: `Updated ${existing.order_code} to ${nextStatus}${isReleasedToPatient ? ' (released to patient)' : ''}.`,
        ipAddress: req.ip,
      });

      const updated = db
        .prepare(
          `SELECT l.id, l.order_code as orderCode, l.patient_id as patientId,
                  p.first_name || ' ' || p.last_name as patientName, p.patient_code as patientCode,
                  l.doctor_id as doctorId, du.full_name as doctorName,
                  l.test_name as testName, l.category, l.priority, l.status,
                  l.specimen_type as specimenType, l.result_summary as resultSummary,
                  l.reference_range as referenceRange, l.is_abnormal as isAbnormal,
                  l.is_released_to_patient as isReleasedToPatient,
                  l.ordered_at as orderedAt, l.completed_at as completedAt,
                  cu.full_name as completedByName, l.notes
           FROM lab_orders l
           JOIN patients p ON p.id = l.patient_id
           LEFT JOIN doctors doc ON doc.id = l.doctor_id
           LEFT JOIN users du ON du.id = doc.user_id
           LEFT JOIN users cu ON cu.id = l.completed_by
           WHERE l.id = ?`
        )
        .get(orderId) as Record<string, unknown>;

      res.json(mapLabOrder(updated));
    }
  );

  // ============================================================================
  // C. BEDS & ROOMS MANAGEMENT
  // ============================================================================
  app.get(
    '/api/beds',
    requireAuth,
    requireRoles(UserRole.ADMIN, UserRole.DOCTOR, UserRole.RECEPTIONIST, UserRole.NURSE),
    (_req: AuthenticatedRequest, res: Response) => {
      const rows = db
        .prepare(
          `SELECT b.id, b.room_number as roomNumber, b.bed_code as bedCode,
                  b.department_id as departmentId, dep.name as departmentName,
                  b.ward_name as wardName, b.room_type as roomType, b.floor,
                  b.daily_rate as dailyRate, b.status,
                  b.patient_id as patientId,
                  CASE WHEN p.id IS NOT NULL THEN p.first_name || ' ' || p.last_name ELSE NULL END as patientName,
                  p.patient_code as patientCode,
                  b.attending_doctor_id as attendingDoctorId,
                  du.full_name as attendingDoctorName,
                  b.admitted_at as admittedAt, b.notes, b.updated_at as updatedAt
           FROM rooms_beds b
           JOIN departments dep ON dep.id = b.department_id
           LEFT JOIN patients p ON p.id = b.patient_id
           LEFT JOIN doctors doc ON doc.id = b.attending_doctor_id
           LEFT JOIN users du ON du.id = doc.user_id
           ORDER BY b.floor ASC, b.room_number ASC, b.bed_code ASC`
        )
        .all();
      res.json(rows);
    }
  );

  app.post(
    '/api/beds',
    requireAuth,
    requireRoles(UserRole.ADMIN),
    (req: AuthenticatedRequest, res: Response) => {
      const { roomNumber, bedCode, departmentId, wardName, roomType, floor, dailyRate, notes } =
        req.body as Record<string, unknown>;

      if (
        !isNonEmptyString(roomNumber) ||
        !isNonEmptyString(bedCode) ||
        !isNonEmptyString(wardName) ||
        !departmentId
      ) {
        res.status(400).json({ error: 'Room number, bed code, ward name, and department are required.' });
        return;
      }

      const normalizedCode = bedCode.trim().toUpperCase().slice(0, 32);
      if (db.prepare('SELECT id FROM rooms_beds WHERE bed_code = ?').get(normalizedCode)) {
        res.status(409).json({ error: 'Bed code already exists.' });
        return;
      }

      const deptId = Number(departmentId);
      if (!db.prepare('SELECT id FROM departments WHERE id = ?').get(deptId)) {
        res.status(400).json({ error: 'Selected department does not exist.' });
        return;
      }

      const rate = Math.max(0, Number(dailyRate) || 0);
      const bedId = Number(
        db
          .prepare(
            `INSERT INTO rooms_beds (
              room_number, bed_code, department_id, ward_name, room_type, floor, daily_rate, status, notes
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 'Available', ?)`
          )
          .run(
            roomNumber.trim().slice(0, 20),
            normalizedCode,
            deptId,
            wardName.trim().slice(0, 80),
            isNonEmptyString(roomType) ? roomType.trim().slice(0, 40) : 'General Ward',
            isNonEmptyString(floor) ? floor.trim().slice(0, 40) : '2nd Floor',
            rate,
            isNonEmptyString(notes) ? notes.trim().slice(0, 300) : null
          ).lastInsertRowid
      );

      logAudit({
        user: req.authUser,
        action: 'CREATE_BED',
        resourceType: 'room_bed',
        resourceId: bedId,
        details: `Added bed ${normalizedCode} in Room ${roomNumber.trim()} (${wardName.trim()}).`,
        ipAddress: req.ip,
      });

      res.status(201).json({ id: bedId, bedCode: normalizedCode });
    }
  );

  app.patch(
    '/api/beds/:id/admit',
    requireAuth,
    requireRoles(UserRole.ADMIN, UserRole.DOCTOR, UserRole.RECEPTIONIST, UserRole.NURSE),
    (req: AuthenticatedRequest, res: Response) => {
      const bedId = Number(req.params.id);
      const { patientId, attendingDoctorId, notes } = req.body as Record<string, unknown>;

      if (!Number.isInteger(bedId) || bedId <= 0) {
        res.status(400).json({ error: 'Invalid bed ID.' });
        return;
      }
      const pid = Number(patientId);
      if (!Number.isInteger(pid) || pid <= 0) {
        res.status(400).json({ error: 'Please select a patient to admit.' });
        return;
      }

      const bed = db
        .prepare('SELECT id, bed_code, status FROM rooms_beds WHERE id = ?')
        .get(bedId) as { id: number; bed_code: string; status: string } | undefined;
      if (!bed) {
        res.status(404).json({ error: 'Bed not found.' });
        return;
      }
      if (bed.status !== 'Available') {
        res.status(409).json({ error: `Bed ${bed.bed_code} is currently ${bed.status} and cannot be assigned.` });
        return;
      }

      const patient = db
        .prepare("SELECT id, first_name || ' ' || last_name as fullName FROM patients WHERE id = ?")
        .get(pid) as { id: number; fullName: string } | undefined;
      if (!patient) {
        res.status(404).json({ error: 'Patient not found.' });
        return;
      }

      const alreadyAdmitted = db
        .prepare("SELECT bed_code FROM rooms_beds WHERE patient_id = ? AND status = 'Occupied'")
        .get(pid) as { bed_code: string } | undefined;
      if (alreadyAdmitted) {
        res.status(409).json({ error: `${patient.fullName} is already admitted to bed ${alreadyAdmitted.bed_code}.` });
        return;
      }

      const docId = attendingDoctorId && Number(attendingDoctorId) > 0 ? Number(attendingDoctorId) : null;
      if (docId && !db.prepare('SELECT id FROM doctors WHERE id = ?').get(docId)) {
        res.status(400).json({ error: 'Selected attending doctor does not exist.' });
        return;
      }

      db.prepare(
        `UPDATE rooms_beds
         SET status = 'Occupied',
             patient_id = ?,
             attending_doctor_id = ?,
             admitted_at = datetime('now'),
             notes = COALESCE(?, notes),
             updated_at = datetime('now')
         WHERE id = ?`
      ).run(pid, docId, isNonEmptyString(notes) ? notes.trim().slice(0, 300) : null, bedId);

      logAudit({
        user: req.authUser,
        action: 'ADMIT_PATIENT_BED',
        resourceType: 'room_bed',
        resourceId: bedId,
        details: `Admitted ${patient.fullName} to bed ${bed.bed_code}.`,
        ipAddress: req.ip,
      });

      res.json({ ok: true });
    }
  );

  app.patch(
    '/api/beds/:id/discharge',
    requireAuth,
    requireRoles(UserRole.ADMIN, UserRole.DOCTOR, UserRole.RECEPTIONIST, UserRole.NURSE),
    (req: AuthenticatedRequest, res: Response) => {
      const bedId = Number(req.params.id);
      const { nextStatus } = req.body as { nextStatus?: string };
      if (!Number.isInteger(bedId) || bedId <= 0) {
        res.status(400).json({ error: 'Invalid bed ID.' });
        return;
      }

      const bed = db
        .prepare('SELECT id, bed_code, status, patient_id FROM rooms_beds WHERE id = ?')
        .get(bedId) as { id: number; bed_code: string; status: string; patient_id: number | null } | undefined;
      if (!bed) {
        res.status(404).json({ error: 'Bed not found.' });
        return;
      }

      const targetStatus = nextStatus === 'Available' ? 'Available' : 'Cleaning';
      db.prepare(
        `UPDATE rooms_beds
         SET status = ?,
             patient_id = NULL,
             attending_doctor_id = NULL,
             admitted_at = NULL,
             updated_at = datetime('now')
         WHERE id = ?`
      ).run(targetStatus, bedId);

      logAudit({
        user: req.authUser,
        action: 'DISCHARGE_PATIENT_BED',
        resourceType: 'room_bed',
        resourceId: bedId,
        details: `Discharged bed ${bed.bed_code}; status set to ${targetStatus}.`,
        ipAddress: req.ip,
      });

      res.json({ ok: true, status: targetStatus });
    }
  );

  app.patch(
    '/api/beds/:id/status',
    requireAuth,
    requireRoles(UserRole.ADMIN, UserRole.RECEPTIONIST, UserRole.NURSE),
    (req: AuthenticatedRequest, res: Response) => {
      const bedId = Number(req.params.id);
      const { status, notes, dailyRate } = req.body as Record<string, unknown>;
      if (!Number.isInteger(bedId) || bedId <= 0) {
        res.status(400).json({ error: 'Invalid bed ID.' });
        return;
      }
      if (!isNonEmptyString(status) || !VALID_BED_STATUSES.includes(status.trim()) || status.trim() === 'Occupied') {
        res.status(400).json({ error: 'Status must be Available, Cleaning, or Maintenance.' });
        return;
      }

      const bed = db
        .prepare('SELECT id, bed_code, status FROM rooms_beds WHERE id = ?')
        .get(bedId) as { id: number; bed_code: string; status: string } | undefined;
      if (!bed) {
        res.status(404).json({ error: 'Bed not found.' });
        return;
      }
      if (bed.status === 'Occupied') {
        res.status(409).json({ error: 'Discharge the patient before changing this bed status.' });
        return;
      }

      const parsedRate =
        dailyRate !== undefined && req.authUser!.role === UserRole.ADMIN
          ? Math.max(0, Number(dailyRate) || 0)
          : null;

      db.prepare(
        `UPDATE rooms_beds
         SET status = ?,
             daily_rate = COALESCE(?, daily_rate),
             notes = COALESCE(?, notes),
             updated_at = datetime('now')
         WHERE id = ?`
      ).run(
        status.trim(),
        parsedRate,
        isNonEmptyString(notes) ? notes.trim().slice(0, 300) : null,
        bedId
      );

      logAudit({
        user: req.authUser,
        action: 'UPDATE_BED_STATUS',
        resourceType: 'room_bed',
        resourceId: bedId,
        details: `Changed bed ${bed.bed_code} status to ${status.trim()}.`,
        ipAddress: req.ip,
      });

      res.json({ ok: true });
    }
  );

  // ============================================================================
  // D. STAFF SALARY & PAYROLL
  // ============================================================================
  app.get(
    '/api/salaries',
    requireAuth,
    requireRoles(UserRole.ADMIN, UserRole.DOCTOR, UserRole.RECEPTIONIST, UserRole.NURSE),
    (req: AuthenticatedRequest, res: Response) => {
      const user = req.authUser!;
      const periodFilter = typeof req.query.payPeriod === 'string' ? req.query.payPeriod.trim() : '';
      const statusFilter = typeof req.query.status === 'string' ? req.query.status.trim() : '';

      let sql = `
        SELECT s.id, s.payroll_code as payrollCode, s.user_id as userId,
               u.full_name as staffName, u.email as staffEmail, r.name as staffRole,
               s.pay_period as payPeriod, s.base_salary as baseSalary,
               s.allowances, s.overtime_pay as overtimePay, s.deductions,
               s.net_salary as netSalary, s.status, s.payment_method as paymentMethod,
               s.paid_at as paidAt, s.notes, s.created_at as createdAt
        FROM staff_salaries s
        JOIN users u ON u.id = s.user_id
        JOIN roles r ON r.id = u.role_id
        WHERE 1 = 1
      `;
      const params: Array<string | number> = [];

      // Non-admin staff can only view their own payslips
      if (user.role !== UserRole.ADMIN) {
        sql += ' AND s.user_id = ?';
        params.push(user.id);
      }

      if (periodFilter && periodFilter !== 'All' && /^\d{4}-\d{2}$/.test(periodFilter)) {
        sql += ' AND s.pay_period = ?';
        params.push(periodFilter);
      }

      if (statusFilter && statusFilter !== 'All' && VALID_SALARY_STATUSES.includes(statusFilter)) {
        sql += ' AND s.status = ?';
        params.push(statusFilter);
      }

      sql += ' ORDER BY s.pay_period DESC, u.full_name ASC LIMIT 250';
      res.json(db.prepare(sql).all(...params));
    }
  );

  app.post(
    '/api/salaries',
    requireAuth,
    requireRoles(UserRole.ADMIN),
    (req: AuthenticatedRequest, res: Response) => {
      const { userId, payPeriod, baseSalary, allowances, overtimePay, deductions, paymentMethod, notes } =
        req.body as Record<string, unknown>;

      const targetUserId = Number(userId);
      if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
        res.status(400).json({ error: 'Please select a valid staff member.' });
        return;
      }
      if (!isNonEmptyString(payPeriod) || !/^\d{4}-\d{2}$/.test(payPeriod.trim())) {
        res.status(400).json({ error: 'Valid pay period (YYYY-MM) is required.' });
        return;
      }

      const base = Number(baseSalary);
      const allow = Number(allowances) || 0;
      const ot = Number(overtimePay) || 0;
      const ded = Number(deductions) || 0;
      if (!Number.isFinite(base) || base < 0 || allow < 0 || ot < 0 || ded < 0) {
        res.status(400).json({ error: 'Salary figures must be valid non-negative numbers.' });
        return;
      }

      const staff = db
        .prepare(
          `SELECT u.id, u.full_name FROM users u
           JOIN roles r ON r.id = u.role_id
           WHERE u.id = ? AND r.name != 'patient'`
        )
        .get(targetUserId) as { id: number; full_name: string } | undefined;
      if (!staff) {
        res.status(404).json({ error: 'Staff member not found.' });
        return;
      }

      const cleanPeriod = payPeriod.trim();
      const dup = db
        .prepare('SELECT id FROM staff_salaries WHERE user_id = ? AND pay_period = ?')
        .get(targetUserId, cleanPeriod);
      if (dup) {
        res.status(409).json({ error: `A payroll entry already exists for ${staff.full_name} in ${cleanPeriod}.` });
        return;
      }

      const netSalary = Math.max(0, Math.round((base + allow + ot - ded) * 100) / 100);
      const payrollCode = generatePayrollCode(cleanPeriod);

      const id = Number(
        db
          .prepare(
            `INSERT INTO staff_salaries (
              payroll_code, user_id, pay_period, base_salary, allowances, overtime_pay,
              deductions, net_salary, status, payment_method, notes, created_by
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Pending', ?, ?, ?)`
          )
          .run(
            payrollCode,
            targetUserId,
            cleanPeriod,
            base,
            allow,
            ot,
            ded,
            netSalary,
            isNonEmptyString(paymentMethod) ? paymentMethod.trim().slice(0, 40) : 'Direct Deposit',
            isNonEmptyString(notes) ? notes.trim().slice(0, 300) : null,
            req.authUser!.id
          ).lastInsertRowid
      );

      logAudit({
        user: req.authUser,
        action: 'CREATE_SALARY',
        resourceType: 'staff_salary',
        resourceId: id,
        details: `Created payroll ${payrollCode} for ${staff.full_name} (${cleanPeriod}, net ${netSalary.toFixed(2)}).`,
        ipAddress: req.ip,
      });

      res.status(201).json({ id, payrollCode, netSalary });
    }
  );

  app.patch(
    '/api/salaries/:id',
    requireAuth,
    requireRoles(UserRole.ADMIN),
    (req: AuthenticatedRequest, res: Response) => {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id <= 0) {
        res.status(400).json({ error: 'Invalid payroll record ID.' });
        return;
      }

      const existing = db
        .prepare(
          `SELECT id, payroll_code, base_salary, allowances, overtime_pay, deductions, status, paid_at
           FROM staff_salaries WHERE id = ?`
        )
        .get(id) as
        | {
            id: number;
            payroll_code: string;
            base_salary: number;
            allowances: number;
            overtime_pay: number;
            deductions: number;
            status: string;
            paid_at: string | null;
          }
        | undefined;

      if (!existing) {
        res.status(404).json({ error: 'Payroll record not found.' });
        return;
      }

      const { baseSalary, allowances, overtimePay, deductions, status, paymentMethod, notes } =
        req.body as Record<string, unknown>;

      const nextBase = baseSalary !== undefined ? Number(baseSalary) : existing.base_salary;
      const nextAllow = allowances !== undefined ? Number(allowances) : existing.allowances;
      const nextOt = overtimePay !== undefined ? Number(overtimePay) : existing.overtime_pay;
      const nextDed = deductions !== undefined ? Number(deductions) : existing.deductions;

      if (
        !Number.isFinite(nextBase) ||
        !Number.isFinite(nextAllow) ||
        !Number.isFinite(nextOt) ||
        !Number.isFinite(nextDed) ||
        nextBase < 0 ||
        nextAllow < 0 ||
        nextOt < 0 ||
        nextDed < 0
      ) {
        res.status(400).json({ error: 'Salary figures must be valid non-negative numbers.' });
        return;
      }

      const nextStatus = isNonEmptyString(status) ? status.trim() : existing.status;
      if (!VALID_SALARY_STATUSES.includes(nextStatus)) {
        res.status(400).json({ error: 'Invalid payroll status.' });
        return;
      }

      const nextNet = Math.max(0, Math.round((nextBase + nextAllow + nextOt - nextDed) * 100) / 100);
      const nextPaidAt =
        nextStatus === 'Paid'
          ? existing.paid_at || new Date().toISOString().replace('T', ' ').slice(0, 19)
          : null;

      db.prepare(
        `UPDATE staff_salaries
         SET base_salary = ?,
             allowances = ?,
             overtime_pay = ?,
             deductions = ?,
             net_salary = ?,
             status = ?,
             payment_method = COALESCE(?, payment_method),
             paid_at = ?,
             notes = COALESCE(?, notes),
             updated_at = datetime('now')
         WHERE id = ?`
      ).run(
        nextBase,
        nextAllow,
        nextOt,
        nextDed,
        nextNet,
        nextStatus,
        isNonEmptyString(paymentMethod) ? paymentMethod.trim().slice(0, 40) : null,
        nextPaidAt,
        notes !== undefined ? (isNonEmptyString(notes) ? notes.trim().slice(0, 300) : null) : null,
        id
      );

      logAudit({
        user: req.authUser,
        action: 'UPDATE_SALARY',
        resourceType: 'staff_salary',
        resourceId: id,
        details: `Updated ${existing.payroll_code} to ${nextStatus} (net ${nextNet.toFixed(2)}).`,
        ipAddress: req.ip,
      });

      res.json({ ok: true, status: nextStatus, netSalary: nextNet });
    }
  );
}
