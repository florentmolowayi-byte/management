import React, { useEffect, useState } from 'react';
import { Building2, Edit2, KeyRound, Plus, Search, Settings, ShieldAlert, Trash2, Users, X } from 'lucide-react';
import { api } from '../lib/api.ts';
import { AuditLog, Department, StaffAccount, SystemSettings, UserRole } from '../shared/types.ts';
import { DepartmentModal } from './DepartmentModal.tsx';
import { StatusText } from './StatusText.tsx';

interface AdminModuleProps {
  settings: SystemSettings;
  onSettingsUpdated: (next: SystemSettings) => void;
}

export function AdminModule({ settings, onSettingsUpdated }: AdminModuleProps) {
  const [tab, setTab] = useState<'users' | 'departments' | 'settings' | 'audit'>('users');
  const [users, setUsers] = useState<StaffAccount[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [deptSearch, setDeptSearch] = useState('');
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [settingsForm, setSettingsForm] = useState<SystemSettings>(settings);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [showUserModal, setShowUserModal] = useState(false);
  const [showDeptModal, setShowDeptModal] = useState(false);
  const [editingDept, setEditingDept] = useState<Department | null>(null);
  const [deletingDept, setDeletingDept] = useState<Department | null>(null);
  const [resetPasswordUser, setResetPasswordUser] = useState<StaffAccount | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [saving, setSaving] = useState(false);

  const [userForm, setUserForm] = useState({
    fullName: '',
    email: '',
    role: UserRole.RECEPTIONIST,
    phone: '',
    password: '',
  });

  async function loadAdminData() {
    setLoading(true);
    try {
      const [usersData, deptsData, logsData] = await Promise.all([
        api.get<StaffAccount[]>('/api/admin/users'),
        api.get<Department[]>('/api/departments'),
        api.get<AuditLog[]>('/api/admin/audit-logs'),
      ]);
      setUsers(usersData);
      setDepartments(deptsData);
      setLogs(logsData);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load administration data.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAdminData();
  }, []);

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaving(true);
    try {
      await api.post('/api/admin/users', userForm);
      setShowUserModal(false);
      setUserForm({ fullName: '', email: '', role: UserRole.RECEPTIONIST, phone: '', password: '' });
      setSuccessMsg('User account created.');
      await loadAdminData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create user.');
    } finally {
      setSaving(false);
    }
  }

  async function toggleUserActive(account: StaffAccount) {
    setError(null);
    try {
      await api.patch(`/api/admin/users/${account.id}`, { isActive: !account.isActive });
      await loadAdminData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update account status.');
    }
  }

  async function handleResetPassword(e: React.FormEvent) {
    e.preventDefault();
    if (!resetPasswordUser) return;
    setSaving(true);
    setError(null);
    try {
      await api.patch(`/api/admin/users/${resetPasswordUser.id}`, { password: newPassword });
      setResetPasswordUser(null);
      setNewPassword('');
      setSuccessMsg(`Updated password for ${resetPasswordUser.email}.`);
      await loadAdminData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update password.');
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const updated = await api.put<SystemSettings>('/api/settings', settingsForm);
      onSettingsUpdated(updated);
      setSettingsForm(updated);
      setSuccessMsg('Hospital configuration and retention policies saved.');
      await loadAdminData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save settings.');
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteDepartment() {
    if (!deletingDept) return;
    setSaving(true);
    setError(null);
    setSuccessMsg(null);
    try {
      await api.delete(`/api/departments/${deletingDept.id}`);
      const removedName = deletingDept.name;
      setDeletingDept(null);
      setSuccessMsg(`Deleted department "${removedName}".`);
      await loadAdminData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete department.');
      setDeletingDept(null);
    } finally {
      setSaving(false);
    }
  }

  const filteredDepartments = departments.filter((d) => {
    const q = deptSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      d.name.toLowerCase().includes(q) ||
      d.code.toLowerCase().includes(q) ||
      (d.headDoctorName || '').toLowerCase().includes(q) ||
      (d.floor || '').toLowerCase().includes(q) ||
      (d.description || '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
          <button
            type="button"
            onClick={() => setTab('users')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors ${
              tab === 'users' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>Users &amp; Roles</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('departments')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors ${
              tab === 'departments' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            <Building2 className="w-3.5 h-3.5" />
            <span className="tabular-nums">Departments ({departments.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('settings')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors ${
              tab === 'settings' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            <Settings className="w-3.5 h-3.5" />
            <span>System Settings</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('audit')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors ${
              tab === 'audit' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
            }`}
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            <span>Audit Logs</span>
          </button>
        </div>

        {tab === 'users' && (
          <button
            type="button"
            onClick={() => setShowUserModal(true)}
            className="inline-flex items-center gap-2 px-4 py-2 bg-sky-700 hover:bg-sky-800 text-white text-sm font-medium rounded-lg whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>Create Staff Account</span>
          </button>
        )}

        {tab === 'departments' && (
          <button
            type="button"
            onClick={() => {
              setEditingDept(null);
              setShowDeptModal(true);
            }}
            className="inline-flex items-center gap-2 px-4 py-2 bg-sky-700 hover:bg-sky-800 text-white text-sm font-medium rounded-lg whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>Add Department</span>
          </button>
        )}
      </div>

      {error && <div className="p-4 bg-rose-50 border border-rose-200 rounded-xl text-sm text-rose-700">{error}</div>}
      {successMsg && <div className="p-4 bg-teal-50 border border-teal-200 rounded-xl text-sm text-teal-800">{successMsg}</div>}

      {tab === 'users' ? (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {loading ? (
            <div className="p-8 space-y-3">
              {[1, 2, 3].map((n) => <div key={n} className="h-12 bg-slate-100 rounded animate-pulse" />)}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-500">
                    <th className="py-3 px-4">Full Name &amp; Email</th>
                    <th className="py-3 px-4">Assigned Role</th>
                    <th className="py-3 px-4">Credentials</th>
                    <th className="py-3 px-4">Account Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {users.map((u) => (
                    <tr key={u.id} className="hover:bg-slate-50/70">
                      <td className="py-3.5 px-4">
                        <p className="font-medium text-slate-900">{u.fullName}</p>
                        <p className="text-xs font-mono text-slate-500">{u.email}</p>
                      </td>
                      <td className="py-3.5 px-4 text-xs font-medium text-slate-800 capitalize">{u.role}</td>
                      <td className="py-3.5 px-4 text-xs text-slate-600">
                        {u.hasPassword ? 'Password Configured' : 'Needs Password'}
                      </td>
                      <td className="py-3.5 px-4">
                        <StatusText status={u.isActive ? 'Active' : 'Inactive'} />
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setResetPasswordUser(u);
                              setNewPassword('');
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-sky-700 hover:bg-sky-50 rounded-md"
                          >
                            <KeyRound className="w-3.5 h-3.5" />
                            <span>Set Password</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleUserActive(u)}
                            className="px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md"
                          >
                            {u.isActive ? 'Deactivate' : 'Activate'}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : tab === 'departments' ? (
        <div className="space-y-4">
          <div className="relative max-w-sm">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={deptSearch}
              onChange={(e) => setDeptSearch(e.target.value)}
              placeholder="Search departments, code, floor, head..."
              className="w-full pl-10 pr-4 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
            />
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {loading ? (
              <div className="p-8 space-y-3">
                {[1, 2, 3].map((n) => <div key={n} className="h-12 bg-slate-100 rounded animate-pulse" />)}
              </div>
            ) : filteredDepartments.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                No departments match your search.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-500">
                      <th className="py-3 px-4">Department</th>
                      <th className="py-3 px-4">Code</th>
                      <th className="py-3 px-4">Floor / Wing</th>
                      <th className="py-3 px-4">Head of Department</th>
                      <th className="py-3 px-4">Assigned Staff &amp; Beds</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {filteredDepartments.map((dep) => {
                      const docCount = dep.doctorCount ?? 0;
                      const nurseCount = dep.nurseCount ?? 0;
                      const bedCount = dep.bedCount ?? 0;
                      const inUse = docCount > 0 || nurseCount > 0 || bedCount > 0;
                      return (
                        <tr key={dep.id} className="hover:bg-slate-50/70">
                          <td className="py-3.5 px-4 max-w-xs">
                            <p className="font-medium text-slate-900">{dep.name}</p>
                            {dep.description && (
                              <p className="text-xs text-slate-500 mt-0.5 line-clamp-2">{dep.description}</p>
                            )}
                          </td>
                          <td className="py-3.5 px-4 font-mono text-xs font-medium text-sky-800 whitespace-nowrap">
                            {dep.code}
                          </td>
                          <td className="py-3.5 px-4 text-xs text-slate-700 whitespace-nowrap">
                            {dep.floor || <span className="text-slate-400">Not set</span>}
                          </td>
                          <td className="py-3.5 px-4 text-xs text-slate-700 whitespace-nowrap">
                            {dep.headDoctorName || <span className="text-slate-400">Unassigned</span>}
                          </td>
                          <td className="py-3.5 px-4 text-xs text-slate-600 tabular-nums whitespace-nowrap">
                            {docCount} {docCount === 1 ? 'Doctor' : 'Doctors'} · {nurseCount}{' '}
                            {nurseCount === 1 ? 'Nurse' : 'Nurses'} · {bedCount}{' '}
                            {bedCount === 1 ? 'Bed' : 'Beds'}
                          </td>
                          <td className="py-3.5 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingDept(dep);
                                  setShowDeptModal(true);
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-sky-700 hover:bg-sky-50 rounded-md"
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                                <span>Edit</span>
                              </button>
                              <button
                                type="button"
                                disabled={inUse}
                                title={
                                  inUse
                                    ? 'Reassign doctors, nurses, and beds before deleting'
                                    : 'Delete department'
                                }
                                onClick={() => setDeletingDept(dep)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50 disabled:text-slate-300 disabled:hover:bg-transparent disabled:cursor-not-allowed rounded-md"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>Delete</span>
                              </button>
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
        </div>
      ) : tab === 'settings' ? (
        <form onSubmit={handleSaveSettings} className="bg-white border border-slate-200 rounded-xl p-6 max-w-2xl space-y-4">
          <h3 className="text-base font-semibold text-slate-900">Hospital Configuration &amp; Policies</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Hospital / Clinic Name</label>
              <input
                type="text"
                required
                value={settingsForm.hospitalName}
                onChange={(e) => setSettingsForm({ ...settingsForm, hospitalName: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-700 mb-1">Facility Address</label>
              <input
                type="text"
                required
                value={settingsForm.hospitalAddress}
                onChange={(e) => setSettingsForm({ ...settingsForm, hospitalAddress: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Contact Phone</label>
              <input
                type="text"
                required
                value={settingsForm.hospitalPhone}
                onChange={(e) => setSettingsForm({ ...settingsForm, hospitalPhone: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Contact Email</label>
              <input
                type="email"
                required
                value={settingsForm.hospitalEmail}
                onChange={(e) => setSettingsForm({ ...settingsForm, hospitalEmail: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Default Slot Duration (min)</label>
              <input
                type="number"
                min="10"
                max="120"
                value={settingsForm.appointmentSlotMinutes}
                onChange={(e) => setSettingsForm({ ...settingsForm, appointmentSlotMinutes: Number(e.target.value) })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Currency Symbol</label>
              <input
                type="text"
                maxLength={4}
                value={settingsForm.currencySymbol}
                onChange={(e) => setSettingsForm({ ...settingsForm, currencySymbol: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Tax Rate (%)</label>
              <input
                type="number"
                step="0.1"
                min="0"
                value={settingsForm.taxRatePercent}
                onChange={(e) => setSettingsForm({ ...settingsForm, taxRatePercent: Number(e.target.value) })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">EMR Data Retention (Days)</label>
              <input
                type="number"
                min="365"
                value={settingsForm.dataRetentionDays}
                onChange={(e) => setSettingsForm({ ...settingsForm, dataRetentionDays: Number(e.target.value) })}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
              />
            </div>
          </div>
          <div className="pt-3 border-t border-slate-200 flex justify-end">
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 text-sm font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-lg"
            >
              {saving ? 'Saving...' : 'Save System Settings'}
            </button>
          </div>
        </form>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-500">
                  <th className="py-3 px-4">Timestamp</th>
                  <th className="py-3 px-4">Actor &amp; Role</th>
                  <th className="py-3 px-4">Action</th>
                  <th className="py-3 px-4">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {logs.map((log) => (
                  <tr key={log.id}>
                    <td className="py-3 px-4 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                      {new Date(log.createdAt).toLocaleString('en-US', {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      })}
                    </td>
                    <td className="py-3 px-4 text-xs">
                      <p className="font-medium text-slate-900">{log.userEmail}</p>
                      <p className="text-slate-500 capitalize">{log.userRole}</p>
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-sky-700 whitespace-nowrap">{log.action}</td>
                    <td className="py-3 px-4 text-xs text-slate-700">{log.details}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Create User Modal */}
      {showUserModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-6">
            <div className="flex items-center justify-between border-b border-slate-200 pb-4">
              <h3 className="text-lg font-semibold text-slate-900">Create User Account</h3>
              <button type="button" onClick={() => setShowUserModal(false)} className="p-1.5 text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleCreateUser} className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Full Name *</label>
                <input type="text" required value={userForm.fullName} onChange={(e) => setUserForm({ ...userForm, fullName: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Email *</label>
                <input type="email" required value={userForm.email} onChange={(e) => setUserForm({ ...userForm, email: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Role *</label>
                  <select value={userForm.role} onChange={(e) => setUserForm({ ...userForm, role: e.target.value as UserRole })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white">
                    <option value={UserRole.ADMIN}>Administrator</option>
                    <option value={UserRole.RECEPTIONIST}>Receptionist</option>
                    <option value={UserRole.NURSE}>Nurse</option>
                    <option value={UserRole.DOCTOR}>Doctor</option>
                    <option value={UserRole.PATIENT}>Patient</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Phone</label>
                  <input type="tel" value={userForm.phone} onChange={(e) => setUserForm({ ...userForm, phone: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Password (min 8 chars) *</label>
                <input type="password" required minLength={8} value={userForm.password} onChange={(e) => setUserForm({ ...userForm, password: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg" />
              </div>
              <div className="flex justify-end gap-3 pt-3">
                <button type="button" onClick={() => setShowUserModal(false)} className="px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 rounded-lg">Cancel</button>
                <button type="submit" disabled={saving} className="px-4 py-2 text-sm font-medium text-white bg-sky-700 rounded-lg">Create User</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Set Password Modal */}
      {resetPasswordUser && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-sm w-full p-6">
            <h3 className="text-base font-semibold text-slate-900">Set Password</h3>
            <p className="text-xs text-slate-500 mt-1">{resetPasswordUser.fullName} ({resetPasswordUser.email})</p>
            <form onSubmit={handleResetPassword} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">New Password (min 8 characters) *</label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-3">
                <button type="button" onClick={() => setResetPasswordUser(null)} className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg">Cancel</button>
                <button type="submit" disabled={saving} className="px-3.5 py-2 text-xs font-medium text-white bg-sky-700 rounded-lg">Update Password</button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Add / Edit Department Modal */}
      {showDeptModal && (
        <DepartmentModal
          department={editingDept}
          onClose={() => {
            setShowDeptModal(false);
            setEditingDept(null);
          }}
          onSaved={async (saved) => {
            setShowDeptModal(false);
            const wasEdit = Boolean(editingDept);
            setEditingDept(null);
            setError(null);
            setSuccessMsg(
              wasEdit
                ? `Updated department "${saved.name}" (${saved.code}).`
                : `Added department "${saved.name}" (${saved.code}).`
            );
            await loadAdminData();
          }}
        />
      )}

      {/* Delete Department Confirmation Modal */}
      {deletingDept && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-sm w-full p-6">
            <h3 className="text-base font-semibold text-slate-900">Delete Department</h3>
            <p className="text-sm text-slate-600 mt-2">
              Remove <span className="font-medium text-slate-900">{deletingDept.name}</span> ({deletingDept.code})?
              This action cannot be undone.
            </p>
            <div className="flex justify-end gap-2.5 mt-5">
              <button
                type="button"
                onClick={() => setDeletingDept(null)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={handleDeleteDepartment}
                className="px-3.5 py-2 text-xs font-medium text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-60 rounded-lg"
              >
                {saving ? 'Deleting...' : 'Delete Department'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
