import React, { useEffect, useState } from 'react';
import { Calendar, Edit2, HeartPulse, Plus, Search, Stethoscope, X } from 'lucide-react';
import { api } from '../lib/api.ts';
import { Appointment, AuthUser, Department, Doctor, Nurse, UserRole } from '../shared/types.ts';
import { DepartmentModal } from './DepartmentModal.tsx';
import { StatusText } from './StatusText.tsx';

interface DoctorsModuleProps {
  user: AuthUser;
  currencySymbol: string;
}

const NURSE_SHIFTS = [
  'Day (07:00–15:00)',
  'Evening (15:00–23:00)',
  'Night (23:00–07:00)',
  'Rotating',
];

export function DoctorsModule({ user, currencySymbol }: DoctorsModuleProps) {
  const [activeSubTab, setActiveSubTab] = useState<'doctors' | 'nurses'>('doctors');
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [nurses, setNurses] = useState<Nurse[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [search, setSearch] = useState('');
  const [deptFilter, setDeptFilter] = useState<string>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [showDocModal, setShowDocModal] = useState(false);
  const [showNurseModal, setShowNurseModal] = useState(false);
  const [deptModalTarget, setDeptModalTarget] = useState<'doctor' | 'nurse' | null>(null);
  const [editingDoc, setEditingDoc] = useState<Doctor | null>(null);
  const [editingNurse, setEditingNurse] = useState<Nurse | null>(null);
  const [scheduleDoc, setScheduleDoc] = useState<Doctor | null>(null);
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const [docForm, setDocForm] = useState({
    fullName: '',
    email: '',
    phone: '',
    password: '',
    departmentId: '',
    licenseNumber: '',
    specialty: '',
    consultationFee: '180',
    days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'] as string[],
    startTime: '08:30',
    endTime: '17:00',
    status: 'Available',
  });

  const [nurseForm, setNurseForm] = useState({
    fullName: '',
    email: '',
    phone: '',
    password: '',
    departmentId: '',
    licenseNumber: '',
    specialty: 'Outpatient Triage & Vitals',
    shift: NURSE_SHIFTS[0],
    status: 'On Duty',
  });

  const isAdmin = user.role === UserRole.ADMIN;

  async function loadAll() {
    setLoading(true);
    try {
      const [docsData, nursesData, deptsData, apptsData] = await Promise.all([
        api.get<Doctor[]>('/api/doctors'),
        api.get<Nurse[]>('/api/nurses'),
        api.get<Department[]>('/api/departments'),
        api.get<Appointment[]>('/api/appointments'),
      ]);
      setDoctors(docsData);
      setNurses(nursesData);
      setDepartments(deptsData);
      setAppointments(apptsData);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load doctors and nurses directory.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  function openNewDoctor() {
    setEditingDoc(null);
    setModalError(null);
    setDocForm({
      fullName: '',
      email: '',
      phone: '',
      password: '',
      departmentId: departments[0]?.id ? String(departments[0].id) : '',
      licenseNumber: '',
      specialty: '',
      consultationFee: '180',
      days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
      startTime: '08:30',
      endTime: '17:00',
      status: 'Available',
    });
    setShowDocModal(true);
  }

  function openEditDoctor(doc: Doctor) {
    let parsed = { days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], startTime: '09:00', endTime: '17:00' };
    try {
      parsed = { ...parsed, ...JSON.parse(doc.availabilityJson || '{}') };
    } catch {
      // default
    }
    setEditingDoc(doc);
    setModalError(null);
    setDocForm({
      fullName: doc.fullName,
      email: doc.email,
      phone: doc.phone || '',
      password: '',
      departmentId: String(doc.departmentId),
      licenseNumber: doc.licenseNumber,
      specialty: doc.specialty,
      consultationFee: String(doc.consultationFee),
      days: parsed.days || [],
      startTime: parsed.startTime || '09:00',
      endTime: parsed.endTime || '17:00',
      status: doc.status,
    });
    setShowDocModal(true);
  }

  function openNewNurse() {
    setEditingNurse(null);
    setModalError(null);
    setNurseForm({
      fullName: '',
      email: '',
      phone: '',
      password: '',
      departmentId: departments[0]?.id ? String(departments[0].id) : '',
      licenseNumber: '',
      specialty: 'Outpatient Triage & Vitals',
      shift: NURSE_SHIFTS[0],
      status: 'On Duty',
    });
    setShowNurseModal(true);
  }

  function openEditNurse(nurse: Nurse) {
    setEditingNurse(nurse);
    setModalError(null);
    setNurseForm({
      fullName: nurse.fullName,
      email: nurse.email,
      phone: nurse.phone || '',
      password: '',
      departmentId: String(nurse.departmentId),
      licenseNumber: nurse.licenseNumber,
      specialty: nurse.specialty,
      shift: nurse.shift,
      status: nurse.status,
    });
    setShowNurseModal(true);
  }

  async function handleSaveDoctor(e: React.FormEvent) {
    e.preventDefault();
    setModalError(null);
    setSaving(true);
    const availabilityJson = JSON.stringify({
      days: docForm.days,
      startTime: docForm.startTime,
      endTime: docForm.endTime,
    });
    try {
      if (editingDoc) {
        await api.put(`/api/doctors/${editingDoc.id}`, {
          departmentId: Number(docForm.departmentId),
          specialty: docForm.specialty,
          consultationFee: Number(docForm.consultationFee),
          availabilityJson,
          status: docForm.status,
        });
      } else {
        await api.post('/api/doctors', {
          fullName: docForm.fullName,
          email: docForm.email,
          phone: docForm.phone,
          password: docForm.password,
          departmentId: Number(docForm.departmentId),
          licenseNumber: docForm.licenseNumber,
          specialty: docForm.specialty,
          consultationFee: Number(docForm.consultationFee),
          availabilityJson,
        });
      }
      setShowDocModal(false);
      await loadAll();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Failed to save doctor.');
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveNurse(e: React.FormEvent) {
    e.preventDefault();
    setModalError(null);
    setSaving(true);
    try {
      if (editingNurse) {
        await api.put(`/api/nurses/${editingNurse.id}`, {
          departmentId: Number(nurseForm.departmentId),
          specialty: nurseForm.specialty,
          shift: nurseForm.shift,
          status: nurseForm.status,
          phone: nurseForm.phone,
        });
      } else {
        await api.post('/api/nurses', {
          fullName: nurseForm.fullName,
          email: nurseForm.email,
          phone: nurseForm.phone,
          password: nurseForm.password,
          departmentId: Number(nurseForm.departmentId),
          licenseNumber: nurseForm.licenseNumber,
          specialty: nurseForm.specialty,
          shift: nurseForm.shift,
        });
      }
      setShowNurseModal(false);
      await loadAll();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Failed to save nurse.');
    } finally {
      setSaving(false);
    }
  }

  function toggleDay(day: string) {
    setDocForm((prev) => ({
      ...prev,
      days: prev.days.includes(day) ? prev.days.filter((d) => d !== day) : [...prev.days, day],
    }));
  }

  const q = search.trim().toLowerCase();

  const filteredDoctors = doctors.filter((doc) => {
    const matchesSearch =
      !q ||
      doc.fullName.toLowerCase().includes(q) ||
      doc.specialty.toLowerCase().includes(q) ||
      doc.departmentName.toLowerCase().includes(q) ||
      doc.licenseNumber.toLowerCase().includes(q);
    const matchesDept = deptFilter === 'all' || String(doc.departmentId) === deptFilter;
    return matchesSearch && matchesDept;
  });

  const filteredNurses = nurses.filter((nurse) => {
    const matchesSearch =
      !q ||
      nurse.fullName.toLowerCase().includes(q) ||
      nurse.specialty.toLowerCase().includes(q) ||
      nurse.departmentName.toLowerCase().includes(q) ||
      nurse.licenseNumber.toLowerCase().includes(q);
    const matchesDept = deptFilter === 'all' || String(nurse.departmentId) === deptFilter;
    return matchesSearch && matchesDept;
  });

  function formatAvailability(jsonStr: string): string {
    try {
      const parsed = JSON.parse(jsonStr) as { days?: string[]; startTime?: string; endTime?: string };
      return `${(parsed.days || []).join(', ')} · ${parsed.startTime || '09:00'}–${parsed.endTime || '17:00'}`;
    } catch {
      return 'Mon–Fri · 09:00–17:00';
    }
  }

  return (
    <div className="space-y-6">
      {/* Toolbar */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 flex-1">
          <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg self-start shrink-0">
            <button
              type="button"
              onClick={() => setActiveSubTab('doctors')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                activeSubTab === 'doctors'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Stethoscope className="w-3.5 h-3.5 text-sky-700" />
              <span className="tabular-nums">Doctors ({doctors.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveSubTab('nurses')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                activeSubTab === 'nurses'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <HeartPulse className="w-3.5 h-3.5 text-teal-700" />
              <span className="tabular-nums">Nurses ({nurses.length})</span>
            </button>
          </div>

          <div className="relative flex-1 max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={
                activeSubTab === 'doctors'
                  ? 'Search doctors, specialties, license...'
                  : 'Search nurses, clinical focus, license...'
              }
              className="w-full pl-10 pr-4 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
            />
          </div>

          <select
            value={deptFilter}
            onChange={(e) => setDeptFilter(e.target.value)}
            className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
          >
            <option value="all">All Departments</option>
            {departments.map((d) => (
              <option key={d.id} value={String(d.id)}>{d.name}</option>
            ))}
          </select>
        </div>

        {isAdmin && (
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={openNewNurse}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium rounded-lg whitespace-nowrap shrink-0 transition-colors ${
                activeSubTab === 'nurses'
                  ? 'bg-teal-700 hover:bg-teal-800 text-white'
                  : 'bg-white border border-slate-300 hover:bg-slate-50 text-slate-700'
              }`}
            >
              <Plus className="w-4 h-4" />
              <span>Register Nurse</span>
            </button>
            <button
              type="button"
              onClick={openNewDoctor}
              className={`inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-lg whitespace-nowrap shrink-0 transition-colors ${
                activeSubTab === 'doctors'
                  ? 'bg-sky-700 hover:bg-sky-800 text-white'
                  : 'bg-white border border-slate-300 hover:bg-slate-50 text-slate-700'
              }`}
            >
              <Plus className="w-4 h-4" />
              <span>Register Doctor</span>
            </button>
          </div>
        )}
      </div>

      {error && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-xl text-sm text-rose-700">
          {error}
        </div>
      )}

      {/* Active Directory Table */}
      {activeSubTab === 'doctors' ? (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {loading ? (
            <div className="p-8 space-y-3">
              {[1, 2, 3].map((n) => (
                <div key={n} className="h-12 bg-slate-100 rounded animate-pulse" />
              ))}
            </div>
          ) : filteredDoctors.length === 0 ? (
            <div className="p-12 text-center text-sm text-slate-500">
              No doctors match your current filters.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-500">
                    <th className="py-3 px-4">Physician</th>
                    <th className="py-3 px-4">Department &amp; Specialty</th>
                    <th className="py-3 px-4">Availability</th>
                    <th className="py-3 px-4">Consult Fee</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filteredDoctors.map((doc) => {
                    const canEditDoc = isAdmin || (user.role === UserRole.DOCTOR && user.doctorId === doc.id);
                    return (
                      <tr key={doc.id} className="hover:bg-slate-50/70">
                        <td className="py-3.5 px-4">
                          <p className="font-medium text-slate-900">{doc.fullName}</p>
                          <p className="text-xs font-mono text-slate-500">{doc.licenseNumber} · {doc.email}</p>
                        </td>
                        <td className="py-3.5 px-4">
                          <p className="text-slate-900">{doc.departmentName}</p>
                          <p className="text-xs text-slate-500">{doc.specialty}</p>
                        </td>
                        <td className="py-3.5 px-4 text-xs text-slate-700 font-mono">
                          {formatAvailability(doc.availabilityJson)}
                        </td>
                        <td className="py-3.5 px-4 font-mono text-sm text-slate-900 tabular-nums">
                          {currencySymbol}{doc.consultationFee.toFixed(2)}
                        </td>
                        <td className="py-3.5 px-4">
                          <StatusText status={doc.status} />
                        </td>
                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setScheduleDoc(doc)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md"
                            >
                              <Calendar className="w-3.5 h-3.5" />
                              <span>Schedule</span>
                            </button>
                            {canEditDoc && (
                              <button
                                type="button"
                                onClick={() => openEditDoctor(doc)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-sky-700 hover:bg-sky-50 rounded-md"
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                                <span>Edit</span>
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
          )}
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {loading ? (
            <div className="p-8 space-y-3">
              {[1, 2, 3].map((n) => (
                <div key={n} className="h-12 bg-slate-100 rounded animate-pulse" />
              ))}
            </div>
          ) : filteredNurses.length === 0 ? (
            <div className="p-12 text-center text-sm text-slate-500">
              No nurses match your current filters.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-500">
                    <th className="py-3 px-4">Nurse</th>
                    <th className="py-3 px-4">Department &amp; Focus</th>
                    <th className="py-3 px-4">Shift</th>
                    <th className="py-3 px-4">Contact</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filteredNurses.map((nurse) => {
                    const canEditNurse = isAdmin || (user.role === UserRole.NURSE && user.id === nurse.userId);
                    return (
                      <tr key={nurse.id} className="hover:bg-slate-50/70">
                        <td className="py-3.5 px-4">
                          <p className="font-medium text-slate-900">{nurse.fullName}</p>
                          <p className="text-xs font-mono text-slate-500">{nurse.licenseNumber}</p>
                        </td>
                        <td className="py-3.5 px-4">
                          <p className="text-slate-900">{nurse.departmentName}</p>
                          <p className="text-xs text-slate-500">{nurse.specialty}</p>
                        </td>
                        <td className="py-3.5 px-4 text-xs text-slate-700 font-mono">
                          {nurse.shift}
                        </td>
                        <td className="py-3.5 px-4 text-xs text-slate-600">
                          <p className="font-mono">{nurse.email}</p>
                          {nurse.phone && <p className="text-slate-500 mt-0.5 tabular-nums">{nurse.phone}</p>}
                        </td>
                        <td className="py-3.5 px-4">
                          <StatusText status={nurse.status === 'On Duty' ? 'Available' : nurse.status} />
                          {nurse.status === 'On Duty' && (
                            <span className="sr-only">On Duty</span>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          {canEditNurse ? (
                            <button
                              type="button"
                              onClick={() => openEditNurse(nurse)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-teal-700 hover:bg-teal-50 rounded-md"
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                              <span>Edit</span>
                            </button>
                          ) : (
                            <span className="text-xs text-slate-400">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Doctor Schedule Modal */}
      {scheduleDoc && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-2xl w-full max-h-[85vh] overflow-y-auto p-6">
            <div className="flex items-start justify-between border-b border-slate-200 pb-4">
              <div>
                <h3 className="text-lg font-semibold text-slate-900">{scheduleDoc.fullName} — Appointment Schedule</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {scheduleDoc.departmentName} · {scheduleDoc.specialty}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setScheduleDoc(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="mt-4 divide-y divide-slate-100">
              {appointments.filter((a) => a.doctorId === scheduleDoc.id).length === 0 ? (
                <p className="py-8 text-center text-sm text-slate-500">
                  No appointments currently assigned to this physician.
                </p>
              ) : (
                appointments
                  .filter((a) => a.doctorId === scheduleDoc.id)
                  .map((a) => (
                    <div key={a.id} className="py-3 flex items-center justify-between gap-4">
                      <div>
                        <p className="text-xs font-mono text-slate-600 tabular-nums">
                          {a.appointmentDate} · {a.appointmentTime} ({a.durationMinutes} min)
                        </p>
                        <p className="text-sm font-medium text-slate-900 mt-0.5">
                          {a.patientName} <span className="text-xs font-mono text-slate-500">({a.patientCode})</span>
                        </p>
                        <p className="text-xs text-slate-500">{a.reason}</p>
                      </div>
                      <StatusText status={a.status} />
                    </div>
                  ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Add/Edit Doctor Modal */}
      {showDocModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-xl w-full max-h-[90vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between border-b border-slate-200 pb-4">
              <h3 className="text-lg font-semibold text-slate-900">
                {editingDoc ? `Manage Doctor · ${editingDoc.fullName}` : 'Register New Doctor'}
              </h3>
              <button
                type="button"
                onClick={() => setShowDocModal(false)}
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

            <form onSubmit={handleSaveDoctor} className="mt-5 space-y-4">
              {!editingDoc && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Full Name *</label>
                      <input
                        type="text"
                        required
                        placeholder="Dr. Jordan Patel"
                        value={docForm.fullName}
                        onChange={(e) => setDocForm({ ...docForm, fullName: e.target.value })}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Email *</label>
                      <input
                        type="email"
                        required
                        value={docForm.email}
                        onChange={(e) => setDocForm({ ...docForm, email: e.target.value })}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Phone</label>
                      <input
                        type="tel"
                        value={docForm.phone}
                        onChange={(e) => setDocForm({ ...docForm, phone: e.target.value })}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">License Number *</label>
                      <input
                        type="text"
                        required
                        placeholder="MA-MD-72015"
                        value={docForm.licenseNumber}
                        onChange={(e) => setDocForm({ ...docForm, licenseNumber: e.target.value })}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Account Password (min 8 characters) *
                    </label>
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={docForm.password}
                      onChange={(e) => setDocForm({ ...docForm, password: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                </>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-medium text-slate-700">Department *</label>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => setDeptModalTarget('doctor')}
                        className="text-[11px] font-medium text-sky-700 hover:text-sky-800 hover:underline"
                      >
                        + New Department
                      </button>
                    )}
                  </div>
                  <select
                    value={docForm.departmentId}
                    onChange={(e) => setDocForm({ ...docForm, departmentId: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {departments.map((d) => (
                      <option key={d.id} value={String(d.id)}>{d.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Specialty *</label>
                  <input
                    type="text"
                    required
                    value={docForm.specialty}
                    onChange={(e) => setDocForm({ ...docForm, specialty: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Consultation Fee ({currencySymbol})</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={docForm.consultationFee}
                    onChange={(e) => setDocForm({ ...docForm, consultationFee: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Availability Status</label>
                  <select
                    value={docForm.status}
                    onChange={(e) => setDocForm({ ...docForm, status: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="Available">Available</option>
                    <option value="In Consultation">In Consultation</option>
                    <option value="On Leave">On Leave</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1.5">Working Days</label>
                <div className="flex flex-wrap gap-2">
                  {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day) => {
                    const active = docForm.days.includes(day);
                    return (
                      <button
                        key={day}
                        type="button"
                        onClick={() => toggleDay(day)}
                        className={`px-3 py-1.5 text-xs font-medium rounded-md border transition-colors ${
                          active
                            ? 'bg-sky-700 text-white border-sky-700'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        {day}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Shift Start</label>
                  <input
                    type="time"
                    value={docForm.startTime}
                    onChange={(e) => setDocForm({ ...docForm, startTime: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Shift End</label>
                  <input
                    type="time"
                    value={docForm.endTime}
                    onChange={(e) => setDocForm({ ...docForm, endTime: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="pt-4 border-t border-slate-200 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setShowDocModal(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-medium text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-60 rounded-lg"
                >
                  {saving ? 'Saving...' : editingDoc ? 'Update Doctor' : 'Register Doctor'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add/Edit Nurse Modal */}
      {showNurseModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-xl w-full max-h-[90vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between border-b border-slate-200 pb-4">
              <h3 className="text-lg font-semibold text-slate-900">
                {editingNurse ? `Manage Nurse · ${editingNurse.fullName}` : 'Register New Nurse'}
              </h3>
              <button
                type="button"
                onClick={() => setShowNurseModal(false)}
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

            <form onSubmit={handleSaveNurse} className="mt-5 space-y-4">
              {!editingNurse && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Full Name *</label>
                      <input
                        type="text"
                        required
                        placeholder="Hannah Brooks, RN"
                        value={nurseForm.fullName}
                        onChange={(e) => setNurseForm({ ...nurseForm, fullName: e.target.value })}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Email *</label>
                      <input
                        type="email"
                        required
                        value={nurseForm.email}
                        onChange={(e) => setNurseForm({ ...nurseForm, email: e.target.value })}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">License Number *</label>
                      <input
                        type="text"
                        required
                        placeholder="MA-RN-42018"
                        value={nurseForm.licenseNumber}
                        onChange={(e) => setNurseForm({ ...nurseForm, licenseNumber: e.target.value })}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Phone</label>
                      <input
                        type="tel"
                        value={nurseForm.phone}
                        onChange={(e) => setNurseForm({ ...nurseForm, phone: e.target.value })}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Account Password (min 8 characters) *
                    </label>
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={nurseForm.password}
                      onChange={(e) => setNurseForm({ ...nurseForm, password: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                </>
              )}

              {editingNurse && (
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Phone</label>
                  <input
                    type="tel"
                    value={nurseForm.phone}
                    onChange={(e) => setNurseForm({ ...nurseForm, phone: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-medium text-slate-700">Department *</label>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => setDeptModalTarget('nurse')}
                        className="text-[11px] font-medium text-teal-700 hover:text-teal-800 hover:underline"
                      >
                        + New Department
                      </button>
                    )}
                  </div>
                  <select
                    value={nurseForm.departmentId}
                    onChange={(e) => setNurseForm({ ...nurseForm, departmentId: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {departments.map((d) => (
                      <option key={d.id} value={String(d.id)}>{d.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Clinical Focus / Role *</label>
                  <input
                    type="text"
                    required
                    value={nurseForm.specialty}
                    onChange={(e) => setNurseForm({ ...nurseForm, specialty: e.target.value })}
                    placeholder="Outpatient Triage & Vitals"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Shift</label>
                  <select
                    value={nurseForm.shift}
                    onChange={(e) => setNurseForm({ ...nurseForm, shift: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {NURSE_SHIFTS.map((s) => (
                      <option key={s} value={s}>{s}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
                  <select
                    value={nurseForm.status}
                    onChange={(e) => setNurseForm({ ...nurseForm, status: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="On Duty">On Duty</option>
                    <option value="Available">Available</option>
                    <option value="On Leave">On Leave</option>
                  </select>
                </div>
              </div>

              <div className="pt-4 border-t border-slate-200 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setShowNurseModal(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg"
                >
                  {saving ? 'Saving...' : editingNurse ? 'Update Nurse' : 'Register Nurse'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {deptModalTarget && (
        <DepartmentModal
          onClose={() => setDeptModalTarget(null)}
          onSaved={(created) => {
            setDepartments((prev) =>
              [...prev, created].sort((a, b) => a.name.localeCompare(b.name))
            );
            if (deptModalTarget === 'doctor') {
              setDocForm((prev) => ({ ...prev, departmentId: String(created.id) }));
            } else {
              setNurseForm((prev) => ({ ...prev, departmentId: String(created.id) }));
            }
            setDeptModalTarget(null);
          }}
        />
      )}
    </div>
  );
}
