import { db } from './db.ts';
import { logAudit } from './auth.ts';
import { generateAppointmentAiReply } from './gemini.ts';
import type { AppointmentAutomationStatus, AuthUser, SystemSettings } from '../src/shared/types.ts';

let isSweepRunning = false;
let sweepStartedAt = 0;
let schedulerTimer: ReturnType<typeof setInterval> | null = null;
const STALE_SWEEP_LOCK_MS = 120_000;
const INTER_REQUEST_DELAY_MS = 800;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function parseSqliteUtc(ts: string | null | undefined): number {
  if (!ts) return 0;
  const trimmed = ts.trim();
  const iso = trimmed.includes('T')
    ? trimmed.endsWith('Z') || /[+-]\d{2}:\d{2}$/.test(trimmed)
      ? trimmed
      : `${trimmed}Z`
    : `${trimmed.replace(' ', 'T')}Z`;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? 0 : ms;
}

export function formatDoctorAvailabilityText(jsonStr: string): string {
  try {
    const parsed = JSON.parse(jsonStr) as { days?: string[]; startTime?: string; endTime?: string };
    return `${(parsed.days || ['Mon', 'Tue', 'Wed', 'Thu', 'Fri']).join(', ')} ${parsed.startTime || '09:00'}-${parsed.endTime || '17:00'}`;
  } catch {
    return 'Mon-Fri 09:00-17:00';
  }
}

export function getHospitalSettings(): SystemSettings {
  const rows = db.prepare('SELECT key, value FROM system_settings').all() as Array<{
    key: string;
    value: string;
  }>;
  const map: Record<string, string> = {};
  for (const row of rows) {
    map[row.key] = row.value;
  }
  const delayRaw = Number(map.aiAutoReplyDelayMinutes ?? 15);
  const clampedDelay = Number.isFinite(delayRaw) ? Math.min(1440, Math.max(1, Math.round(delayRaw))) : 15;

  return {
    hospitalName: map.hospitalName || 'NEAR EAST HOSPİTOL',
    hospitalAddress: map.hospitalAddress || '420 Meridian Avenue, Suite 200, Boston, MA 02116',
    hospitalPhone: map.hospitalPhone || '(617) 555-0190',
    hospitalEmail: map.hospitalEmail || 'care@meridian.demo',
    appointmentSlotMinutes: Number(map.appointmentSlotMinutes || 30),
    currencySymbol: map.currencySymbol || '$',
    taxRatePercent: Number(map.taxRatePercent || 0),
    dataRetentionDays: Number(map.dataRetentionDays || 2555),
    aiAutoReplyEnabled: map.aiAutoReplyEnabled !== 'false',
    aiAutoReplyDelayMinutes: clampedDelay,
    aiAutoReplyForPendingRequests: map.aiAutoReplyForPendingRequests !== 'false',
    aiAutoReplyCustomNote: map.aiAutoReplyCustomNote ?? '',
  };
}

interface AppointmentContextRow {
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
  createdAt: string;
}

