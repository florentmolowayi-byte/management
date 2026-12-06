import React, { useEffect, useState } from 'react';
import { CreditCard, Plus, Printer, Search, Trash2, X } from 'lucide-react';
import { api } from '../lib/api.ts';
import { AuthUser, Invoice, Patient, SystemSettings, UserRole } from '../shared/types.ts';
import { StatusText } from './StatusText.tsx';

interface BillingModuleProps {
  user: AuthUser;
  settings: SystemSettings;
}

export function BillingModule({ user, settings }: BillingModuleProps) {
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [patients, setPatients] = useState<Patient[]>([]);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [payInvoice, setPayInvoice] = useState<Invoice | null>(null);
  const [receiptInvoice, setReceiptInvoice] = useState<Invoice | null>(null);
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const [invoiceForm, setInvoiceForm] = useState({
    patientId: '',
    discountAmount: '0',
    dueDate: new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10),
    items: [{ description: 'Outpatient Consultation Fee', quantity: 1, unitPrice: 165 }],
  });

  const [paymentForm, setPaymentForm] = useState({
    amount: '',
    paymentMethod: 'Card',
    referenceCode: '',
  });

  const canManageBilling = user.role === UserRole.ADMIN || user.role === UserRole.RECEPTIONIST;
  const sym = settings.currencySymbol || '$';

  async function loadAll() {
    setLoading(true);
    try {
      const [invData, patData] = await Promise.all([
        api.get<Invoice[]>('/api/invoices'),
        api.get<Patient[]>('/api/patients'),
      ]);
      setInvoices(invData);
      setPatients(patData);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load billing records.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  function openCreateInvoice() {
    setModalError(null);
    setInvoiceForm({
      patientId: String(patients[0]?.id || ''),
      discountAmount: '0',
      dueDate: new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10),
      items: [{ description: 'Outpatient Consultation Fee', quantity: 1, unitPrice: 165 }],
    });
    setShowCreateModal(true);
  }

  function addItemRow() {
    setInvoiceForm((prev) => ({
      ...prev,
      items: [...prev.items, { description: '', quantity: 1, unitPrice: 0 }],
    }));
  }

  function removeItemRow(idx: number) {
    setInvoiceForm((prev) => ({
      ...prev,
      items: prev.items.filter((_, i) => i !== idx),
    }));
  }

  async function handleCreateInvoice(e: React.FormEvent) {
    e.preventDefault();
    setModalError(null);
    setSaving(true);
    try {
      await api.post('/api/invoices', {
        patientId: Number(invoiceForm.patientId),
        discountAmount: Number(invoiceForm.discountAmount || 0),
        dueDate: invoiceForm.dueDate,
        items: invoiceForm.items,
      });
      setShowCreateModal(false);
      await loadAll();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Failed to create invoice.');
    } finally {
      setSaving(false);
    }
  }

  async function handleRecordPayment(e: React.FormEvent) {
    e.preventDefault();
    if (!payInvoice) return;
    setModalError(null);
    setSaving(true);
    try {
      await api.post(`/api/invoices/${payInvoice.id}/payments`, {
        amount: Number(paymentForm.amount),
        paymentMethod: paymentForm.paymentMethod,
        referenceCode: paymentForm.referenceCode,
      });
      setPayInvoice(null);
      await loadAll();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Failed to record payment.');
    } finally {
      setSaving(false);
    }
  }

  const filtered = invoices.filter((inv) => {
    const matchesStatus = statusFilter === 'All' || inv.status === statusFilter;
    const q = search.trim().toLowerCase();
    const matchesSearch =
      !q ||
      inv.invoiceNumber.toLowerCase().includes(q) ||
      inv.patientName.toLowerCase().includes(q) ||
      inv.patientCode.toLowerCase().includes(q);
    return matchesStatus && matchesSearch;
  });

  const totalBilled = invoices.reduce((sum, i) => sum + i.totalAmount, 0);
  const totalCollected = invoices.reduce((sum, i) => sum + i.paidAmount, 0);
  const totalOutstanding = Math.max(0, totalBilled - totalCollected);

  return (
    <div className="space-y-6">
      {/* Summary Metrics */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Total Billed</p>
          <p className="mt-2 text-2xl font-semibold text-slate-900 font-mono tabular-nums">
            {sym}{totalBilled.toFixed(2)}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Payments Collected</p>
          <p className="mt-2 text-2xl font-semibold text-teal-700 font-mono tabular-nums">
            {sym}{totalCollected.toFixed(2)}
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Outstanding Balance</p>
          <p className="mt-2 text-2xl font-semibold text-amber-700 font-mono tabular-nums">
            {sym}{totalOutstanding.toFixed(2)}
          </p>
        </div>
      </div>

      {/* Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex flex-col sm:flex-row gap-3 flex-1">
          <div className="relative flex-1 max-w-xs">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search invoice # or patient..."
              className="w-full pl-10 pr-4 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
            />
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
            {['All', 'Unpaid', 'Partially Paid', 'Paid'].map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  statusFilter === st ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                }`}
              >
                {st}
              </button>
            ))}
          </div>
        </div>

        {canManageBilling && (
          <button
            type="button"
            onClick={openCreateInvoice}
            className="inline-flex items-center gap-2 px-4 py-2 bg-sky-700 hover:bg-sky-800 text-white text-sm font-medium rounded-lg whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Generate Invoice</span>
          </button>
        )}
      </div>

      {error && <div className="p-4 bg-rose-50 border border-rose-200 rounded-xl text-sm text-rose-700">{error}</div>}

      {/* Invoices Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-8 space-y-3">
            {[1, 2, 3].map((n) => (
              <div key={n} className="h-12 bg-slate-100 rounded animate-pulse" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-12 text-center text-sm text-slate-500">
            No invoices found for the selected criteria.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-500">
                  <th className="py-3 px-4">Invoice #</th>
                  <th className="py-3 px-4">Patient</th>
                  <th className="py-3 px-4">Total</th>
                  <th className="py-3 px-4">Paid</th>
                  <th className="py-3 px-4">Balance</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filtered.map((inv) => {
                  const balance = Math.max(0, inv.totalAmount - inv.paidAmount);
                  return (
                    <tr key={inv.id} className="hover:bg-slate-50/70">
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <p className="font-mono text-xs font-semibold text-sky-700">{inv.invoiceNumber}</p>
                        <p className="text-xs font-mono text-slate-500">Due {inv.dueDate}</p>
                      </td>
                      <td className="py-3.5 px-4">
                        <p className="font-medium text-slate-900">{inv.patientName}</p>
                        <p className="text-xs font-mono text-slate-500">{inv.patientCode}</p>
                      </td>
                      <td className="py-3.5 px-4 font-mono text-sm text-slate-900 tabular-nums">
                        {sym}{inv.totalAmount.toFixed(2)}
                      </td>
                      <td className="py-3.5 px-4 font-mono text-sm text-teal-700 tabular-nums">
                        {sym}{inv.paidAmount.toFixed(2)}
                      </td>
                      <td className="py-3.5 px-4 font-mono text-sm text-slate-700 tabular-nums">
                        {sym}{balance.toFixed(2)}
                      </td>
                      <td className="py-3.5 px-4">
                        <StatusText status={inv.status} />
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          {canManageBilling && balance > 0.01 && (
                            <button
                              type="button"
                              onClick={() => {
                                setModalError(null);
                                setPaymentForm({
                                  amount: balance.toFixed(2),
                                  paymentMethod: 'Card',
                                  referenceCode: '',
                                });
                                setPayInvoice(inv);
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-teal-700 bg-teal-50 hover:bg-teal-100 rounded-md"
                            >
                              <CreditCard className="w-3.5 h-3.5" />
                              <span>Record Payment</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setReceiptInvoice(inv)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md"
                          >
                            <Printer className="w-3.5 h-3.5" />
                            <span>Receipt</span>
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

      {/* Create Invoice Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between border-b border-slate-200 pb-4">
              <h3 className="text-lg font-semibold text-slate-900">Generate Patient Invoice</h3>
              <button type="button" onClick={() => setShowCreateModal(false)} className="p-1.5 text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            {modalError && <div className="mt-4 p-3 rounded-lg bg-rose-50 border border-rose-200 text-sm text-rose-700">{modalError}</div>}
            <form onSubmit={handleCreateInvoice} className="mt-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Patient *</label>
                  <select
                    required
                    value={invoiceForm.patientId}
                    onChange={(e) => setInvoiceForm({ ...invoiceForm, patientId: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {patients.map((p) => (
                      <option key={p.id} value={String(p.id)}>
                        {p.firstName} {p.lastName} ({p.patientCode})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Due Date *</label>
                  <input
                    type="date"
                    required
                    value={invoiceForm.dueDate}
                    onChange={(e) => setInvoiceForm({ ...invoiceForm, dueDate: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>

              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium text-slate-700">Line Items</label>
                  <button
                    type="button"
                    onClick={addItemRow}
                    className="text-xs font-medium text-sky-700 hover:text-sky-800"
                  >
                    + Add Charge
                  </button>
                </div>
                {invoiceForm.items.map((item, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                    <input
                      type="text"
                      required
                      placeholder="Service description"
                      value={item.description}
                      onChange={(e) => {
                        const next = [...invoiceForm.items];
                        next[idx].description = e.target.value;
                        setInvoiceForm({ ...invoiceForm, items: next });
                      }}
                      className="col-span-6 px-3 py-2 text-sm border border-slate-300 rounded-lg"
                    />
                    <input
                      type="number"
                      min="1"
                      required
                      value={item.quantity}
                      onChange={(e) => {
                        const next = [...invoiceForm.items];
                        next[idx].quantity = Number(e.target.value);
                        setInvoiceForm({ ...invoiceForm, items: next });
                      }}
                      className="col-span-2 px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                    />
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      required
                      value={item.unitPrice}
                      onChange={(e) => {
                        const next = [...invoiceForm.items];
                        next[idx].unitPrice = Number(e.target.value);
                        setInvoiceForm({ ...invoiceForm, items: next });
                      }}
                      className="col-span-3 px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                    />
                    <button
                      type="button"
                      disabled={invoiceForm.items.length <= 1}
                      onClick={() => removeItemRow(idx)}
                      className="col-span-1 p-2 text-slate-400 hover:text-rose-600 disabled:opacity-30"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>

              <div className="w-48">
                <label className="block text-xs font-medium text-slate-700 mb-1">Discount ({sym})</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={invoiceForm.discountAmount}
                  onChange={(e) => setInvoiceForm({ ...invoiceForm, discountAmount: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                />
              </div>

              <div className="pt-4 border-t border-slate-200 flex justify-end gap-3">
                <button type="button" onClick={() => setShowCreateModal(false)} className="px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 rounded-lg">Cancel</button>
                <button type="submit" disabled={saving} className="px-4 py-2 text-sm font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-lg">
                  {saving ? 'Generating...' : 'Create Invoice'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Record Payment Modal */}
      {payInvoice && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-6">
            <div className="flex items-center justify-between border-b border-slate-200 pb-4">
              <h3 className="text-lg font-semibold text-slate-900">Record Payment · {payInvoice.invoiceNumber}</h3>
              <button type="button" onClick={() => setPayInvoice(null)} className="p-1.5 text-slate-400 hover:text-slate-700">
                <X className="w-5 h-5" />
              </button>
            </div>
            {modalError && <div className="mt-4 p-3 rounded-lg bg-rose-50 border border-rose-200 text-sm text-rose-700">{modalError}</div>}
            <form onSubmit={handleRecordPayment} className="mt-5 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Payment Amount ({sym}) *</label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={paymentForm.amount}
                  onChange={(e) => setPaymentForm({ ...paymentForm, amount: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Payment Method *</label>
                <select
                  value={paymentForm.paymentMethod}
                  onChange={(e) => setPaymentForm({ ...paymentForm, paymentMethod: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="Card">Card</option>
                  <option value="Cash">Cash</option>
                  <option value="Bank Transfer">Bank Transfer</option>
                  <option value="Insurance">Insurance Claim</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Reference / Transaction Code</label>
                <input
                  type="text"
                  value={paymentForm.referenceCode}
                  onChange={(e) => setPaymentForm({ ...paymentForm, referenceCode: e.target.value })}
                  placeholder="TXN-48291"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                />
              </div>
              <div className="pt-3 border-t border-slate-200 flex justify-end gap-3">
                <button type="button" onClick={() => setPayInvoice(null)} className="px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 rounded-lg">Cancel</button>
                <button type="submit" disabled={saving} className="px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg">
                  {saving ? 'Recording...' : 'Confirm Payment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Printable Receipt Modal */}
      {receiptInvoice && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-xl w-full max-h-[90vh] overflow-y-auto p-8 printable-receipt">
            <div className="flex items-start justify-between border-b border-slate-200 pb-5">
              <div>
                <h3 className="text-xl font-bold text-slate-900">{settings.hospitalName}</h3>
                <p className="text-xs text-slate-500 mt-1">{settings.hospitalAddress}</p>
                <p className="text-xs text-slate-500">{settings.hospitalPhone} · {settings.hospitalEmail}</p>
              </div>
              <div className="text-right">
                <p className="text-xs font-medium text-slate-500">OFFICIAL RECEIPT</p>
                <p className="text-base font-mono font-bold text-sky-700 mt-0.5">{receiptInvoice.invoiceNumber}</p>
                <p className="text-xs font-mono text-slate-500 mt-0.5">
                  Issued {new Date(receiptInvoice.createdAt).toLocaleDateString('en-US')}
                </p>
              </div>
            </div>

            <div className="mt-5 flex items-center justify-between text-sm">
              <div>
                <p className="text-xs text-slate-500">Billed To</p>
                <p className="font-semibold text-slate-900">{receiptInvoice.patientName}</p>
                <p className="text-xs font-mono text-slate-500">{receiptInvoice.patientCode}</p>
              </div>
              <div className="text-right">
                <p className="text-xs text-slate-500">Status</p>
                <p className="font-semibold text-slate-900">{receiptInvoice.status}</p>
              </div>
            </div>

            <table className="w-full mt-6 text-left border-collapse text-sm">
              <thead>
                <tr className="border-y border-slate-200 text-xs text-slate-500">
                  <th className="py-2">Description</th>
                  <th className="py-2 text-right">Qty</th>
                  <th className="py-2 text-right">Unit</th>
                  <th className="py-2 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {receiptInvoice.items.map((item, idx) => (
                  <tr key={idx}>
                    <td className="py-2.5 text-slate-800">{item.description}</td>
                    <td className="py-2.5 text-right font-mono tabular-nums">{item.quantity}</td>
                    <td className="py-2.5 text-right font-mono tabular-nums">{sym}{item.unitPrice.toFixed(2)}</td>
                    <td className="py-2.5 text-right font-mono tabular-nums font-medium">{sym}{item.amount.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="mt-4 pt-4 border-t border-slate-200 space-y-1.5 text-sm">
              <div className="flex justify-between text-slate-600">
                <span>Subtotal</span>
                <span className="font-mono tabular-nums">{sym}{receiptInvoice.subtotal.toFixed(2)}</span>
              </div>
              {receiptInvoice.discountAmount > 0 && (
                <div className="flex justify-between text-slate-600">
                  <span>Discount</span>
                  <span className="font-mono tabular-nums">-{sym}{receiptInvoice.discountAmount.toFixed(2)}</span>
                </div>
              )}
              {receiptInvoice.taxAmount > 0 && (
                <div className="flex justify-between text-slate-600">
                  <span>Tax</span>
                  <span className="font-mono tabular-nums">{sym}{receiptInvoice.taxAmount.toFixed(2)}</span>
                </div>
              )}
              <div className="flex justify-between font-semibold text-slate-900 text-base pt-1">
                <span>Total Billed</span>
                <span className="font-mono tabular-nums">{sym}{receiptInvoice.totalAmount.toFixed(2)}</span>
              </div>
              <div className="flex justify-between text-teal-700 font-medium">
                <span>Total Paid</span>
                <span className="font-mono tabular-nums">{sym}{receiptInvoice.paidAmount.toFixed(2)}</span>
              </div>
              <div className="flex justify-between text-slate-900 font-semibold">
                <span>Remaining Balance</span>
                <span className="font-mono tabular-nums">
                  {sym}{Math.max(0, receiptInvoice.totalAmount - receiptInvoice.paidAmount).toFixed(2)}
                </span>
              </div>
            </div>

            {receiptInvoice.payments.length > 0 && (
              <div className="mt-6 pt-4 border-t border-slate-200">
                <p className="text-xs font-medium text-slate-500 mb-2">Payment Transactions</p>
                <div className="space-y-1.5 text-xs">
                  {receiptInvoice.payments.map((pay) => (
                    <div key={pay.id} className="flex justify-between text-slate-700">
                      <span>
                        <span className="font-mono font-medium">{pay.receiptNumber}</span> · {pay.paymentMethod}
                        {pay.referenceCode ? ` (${pay.referenceCode})` : ''}
                      </span>
                      <span className="font-mono tabular-nums font-medium">{sym}{pay.amount.toFixed(2)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="mt-6 pt-4 border-t border-slate-200 flex justify-end gap-3 no-print">
              <button
                type="button"
                onClick={() => setReceiptInvoice(null)}
                className="px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-lg"
              >
                <Printer className="w-4 h-4" />
                <span>Print Receipt</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
