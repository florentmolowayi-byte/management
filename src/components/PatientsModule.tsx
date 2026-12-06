import React, { useEffect, useState } from 'react';
import { Edit2, Eye, Plus, Search, X } from 'lucide-react';
import { api } from '../lib/api.ts';
import { AuthUser, Patient, UserRole } from '../shared/types.ts';

interface PatientsModuleProps {
  user: AuthUser;
  onOpenEmrForPatient?: (patientId: number) => void;
}

export function PatientsModule({ user, onOpenEmrForPatient }: PatientsModuleProps) {
  const [patients, setPatients] = useState<Patient[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedPatient, setSelectedPatient] = useState<Patient | null>(null);
  const [showFormModal, setShowFormModal] = useState(false);
  const [editingPatient, setEditingPatient] = useState<Patient | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [formState, setFormState] = useState({
    firstName: '',
    lastName: '',
    dateOfBirth: '1990-01-01',
    gender: 'Female',
    bloodGroup: 'O+',
    phone: '',
    email: '',
    address: '',
    emergencyContactName: '',
    emergencyContactPhone: '',
    allergies: '',
    insuranceProvider: '',
    insuranceNumber: '',
    createPortalAccount: false,
    portalPassword: '',
  });

  const canRegister = user.role === UserRole.ADMIN || user.role === UserRole.RECEPTIONIST;
  const canEdit = user.role !== UserRole.NURSE;
  const canViewEmr = user.role !== UserRole.RECEPTIONIST;

  async function loadPatients(query = '') {
    setLoading(true);
    try {
      const qs = query.trim() ? `?search=${encodeURIComponent(query.trim())}` : '';
      const data = await api.get<Patient[]>(`/api/patients${qs}`);
      setPatients(data);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load patients.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadPatients(search);
  }, [search]);

  function openNewModal() {
    setEditingPatient(null);
    setFormError(null);
    setFormState({
      firstName: '',
      lastName: '',
      dateOfBirth: '1992-04-12',
      gender: 'Female',
      bloodGroup: 'O+',
      phone: '',
      email: '',
      address: '',
      emergencyContactName: '',
      emergencyContactPhone: '',
      allergies: 'No known allergies',
      insuranceProvider: '',
      insuranceNumber: '',
      createPortalAccount: false,
      portalPassword: '',
    });
    setShowFormModal(true);
  }

  function openEditModal(patient: Patient) {
    setEditingPatient(patient);
    setFormError(null);
    setFormState({
      firstName: patient.firstName,
      lastName: patient.lastName,
      dateOfBirth: patient.dateOfBirth,
      gender: patient.gender,
      bloodGroup: patient.bloodGroup || '',
      phone: patient.phone,
      email: patient.email || '',
      address: patient.address || '',
      emergencyContactName: patient.emergencyContactName || '',
      emergencyContactPhone: patient.emergencyContactPhone || '',
      allergies: patient.allergies || '',
      insuranceProvider: patient.insuranceProvider || '',
      insuranceNumber: patient.insuranceNumber || '',
      createPortalAccount: false,
      portalPassword: '',
    });
    setShowFormModal(true);
  }

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    setSaving(true);
    try {
      if (editingPatient) {
        const updated = await api.put<Patient>(`/api/patients/${editingPatient.id}`, formState);
        if (selectedPatient?.id === updated.id) setSelectedPatient(updated);
      } else {
        await api.post<Patient>('/api/patients', formState);
      }
      setShowFormModal(false);
      await loadPatients(search);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save patient.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by patient name, MRN ID, or phone..."
            className="w-full pl-10 pr-4 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
          />
        </div>
        {canRegister && (
          <button
            type="button"
            onClick={openNewModal}
            className="inline-flex items-center gap-2 px-4 py-2 bg-sky-700 hover:bg-sky-800 text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Register Patient</span>
          </button>
        )}
      </div>

      {error && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-xl text-sm text-rose-700">
          {error}
        </div>
      )}

      {/* Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-8 space-y-3">
            {[1, 2, 3].map((n) => (
              <div key={n} className="h-10 bg-slate-100 rounded animate-pulse" />
            ))}
          </div>
        ) : patients.length === 0 ? (
          <div className="p-12 text-center">
            <p className="text-sm font-medium text-slate-900">No matching patient records</p>
            <p className="text-xs text-slate-500 mt-1">
              {canRegister ? 'Register a new patient to generate a unique Medical Record Number.' : 'Adjust your search query to locate a patient.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-500">
                  <th className="py-3 px-4">Patient ID</th>
                  <th className="py-3 px-4">Full Name</th>
                  <th className="py-3 px-4">DOB &amp; Gender</th>
                  <th className="py-3 px-4">Phone &amp; Email</th>
                  <th className="py-3 px-4">Allergies</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {patients.map((p) => (
                  <tr key={p.id} className="hover:bg-slate-50/80">
                    <td className="py-3.5 px-4 font-mono text-xs font-medium text-sky-700 whitespace-nowrap">
                      {p.patientCode}
                    </td>
                    <td className="py-3.5 px-4">
                      <p className="font-medium text-slate-900">{p.firstName} {p.lastName}</p>
                      <p className="text-xs text-slate-500">
                        {p.bloodGroup ? `Blood ${p.bloodGroup}` : 'Blood type unlisted'}
                        {p.insuranceProvider ? ` · ${p.insuranceProvider}` : ''}
                      </p>
                    </td>
                    <td className="py-3.5 px-4 text-xs text-slate-700 whitespace-nowrap">
                      <span className="font-mono tabular-nums">{p.dateOfBirth}</span>
                      <span className="text-slate-400 mx-1.5">·</span>
                      <span>{p.gender}</span>
                    </td>
                    <td className="py-3.5 px-4 text-xs text-slate-700">
                      <p className="font-mono tabular-nums">{p.phone}</p>
                      <p className="text-slate-500 truncate max-w-[190px]">{p.email || 'No email on file'}</p>
                    </td>
                    <td className="py-3.5 px-4 text-xs text-slate-700 max-w-[200px] truncate">
                      {p.allergies || 'None reported'}
                    </td>
                    <td className="py-3.5 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setSelectedPatient(p)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md transition-colors"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>Profile</span>
                        </button>
                        {canEdit && (
                          <button
                            type="button"
                            onClick={() => openEditModal(p)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-sky-700 hover:bg-sky-50 rounded-md transition-colors"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                            <span>Edit</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Patient Profile Drawer/Modal */}
      {selectedPatient && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6">
            <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4">
              <div>
                <p className="text-xs font-mono text-sky-700">{selectedPatient.patientCode}</p>
                <h3 className="text-xl font-semibold text-slate-900 mt-0.5">
                  {selectedPatient.firstName} {selectedPatient.lastName}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSelectedPatient(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
                aria-label="Close patient profile"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
              <div>
                <p className="text-xs text-slate-500">Date of Birth</p>
                <p className="font-mono text-slate-900 mt-0.5">{selectedPatient.dateOfBirth}</p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Gender &amp; Blood Group</p>
                <p className="text-slate-900 mt-0.5">
                  {selectedPatient.gender} · {selectedPatient.bloodGroup || 'Unrecorded'}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Phone</p>
                <p className="font-mono text-slate-900 mt-0.5">{selectedPatient.phone}</p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Email</p>
                <p className="text-slate-900 mt-0.5">{selectedPatient.email || '—'}</p>
              </div>
              <div className="sm:col-span-2">
                <p className="text-xs text-slate-500">Residential Address</p>
                <p className="text-slate-900 mt-0.5">{selectedPatient.address || '—'}</p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Emergency Contact</p>
                <p className="text-slate-900 mt-0.5">
                  {selectedPatient.emergencyContactName || '—'}{' '}
                  {selectedPatient.emergencyContactPhone ? `(${selectedPatient.emergencyContactPhone})` : ''}
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Insurance</p>
                <p className="text-slate-900 mt-0.5">
                  {selectedPatient.insuranceProvider || 'Self-Pay'}{' '}
                  {selectedPatient.insuranceNumber ? `· ${selectedPatient.insuranceNumber}` : ''}
                </p>
              </div>
              <div className="sm:col-span-2 p-3.5 rounded-lg bg-amber-50 border border-amber-200">
                <p className="text-xs font-medium text-amber-800">Recorded Allergies &amp; Alerts</p>
                <p className="text-sm text-amber-950 mt-0.5">{selectedPatient.allergies || 'No known allergies'}</p>
              </div>
            </div>

            <div className="mt-6 pt-4 border-t border-slate-200 flex items-center justify-end gap-3">
              {canViewEmr && onOpenEmrForPatient && (
                <button
                  type="button"
                  onClick={() => {
                    const pid = selectedPatient.id;
                    setSelectedPatient(null);
                    onOpenEmrForPatient(pid);
                  }}
                  className="px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg transition-colors"
                >
                  Open Medical Chart (EMR)
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedPatient(null)}
                className="px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Register / Edit Modal */}
      {showFormModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between border-b border-slate-200 pb-4">
              <h3 className="text-lg font-semibold text-slate-900">
                {editingPatient ? `Edit Patient · ${editingPatient.patientCode}` : 'Register New Patient'}
              </h3>
              <button
                type="button"
                onClick={() => setShowFormModal(false)}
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

            <form onSubmit={handleSave} className="mt-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">First Name *</label>
                  <input
                    type="text"
                    required
                    value={formState.firstName}
                    onChange={(e) => setFormState({ ...formState, firstName: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Last Name *</label>
                  <input
                    type="text"
                    required
                    value={formState.lastName}
                    onChange={(e) => setFormState({ ...formState, lastName: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Date of Birth *</label>
                  <input
                    type="date"
                    required
                    value={formState.dateOfBirth}
                    onChange={(e) => setFormState({ ...formState, dateOfBirth: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Gender *</label>
                    <select
                      value={formState.gender}
                      onChange={(e) => setFormState({ ...formState, gender: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="Female">Female</option>
                      <option value="Male">Male</option>
                      <option value="Other">Other</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Blood Group</label>
                    <select
                      value={formState.bloodGroup}
                      onChange={(e) => setFormState({ ...formState, bloodGroup: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="">Unknown</option>
                      {['O+', 'O-', 'A+', 'A-', 'B+', 'B-', 'AB+', 'AB-'].map((bg) => (
                        <option key={bg} value={bg}>{bg}</option>
                      ))}
                    </select>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Phone *</label>
                  <input
                    type="tel"
                    required
                    value={formState.phone}
                    onChange={(e) => setFormState({ ...formState, phone: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Email</label>
                  <input
                    type="email"
                    value={formState.email}
                    onChange={(e) => setFormState({ ...formState, email: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Address</label>
                  <input
                    type="text"
                    value={formState.address}
                    onChange={(e) => setFormState({ ...formState, address: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Emergency Contact Name</label>
                  <input
                    type="text"
                    value={formState.emergencyContactName}
                    onChange={(e) => setFormState({ ...formState, emergencyContactName: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Emergency Contact Phone</label>
                  <input
                    type="tel"
                    value={formState.emergencyContactPhone}
                    onChange={(e) => setFormState({ ...formState, emergencyContactPhone: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Insurance Provider</label>
                  <input
                    type="text"
                    value={formState.insuranceProvider}
                    onChange={(e) => setFormState({ ...formState, insuranceProvider: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Insurance Policy #</label>
                  <input
                    type="text"
                    value={formState.insuranceNumber}
                    onChange={(e) => setFormState({ ...formState, insuranceNumber: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Known Allergies</label>
                  <input
                    type="text"
                    value={formState.allergies}
                    onChange={(e) => setFormState({ ...formState, allergies: e.target.value })}
                    placeholder="e.g., Penicillin, Peanuts, or No known allergies"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              {!editingPatient && (
                <div className="pt-2 border-t border-slate-200 space-y-3">
                  <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={formState.createPortalAccount}
                      onChange={(e) => setFormState({ ...formState, createPortalAccount: e.target.checked })}
                      className="rounded border-slate-300 text-sky-600"
                    />
                    <span>Create patient portal sign-in credentials (requires email)</span>
                  </label>
                  {formState.createPortalAccount && (
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Temporary Portal Password (min 8 characters) *
                      </label>
                      <input
                        type="password"
                        required={formState.createPortalAccount}
                        minLength={8}
                        value={formState.portalPassword}
                        onChange={(e) => setFormState({ ...formState, portalPassword: e.target.value })}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                  )}
                </div>
              )}

              <div className="pt-4 border-t border-slate-200 flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setShowFormModal(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-medium text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-60 rounded-lg"
                >
                  {saving ? 'Saving...' : editingPatient ? 'Save Changes' : 'Register Patient'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