function getOverdueUnseenMessageCandidates(delayMinutes: number) {
  const cutoffMs = Date.now() - delayMinutes * 60 * 1000;
  const rows = db
    .prepare(
      `SELECT a.id, m.id as messageId, m.appointment_id as appointmentId, m.created_at as messageCreatedAt,
              a.appointment_code as appointmentCode, a.patient_id as patientId,
              p.first_name || ' ' || p.last_name as patientName, p.patient_code as patientCode,
              a.doctor_id as doctorId, du.full_name as doctorName, doc.specialty as doctorSpecialty,
              doc.availability_json as doctorAvailabilityJson, dep.name as departmentName,
              a.appointment_date as appointmentDate, a.appointment_time as appointmentTime,
              a.duration_minutes as durationMinutes, a.reason, a.status, a.notes,
              a.created_at as createdAt
       FROM appointment_messages m
       JOIN appointments a ON a.id = m.appointment_id
       JOIN patients p ON p.id = a.patient_id
       JOIN doctors doc ON doc.id = a.doctor_id
       JOIN users du ON du.id = doc.user_id
       JOIN departments dep ON dep.id = a.department_id
       WHERE m.seen_by_doctor = 0
         AND m.is_ai_reply = 0
         AND m.sender_role != 'doctor'
         AND m.ai_auto_replied_at IS NULL
         AND a.status != 'Cancelled'
         AND NOT EXISTS (
           SELECT 1
           FROM appointment_messages ai
           WHERE ai.appointment_id = m.appointment_id
             AND ai.is_ai_reply = 1
             AND ai.id > m.id
         )
         AND m.id = (
           SELECT MAX(m2.id)
           FROM appointment_messages m2
           WHERE m2.appointment_id = m.appointment_id
             AND m2.is_ai_reply = 0
             AND m2.sender_role != 'doctor'
         )
       ORDER BY m.created_at ASC`
    )
    .all() as unknown as Array<
    AppointmentContextRow & {
      messageId: number;
      appointmentId: number;
      messageCreatedAt: string;
    }
  >;

  return rows.filter((r) => parseSqliteUtc(r.messageCreatedAt) <= cutoffMs);
}

function getOverduePendingRequestCandidates(delayMinutes: number) {
  const cutoffMs = Date.now() - delayMinutes * 60 * 1000;
  const rows = db
    .prepare(
      `SELECT a.id, a.appointment_code as appointmentCode, a.patient_id as patientId,
              p.first_name || ' ' || p.last_name as patientName, p.patient_code as patientCode,
              a.doctor_id as doctorId, du.full_name as doctorName, doc.specialty as doctorSpecialty,
              doc.availability_json as doctorAvailabilityJson, dep.name as departmentName,
              a.appointment_date as appointmentDate, a.appointment_time as appointmentTime,
              a.duration_minutes as durationMinutes, a.reason, a.status, a.notes,
              a.created_at as createdAt
       FROM appointments a
       JOIN patients p ON p.id = a.patient_id
       JOIN doctors doc ON doc.id = a.doctor_id
       JOIN users du ON du.id = doc.user_id
       JOIN departments dep ON dep.id = a.department_id
       WHERE a.status = 'Pending'
         AND a.doctor_acknowledged_at IS NULL
         AND a.ai_request_ack_sent_at IS NULL
       ORDER BY a.created_at ASC`
    )
    .all() as unknown as AppointmentContextRow[];

  return rows.filter((r) => parseSqliteUtc(r.createdAt) <= cutoffMs);
}

