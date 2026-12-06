import React, { useEffect, useState } from 'react';
import { Camera, Clock, Edit2, LogIn, LogOut, Plus, ScanFace, Search, X } from 'lucide-react';
import { api } from '../lib/api.ts';
import {
  AttendanceRecord,
  AuthUser,
  StaffFaceProfile,
  StaffOption,
  UserRole,
} from '../shared/types.ts';
import { FaceAttendanceModal } from './FaceAttendanceModal.tsx';
import { StatusText } from './StatusText.tsx';

interface AttendanceModuleProps {
  user: AuthUser;
}

const STATUS_FILTERS = ['All', 'Present', 'Late', 'On Leave', 'Absent'];
const SHIFTS = [
  'Day (07:00–15:00)',
  'Day (08:30–17:00)',
  'Evening (15:00–23:00)',
  'Night (23:00–07:00)',
  'On Call',
];

export function AttendanceModule({ user }: AttendanceModuleProps) {
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [staffOptions, setStaffOptions] = useState<StaffOption[]>([]);
  const [faceProfiles, setFaceProfiles] = useState<StaffFaceProfile[]>([]);
  const [dateFilter, setDateFilter] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('All');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [clocking, setClocking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [showModal, setShowModal] = useState(false);
  const [faceModalMode, setFaceModalMode] = useState<'clock' | 'enroll' | null>(null);
  const [photoPreviewRecord, setPhotoPreviewRecord] = useState<AttendanceRecord | null>(null);
  const [editingRecord, setEditingRecord] = useState<AttendanceRecord | null>(null);
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const today = new Date().toISOString().slice(0, 10);
  const canManageAll = user.role === UserRole.ADMIN || user.role === UserRole.RECEPTIONIST;

  const [form, setForm] = useState({
    userId: '',
    attendanceDate: today,
    shift: SHIFTS[1],
    checkInTime: '08:30',
    checkOutTime: '',
    status: 'Present',
    notes: '',
  });

  async function loadAll() {
    setLoading(true);
    try {
      const [attData, staffData, profileData] = await Promise.all([
        api.get<AttendanceRecord[]>('/api/attendance'),
        canManageAll
          ? api.get<StaffOption[]>('/api/attendance/staff')
          : Promise.resolve([] as StaffOption[]),
        api.get<StaffFaceProfile[]>('/api/attendance/face-profiles'),
      ]);
      setRecords(attData);
      setStaffOptions(staffData);
      setFaceProfiles(profileData);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load attendance records.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  const myTodayRecord = records.find(
    (r) => r.userId === user.id && r.attendanceDate === today
  );
  const myFaceEnrolled = faceProfiles.some((fp) => fp.userId === user.id);

  async function handleClock(action: 'in' | 'out') {
    setError(null);
    setNotice(null);
    setClocking(true);
    try {
      const saved = await api.post<AttendanceRecord>('/api/attendance/clock', { action });
      setNotice(
        action === 'in'
          ? `Clocked in at ${saved.checkInTime} for ${saved.attendanceDate}.`
          : `Clocked out at ${saved.checkOutTime} for ${saved.attendanceDate}.`
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Clock action failed.');
    } finally {
      setClocking(false);
    }
  }

  function openNewModal() {
    setEditingRecord(null);
    setModalError(null);
    setForm({
      userId: String(staffOptions[0]?.id || ''),
      attendanceDate: dateFilter || today,
      shift: SHIFTS[1],
      checkInTime: '08:30',
      checkOutTime: '',
      status: 'Present',
      notes: '',
    });
    setShowModal(true);
  }

  function openEditModal(rec: AttendanceRecord) {
    setEditingRecord(rec);
    setModalError(null);
    setForm({
      userId: String(rec.userId),
      attendanceDate: rec.attendanceDate,
      shift: rec.shift,
      checkInTime: rec.checkInTime || '',
      checkOutTime: rec.checkOutTime || '',
      status: rec.status,
      notes: rec.notes || '',
    });
    setShowModal(true);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setModalError(null);
    setSaving(true);
    try {
      if (editingRecord) {
        await api.patch(`/api/attendance/${editingRecord.id}`, {
          shift: form.shift,
          checkInTime: form.checkInTime,
          checkOutTime: form.checkOutTime,
          status: form.status,
          notes: form.notes,
        });
      } else {
        await api.post('/api/attendance', {
          userId: Number(form.userId),
          attendanceDate: form.attendanceDate,
          shift: form.shift,
          checkInTime: form.checkInTime,
          checkOutTime: form.checkOutTime,
          status: form.status,
          notes: form.notes,
        });
      }
      setShowModal(false);
      await loadAll();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Unable to save attendance.');
    } finally {
      setSaving(false);
    }
  }

  const summaryDate = dateFilter || today;
  const dateScoped = records.filter((r) => r.attendanceDate === summaryDate);
  const presentCount = dateScoped.filter((r) => r.status === 'Present').length;
  const lateCount = dateScoped.filter((r) => r.status === 'Late').length;
  const leaveCount = dateScoped.filter((r) => r.status === 'On Leave').length;
  const absentCount = dateScoped.filter((r) => r.status === 'Absent').length;

  const q = search.trim().toLowerCase();
  const filtered = records.filter((r) => {
    const matchesDate = !dateFilter || r.attendanceDate === dateFilter;
    const matchesStatus = statusFilter === 'All' || r.status === statusFilter;
    const matchesSearch =
      !q ||
      r.staffName.toLowerCase().includes(q) ||
      r.staffRole.toLowerCase().includes(q) ||
      r.shift.toLowerCase().includes(q);
    return matchesDate && matchesStatus && matchesSearch;
  });

  function formatDuration(checkIn: string | null, checkOut: string | null): string {
    if (!checkIn || !checkOut) return '—';
    const [ih, im] = checkIn.split(':').map(Number);
    const [oh, om] = checkOut.split(':').map(Number);
    if (!Number.isFinite(ih) || !Number.isFinite(im) || !Number.isFinite(oh) || !Number.isFinite(om)) {
      return '—';
    }
    let diff = oh * 60 + om - (ih * 60 + im);
    if (diff < 0) diff += 24 * 60;
    const h = Math.floor(diff / 60);
    const m = diff % 60;
    return `${h}h ${String(m).padStart(2, '0')}m`;
  }

  return (
    <div className="space-y-6">
      {/* Personal Quick Clock Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-lg bg-sky-50 text-sky-700 flex items-center justify-center shrink-0">
            <Clock className="w-5 h-5" />
          </div>
          <div>
            <p className="text-sm font-semibold text-slate-900">
              Today&apos;s Shift Status · <span className="font-mono text-slate-600 tabular-nums">{today}</span>
            </p>
            <p className="text-xs text-slate-600 mt-0.5">
              {myTodayRecord?.checkInTime ? (
                myTodayRecord.checkOutTime ? (
                  <>
                    Checked in <span className="font-mono tabular-nums">{myTodayRecord.checkInTime}</span> · Checked out{' '}
                    <span className="font-mono tabular-nums">{myTodayRecord.checkOutTime}</span> ({formatDuration(myTodayRecord.checkInTime, myTodayRecord.checkOutTime)})
                  </>
                ) : (
                  <>
                    Currently on shift since <span className="font-mono tabular-nums">{myTodayRecord.checkInTime}</span> · {myTodayRecord.shift}
                  </>
                )
              ) : (
                'You have not clocked in yet for today.'
              )}
            </p>
            <div className="mt-1 flex items-center gap-2 text-[11px]">
              <span className={myFaceEnrolled ? 'text-teal-700 font-medium' : 'text-slate-500'}>
                {myFaceEnrolled ? 'Face ID enrolled' : 'Face ID not enrolled'}
              </span>
              <span className="text-slate-300">·</span>
              <button
                type="button"
                onClick={() => setFaceModalMode('enroll')}
                className="font-medium text-sky-700 hover:underline"
              >
                {myFaceEnrolled
                  ? canManageAll
                    ? `Manage Face IDs (${faceProfiles.length})`
                    : 'Update Face ID'
                  : 'Enroll Face ID'}
              </button>
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => setFaceModalMode(myFaceEnrolled || canManageAll ? 'clock' : 'enroll')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-sky-800 bg-sky-50 hover:bg-sky-100 border border-sky-200 rounded-lg whitespace-nowrap"
          >
            <ScanFace className="w-4 h-4" />
            <span>Face Camera</span>
          </button>
          {!myTodayRecord?.checkInTime && (
            <button
              type="button"
              disabled={clocking}
              onClick={() => handleClock('in')}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg whitespace-nowrap"
            >
              <LogIn className="w-4 h-4" />
              <span>{clocking ? 'Recording...' : 'Clock In'}</span>
            </button>
          )}
          {myTodayRecord?.checkInTime && !myTodayRecord.checkOutTime && (
            <button
              type="button"
              disabled={clocking}
              onClick={() => handleClock('out')}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-60 rounded-lg whitespace-nowrap"
            >
              <LogOut className="w-4 h-4" />
              <span>{clocking ? 'Recording...' : 'Clock Out'}</span>
            </button>
          )}
          {myTodayRecord?.checkInTime && myTodayRecord.checkOutTime && (
            <StatusText status="Completed" />
          )}
        </div>
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Present ({summaryDate === today ? 'Today' : summaryDate})</p>
          <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-teal-700">{presentCount}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Late Arrivals</p>
          <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-amber-700">{lateCount}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">On Leave</p>
          <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-slate-900">{leaveCount}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Absent</p>
          <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-rose-700">{absentCount}</p>
        </div>
      </div>

      {/* Filters & Actions */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 flex-1">
          {canManageAll && (
            <div className="relative flex-1 max-w-xs">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search staff name or role..."
                className="w-full pl-10 pr-4 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
              />
            </div>
          )}

          <div className="flex items-center gap-2">
            <input
              type="date"
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value)}
              className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg font-mono"
            />
            {dateFilter && (
              <button
                type="button"
                onClick={() => setDateFilter('')}
                className="text-xs text-slate-600 hover:text-slate-900 whitespace-nowrap"
              >
                All dates
              </button>
            )}
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
            {STATUS_FILTERS.map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  statusFilter === st ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {st}
              </button>
            ))}
          </div>
        </div>

        {canManageAll && (
          <button
            type="button"
            onClick={openNewModal}
            className="inline-flex items-center gap-2 px-4 py-2 bg-sky-700 hover:bg-sky-800 text-white text-sm font-medium rounded-lg whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Record Attendance</span>
          </button>
        )}
      </div>

      {notice && (
        <div className="p-3.5 bg-teal-50 border border-teal-200 rounded-xl text-sm text-teal-800">
          {notice}
        </div>
      )}
      {error && (
        <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-sm text-rose-700">
          {error}
        </div>
      )}

      {/* Attendance Log Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-8 space-y-3">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="h-12 bg-slate-100 rounded animate-pulse" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-12 text-center text-sm text-slate-500">
            No attendance entries match the selected filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-500">
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-4">Staff Member</th>
                  <th className="py-3 px-4">Shift</th>
                  <th className="py-3 px-4">Check In / Out</th>
                  <th className="py-3 px-4">Hours</th>
                  <th className="py-3 px-4">Method</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Notes</th>
                  {canManageAll && <th className="py-3 px-4 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filtered.map((rec) => (
                  <tr key={rec.id} className="hover:bg-slate-50/70">
                    <td className="py-3.5 px-4 font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                      {rec.attendanceDate}
                    </td>
                    <td className="py-3.5 px-4">
                      <p className="font-medium text-slate-900">{rec.staffName}</p>
                      <p className="text-xs text-slate-500 capitalize">{rec.staffRole}</p>
                    </td>
                    <td className="py-3.5 px-4 text-xs text-slate-700 font-mono whitespace-nowrap">
                      {rec.shift}
                    </td>
                    <td className="py-3.5 px-4 text-xs font-mono text-slate-700 tabular-nums whitespace-nowrap">
                      {rec.checkInTime || '—'} · {rec.checkOutTime || '—'}
                    </td>
                    <td className="py-3.5 px-4 text-xs font-mono text-slate-600 tabular-nums whitespace-nowrap">
                      {formatDuration(rec.checkInTime, rec.checkOutTime)}
                    </td>
                    <td className="py-3.5 px-4 text-xs whitespace-nowrap">
                      {rec.verificationMethod === 'face_camera' ? (
                        rec.checkInPhoto || rec.checkOutPhoto ? (
                          <button
                            type="button"
                            onClick={() => setPhotoPreviewRecord(rec)}
                            className="inline-flex items-center gap-1 font-medium text-teal-700 hover:underline"
                          >
                            <Camera className="w-3.5 h-3.5" />
                            <span>
                              Face ID
                              {typeof rec.faceConfidence === 'number'
                                ? ` (${rec.faceConfidence}%)`
                                : ''}
                            </span>
                          </button>
                        ) : (
                          <span className="inline-flex items-center gap-1 font-medium text-teal-700">
                            <Camera className="w-3.5 h-3.5" />
                            <span>Face ID</span>
                          </span>
                        )
                      ) : rec.verificationMethod === 'clock' ? (
                        <span className="text-slate-600">Quick Clock</span>
                      ) : (
                        <span className="text-slate-500">Manual</span>
                      )}
                    </td>
                    <td className="py-3.5 px-4">
                      <StatusText status={rec.status} />
                    </td>
                    <td className="py-3.5 px-4 text-xs text-slate-600 max-w-[200px]">
                      <p className="truncate">{rec.notes || '—'}</p>
                    </td>
                    {canManageAll && (
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => openEditModal(rec)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-sky-700 hover:bg-sky-50 rounded-md"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                          <span>Edit</span>
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Record / Edit Modal */}
      {showModal && canManageAll && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-lg w-full p-6">
            <div className="flex items-center justify-between border-b border-slate-200 pb-4">
              <h3 className="text-lg font-semibold text-slate-900">
                {editingRecord ? `Edit Attendance · ${editingRecord.staffName}` : 'Record Staff Attendance'}
              </h3>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {modalError && (
              <div className="mt-4 p-3 rounded-lg bg-rose-50 border border-rose-200 text-sm text-rose-700">
                {modalError}
              </div>
            )}

            <form onSubmit={handleSave} className="mt-5 space-y-4">
              {!editingRecord && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Staff Member *</label>
                    <select
                      required
                      value={form.userId}
                      onChange={(e) => setForm({ ...form, userId: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="">Select staff...</option>
                      {staffOptions.map((s) => (
                        <option key={s.id} value={String(s.id)}>
                          {s.fullName} ({s.role})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Date *</label>
                    <input
                      type="date"
                      required
                      value={form.attendanceDate}
                      onChange={(e) => setForm({ ...form, attendanceDate: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Shift</label>
                  <select
                    value={form.shift}
                    onChange={(e) => setForm({ ...form, shift: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {SHIFTS.map((sh) => (
                      <option key={sh} value={sh}>{sh}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Status *</label>
                  <select
                    value={form.status}
                    onChange={(e) => setForm({ ...form, status: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="Present">Present</option>
                    <option value="Late">Late</option>
                    <option value="On Leave">On Leave</option>
                    <option value="Absent">Absent</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Check-In Time</label>
                  <input
                    type="time"
                    value={form.checkInTime}
                    onChange={(e) => setForm({ ...form, checkInTime: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Check-Out Time</label>
                  <input
                    type="time"
                    value={form.checkOutTime}
                    onChange={(e) => setForm({ ...form, checkOutTime: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Notes</label>
                <textarea
                  rows={2}
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  placeholder="Optional remark (e.g., approved leave, overtime cover)"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div className="pt-4 border-t border-slate-200 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-medium text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-60 rounded-lg"
                >
                  {saving ? 'Saving...' : 'Save Record'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Face Camera Attendance Modal */}
      {faceModalMode && (
        <FaceAttendanceModal
          user={user}
          canManageAll={canManageAll}
          staffOptions={staffOptions}
          faceProfiles={faceProfiles}
          shifts={SHIFTS}
          defaultAction={myTodayRecord?.checkInTime && !myTodayRecord.checkOutTime ? 'out' : 'in'}
          initialMode={faceModalMode}
          onClose={() => setFaceModalMode(null)}
          onSuccess={async (message) => {
            setNotice(message);
            setError(null);
            await loadAll();
          }}
          onProfilesChanged={async () => {
            await loadAll();
          }}
        />
      )}

      {/* Face Capture Snapshot Viewer */}
      {photoPreviewRecord && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-lg w-full p-6">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Face Verification Capture · {photoPreviewRecord.staffName}
                </h3>
                <p className="text-xs text-slate-500 font-mono">
                  {photoPreviewRecord.attendanceDate}
                  {typeof photoPreviewRecord.faceConfidence === 'number'
                    ? ` · ${photoPreviewRecord.faceConfidence}% match`
                    : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPhotoPreviewRecord(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
                aria-label="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-4">
              {photoPreviewRecord.checkInPhoto && (
                <div>
                  <p className="text-xs font-medium text-slate-700 mb-1.5">
                    Clock-In ({photoPreviewRecord.checkInTime || '—'})
                  </p>
                  <img
                    src={photoPreviewRecord.checkInPhoto}
                    alt="Clock-in capture"
                    className="w-full aspect-[4/3] object-cover rounded-lg border border-slate-200"
                  />
                </div>
              )}
              {photoPreviewRecord.checkOutPhoto && (
                <div>
                  <p className="text-xs font-medium text-slate-700 mb-1.5">
                    Clock-Out ({photoPreviewRecord.checkOutTime || '—'})
                  </p>
                  <img
                    src={photoPreviewRecord.checkOutPhoto}
                    alt="Clock-out capture"
                    className="w-full aspect-[4/3] object-cover rounded-lg border border-slate-200"
                  />
                </div>
              )}
            </div>
            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={() => setPhotoPreviewRecord(null)}
                className="px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
