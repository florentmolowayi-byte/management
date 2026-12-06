import React, { useEffect, useState } from 'react';
import { Check, CheckCircle2, Edit2, Plus, Printer, Search, Wallet, X } from 'lucide-react';
import { api } from '../lib/api.ts';
import { AuthUser, SalaryRecord, StaffOption, SystemSettings, UserRole } from '../shared/types.ts';
import { StatusText } from './StatusText.tsx';

interface SalaryModuleProps {
  user: AuthUser;
  settings: SystemSettings;
}

const STATUS_FILTERS = ['All', 'Pending', 'Approved', 'Paid'];

export function SalaryModule({ user, settings }: SalaryModuleProps) {
  const [salaries, setSalaries] = useState<SalaryRecord[]>([]);
  const [staffOptions, setStaffOptions] = useState<StaffOption[]>([]);
  const [periodFilter, setPeriodFilter] = useState('All');
  const [statusFilter, setStatusFilter] = useState('All');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [showModal, setShowModal] = useState(false);
  const [editingRecord, setEditingRecord] = useState<SalaryRecord | null>(null);
  const [payslipRecord, setPayslipRecord] = useState<SalaryRecord | null>(null);
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const isAdmin = user.role === UserRole.ADMIN;
  const sym = settings.currencySymbol || '$';
  const currentMonth = new Date().toISOString().slice(0, 7);

  const [form, setForm] = useState({
    userId: '',
    payPeriod: currentMonth,
    baseSalary: '5500',
    allowances: '400',
    overtimePay: '0',
    deductions: '850',
    paymentMethod: 'Direct Deposit',
    status: 'Pending',
    notes: '',
  });

  async function loadAll() {
    setLoading(true);
    try {
      const [salData, staffData] = await Promise.all([
        api.get<SalaryRecord[]>('/api/salaries'),
        isAdmin ? api.get<StaffOption[]>('/api/attendance/staff') : Promise.resolve([] as StaffOption[]),
      ]);
      setSalaries(salData);
      setStaffOptions(staffData);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load payroll records.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
  }, []);

  function openNewModal() {
    setEditingRecord(null);
    setModalError(null);
    setForm({
      userId: String(staffOptions[0]?.id || ''),
      payPeriod: currentMonth,
      baseSalary: '5500',
      allowances: '400',
      overtimePay: '0',
      deductions: '850',
      paymentMethod: 'Direct Deposit',
      status: 'Pending',
      notes: '',
    });
    setShowModal(true);
  }

  function openEditModal(rec: SalaryRecord) {
    setEditingRecord(rec);
    setModalError(null);
    setForm({
      userId: String(rec.userId),
      payPeriod: rec.payPeriod,
      baseSalary: String(rec.baseSalary),
      allowances: String(rec.allowances),
      overtimePay: String(rec.overtimePay),
      deductions: String(rec.deductions),
      paymentMethod: rec.paymentMethod || 'Direct Deposit',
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
        await api.patch(`/api/salaries/${editingRecord.id}`, {
          baseSalary: Number(form.baseSalary),
          allowances: Number(form.allowances) || 0,
          overtimePay: Number(form.overtimePay) || 0,
          deductions: Number(form.deductions) || 0,
          paymentMethod: form.paymentMethod,
          status: form.status,
          notes: form.notes,
        });
      } else {
        await api.post('/api/salaries', {
          userId: Number(form.userId),
          payPeriod: form.payPeriod,
          baseSalary: Number(form.baseSalary),
          allowances: Number(form.allowances) || 0,
          overtimePay: Number(form.overtimePay) || 0,
          deductions: Number(form.deductions) || 0,
          paymentMethod: form.paymentMethod,
          notes: form.notes,
        });
      }
      setShowModal(false);
      await loadAll();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Unable to save payroll entry.');
    } finally {
      setSaving(false);
    }
  }

  async function quickStatus(id: number, status: 'Approved' | 'Paid') {
    setError(null);
    try {
      await api.patch(`/api/salaries/${id}`, { status });
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update payroll status.');
    }
  }

  const periods = Array.from(new Set(salaries.map((s) => s.payPeriod))).sort().reverse();
  const q = search.trim().toLowerCase();
  const filtered = salaries.filter((s) => {
    const matchesPeriod = periodFilter === 'All' || s.payPeriod === periodFilter;
    const matchesStatus = statusFilter === 'All' || s.status === statusFilter;
    const matchesSearch =
      !q ||
      s.staffName.toLowerCase().includes(q) ||
      s.staffRole.toLowerCase().includes(q) ||
      s.payrollCode.toLowerCase().includes(q);
    return matchesPeriod && matchesStatus && matchesSearch;
  });

  const totalNet = filtered.reduce((sum, s) => sum + s.netSalary, 0);
  const totalPaid = filtered.filter((s) => s.status === 'Paid').reduce((sum, s) => sum + s.netSalary, 0);
  const totalPending = filtered.filter((s) => s.status !== 'Paid').reduce((sum, s) => sum + s.netSalary, 0);

  const previewNet = Math.max(
    0,
    (Number(form.baseSalary) || 0) +
      (Number(form.allowances) || 0) +
      (Number(form.overtimePay) || 0) -
      (Number(form.deductions) || 0)
  );

  function fmt(n: number): string {
    return `${sym}${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }

  return (
    <div className="space-y-6">
      {/* KPI Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">
            {isAdmin ? 'Total Net Payroll (Filtered)' : 'My Total Net Pay (Filtered)'}
          </p>
          <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-slate-900">
            {fmt(totalNet)}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Disbursed / Paid</p>
          <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-teal-700">
            {fmt(totalPaid)}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4">
          <p className="text-xs text-slate-500">Pending / Approved</p>
          <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-amber-700">
            {fmt(totalPending)}
          </p>
        </div>
      </div>

      {/* Controls */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 flex-1">
          {isAdmin && (
            <div className="relative flex-1 max-w-xs">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search staff, role, code..."
                className="w-full pl-10 pr-4 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
              />
            </div>
          )}

          <select
            value={periodFilter}
            onChange={(e) => setPeriodFilter(e.target.value)}
            className="px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg font-mono"
          >
            <option value="All">All Pay Periods</option>
            {periods.map((p) => (
              <option key={p} value={p}>{p}</option>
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
            onClick={openNewModal}
            className="inline-flex items-center gap-2 px-4 py-2 bg-sky-700 hover:bg-sky-800 text-white text-sm font-medium rounded-lg whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Create Payroll Entry</span>
          </button>
        )}
      </div>

      {error && (
        <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-sm text-rose-700">
          {error}
        </div>
      )}

      {/* Payroll Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-8 space-y-3">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="h-12 bg-slate-100 rounded animate-pulse" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-12 text-center">
            <Wallet className="w-8 h-8 text-slate-300 mx-auto mb-2" />
            <p className="text-sm font-medium text-slate-900">No payroll records match your filter</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-500">
                  <th className="py-3 px-4">Code &amp; Period</th>
                  <th className="py-3 px-4">Staff Member</th>
                  <th className="py-3 px-4 text-right">Base</th>
                  <th className="py-3 px-4 text-right">Allow. &amp; OT</th>
                  <th className="py-3 px-4 text-right">Deductions</th>
                  <th className="py-3 px-4 text-right">Net Salary</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filtered.map((rec) => (
                  <tr key={rec.id} className="hover:bg-slate-50/70">
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      <p className="font-mono text-xs font-medium text-sky-700">{rec.payrollCode}</p>
                      <p className="text-xs font-mono text-slate-500 tabular-nums mt-0.5">{rec.payPeriod}</p>
                    </td>
                    <td className="py-3.5 px-4">
                      <p className="font-medium text-slate-900">{rec.staffName}</p>
                      <p className="text-xs text-slate-500 capitalize">{rec.staffRole}</p>
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                      {fmt(rec.baseSalary)}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono text-xs text-teal-700 tabular-nums whitespace-nowrap">
                      +{fmt(rec.allowances + rec.overtimePay)}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono text-xs text-rose-700 tabular-nums whitespace-nowrap">
                      -{fmt(rec.deductions)}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono text-sm font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                      {fmt(rec.netSalary)}
                    </td>
                    <td className="py-3.5 px-4">
                      <StatusText status={rec.status} />
                    </td>
                    <td className="py-3.5 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setPayslipRecord(rec)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          <span>Payslip</span>
                        </button>
                        {isAdmin && rec.status === 'Pending' && (
                          <button
                            type="button"
                            onClick={() => quickStatus(rec.id, 'Approved')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-sky-700 bg-sky-50 hover:bg-sky-100 rounded-md"
                          >
                            <Check className="w-3.5 h-3.5" />
                            <span>Approve</span>
                          </button>
                        )}
                        {isAdmin && rec.status !== 'Paid' && (
                          <button
                            type="button"
                            onClick={() => quickStatus(rec.id, 'Paid')}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-teal-700 bg-teal-50 hover:bg-teal-100 rounded-md"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Mark Paid</span>
                          </button>
                        )}
                        {isAdmin && (
                          <button
                            type="button"
                            onClick={() => openEditModal(rec)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-sky-700 hover:bg-sky-50 rounded-md"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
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

      {/* Create / Edit Payroll Modal */}
      {showModal && isAdmin && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between border-b border-slate-200 pb-4">
              <h3 className="text-lg font-semibold text-slate-900">
                {editingRecord ? `Edit Payroll · ${editingRecord.staffName}` : 'Create Payroll Entry'}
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
                    <label className="block text-xs font-medium text-slate-700 mb-1">Pay Period *</label>
                    <input
                      type="month"
                      required
                      value={form.payPeriod}
                      onChange={(e) => setForm({ ...form, payPeriod: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                    />
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Base Salary ({sym}) *</label>
                  <input
                    type="number"
                    required
                    min="0"
                    step="0.01"
                    value={form.baseSalary}
                    onChange={(e) => setForm({ ...form, baseSalary: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Allowances ({sym})</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={form.allowances}
                    onChange={(e) => setForm({ ...form, allowances: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Overtime Pay ({sym})</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={form.overtimePay}
                    onChange={(e) => setForm({ ...form, overtimePay: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Deductions / Tax ({sym})</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={form.deductions}
                    onChange={(e) => setForm({ ...form, deductions: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  />
                </div>
              </div>

              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between">
                <span className="text-xs font-medium text-slate-600">Calculated Net Salary</span>
                <span className="text-lg font-semibold font-mono tabular-nums text-slate-900">
                  {fmt(previewNet)}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Payment Method</label>
                  <select
                    value={form.paymentMethod}
                    onChange={(e) => setForm({ ...form, paymentMethod: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="Direct Deposit">Direct Deposit</option>
                    <option value="Bank Transfer">Bank Transfer</option>
                    <option value="Check">Check</option>
                  </select>
                </div>
                {editingRecord && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Status</label>
                    <select
                      value={form.status}
                      onChange={(e) => setForm({ ...form, status: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="Pending">Pending</option>
                      <option value="Approved">Approved</option>
                      <option value="Paid">Paid</option>
                    </select>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Notes</label>
                <textarea
                  rows={2}
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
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
                  {saving ? 'Saving...' : 'Save Payroll'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Printable Payslip Modal */}
      {payslipRecord && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-lg w-full p-6 space-y-5">
            <div className="flex items-start justify-between border-b border-slate-200 pb-4">
              <div className="flex items-center gap-3">
                <img
                  src="/assets/aistudio/YDU_LOGO-300x300_44ed2aa5.png"
                  alt="NEAR EAST HOSPİTOL logo"
                  className="w-9 h-9 object-contain shrink-0"
                />
                <div>
                  <h3 className="text-base font-bold text-slate-900">{settings.hospitalName}</h3>
                  <p className="text-xs text-slate-500">Official Staff Payslip · {payslipRecord.payPeriod}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPayslipRecord(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg print:hidden"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs bg-slate-50 border border-slate-200 rounded-xl p-4">
              <div>
                <p className="text-slate-500">Employee</p>
                <p className="font-semibold text-slate-900 mt-0.5">{payslipRecord.staffName}</p>
                <p className="text-slate-500 capitalize">{payslipRecord.staffRole}</p>
              </div>
              <div className="text-right">
                <p className="text-slate-500">Payroll Reference</p>
                <p className="font-mono font-semibold text-sky-700 mt-0.5">{payslipRecord.payrollCode}</p>
                <div className="mt-1 flex justify-end">
                  <StatusText status={payslipRecord.status} />
                </div>
              </div>
            </div>

            <div className="divide-y divide-slate-100 text-sm">
              <div className="py-2 flex justify-between">
                <span className="text-slate-600">Base Salary</span>
                <span className="font-mono tabular-nums text-slate-900">{fmt(payslipRecord.baseSalary)}</span>
              </div>
              <div className="py-2 flex justify-between">
                <span className="text-slate-600">Allowances</span>
                <span className="font-mono tabular-nums text-teal-700">+{fmt(payslipRecord.allowances)}</span>
              </div>
              <div className="py-2 flex justify-between">
                <span className="text-slate-600">Overtime Pay</span>
                <span className="font-mono tabular-nums text-teal-700">+{fmt(payslipRecord.overtimePay)}</span>
              </div>
              <div className="py-2 flex justify-between">
                <span className="text-slate-600">Tax &amp; Deductions</span>
                <span className="font-mono tabular-nums text-rose-700">-{fmt(payslipRecord.deductions)}</span>
              </div>
              <div className="py-3 flex justify-between font-semibold text-base">
                <span className="text-slate-900">Net Take-Home Pay</span>
                <span className="font-mono tabular-nums text-slate-900">{fmt(payslipRecord.netSalary)}</span>
              </div>
            </div>

            <div className="text-xs text-slate-500 space-y-1">
              <p>Payment Method: <span className="text-slate-700">{payslipRecord.paymentMethod || 'Direct Deposit'}</span></p>
              {payslipRecord.paidAt && (
                <p className="font-mono tabular-nums">Disbursed On: {payslipRecord.paidAt.slice(0, 10)}</p>
              )}
              {payslipRecord.notes && <p>Notes: {payslipRecord.notes}</p>}
            </div>

            <div className="pt-4 border-t border-slate-200 flex justify-end gap-2 print:hidden">
              <button
                type="button"
                onClick={() => setPayslipRecord(null)}
                className="px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-lg"
              >
                <Printer className="w-4 h-4" />
                <span>Print Payslip</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