export function getAppointmentAutomationStatus(doctorIdFilter?: number | null): AppointmentAutomationStatus {
  const settings = getHospitalSettings();
  const overdueMsgs = getOverdueUnseenMessageCandidates(settings.aiAutoReplyDelayMinutes).filter((r) =>
    doctorIdFilter ? r.doctorId === doctorIdFilter : true
  );
  const overdueReqs = settings.aiAutoReplyForPendingRequests
    ? getOverduePendingRequestCandidates(settings.aiAutoReplyDelayMinutes).filter((r) =>
        doctorIdFilter ? r.doctorId === doctorIdFilter : true
      )
    : [];

  const totalAiRow = doctorIdFilter
    ? (db
        .prepare(
          `SELECT COUNT(*) as count
           FROM appointment_messages m
           JOIN appointments a ON a.id = m.appointment_id
           WHERE m.is_ai_reply = 1 AND a.doctor_id = ?`
        )
        .get(doctorIdFilter) as { count: number })
    : (db
        .prepare('SELECT COUNT(*) as count FROM appointment_messages WHERE is_ai_reply = 1')
        .get() as { count: number });

  const unackPendingRow = doctorIdFilter
    ? (db
        .prepare(
          `SELECT COUNT(*) as count
           FROM appointments
           WHERE status = 'Pending' AND doctor_acknowledged_at IS NULL AND doctor_id = ?`
        )
        .get(doctorIdFilter) as { count: number })
    : (db
        .prepare(
          `SELECT COUNT(*) as count
           FROM appointments
           WHERE status = 'Pending' AND doctor_acknowledged_at IS NULL`
        )
        .get() as { count: number });

  const recentSql = `
    SELECT m.id, m.appointment_id as appointmentId, a.appointment_code as appointmentCode,
           p.first_name || ' ' || p.last_name as patientName, du.full_name as doctorName,
           m.trigger_type as triggerType, m.message, m.created_at as createdAt
    FROM appointment_messages m
    JOIN appointments a ON a.id = m.appointment_id
    JOIN patients p ON p.id = a.patient_id
    JOIN doctors doc ON doc.id = a.doctor_id
    JOIN users du ON du.id = doc.user_id
    WHERE m.is_ai_reply = 1
    ${doctorIdFilter ? 'AND a.doctor_id = ?' : ''}
    ORDER BY m.id DESC
    LIMIT 10
  `;

  const recentAutomatedReplies = (
    doctorIdFilter
      ? db.prepare(recentSql).all(doctorIdFilter)
      : db.prepare(recentSql).all()
  ) as AppointmentAutomationStatus['recentAutomatedReplies'];

  return {
    config: {
      aiAutoReplyEnabled: settings.aiAutoReplyEnabled,
      aiAutoReplyDelayMinutes: settings.aiAutoReplyDelayMinutes,
      aiAutoReplyForPendingRequests: settings.aiAutoReplyForPendingRequests,
      aiAutoReplyCustomNote: settings.aiAutoReplyCustomNote,
    },
    summary: {
      overdueMessagesCount: overdueMsgs.length,
      overdueRequestsCount: overdueReqs.length,
      totalAiRepliesSent: totalAiRow.count,
      unacknowledgedPendingCount: unackPendingRow.count,
    },
    recentAutomatedReplies,
  };
}

export interface SweepResult {
  skipped: boolean;
  reason?: string;
  processedMessages: number;
  processedRequests: number;
  errors: Array<{ appointmentCode: string; error: string }>;
  checkedAt: string;
}

