import React, { useEffect, useState } from 'react';
import { BedDouble, Check, LogOut, Plus, Search, UserPlus, Wrench, X } from 'lucide-react';
import { api } from '../lib/api.ts';
import { AuthUser, Department, Doctor, Patient, RoomBed, UserRole } from '../shared/types.ts';
import { DepartmentModal } from './DepartmentModal.tsx';
import { StatusText } from './StatusText.tsx';

interface BedsRoomsModuleProps {
  user: AuthUser;
  currencySymbol: string;
}

const STATUS_FILTERS = ['All', 'Available', 'Occupied', 'Cleaning', 'Maintenance'];
const ROOM_TYPES = ['General Ward', 'Semi-Private', 'Private Room', 'ICU', 'Emergency', 'Maternity'];

export function BedsRoomsModule({ user, currencySymbol }: BedsRoomsModuleProps) {
  const [beds, setBeds] = useState<RoomBed[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [patients, setPatients] = useState<Patient[]>([]);
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [statusFilter, setStatusFilter] = useState('All');
  const [deptFilter, setDeptFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [showAddModal, setShowAddModal] = useState(false);
  const [showDeptModal, setShowDeptModal] = useState(false);
  const [admitBed, setAdmitBed] = useState<RoomBed | null>(null);
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const isAdmin = user.role === UserRole.ADMIN;
  const canUpdateStatus =
    user.role === UserRole.ADMIN ||
    user.role === UserRole.NURSE ||
    user.role === UserRole.RECEPTIONIST;

  const [addForm, setAddForm] = useState({
    roomNumber: '',
    bedCode: '',
    departmentId: '',
    wardName: '',
    roomType: 'General Ward',
    floor: '2nd Floor',
    dailyRate: '250',
    notes: '',
  });

  const [admitForm, setAdmitForm] = useState({
    patientId: '',
    attendingDoctorId: '',
    notes: '',
  });

  async function loadAll() {
    setLoading(true);
    try {
      const [bedsData, deptsData, patsData, docsData] = await Promise.all([
        api.get<RoomBed[]>('/api/beds'),
        api.get<Department[]>('/api/departments'),
        api.get<Patient[]>('/api/patients'),
        api.get<Doctor[]>('/api/doctors'),
      ]);
      setBeds(bedsData);
      setDepartments(deptsData);
      setPatients(patsData);
      setDoctors(docsData);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load beds and rooms.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  function openAddModal() {
    setModalError(null);
    setAddForm({
      roomNumber: '',
      bedCode: '',
      departmentId: String(departments[0]?.id || ''),
      wardName: departments[0]?.name ? `${departments[0].name} Ward` : '',
      roomType: 'General Ward',
      floor: departments[0]?.floor || '2nd Floor',
      dailyRate: '250',
      notes: '',
    });
    setShowAddModal(true);
  }

  function openAdmitModal(bed: RoomBed) {
    const occupiedPatientIds = new Set(beds.filter((b) => b.status === 'Occupied' && b.patientId).map((b) => b.patientId));
    const eligible = patients.filter((p) => !occupiedPatientIds.has(p.id));
    setModalError(null);
    setAdmitBed(bed);
    setAdmitForm({
      patientId: String(eligible[0]?.id || ''),
      attendingDoctorId: user.doctorId ? String(user.doctorId) : String(doctors[0]?.id || ''),
      notes: '',
    });
  }

  async function handleCreateBed(e: React.FormEvent) {
    e.preventDefault();
    setModalError(null);
    setSaving(true);
    try {
      await api.post('/api/beds', {
        roomNumber: addForm.roomNumber,
        bedCode: addForm.bedCode,
        departmentId: Number(addForm.departmentId),
        wardName: addForm.wardName,
        roomType: addForm.roomType,
        floor: addForm.floor,
        dailyRate: Number(addForm.dailyRate) || 0,
        notes: addForm.notes,
      });
      setShowAddModal(false);
      await loadAll();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Unable to add bed/room.');
    } finally {
      setSaving(false);
    }
  }

  async function handleAdmit(e: React.FormEvent) {
    e.preventDefault();
    if (!admitBed) return;
    setModalError(null);
    setSaving(true);
    try {
      await api.patch(`/api/beds/${admitBed.id}/admit`, {
        patientId: Number(admitForm.patientId),
        attendingDoctorId: admitForm.attendingDoctorId ? Number(admitForm.attendingDoctorId) : null,
        notes: admitForm.notes,
      });
      setAdmitBed(null);
      await loadAll();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Unable to admit patient.');
    } finally {
      setSaving(false);
    }
  }

  async function handleDischarge(bedId: number, nextStatus: 'Cleaning' | 'Available') {
    setError(null);
    try {
      await api.patch(`/api/beds/${bedId}/discharge`, { nextStatus });
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to discharge patient.');
    }
  }

  async function handleSetStatus(bedId: number, status: 'Available' | 'Cleaning' | 'Maintenance') {
    setError(null);
    try {
      await api.patch(`/api/beds/${bedId}/status`, { status });
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update bed status.');
    }
  }

  const occupiedCount = beds.filter((b) => b.status === 'Occupied').length;
  const availableCount = beds.filter((b) => b.status === 'Available').length;
  const turnoverCount = beds.filter((b) => b.status === 'Cleaning' || b.status === 'Maintenance').length;
  const occupancyRate = beds.length > 0 ? Math.round((occupiedCount / beds.length) * 100) : 0;

  const q = search.trim().toLowerCase();
  const filtered = beds.filter((b) => {
    const matchesStatus = statusFilter === 'All' || b.status === statusFilter;
    const matchesDept = deptFilter === 'all' || String(b.departmentId) === deptFilter;
    const matchesSearch =
      !q ||
      b.bedCode.toLowerCase().includes(q) ||
      b.roomNumber.toLowerCase().includes(q) ||
      b.wardName.toLowerCase().includes(q) ||
      (b.patientName && b.patientName.toLowerCase().includes(q));
    return matchesStatus && matchesDept && matchesSearch;
  });

  const occupiedPatientIds = new Set(beds.filter((b) => b.status === 'Occupied' && b.patientId).map((b) => b.patientId));
  const eligiblePatients = patients.filter((p) => !occupiedPatientIds.has(p.id));

  return (
    <div className="space-y-6">
      {/* KPI Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Total Beds</p>
          <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-slate-900">{beds.length}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Occupied ({occupancyRate}%)</p>
          <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-sky-700">{occupiedCount}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Available Now</p>
          <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-teal-700">{availableCount}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Cleaning / Maintenance</p>
          <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-amber-700">{turnoverCount}</p>
        </div>
      </div>

      {/* Filters & Controls */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 flex-1">
          <div className="relative flex-1 max-w-xs">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search room, bed code, patient..."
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

        {isAdmin && (
          <button
            type="button"
            onClick={openAddModal}
            className="inline-flex items-center gap-2 px-4 py-2 bg-sky-700 hover:bg-sky-800 text-white text-sm font-medium rounded-lg whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Add Room / Bed</span>
          </button>
        )}
      </div>

      {error && (
        <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-sm text-rose-700">
          {error}
        </div>
      )}

      {/* Beds & Rooms Card Grid */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <div key={n} className="h-44 bg-white border border-slate-200 rounded-xl animate-pulse" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
          <BedDouble className="w-8 h-8 text-slate-300 mx-auto mb-2" />
          <p className="text-sm font-medium text-slate-900">No rooms or beds match your filter</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filtered.map((bed) => (
            <div
              key={bed.id}
              className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col justify-between gap-4"
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-mono font-semibold text-sky-700">
                      {bed.bedCode} · Room {bed.roomNumber}
                    </p>
                    <h4 className="text-sm font-semibold text-slate-900 mt-0.5 truncate">{bed.wardName}</h4>
                    <p className="text-xs text-slate-500">
                      {bed.roomType} · {bed.floor}
                    </p>
                  </div>
                  <StatusText status={bed.status} />
                </div>

                {bed.status === 'Occupied' && bed.patientName ? (
                  <div className="p-3 rounded-lg bg-sky-50/80 border border-sky-100 text-xs space-y-1">
                    <p className="font-semibold text-slate-900">
                      {bed.patientName}{' '}
                      <span className="font-mono font-normal text-slate-500">({bed.patientCode})</span>
                    </p>
                    {bed.attendingDoctorName && (
                      <p className="text-slate-600">Attending: {bed.attendingDoctorName}</p>
                    )}
                    {bed.admittedAt && (
                      <p className="text-slate-500 font-mono tabular-nums">
                        Admitted {bed.admittedAt.slice(0, 10)}
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="text-xs text-slate-600">
                    <p>{bed.departmentName}</p>
                    {bed.notes && <p className="text-slate-500 mt-1 line-clamp-2">{bed.notes}</p>}
                  </div>
                )}
              </div>

              <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2">
                <span className="text-xs font-mono text-slate-700 tabular-nums">
                  {currencySymbol}{bed.dailyRate.toFixed(0)} / day
                </span>

                <div className="flex items-center gap-1.5">
                  {bed.status === 'Available' && (
                    <>
                      <button
                        type="button"
                        onClick={() => openAdmitModal(bed)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-md whitespace-nowrap"
                      >
                        <UserPlus className="w-3.5 h-3.5" />
                        <span>Admit</span>
                      </button>
                      {canUpdateStatus && (
                        <button
                          type="button"
                          onClick={() => handleSetStatus(bed.id, 'Maintenance')}
                          title="Mark Maintenance"
                          className="p-1.5 text-slate-500 hover:text-slate-800 hover:bg-slate-100 rounded-md"
                        >
                          <Wrench className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </>
                  )}
                  {bed.status === 'Occupied' && (
                    <button
                      type="button"
                      onClick={() => handleDischarge(bed.id, 'Cleaning')}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-amber-800 bg-amber-50 hover:bg-amber-100 rounded-md whitespace-nowrap"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      <span>Discharge</span>
                    </button>
                  )}
                  {(bed.status === 'Cleaning' || bed.status === 'Maintenance') && canUpdateStatus && (
                    <button
                      type="button"
                      onClick={() => handleSetStatus(bed.id, 'Available')}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-teal-800 bg-teal-50 hover:bg-teal-100 rounded-md whitespace-nowrap"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>Mark Available</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Add Bed / Room Modal */}
      {showAddModal && isAdmin && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-lg w-full p-6">
            <div className="flex items-center justify-between border-b border-slate-200 pb-4">
              <h3 className="text-lg font-semibold text-slate-900">Add Room / Bed</h3>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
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
            <form onSubmit={handleCreateBed} className="mt-5 space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Room Number *</label>
                  <input
                    type="text"
                    required
                    value={addForm.roomNumber}
                    onChange={(e) => setAddForm({ ...addForm, roomNumber: e.target.value })}
                    placeholder="308"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Bed Code *</label>
                  <input
                    type="text"
                    required
                    value={addForm.bedCode}
                    onChange={(e) => setAddForm({ ...addForm, bedCode: e.target.value })}
                    placeholder="INT-308-A"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg uppercase font-mono"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-xs font-medium text-slate-700">Department *</label>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => setShowDeptModal(true)}
                        className="text-[11px] font-medium text-sky-700 hover:text-sky-800 hover:underline"
                      >
                        + New Department
                      </button>
                    )}
                  </div>
                  <select
                    required
                    value={addForm.departmentId}
                    onChange={(e) => setAddForm({ ...addForm, departmentId: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {departments.map((d) => (
                      <option key={d.id} value={String(d.id)}>{d.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Ward Name *</label>
                  <input
                    type="text"
                    required
                    value={addForm.wardName}
                    onChange={(e) => setAddForm({ ...addForm, wardName: e.target.value })}
                    placeholder="Cardiology Recovery"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Room Type</label>
                  <select
                    value={addForm.roomType}
                    onChange={(e) => setAddForm({ ...addForm, roomType: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {ROOM_TYPES.map((rt) => (
                      <option key={rt} value={rt}>{rt}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Floor / Wing</label>
                  <input
                    type="text"
                    value={addForm.floor}
                    onChange={(e) => setAddForm({ ...addForm, floor: e.target.value })}
                    placeholder="3rd Floor, East"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Daily Rate ({currencySymbol})
                </label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={addForm.dailyRate}
                  onChange={(e) => setAddForm({ ...addForm, dailyRate: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Equipment / Notes</label>
                <textarea
                  rows={2}
                  value={addForm.notes}
                  onChange={(e) => setAddForm({ ...addForm, notes: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="pt-4 border-t border-slate-200 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-medium text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-60 rounded-lg"
                >
                  {saving ? 'Adding...' : 'Add Bed'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Admit Patient Modal */}
      {admitBed && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-6">
            <div className="flex items-start justify-between border-b border-slate-200 pb-4">
              <div>
                <p className="text-xs font-mono font-semibold text-sky-700">
                  {admitBed.bedCode} · Room {admitBed.roomNumber}
                </p>
                <h3 className="text-lg font-semibold text-slate-900 mt-0.5">Admit Patient</h3>
              </div>
              <button
                type="button"
                onClick={() => setAdmitBed(null)}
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
            <form onSubmit={handleAdmit} className="mt-5 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Patient *</label>
                <select
                  required
                  value={admitForm.patientId}
                  onChange={(e) => setAdmitForm({ ...admitForm, patientId: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">Select patient...</option>
                  {eligiblePatients.map((p) => (
                    <option key={p.id} value={String(p.id)}>
                      {p.firstName} {p.lastName} ({p.patientCode})
                    </option>
                  ))}
                </select>
                {eligiblePatients.length === 0 && (
                  <p className="text-[11px] text-amber-700 mt-1">All registered patients are currently admitted.</p>
                )}
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Attending Doctor</label>
                <select
                  value={admitForm.attendingDoctorId}
                  onChange={(e) => setAdmitForm({ ...admitForm, attendingDoctorId: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">Unassigned</option>
                  {doctors.map((d) => (
                    <option key={d.id} value={String(d.id)}>
                      {d.fullName} ({d.departmentName})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Admission Notes</label>
                <textarea
                  rows={2}
                  value={admitForm.notes}
                  onChange={(e) => setAdmitForm({ ...admitForm, notes: e.target.value })}
                  placeholder="Optional monitoring or isolation notes"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="pt-4 border-t border-slate-200 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setAdmitBed(null)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving || eligiblePatients.length === 0}
                  className="px-4 py-2 text-sm font-medium text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-60 rounded-lg"
                >
                  {saving ? 'Admitting...' : 'Confirm Admission'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {showDeptModal && (
        <DepartmentModal
          onClose={() => setShowDeptModal(false)}
          onSaved={(created) => {
            setDepartments((prev) =>
              [...prev, created].sort((a, b) => a.name.localeCompare(b.name))
            );
            setAddForm((prev) => ({
              ...prev,
              departmentId: String(created.id),
              wardName: prev.wardName || `${created.name} Ward`,
              floor: created.floor || prev.floor,
            }));
            setShowDeptModal(false);
          }}
        />
      )}
    </div>
  );
}
