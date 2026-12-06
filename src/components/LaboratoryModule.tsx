import React, { useEffect, useState } from 'react';
import { AlertTriangle, FileText, FlaskConical, Plus, Search, X } from 'lucide-react';
import { api } from '../lib/api.ts';
import { AuthUser, Doctor, LabOrder, Patient, UserRole } from '../shared/types.ts';
import { StatusText } from './StatusText.tsx';

interface LaboratoryModuleProps {
  user: AuthUser;
}

const STATUS_FILTERS = ['All', 'Ordered', 'Sample Collected', 'In Progress', 'Completed', 'Cancelled'];
const CATEGORIES = ['Hematology', 'Biochemistry', 'Microbiology', 'Cardiology', 'Imaging', 'Urinalysis', 'Immunology'];

export function LaboratoryModule({ user }: LaboratoryModuleProps) {
  const [orders, setOrders] = useState<LabOrder[]>([]);
  const [patients, setPatients] = useState<Patient[]>([]);
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [statusFilter, setStatusFilter] = useState('All');
  const [priorityFilter, setPriorityFilter] = useState('All');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [activeOrder, setActiveOrder] = useState<LabOrder | null>(null);
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const canManageLab =
    user.role === UserRole.ADMIN ||
    user.role === UserRole.DOCTOR ||
    user.role === UserRole.NURSE;

  const [newForm, setNewForm] = useState({
    patientId: '',
    doctorId: '',
    testName: '',
    category: 'Biochemistry',
    priority: 'Routine',
    specimenType: 'Venous Blood (Serum)',
    referenceRange: '',
    notes: '',
  });

  const [resultForm, setResultForm] = useState({
    status: 'Ordered',
    specimenType: '',
    resultSummary: '',
    referenceRange: '',
    isAbnormal: false,
    isReleasedToPatient: false,
    notes: '',
  });

  async function loadAll() {
    setLoading(true);
    try {
      const [ordersData, patsData, docsData] = await Promise.all([
        api.get<LabOrder[]>('/api/lab-orders'),
        canManageLab ? api.get<Patient[]>('/api/patients') : Promise.resolve([] as Patient[]),
        canManageLab ? api.get<Doctor[]>('/api/doctors') : Promise.resolve([] as Doctor[]),
      ]);
      setOrders(ordersData);
      setPatients(patsData);
      setDoctors(docsData);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load laboratory orders.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  function openCreateModal() {
    setModalError(null);
    setNewForm({
      patientId: String(patients[0]?.id || ''),
      doctorId: user.doctorId ? String(user.doctorId) : String(doctors[0]?.id || ''),
      testName: '',
      category: 'Biochemistry',
      priority: 'Routine',
      specimenType: 'Venous Blood (Serum)',
      referenceRange: '',
      notes: '',
    });
    setShowCreateModal(true);
  }

  function openOrderModal(order: LabOrder) {
    setModalError(null);
    setActiveOrder(order);
    setResultForm({
      status: order.status,
      specimenType: order.specimenType || '',
      resultSummary: order.resultSummary || '',
      referenceRange: order.referenceRange || '',
      isAbnormal: order.isAbnormal,
      isReleasedToPatient: order.isReleasedToPatient,
      notes: order.notes || '',
    });
  }

  async function handleCreateOrder(e: React.FormEvent) {
    e.preventDefault();
    setModalError(null);
    setSaving(true);
    try {
      await api.post('/api/lab-orders', {
        patientId: Number(newForm.patientId),
        doctorId: newForm.doctorId ? Number(newForm.doctorId) : null,
        testName: newForm.testName,
        category: newForm.category,
        priority: newForm.priority,
        specimenType: newForm.specimenType,
        referenceRange: newForm.referenceRange,
        notes: newForm.notes,
      });
      setShowCreateModal(false);
      await loadAll();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Failed to create lab order.');
    } finally {
      setSaving(false);
    }
  }

  async function handleUpdateOrder(e: React.FormEvent) {
    e.preventDefault();
    if (!activeOrder) return;
    setModalError(null);
    setSaving(true);
    try {
      await api.patch(`/api/lab-orders/${activeOrder.id}`, resultForm);
      setActiveOrder(null);
      await loadAll();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Failed to update lab order.');
    } finally {
      setSaving(false);
    }
  }

  const pendingCount = orders.filter(
    (o) => o.status === 'Ordered' || o.status === 'Sample Collected' || o.status === 'In Progress'
  ).length;
  const completedCount = orders.filter((o) => o.status === 'Completed').length;
  const abnormalCount = orders.filter((o) => o.isAbnormal && o.status === 'Completed').length;

  const q = search.trim().toLowerCase();
  const filtered = orders.filter((o) => {
    const matchesStatus = statusFilter === 'All' || o.status === statusFilter;
    const matchesPriority = priorityFilter === 'All' || o.priority === priorityFilter;
    const matchesSearch =
      !q ||
      o.orderCode.toLowerCase().includes(q) ||
      o.testName.toLowerCase().includes(q) ||
      o.patientName.toLowerCase().includes(q) ||
      o.category.toLowerCase().includes(q);
    return matchesStatus && matchesPriority && matchesSearch;
  });

  return (
    <div className="space-y-6">
      {/* KPI Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Total Lab Orders</p>
          <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-slate-900">{orders.length}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Pending / Processing</p>
          <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-sky-700">{pendingCount}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Completed Reports</p>
          <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-teal-700">{completedCount}</p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Flagged Abnormal</p>
          <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-rose-700">{abnormalCount}</p>
        </div>
      </div>

      {/* Controls */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 flex-1">
          <div className="relative flex-1 max-w-xs">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search order code, test, patient..."
              className="w-full pl-10 pr-4 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
            />
          </div>

          <select
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value)}
            className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg"
          >
            <option value="All">All Priorities</option>
            <option value="Routine">Routine</option>
            <option value="Urgent">Urgent</option>
            <option value="STAT">STAT</option>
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

        {canManageLab && (
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-2 px-4 py-2 bg-sky-700 hover:bg-sky-800 text-white text-sm font-medium rounded-lg whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>New Lab Order</span>
          </button>
        )}
      </div>

      {error && (
        <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-sm text-rose-700">
          {error}
        </div>
      )}

      {/* Orders Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-8 space-y-3">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="h-12 bg-slate-100 rounded animate-pulse" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-12 text-center">
            <FlaskConical className="w-8 h-8 text-slate-300 mx-auto mb-2" />
            <p className="text-sm font-medium text-slate-900">
              {user.role === UserRole.PATIENT
                ? 'No released laboratory reports yet'
                : 'No lab orders match your filters'}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              {user.role === UserRole.PATIENT
                ? 'Completed lab results appear here once reviewed and released by your care team.'
                : 'Create a new lab order or adjust your filter criteria.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-500">
                  <th className="py-3 px-4">Order &amp; Date</th>
                  <th className="py-3 px-4">Patient</th>
                  <th className="py-3 px-4">Test &amp; Category</th>
                  <th className="py-3 px-4">Priority</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4">Result Summary</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filtered.map((order) => (
                  <tr key={order.id} className="hover:bg-slate-50/70">
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      <p className="font-mono text-xs font-medium text-sky-700">{order.orderCode}</p>
                      <p className="text-xs font-mono text-slate-500 tabular-nums mt-0.5">
                        {order.orderedAt.slice(0, 10)}
                      </p>
                    </td>
                    <td className="py-3.5 px-4">
                      <p className="font-medium text-slate-900">{order.patientName}</p>
                      <p className="text-xs font-mono text-slate-500">{order.patientCode}</p>
                    </td>
                    <td className="py-3.5 px-4">
                      <p className="font-medium text-slate-900">{order.testName}</p>
                      <p className="text-xs text-slate-500">
                        {order.category}
                        {order.doctorName ? ` · ${order.doctorName}` : ''}
                      </p>
                    </td>
                    <td className="py-3.5 px-4">
                      {order.priority === 'Routine' ? (
                        <span className="text-xs text-slate-600">Routine</span>
                      ) : (
                        <StatusText status={order.priority} />
                      )}
                    </td>
                    <td className="py-3.5 px-4">
                      <StatusText status={order.status} />
                      {order.isReleasedToPatient && user.role !== UserRole.PATIENT && (
                        <p className="text-[11px] text-teal-700 mt-0.5">Released to patient</p>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-xs text-slate-700 max-w-[240px]">
                      {order.resultSummary ? (
                        <div>
                          {order.isAbnormal && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-rose-700 mb-0.5">
                              <AlertTriangle className="w-3 h-3" />
                              Abnormal flag
                            </span>
                          )}
                          <p className="line-clamp-2">{order.resultSummary}</p>
                        </div>
                      ) : (
                        <span className="text-slate-400">Pending analysis</span>
                      )}
                    </td>
                    <td className="py-3.5 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => openOrderModal(order)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-sky-700 hover:bg-sky-50 rounded-md"
                      >
                        <FileText className="w-3.5 h-3.5" />
                        <span>{canManageLab ? 'Update / Report' : 'View Report'}</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* New Lab Order Modal */}
      {showCreateModal && canManageLab && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between border-b border-slate-200 pb-4">
              <h3 className="text-lg font-semibold text-slate-900">Create Laboratory Test Order</h3>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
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

            <form onSubmit={handleCreateOrder} className="mt-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Patient *</label>
                  <select
                    required
                    value={newForm.patientId}
                    onChange={(e) => setNewForm({ ...newForm, patientId: e.target.value })}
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
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Ordering Doctor</label>
                  <select
                    value={newForm.doctorId}
                    onChange={(e) => setNewForm({ ...newForm, doctorId: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">None / General</option>
                    {doctors.map((d) => (
                      <option key={d.id} value={String(d.id)}>
                        {d.fullName}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Test Name *</label>
                <input
                  type="text"
                  required
                  value={newForm.testName}
                  onChange={(e) => setNewForm({ ...newForm, testName: e.target.value })}
                  placeholder="e.g., Thyroid Panel (TSH, Free T4)"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Category</label>
                  <select
                    value={newForm.category}
                    onChange={(e) => setNewForm({ ...newForm, category: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {CATEGORIES.map((c) => (
                      <option key={c} value={c}>{c}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Priority</label>
                  <select
                    value={newForm.priority}
                    onChange={(e) => setNewForm({ ...newForm, priority: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="Routine">Routine</option>
                    <option value="Urgent">Urgent</option>
                    <option value="STAT">STAT</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Specimen Type</label>
                  <input
                    type="text"
                    value={newForm.specimenType}
                    onChange={(e) => setNewForm({ ...newForm, specimenType: e.target.value })}
                    placeholder="Venous Blood, Urine, Swab..."
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Reference Range</label>
                  <input
                    type="text"
                    value={newForm.referenceRange}
                    onChange={(e) => setNewForm({ ...newForm, referenceRange: e.target.value })}
                    placeholder="e.g., 0.4–4.0 mIU/L"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Clinical Notes</label>
                <textarea
                  rows={2}
                  value={newForm.notes}
                  onChange={(e) => setNewForm({ ...newForm, notes: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div className="pt-4 border-t border-slate-200 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setShowCreateModal(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-medium text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-60 rounded-lg"
                >
                  {saving ? 'Ordering...' : 'Submit Lab Order'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* View / Update Lab Result Modal */}
      {activeOrder && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-xl w-full max-h-[90vh] overflow-y-auto p-6">
            <div className="flex items-start justify-between border-b border-slate-200 pb-4">
              <div>
                <p className="text-xs font-mono font-semibold text-sky-700">
                  {activeOrder.orderCode} · {activeOrder.category}
                </p>
                <h3 className="text-lg font-semibold text-slate-900 mt-0.5">{activeOrder.testName}</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {activeOrder.patientName} ({activeOrder.patientCode})
                  {activeOrder.doctorName ? ` · Ordered by ${activeOrder.doctorName}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setActiveOrder(null)}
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

            {canManageLab ? (
              <form onSubmit={handleUpdateOrder} className="mt-5 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Order Status</label>
                    <select
                      value={resultForm.status}
                      onChange={(e) => setResultForm({ ...resultForm, status: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="Ordered">Ordered</option>
                      <option value="Sample Collected">Sample Collected</option>
                      <option value="In Progress">In Progress</option>
                      <option value="Completed">Completed</option>
                      <option value="Cancelled">Cancelled</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Specimen Type</label>
                    <input
                      type="text"
                      value={resultForm.specimenType}
                      onChange={(e) => setResultForm({ ...resultForm, specimenType: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Reference Range</label>
                  <input
                    type="text"
                    value={resultForm.referenceRange}
                    onChange={(e) => setResultForm({ ...resultForm, referenceRange: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Result Summary &amp; Findings</label>
                  <textarea
                    rows={4}
                    value={resultForm.resultSummary}
                    onChange={(e) => setResultForm({ ...resultForm, resultSummary: e.target.value })}
                    placeholder="Enter quantitative values and technician/physician interpretation..."
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>

                <div className="flex flex-col sm:flex-row gap-4">
                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={resultForm.isAbnormal}
                      onChange={(e) => setResultForm({ ...resultForm, isAbnormal: e.target.checked })}
                      className="rounded border-slate-300 text-rose-600 focus:ring-rose-600"
                    />
                    <span>Flag result as abnormal</span>
                  </label>
                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={resultForm.isReleasedToPatient}
                      onChange={(e) => setResultForm({ ...resultForm, isReleasedToPatient: e.target.checked })}
                      className="rounded border-slate-300 text-teal-600 focus:ring-teal-600"
                    />
                    <span>Release report to patient portal</span>
                  </label>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Lab Notes</label>
                  <textarea
                    rows={2}
                    value={resultForm.notes}
                    onChange={(e) => setResultForm({ ...resultForm, notes: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>

                <div className="pt-4 border-t border-slate-200 flex justify-end gap-3">
                  <button
                    type="button"
                    onClick={() => setActiveOrder(null)}
                    className="px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                  >
                    Close
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg"
                  >
                    {saving ? 'Saving...' : 'Save Lab Report'}
                  </button>
                </div>
              </form>
            ) : (
              <div className="mt-5 space-y-4 text-sm">
                <div className="flex items-center justify-between">
                  <StatusText status={activeOrder.status} />
                  {activeOrder.isAbnormal && (
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-rose-700">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      Flagged Abnormal — consult your physician
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-3 bg-slate-50 border border-slate-200 rounded-xl p-4 text-xs">
                  <div>
                    <p className="text-slate-500">Specimen</p>
                    <p className="font-medium text-slate-900 mt-0.5">{activeOrder.specimenType || '—'}</p>
                  </div>
                  <div>
                    <p className="text-slate-500">Reference Range</p>
                    <p className="font-mono text-slate-900 mt-0.5">{activeOrder.referenceRange || '—'}</p>
                  </div>
                </div>
                <div>
                  <p className="text-xs font-medium text-slate-500 mb-1">Findings</p>
                  <p className="p-4 bg-white border border-slate-200 rounded-xl text-slate-800 leading-relaxed whitespace-pre-line">
                    {activeOrder.resultSummary || 'Results are not available yet.'}
                  </p>
                </div>
                {activeOrder.notes && (
                  <p className="text-xs text-slate-600">Notes: {activeOrder.notes}</p>
                )}
                <div className="pt-3 border-t border-slate-200 flex justify-end">
                  <button
                    type="button"
                    onClick={() => setActiveOrder(null)}
                    className="px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                  >
                    Close
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
