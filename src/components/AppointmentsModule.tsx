import React, { useEffect, useState } from 'react';
import { Bot, CalendarDays, Check, CheckCheck, List, MessageSquare, Plus, Search, UserCheck, X, XCircle } from 'lucide-react';
import { api } from '../lib/api.ts';
import {
  Appointment,
  AppointmentAutomationStatus,
  AppointmentStatus,
  AuthUser,
  Doctor,
  Patient,
  SystemSettings,
  UserRole,
} from '../shared/types.ts';
import { StatusText } from './StatusText.tsx';
import { AppointmentMessagesModal } from './AppointmentMessagesModal.tsx';
import { AppointmentAutomationModal } from './AppointmentAutomationModal.tsx';

interface AppointmentsModuleProps {
  user: AuthUser;
  settings: SystemSettings;
  onSettingsRefresh?: () => void;
}

const STATUS_FILTERS = ['All', 'Pending', 'Confirmed', 'Checked-In', 'Completed', 'Cancelled'];

export function AppointmentsModule({ user, settings, onSettingsRefresh }: AppointmentsModuleProps) {
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [patients, setPatients] = useState<Patient[]>([]);
  const [viewMode, setViewMode] = useState<'list' | 'calendar'>('list');
  const [statusFilter, setStatusFilter] = useState<string>('All');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [showBookModal, setShowBookModal] = useState(false);
  const [showAutomationModal, setShowAutomationModal] = useState(false);
  const [automationStatus, setAutomationStatus] = useState<AppointmentAutomationStatus | null>(null);
  const [activeMessageAppt, setActiveMessageAppt] = useState<Appointment | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [bookForm, setBookForm] = useState({
    patientId: '',
    doctorId: '',
    appointmentDate: new Date().toISOString().slice(0, 10),
    appointmentTime: '10:00',
    durationMinutes: '30',
    reason: '',
    notes: '',
  });

  const canBook =
    user.role === UserRole.ADMIN ||
    user.role === UserRole.RECEPTIONIST ||
    user.role === UserRole.PATIENT;

  const isStaff = user.role !== UserRole.PATIENT;

  async function loadAll() {
    setLoading(true);
    try {
      const [appts, docs, pats, autoStatus] = await Promise.all([
        api.get<Appointment[]>('/api/appointments'),
        api.get<Doctor[]>('/api/doctors'),
        api.get<Patient[]>('/api/patients'),
        isStaff
          ? api.get<AppointmentAutomationStatus>('/api/appointments/automation/status').catch(() => null)
          : Promise.resolve(null),
      ]);
      setAppointments(appts);
      setDoctors(docs);
      setPatients(pats);
      setAutomationStatus(autoStatus);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load appointments.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  function openBookingModal() {
    setFormError(null);
    setBookForm({
      patientId: user.role === UserRole.PATIENT ? String(user.patientId || '') : String(patients[0]?.id || ''),
      doctorId: String(doctors[0]?.id || ''),
      appointmentDate: new Date().toISOString().slice(0, 10),
      appointmentTime: '10:00',
      durationMinutes: '30',
      reason: '',
      notes: '',
    });
    setShowBookModal(true);
  }

  async function handleBookSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    setSaving(true);
    try {
      await api.post('/api/appointments', {
        patientId: user.role === UserRole.PATIENT ? user.patientId : Number(bookForm.patientId),
        doctorId: Number(bookForm.doctorId),
        appointmentDate: bookForm.appointmentDate,
        appointmentTime: bookForm.appointmentTime,
        durationMinutes: Number(bookForm.durationMinutes),
        reason: bookForm.reason,
        notes: bookForm.notes,
      });
      setShowBookModal(false);
      await loadAll();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to book appointment.');
    } finally {
      setSaving(false);
    }
  }

  async function updateStatus(appointmentId: number, status: AppointmentStatus) {
    try {
      await api.patch(`/api/appointments/${appointmentId}/status`, { status });
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update status.');
    }
  }

  async function acknowledgeAppointment(appointmentId: number) {
    try {
      await api.patch(`/api/appointments/${appointmentId}/acknowledge`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to acknowledge appointment.');
    }
  }

  const overdueTotal =
    (automationStatus?.summary.overdueMessagesCount ?? 0) +
    (automationStatus?.summary.overdueRequestsCount ?? 0);
  const effectiveAutoReplyEnabled =
    automationStatus?.config.aiAutoReplyEnabled ?? settings.aiAutoReplyEnabled;
  const effectiveDelayMinutes =
    automationStatus?.config.aiAutoReplyDelayMinutes ?? settings.aiAutoReplyDelayMinutes;

  const filtered = appointments.filter((a) => {
    const matchesStatus = statusFilter === 'All' || a.status === statusFilter;
    const q = search.trim().toLowerCase();
    const matchesSearch =
      !q ||
      a.patientName.toLowerCase().includes(q) ||
      a.doctorName.toLowerCase().includes(q) ||
      a.appointmentCode.toLowerCase().includes(q) ||
      a.departmentName.toLowerCase().includes(q);
    return matchesStatus && matchesSearch;
  });

  // Group by date for calendar view
  const groupedByDate = filtered.reduce<Record<string, Appointment[]>>((acc, appt) => {
    if (!acc[appt.appointmentDate]) acc[appt.appointmentDate] = [];
    acc[appt.appointmentDate].push(appt);
    return acc;
  }, {});
  const sortedDates = Object.keys(groupedByDate).sort();

  return (
    <div className="space-y-6">
      {/* Controls Bar */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 flex-1">
          <div className="relative flex-1 max-w-xs">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search patient, doctor, code..."
              className="w-full pl-10 pr-4 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
            />
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
            {STATUS_FILTERS.map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  statusFilter === st
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {st}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                viewMode === 'list' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              <List className="w-3.5 h-3.5" />
              <span>List</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('calendar')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                viewMode === 'calendar' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              <CalendarDays className="w-3.5 h-3.5" />
              <span>Calendar</span>
            </button>
          </div>

          {isStaff && (
            <button
              type="button"
              onClick={() => setShowAutomationModal(true)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                overdueTotal > 0
                  ? 'bg-amber-50 border-amber-300 text-amber-900 hover:bg-amber-100'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Bot className={`w-4 h-4 ${overdueTotal > 0 ? 'text-amber-700' : 'text-teal-700'}`} />
              <span className="tabular-nums">
                {overdueTotal > 0
                  ? `AI Auto-Reply · ${overdueTotal} overdue`
                  : effectiveAutoReplyEnabled
                    ? `AI Auto-Reply · ${effectiveDelayMinutes}m`
                    : 'AI Auto-Reply · Off'}
              </span>
            </button>
          )}

          {canBook && (
            <button
              type="button"
              onClick={openBookingModal}
              className="inline-flex items-center gap-2 px-4 py-2 bg-sky-700 hover:bg-sky-800 text-white text-sm font-medium rounded-lg whitespace-nowrap shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>{user.role === UserRole.PATIENT ? 'Request Appointment' : 'Schedule Appointment'}</span>
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-xl text-sm text-rose-700">
          {error}
        </div>
      )}

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 space-y-3">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="h-12 bg-slate-100 rounded animate-pulse" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
          <p className="text-sm font-medium text-slate-900">No appointments match your filter</p>
          <p className="text-xs text-slate-500 mt-1">Try switching status tabs or scheduling a new appointment.</p>
        </div>
      ) : viewMode === 'list' ? (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-500">
                  <th className="py-3 px-4">Code &amp; Schedule</th>
                  <th className="py-3 px-4">Patient</th>
                  <th className="py-3 px-4">Doctor &amp; Department</th>
                  <th className="py-3 px-4">Reason</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Workflow Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filtered.map((appt) => {
                  const rowIsStaff = user.role !== UserRole.PATIENT;
                  const canAcknowledge =
                    appt.status === AppointmentStatus.PENDING &&
                    !appt.doctorAcknowledgedAt &&
                    (user.role === UserRole.ADMIN ||
                      (user.role === UserRole.DOCTOR && user.doctorId === appt.doctorId));
                  const canConfirm =
                    (user.role === UserRole.ADMIN || user.role === UserRole.RECEPTIONIST || user.role === UserRole.DOCTOR) &&
                    appt.status === AppointmentStatus.PENDING;
                  const canCheckIn =
                    (user.role === UserRole.ADMIN || user.role === UserRole.RECEPTIONIST || user.role === UserRole.NURSE) &&
                    (appt.status === AppointmentStatus.PENDING || appt.status === AppointmentStatus.CONFIRMED);
                  const canComplete =
                    (user.role === UserRole.ADMIN || user.role === UserRole.DOCTOR) &&
                    (appt.status === AppointmentStatus.CONFIRMED || appt.status === AppointmentStatus.CHECKED_IN);
                  const canCancel =
                    (rowIsStaff || user.role === UserRole.PATIENT) &&
                    appt.status !== AppointmentStatus.COMPLETED &&
                    appt.status !== AppointmentStatus.CANCELLED;

                  return (
                    <tr key={appt.id} className="hover:bg-slate-50/70">
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <p className="font-mono text-xs font-medium text-sky-700">{appt.appointmentCode}</p>
                        <p className="text-xs font-mono text-slate-700 tabular-nums mt-0.5">
                          {appt.appointmentDate} · {appt.appointmentTime}
                        </p>
                      </td>
                      <td className="py-3.5 px-4">
                        <p className="font-medium text-slate-900">{appt.patientName}</p>
                        <p className="text-xs font-mono text-slate-500">{appt.patientCode}</p>
                      </td>
                      <td className="py-3.5 px-4">
                        <p className="text-slate-900">{appt.doctorName}</p>
                        <p className="text-xs text-slate-500">{appt.departmentName}</p>
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-700 max-w-[220px]">
                        <p className="line-clamp-2">{appt.reason}</p>
                      </td>
                      <td className="py-3.5 px-4">
                        <StatusText status={appt.status} />
                        {appt.status === AppointmentStatus.PENDING && (
                          <p className="text-[11px] text-slate-500 mt-0.5 whitespace-nowrap">
                            {appt.doctorAcknowledgedAt
                              ? 'Doctor acknowledged'
                              : appt.aiRequestAckSentAt
                                ? 'AI update sent'
                                : 'Awaiting doctor review'}
                          </p>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setActiveMessageAppt(appt)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                              (appt.unseenByDoctorCount ?? 0) > 0
                                ? 'text-amber-800 bg-amber-50 hover:bg-amber-100'
                                : 'text-slate-700 bg-slate-100 hover:bg-slate-200'
                            }`}
                          >
                            <MessageSquare className="w-3.5 h-3.5" />
                            <span>
                              {(appt.unseenByDoctorCount ?? 0) > 0
                                ? `Messages (${appt.unseenByDoctorCount} unseen)`
                                : (appt.messageCount ?? 0) > 0
                                  ? `Messages (${appt.messageCount})`
                                  : 'Message'}
                            </span>
                          </button>
                          {canAcknowledge && (
                            <button
                              type="button"
                              onClick={() => acknowledgeAppointment(appt.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-teal-800 bg-teal-50 hover:bg-teal-100 rounded-md"
                            >
                              <CheckCheck className="w-3.5 h-3.5" />
                              <span>Acknowledge</span>
                            </button>
                          )}
                          {canConfirm && (
                            <button
                              type="button"
                              onClick={() => updateStatus(appt.id, AppointmentStatus.CONFIRMED)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-sky-700 bg-sky-50 hover:bg-sky-100 rounded-md"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>Confirm</span>
                            </button>
                          )}
                          {canCheckIn && (
                            <button
                              type="button"
                              onClick={() => updateStatus(appt.id, AppointmentStatus.CHECKED_IN)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-teal-700 bg-teal-50 hover:bg-teal-100 rounded-md"
                            >
                              <UserCheck className="w-3.5 h-3.5" />
                              <span>Check In</span>
                            </button>
                          )}
                          {canComplete && (
                            <button
                              type="button"
                              onClick={() => updateStatus(appt.id, AppointmentStatus.COMPLETED)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-teal-700 border border-teal-200 hover:bg-teal-50 rounded-md"
                            >
                              <Check className="w-3.5 h-3.5" />
                              <span>Complete</span>
                            </button>
                          )}
                          {canCancel && (
                            <button
                              type="button"
                              onClick={() => updateStatus(appt.id, AppointmentStatus.CANCELLED)}
                              className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-rose-700 hover:bg-rose-50 rounded-md"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              <span>Cancel</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {sortedDates.map((dateStr) => {
            const dayAppointments = groupedByDate[dateStr];
            const dateLabel = new Date(`${dateStr}T12:00:00`).toLocaleDateString('en-US', {
              weekday: 'long',
              month: 'short',
              day: 'numeric',
              year: 'numeric',
            });
            return (
              <div key={dateStr} className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col">
                <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                  <span className="text-sm font-semibold text-slate-900">{dateLabel}</span>
                  <span className="text-xs font-mono text-slate-500 tabular-nums">
                    {dayAppointments.length} visit{dayAppointments.length === 1 ? '' : 's'}
                  </span>
                </div>
                <div className="divide-y divide-slate-100">
                  {dayAppointments.map((appt) => (
                    <div key={appt.id} className="p-4 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-semibold text-sky-700 tabular-nums">
                          {appt.appointmentTime} · {appt.appointmentCode}
                        </span>
                        <StatusText status={appt.status} />
                      </div>
                      <p className="text-sm font-medium text-slate-900">{appt.patientName}</p>
                      <p className="text-xs text-slate-600">{appt.doctorName} · {appt.departmentName}</p>
                      <p className="text-xs text-slate-500 line-clamp-2">{appt.reason}</p>
                      <div className="pt-1.5">
                        <button
                          type="button"
                          onClick={() => setActiveMessageAppt(appt)}
                          className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-700 hover:text-sky-800"
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                          <span>
                            {(appt.unseenByDoctorCount ?? 0) > 0
                              ? `${appt.unseenByDoctorCount} unseen · Open AI / Doctor Chat`
                              : (appt.messageCount ?? 0) > 0
                                ? `Messages (${appt.messageCount})`
                                : 'Message Doctor / AI'}
                          </span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Book / Request Appointment Modal */}
      {showBookModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-lg w-full p-6">
            <div className="flex items-center justify-between border-b border-slate-200 pb-4">
              <h3 className="text-lg font-semibold text-slate-900">
                {user.role === UserRole.PATIENT ? 'Request New Appointment' : 'Schedule Patient Appointment'}
              </h3>
              <button
                type="button"
                onClick={() => setShowBookModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {formError && (
              <div className="mt-4 p-3 rounded-lg bg-rose-50 border border-rose-200 text-sm text-rose-700">
                {formError}
              </div>
            )}

            <form onSubmit={handleBookSubmit} className="mt-5 space-y-4">
              {user.role !== UserRole.PATIENT && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Patient *</label>
                  <select
                    required
                    value={bookForm.patientId}
                    onChange={(e) => setBookForm({ ...bookForm, patientId: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">Select patient...</option>
                    {patients.map((p) => (
                      <option key={p.id} value={String(p.id)}>
                        {p.firstName} {p.lastName} ({p.patientCode})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Attending Physician *</label>
                <select
                  required
                  value={bookForm.doctorId}
                  onChange={(e) => setBookForm({ ...bookForm, doctorId: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">Select doctor...</option>
                  {doctors.map((d) => (
                    <option key={d.id} value={String(d.id)}>
                      {d.fullName} — {d.departmentName} ({d.specialty})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Date *</label>
                  <input
                    type="date"
                    required
                    value={bookForm.appointmentDate}
                    onChange={(e) => setBookForm({ ...bookForm, appointmentDate: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Time *</label>
                  <input
                    type="time"
                    required
                    value={bookForm.appointmentTime}
                    onChange={(e) => setBookForm({ ...bookForm, appointmentTime: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Duration</label>
                  <select
                    value={bookForm.durationMinutes}
                    onChange={(e) => setBookForm({ ...bookForm, durationMinutes: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="15">15 min</option>
                    <option value="30">30 min</option>
                    <option value="45">45 min</option>
                    <option value="60">60 min</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Reason for Visit *</label>
                <input
                  type="text"
                  required
                  value={bookForm.reason}
                  onChange={(e) => setBookForm({ ...bookForm, reason: e.target.value })}
                  placeholder="e.g., Annual physical checkup, persistent migraine"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Scheduling Notes</label>
                <textarea
                  rows={2}
                  value={bookForm.notes}
                  onChange={(e) => setBookForm({ ...bookForm, notes: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div className="pt-4 border-t border-slate-200 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setShowBookModal(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-lg"
                >
                  {saving ? 'Booking...' : user.role === UserRole.PATIENT ? 'Submit Request' : 'Confirm Booking'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Appointment Messages & AI Auto-Reply Modal */}
      {activeMessageAppt && (
        <AppointmentMessagesModal
          appointment={activeMessageAppt}
          user={user}
          autoReplyEnabled={effectiveAutoReplyEnabled}
          autoReplyDelayMinutes={effectiveDelayMinutes}
          onClose={() => setActiveMessageAppt(null)}
          onThreadUpdated={() => {
            void loadAll();
          }}
        />
      )}

      {/* AI Auto-Reply Automation Settings & Queue Modal */}
      {showAutomationModal && isStaff && (
        <AppointmentAutomationModal
          user={user}
          onClose={() => setShowAutomationModal(false)}
          onAutomationChanged={() => {
            void loadAll();
            onSettingsRefresh?.();
          }}
          onOpenAppointmentMessages={(appointmentId) => {
            const target = appointments.find((a) => a.id === appointmentId);
            setShowAutomationModal(false);
            if (target) {
              setActiveMessageAppt(target);
            }
          }}
        />
      )}
    </div>
  );
}