export async function runAiAutoReplySweep(options?: {
  triggeredBy?: AuthUser | null;
  ipAddress?: string;
  doctorIdFilter?: number | null;
  ignoreEnabledFlag?: boolean;
}): Promise<SweepResult> {
  const checkedAt = new Date().toISOString();

  if (isSweepRunning && Date.now() - sweepStartedAt < STALE_SWEEP_LOCK_MS) {
    return {
      skipped: true,
      reason: 'An automated check is already running. Please wait a few seconds.',
      processedMessages: 0,
      processedRequests: 0,
      errors: [],
      checkedAt,
    };
  }

  const settings = getHospitalSettings();
  if (!settings.aiAutoReplyEnabled && !options?.ignoreEnabledFlag) {
    return {
      skipped: true,
      reason: 'Automated AI follow-ups are currently paused.',
      processedMessages: 0,
      processedRequests: 0,
      errors: [],
      checkedAt,
    };
  }

  isSweepRunning = true;
  sweepStartedAt = Date.now();
  let processedMessages = 0;
  let processedRequests = 0;
  let apiCallsMade = 0;
  const errors: Array<{ appointmentCode: string; error: string }> = [];

  try {
    const overdueMsgs = getOverdueUnseenMessageCandidates(settings.aiAutoReplyDelayMinutes)
      .filter((r) => (options?.doctorIdFilter ? r.doctorId === options.doctorIdFilter : true))
      .slice(0, 5);

    const historyStmt = db.prepare(
      `SELECT sender_name as senderName, sender_role as senderRole, message, created_at as createdAt
       FROM appointment_messages
       WHERE appointment_id = ?
       ORDER BY id ASC`
    );

    for (const candidate of overdueMsgs) {
      if (apiCallsMade > 0) {
        await sleep(INTER_REQUEST_DELAY_MS);
      }
      apiCallsMade++;
      try {
        const history = historyStmt.all(candidate.appointmentId) as Array<{
          senderName: string;
          senderRole: string;
          message: string;
          createdAt: string;
        }>;
        const elapsedMinutes = Math.max(
          settings.aiAutoReplyDelayMinutes,
          Math.round((Date.now() - parseSqliteUtc(candidate.messageCreatedAt)) / 60000)
        );

        const aiText = await generateAppointmentAiReply({
          hospitalName: settings.hospitalName,
          hospitalPhone: settings.hospitalPhone,
          hospitalAddress: settings.hospitalAddress,
          appointmentCode: candidate.appointmentCode,
          appointmentDate: candidate.appointmentDate,
          appointmentTime: candidate.appointmentTime,
          durationMinutes: candidate.durationMinutes,
          status: candidate.status,
          reason: candidate.reason,
          notes: candidate.notes,
          patientName: candidate.patientName,
          doctorName: candidate.doctorName,
          doctorSpecialty: candidate.doctorSpecialty,
          departmentName: candidate.departmentName,
          doctorAvailability: formatDoctorAvailabilityText(candidate.doctorAvailabilityJson),
          triggerKind: 'unacknowledged_message',
          elapsedMinutes,
          customClinicNote: settings.aiAutoReplyCustomNote,
          conversation: history.slice(-12),
        });

        const aiMsgId = Number(
          db
            .prepare(
              `INSERT INTO appointment_messages (
                appointment_id, sender_user_id, sender_role, sender_name, message,
                is_ai_reply, trigger_type, seen_by_doctor
              ) VALUES (?, NULL, 'ai_assistant', ?, ?, 1, 'sla_message', 0)`
            )
            .run(candidate.appointmentId, `${settings.hospitalName} AI Assistant`, aiText).lastInsertRowid
        );

        db.prepare(
          `UPDATE appointment_messages
           SET ai_auto_replied_at = datetime('now')
           WHERE appointment_id = ? AND seen_by_doctor = 0 AND is_ai_reply = 0 AND sender_role != 'doctor' AND ai_auto_replied_at IS NULL`
        ).run(candidate.appointmentId);

        if (candidate.status === 'Pending') {
          db.prepare(
            "UPDATE appointments SET ai_request_ack_sent_at = COALESCE(ai_request_ack_sent_at, datetime('now')) WHERE id = ?"
          ).run(candidate.appointmentId);
        }

        logAudit({
          user: options?.triggeredBy ?? null,
          emailFallback: 'automation@system',
          roleFallback: 'system',
          action: 'AI_AUTO_REPLY_MESSAGE',
          resourceType: 'appointment_message',
          resourceId: aiMsgId,
          details: `Sent automated interim reply for unseen message on ${candidate.appointmentCode} after ${elapsedMinutes} min wait.`,
          ipAddress: options?.ipAddress,
        });

        processedMessages++;
      } catch (err) {
        errors.push({
          appointmentCode: candidate.appointmentCode,
          error: err instanceof Error ? err.message : 'Failed to generate AI reply.',
        });
      }
    }

    if (settings.aiAutoReplyForPendingRequests) {
      const overdueReqs = getOverduePendingRequestCandidates(settings.aiAutoReplyDelayMinutes)
        .filter((r) => (options?.doctorIdFilter ? r.doctorId === options.doctorIdFilter : true))
        .slice(0, 5);

      for (const reqAppt of overdueReqs) {
        if (apiCallsMade > 0) {
          await sleep(INTER_REQUEST_DELAY_MS);
        }
        apiCallsMade++;
        try {
          const history = historyStmt.all(reqAppt.id) as Array<{
            senderName: string;
            senderRole: string;
            message: string;
            createdAt: string;
          }>;
          const elapsedMinutes = Math.max(
            settings.aiAutoReplyDelayMinutes,
            Math.round((Date.now() - parseSqliteUtc(reqAppt.createdAt)) / 60000)
          );

          const aiText = await generateAppointmentAiReply({
            hospitalName: settings.hospitalName,
            hospitalPhone: settings.hospitalPhone,
            hospitalAddress: settings.hospitalAddress,
            appointmentCode: reqAppt.appointmentCode,
            appointmentDate: reqAppt.appointmentDate,
            appointmentTime: reqAppt.appointmentTime,
            durationMinutes: reqAppt.durationMinutes,
            status: reqAppt.status,
            reason: reqAppt.reason,
            notes: reqAppt.notes,
            patientName: reqAppt.patientName,
            doctorName: reqAppt.doctorName,
            doctorSpecialty: reqAppt.doctorSpecialty,
            departmentName: reqAppt.departmentName,
            doctorAvailability: formatDoctorAvailabilityText(reqAppt.doctorAvailabilityJson),
            triggerKind: 'unacknowledged_request',
            elapsedMinutes,
            customClinicNote: settings.aiAutoReplyCustomNote,
            conversation: history.slice(-12),
          });

          const aiMsgId = Number(
            db
              .prepare(
                `INSERT INTO appointment_messages (
                  appointment_id, sender_user_id, sender_role, sender_name, message,
                  is_ai_reply, trigger_type, seen_by_doctor
                ) VALUES (?, NULL, 'ai_assistant', ?, ?, 1, 'sla_request', 0)`
              )
              .run(reqAppt.id, `${settings.hospitalName} AI Assistant`, aiText).lastInsertRowid
          );

          db.prepare(
            "UPDATE appointments SET ai_request_ack_sent_at = datetime('now') WHERE id = ?"
          ).run(reqAppt.id);

          // Also mark any currently unseen messages in this thread as addressed by this AI reply
          db.prepare(
            `UPDATE appointment_messages
             SET ai_auto_replied_at = datetime('now')
             WHERE appointment_id = ? AND seen_by_doctor = 0 AND is_ai_reply = 0 AND sender_role != 'doctor' AND ai_auto_replied_at IS NULL`
          ).run(reqAppt.id);

          logAudit({
            user: options?.triggeredBy ?? null,
            emailFallback: 'automation@system',
            roleFallback: 'system',
            action: 'AI_AUTO_REPLY_REQUEST',
            resourceType: 'appointment',
            resourceId: reqAppt.id,
            details: `Sent automated status update for unacknowledged Pending request ${reqAppt.appointmentCode} after ${elapsedMinutes} min (msg #${aiMsgId}).`,
            ipAddress: options?.ipAddress,
          });

          processedRequests++;
        } catch (err) {
          errors.push({
            appointmentCode: reqAppt.appointmentCode,
            error: err instanceof Error ? err.message : 'Failed to send request update.',
          });
        }
      }
    }

    return {
      skipped: false,
      processedMessages,
      processedRequests,
      errors,
      checkedAt,
    };
  } finally {
    isSweepRunning = false;
    sweepStartedAt = 0;
  }
}

export function startAiAutoReplyScheduler(): void {
  if (schedulerTimer) return;

  const tick = () => {
    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return;
    const settings = getHospitalSettings();
    if (!settings.aiAutoReplyEnabled) return;
    runAiAutoReplySweep()
      .then((result) => {
        if (result.errors.length > 0) {
          console.error(
            'Background AI auto-reply sweep completed with errors:',
            result.errors.map((e) => `${e.appointmentCode}: ${e.error}`).join('; ')
          );
        }
      })
      .catch((err) => {
        console.error('Background AI auto-reply sweep error:', err);
      });
  };

  schedulerTimer = setInterval(tick, 60_000);
  if (typeof schedulerTimer.unref === 'function') {
    schedulerTimer.unref();
  }

  const initialTimer = setTimeout(tick, 10_000);
  if (typeof initialTimer.unref === 'function') {
    initialTimer.unref();
  }
}
