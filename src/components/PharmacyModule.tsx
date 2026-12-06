import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  Edit2,
  Package,
  PackagePlus,
  Pill,
  Plus,
  Search,
  X,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import { AuthUser, Medication, Prescription, UserRole } from '../shared/types.ts';
import { StatusText } from './StatusText.tsx';

interface PharmacyModuleProps {
  user: AuthUser;
  currencySymbol: string;
}

const CATEGORIES = [
  'General',
  'Cardiovascular',
  'Endocrinology',
  'Antibiotic',
  'Respiratory',
  'Gastrointestinal',
  'Analgesic',
  'Pediatric',
];

const DOSAGE_FORMS = [
  'Tablet',
  'Capsule',
  'Delayed-Release Capsule',
  'HFA Inhaler',
  'Syrup',
  'Injection',
  'Topical Cream',
  'Drops',
];

export function PharmacyModule({ user, currencySymbol }: PharmacyModuleProps) {
  const isPatient = user.role === UserRole.PATIENT;
  const isAdmin = user.role === UserRole.ADMIN;
  const canDispense = user.role === UserRole.ADMIN || user.role === UserRole.NURSE;
  const canAdjustStock = user.role === UserRole.ADMIN || user.role === UserRole.NURSE;

  const [subTab, setSubTab] = useState<'prescriptions' | 'inventory'>('prescriptions');
  const [medications, setMedications] = useState<Medication[]>([]);
  const [prescriptions, setPrescriptions] = useState<Prescription[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Filters
  const [rxSearch, setRxSearch] = useState('');
  const [rxStatusFilter, setRxStatusFilter] = useState<string>('All');
  const [medSearch, setMedSearch] = useState('');
  const [stockFilter, setStockFilter] = useState<string>('All');

  // Modals
  const [showMedModal, setShowMedModal] = useState(false);
  const [editingMed, setEditingMed] = useState<Medication | null>(null);
  const [restockMed, setRestockMed] = useState<Medication | null>(null);
  const [dispenseRx, setDispenseRx] = useState<Prescription | null>(null);
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const [medForm, setMedForm] = useState({
    name: '',
    genericName: '',
    category: 'General',
    dosageForm: 'Tablet',
    strength: '',
    unitPrice: '15.00',
    stockQuantity: '100',
    reorderLevel: '20',
  });

  const [restockForm, setRestockForm] = useState({
    mode: 'add' as 'add' | 'set',
    quantity: '50',
  });

  const [dispenseQty, setDispenseQty] = useState('1');

  async function loadPharmacyData() {
    setLoading(true);
    try {
      if (isPatient) {
        const rxData = await api.get<Prescription[]>('/api/pharmacy/prescriptions');
        setPrescriptions(rxData);
      } else {
        const [rxData, medData] = await Promise.all([
          api.get<Prescription[]>('/api/pharmacy/prescriptions'),
          api.get<Medication[]>('/api/medications'),
        ]);
        setPrescriptions(rxData);
        setMedications(medData);
      }
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load pharmacy records.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadPharmacyData();
  }, [isPatient]);

  function openNewMedModal() {
    setEditingMed(null);
    setModalError(null);
    setMedForm({
      name: '',
      genericName: '',
      category: 'General',
      dosageForm: 'Tablet',
      strength: '',
      unitPrice: '15.00',
      stockQuantity: '100',
      reorderLevel: '20',
    });
    setShowMedModal(true);
  }

  function openEditMedModal(med: Medication) {
    setEditingMed(med);
    setModalError(null);
    setMedForm({
      name: med.name,
      genericName: med.genericName,
      category: med.category || 'General',
      dosageForm: med.dosageForm,
      strength: med.strength,
      unitPrice: String(med.unitPrice),
      stockQuantity: String(med.stockQuantity),
      reorderLevel: String(med.reorderLevel),
    });
    setShowMedModal(true);
  }

  async function handleSaveMedication(e: React.FormEvent) {
    e.preventDefault();
    setModalError(null);
    setNotice(null);
    setSaving(true);
    try {
      const payload = {
        name: medForm.name,
        genericName: medForm.genericName,
        category: medForm.category,
        dosageForm: medForm.dosageForm,
        strength: medForm.strength,
        unitPrice: Number(medForm.unitPrice),
        stockQuantity: Number(medForm.stockQuantity),
        reorderLevel: Number(medForm.reorderLevel),
      };
      if (editingMed) {
        await api.put(`/api/medications/${editingMed.id}`, payload);
        setNotice(`Updated ${medForm.name} in pharmacy inventory.`);
      } else {
        await api.post('/api/medications', payload);
        setNotice(`Added ${medForm.name} to pharmacy inventory.`);
      }
      setShowMedModal(false);
      await loadPharmacyData();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Failed to save medication.');
    } finally {
      setSaving(false);
    }
  }

  async function handleRestockSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!restockMed) return;
    setModalError(null);
    setNotice(null);
    setSaving(true);
    try {
      await api.patch(`/api/medications/${restockMed.id}/stock`, {
        mode: restockForm.mode,
        quantity: Number(restockForm.quantity),
      });
      setNotice(`Updated stock level for ${restockMed.name}.`);
      setRestockMed(null);
      await loadPharmacyData();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Failed to adjust stock.');
    } finally {
      setSaving(false);
    }
  }

  async function handleDispenseSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!dispenseRx) return;
    setModalError(null);
    setNotice(null);
    setSaving(true);
    try {
      await api.patch(`/api/pharmacy/prescriptions/${dispenseRx.id}/dispense`, {
        quantityDispensed: Number(dispenseQty),
      });
      setNotice(`Dispensed ${dispenseRx.medicationName} for ${dispenseRx.patientName}.`);
      setDispenseRx(null);
      await loadPharmacyData();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Failed to dispense prescription.');
    } finally {
      setSaving(false);
    }
  }

  const activeRxCount = prescriptions.filter((r) => r.status === 'Active').length;
  const dispensedRxCount = prescriptions.filter((r) => r.status === 'Dispensed').length;
  const lowStockCount = medications.filter(
    (m) => m.stockStatus === 'Low Stock' || m.stockStatus === 'Out of Stock'
  ).length;

  const filteredPrescriptions = prescriptions.filter((rx) => {
    const matchesStatus = rxStatusFilter === 'All' || rx.status === rxStatusFilter;
    const q = rxSearch.trim().toLowerCase();
    const matchesSearch =
      !q ||
      (rx.patientName || '').toLowerCase().includes(q) ||
      (rx.patientCode || '').toLowerCase().includes(q) ||
      rx.medicationName.toLowerCase().includes(q) ||
      (rx.doctorName || '').toLowerCase().includes(q);
    return matchesStatus && matchesSearch;
  });

  const filteredMedications = medications.filter((m) => {
    const matchesStock = stockFilter === 'All' || m.stockStatus === stockFilter;
    const q = medSearch.trim().toLowerCase();
    const matchesSearch =
      !q ||
      m.name.toLowerCase().includes(q) ||
      m.genericName.toLowerCase().includes(q) ||
      (m.category || '').toLowerCase().includes(q);
    return matchesStock && matchesSearch;
  });

  return (
    <div className="space-y-6">
      {/* KPI Summary Strip */}
      <div className={`grid grid-cols-1 sm:grid-cols-2 ${isPatient ? 'lg:grid-cols-3' : 'lg:grid-cols-4'} gap-4`}>
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-slate-500">
                {isPatient ? 'Active Prescriptions' : 'Pending Dispense Queue'}
              </p>
              <p className="mt-2 text-3xl font-semibold text-slate-900 font-mono tabular-nums">
                {activeRxCount}
              </p>
            </div>
            <div className="w-9 h-9 rounded-lg bg-sky-50 text-sky-700 flex items-center justify-center shrink-0">
              <ClipboardList className="w-4 h-4" />
            </div>
          </div>
          <p className="mt-3 text-xs text-slate-500">Ready for pharmacy fulfillment</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-slate-500">Dispensed Prescriptions</p>
              <p className="mt-2 text-3xl font-semibold text-teal-700 font-mono tabular-nums">
                {dispensedRxCount}
              </p>
            </div>
            <div className="w-9 h-9 rounded-lg bg-teal-50 text-teal-700 flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-4 h-4" />
            </div>
          </div>
          <p className="mt-3 text-xs text-slate-500">Fulfilled &amp; logged</p>
        </div>

        {isPatient ? (
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-medium text-slate-500">Total Prescriptions</p>
                <p className="mt-2 text-3xl font-semibold text-slate-900 font-mono tabular-nums">
                  {prescriptions.length}
                </p>
              </div>
              <div className="w-9 h-9 rounded-lg bg-slate-100 text-slate-700 flex items-center justify-center shrink-0">
                <Pill className="w-4 h-4" />
              </div>
            </div>
            <p className="mt-3 text-xs text-slate-500">Complete medication history</p>
          </div>
        ) : (
          <>
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-medium text-slate-500">Catalog Medications</p>
                  <p className="mt-2 text-3xl font-semibold text-slate-900 font-mono tabular-nums">
                    {medications.length}
                  </p>
                </div>
                <div className="w-9 h-9 rounded-lg bg-sky-50 text-sky-700 flex items-center justify-center shrink-0">
                  <Package className="w-4 h-4" />
                </div>
              </div>
              <p className="mt-3 text-xs text-slate-500">Active hospital formulary items</p>
            </div>

            <button
              type="button"
              onClick={() => {
                setSubTab('inventory');
                setStockFilter(lowStockCount > 0 ? 'Low Stock' : 'All');
              }}
              className="text-left bg-white border border-slate-200 hover:border-amber-300 rounded-xl p-5 transition-colors"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-medium text-slate-500">Low / Out of Stock</p>
                  <p className={`mt-2 text-3xl font-semibold font-mono tabular-nums ${lowStockCount > 0 ? 'text-amber-700' : 'text-slate-900'}`}>
                    {lowStockCount}
                  </p>
                </div>
                <div className="w-9 h-9 rounded-lg bg-amber-50 text-amber-700 flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-4 h-4" />
                </div>
              </div>
              <p className="mt-3 text-xs text-slate-500">
                {lowStockCount > 0 ? 'Click to review reorder alerts' : 'All items above reorder level'}
              </p>
            </button>
          </>
        )}
      </div>

      {/* Sub-navigation & Primary Action */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        {!isPatient ? (
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
            <button
              type="button"
              onClick={() => setSubTab('prescriptions')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                subTab === 'prescriptions' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ClipboardList className="w-3.5 h-3.5" />
              <span>Prescriptions Queue ({prescriptions.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setSubTab('inventory')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                subTab === 'inventory' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Package className="w-3.5 h-3.5" />
              <span>Medication Inventory ({medications.length})</span>
            </button>
          </div>
        ) : (
          <div />
        )}

        {isAdmin && subTab === 'inventory' && (
          <button
            type="button"
            onClick={openNewMedModal}
            className="inline-flex items-center gap-2 px-4 py-2 bg-sky-700 hover:bg-sky-800 text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>Add Medication</span>
          </button>
        )}
      </div>

      {error && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-xl text-sm text-rose-700">
          {error}
        </div>
      )}
      {notice && (
        <div className="p-4 bg-teal-50 border border-teal-200 rounded-xl text-sm text-teal-800 flex items-center justify-between gap-4">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="text-teal-700 hover:text-teal-900">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {loading ? (
        <div className="bg-white border border-slate-200 rounded-xl p-8 space-y-3">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="h-12 bg-slate-100 rounded animate-pulse" />
          ))}
        </div>
      ) : subTab === 'prescriptions' || isPatient ? (
        <div className="space-y-4">
          {/* Filter Bar */}
          <div className="flex flex-col lg:flex-row lg:items-center gap-3">
            <div className="relative flex-1 max-w-sm">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={rxSearch}
                onChange={(e) => setRxSearch(e.target.value)}
                placeholder={isPatient ? 'Search medication or doctor...' : 'Search patient, MRN, medication, doctor...'}
                className="w-full pl-10 pr-4 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
              />
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit overflow-x-auto">
              {['All', 'Active', 'Dispensed', 'Completed'].map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setRxStatusFilter(st)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    rxStatusFilter === st ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>

          {/* Prescriptions Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {filteredPrescriptions.length === 0 ? (
              <div className="p-12 text-center">
                <Pill className="w-8 h-8 text-slate-300 mx-auto mb-2" />
                <p className="text-sm font-medium text-slate-900">No prescriptions found</p>
                <p className="text-xs text-slate-500 mt-1">
                  {isPatient
                    ? 'Prescriptions issued during your consultations will appear here.'
                    : 'Adjust your filter or issue a prescription from Medical Records (EMR).'}
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-500">
                      <th className="py-3 px-4">Prescribed</th>
                      {!isPatient && <th className="py-3 px-4">Patient</th>}
                      <th className="py-3 px-4">Medication</th>
                      <th className="py-3 px-4">Regimen &amp; Instructions</th>
                      <th className="py-3 px-4">Prescriber</th>
                      {!isPatient && <th className="py-3 px-4">Stock</th>}
                      <th className="py-3 px-4">Status</th>
                      {canDispense && <th className="py-3 px-4 text-right">Action</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {filteredPrescriptions.map((rx) => (
                      <tr key={rx.id} className="hover:bg-slate-50/70">
                        <td className="py-3.5 px-4 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                          {new Date(rx.prescribedAt).toLocaleDateString('en-US', {
                            month: 'short',
                            day: 'numeric',
                            year: 'numeric',
                          })}
                        </td>
                        {!isPatient && (
                          <td className="py-3.5 px-4">
                            <p className="font-medium text-slate-900">{rx.patientName}</p>
                            <p className="text-xs font-mono text-slate-500">{rx.patientCode}</p>
                          </td>
                        )}
                        <td className="py-3.5 px-4">
                          <p className="font-medium text-slate-900">{rx.medicationName}</p>
                          <p className="text-xs text-slate-500">
                            {rx.strength} · {rx.dosageForm}
                          </p>
                        </td>
                        <td className="py-3.5 px-4 text-xs text-slate-700 max-w-xs">
                          <p className="font-medium text-slate-900">
                            {rx.dosage} · {rx.frequency} · {rx.duration}
                          </p>
                          <p className="text-slate-500 mt-0.5 line-clamp-2">
                            {rx.instructions || 'Take as directed'}
                          </p>
                        </td>
                        <td className="py-3.5 px-4 text-xs text-slate-700 whitespace-nowrap">
                          {rx.doctorName}
                        </td>
                        {!isPatient && (
                          <td className="py-3.5 px-4 font-mono text-xs tabular-nums whitespace-nowrap">
                            <span
                              className={
                                (rx.medicationStockQuantity ?? 0) <= 0
                                  ? 'text-rose-700 font-medium'
                                  : rx.medicationStockStatus === 'Low Stock'
                                    ? 'text-amber-700 font-medium'
                                    : 'text-slate-700'
                              }
                            >
                              {rx.medicationStockQuantity ?? 0} units
                            </span>
                          </td>
                        )}
                        <td className="py-3.5 px-4">
                          <StatusText status={rx.status} />
                          {rx.dispensedAt && (
                            <p className="text-[11px] text-slate-400 mt-0.5 whitespace-nowrap">
                              by {rx.dispensedByName || 'Staff'}
                            </p>
                          )}
                        </td>
                        {canDispense && (
                          <td className="py-3.5 px-4 text-right whitespace-nowrap">
                            {rx.status === 'Active' ? (
                              <button
                                type="button"
                                disabled={(rx.medicationStockQuantity ?? 0) <= 0}
                                onClick={() => {
                                  setModalError(null);
                                  setDispenseQty('1');
                                  setDispenseRx(rx);
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-teal-700 bg-teal-50 hover:bg-teal-100 disabled:opacity-40 disabled:cursor-not-allowed rounded-md transition-colors whitespace-nowrap"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Dispense</span>
                              </button>
                            ) : (
                              <span className="text-xs text-slate-400">—</span>
                            )}
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Inventory Filter Bar */}
          <div className="flex flex-col lg:flex-row lg:items-center gap-3">
            <div className="relative flex-1 max-w-sm">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={medSearch}
                onChange={(e) => setMedSearch(e.target.value)}
                placeholder="Search medication, generic name, category..."
                className="w-full pl-10 pr-4 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
              />
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit overflow-x-auto">
              {['All', 'In Stock', 'Low Stock', 'Out of Stock'].map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStockFilter(st)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    stockFilter === st ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>

          {/* Inventory Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            {filteredMedications.length === 0 ? (
              <div className="p-12 text-center text-sm text-slate-500">
                No medications match your current search or stock filter.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-500">
                      <th className="py-3 px-4">Medication</th>
                      <th className="py-3 px-4">Category</th>
                      <th className="py-3 px-4">Form &amp; Strength</th>
                      <th className="py-3 px-4 text-right">Unit Price</th>
                      <th className="py-3 px-4 text-right">On Hand</th>
                      <th className="py-3 px-4 text-right">Reorder At</th>
                      <th className="py-3 px-4">Stock Status</th>
                      {(isAdmin || canAdjustStock) && <th className="py-3 px-4 text-right">Actions</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-sm">
                    {filteredMedications.map((med) => (
                      <tr key={med.id} className="hover:bg-slate-50/70">
                        <td className="py-3.5 px-4">
                          <p className="font-medium text-slate-900">{med.name}</p>
                          <p className="text-xs text-slate-500">{med.genericName}</p>
                        </td>
                        <td className="py-3.5 px-4 text-xs text-slate-700">{med.category}</td>
                        <td className="py-3.5 px-4 text-xs text-slate-700 whitespace-nowrap">
                          {med.dosageForm} · <span className="font-mono">{med.strength}</span>
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono text-sm text-slate-900 tabular-nums">
                          {currencySymbol}{med.unitPrice.toFixed(2)}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono text-sm font-medium text-slate-900 tabular-nums">
                          {med.stockQuantity}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono text-xs text-slate-500 tabular-nums">
                          {med.reorderLevel}
                        </td>
                        <td className="py-3.5 px-4">
                          <StatusText status={med.stockStatus} />
                        </td>
                        {(isAdmin || canAdjustStock) && (
                          <td className="py-3.5 px-4 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              {canAdjustStock && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setModalError(null);
                                    setRestockForm({ mode: 'add', quantity: '50' });
                                    setRestockMed(med);
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-teal-700 bg-teal-50 hover:bg-teal-100 rounded-md transition-colors"
                                >
                                  <PackagePlus className="w-3.5 h-3.5" />
                                  <span>Restock</span>
                                </button>
                              )}
                              {isAdmin && (
                                <button
                                  type="button"
                                  onClick={() => openEditMedModal(med)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-sky-700 hover:bg-sky-50 rounded-md transition-colors"
                                >
                                  <Edit2 className="w-3.5 h-3.5" />
                                  <span>Edit</span>
                                </button>
                              )}
                            </div>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Add / Edit Medication Modal */}
      {showMedModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between border-b border-slate-200 pb-4">
              <h3 className="text-lg font-semibold text-slate-900">
                {editingMed ? `Edit Medication · ${editingMed.name}` : 'Add Medication to Inventory'}
              </h3>
              <button
                type="button"
                onClick={() => setShowMedModal(false)}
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

            <form onSubmit={handleSaveMedication} className="mt-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Brand / Display Name *</label>
                  <input
                    type="text"
                    required
                    value={medForm.name}
                    onChange={(e) => setMedForm({ ...medForm, name: e.target.value })}
                    placeholder="e.g., Losartan"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Generic Name *</label>
                  <input
                    type="text"
                    required
                    value={medForm.genericName}
                    onChange={(e) => setMedForm({ ...medForm, genericName: e.target.value })}
                    placeholder="e.g., Losartan Potassium"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Category *</label>
                  <select
                    value={medForm.category}
                    onChange={(e) => setMedForm({ ...medForm, category: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>{cat}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Dosage Form *</label>
                  <select
                    value={medForm.dosageForm}
                    onChange={(e) => setMedForm({ ...medForm, dosageForm: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    {DOSAGE_FORMS.map((form) => (
                      <option key={form} value={form}>{form}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Strength *</label>
                  <input
                    type="text"
                    required
                    value={medForm.strength}
                    onChange={(e) => setMedForm({ ...medForm, strength: e.target.value })}
                    placeholder="e.g., 50 mg"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Unit Price ({currencySymbol}) *</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    value={medForm.unitPrice}
                    onChange={(e) => setMedForm({ ...medForm, unitPrice: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Stock Quantity *</label>
                  <input
                    type="number"
                    min="0"
                    required
                    value={medForm.stockQuantity}
                    onChange={(e) => setMedForm({ ...medForm, stockQuantity: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Low-Stock Reorder Level *</label>
                  <input
                    type="number"
                    min="0"
                    required
                    value={medForm.reorderLevel}
                    onChange={(e) => setMedForm({ ...medForm, reorderLevel: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                  />
                </div>
              </div>

              <div className="pt-4 border-t border-slate-200 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setShowMedModal(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-medium text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-60 rounded-lg"
                >
                  {saving ? 'Saving...' : editingMed ? 'Save Changes' : 'Add Medication'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Restock Modal */}
      {restockMed && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-sm w-full p-6">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900">Adjust Stock</h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {restockMed.name} ({restockMed.strength}) · Current: {restockMed.stockQuantity}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRestockMed(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {modalError && (
              <div className="mt-3 p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
                {modalError}
              </div>
            )}

            <form onSubmit={handleRestockSubmit} className="mt-4 space-y-4">
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => setRestockForm({ ...restockForm, mode: 'add' })}
                  className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors ${
                    restockForm.mode === 'add' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Add Units
                </button>
                <button
                  type="button"
                  onClick={() => setRestockForm({ ...restockForm, mode: 'set' })}
                  className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors ${
                    restockForm.mode === 'set' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Set Exact Count
                </button>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  {restockForm.mode === 'add' ? 'Units Received *' : 'New Total Units *'}
                </label>
                <input
                  type="number"
                  min="0"
                  required
                  value={restockForm.quantity}
                  onChange={(e) => setRestockForm({ ...restockForm, quantity: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                />
              </div>

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setRestockMed(null)}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-3.5 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
                >
                  {saving ? 'Updating...' : 'Update Stock'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Dispense Prescription Modal */}
      {dispenseRx && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-6">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-base font-semibold text-slate-900">Dispense Prescription</h3>
              <button
                type="button"
                onClick={() => setDispenseRx(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {modalError && (
              <div className="mt-3 p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
                {modalError}
              </div>
            )}

            <div className="mt-4 bg-slate-50 border border-slate-200 rounded-lg p-3.5 text-xs space-y-1">
              <p className="font-semibold text-slate-900 text-sm">
                {dispenseRx.medicationName} ({dispenseRx.strength})
              </p>
              <p className="text-slate-700">
                Patient: <span className="font-medium">{dispenseRx.patientName}</span> ({dispenseRx.patientCode})
              </p>
              <p className="text-slate-600">
                Regimen: {dispenseRx.dosage} · {dispenseRx.frequency} · {dispenseRx.duration}
              </p>
              <p className="text-slate-600 font-mono tabular-nums">
                Available stock: {dispenseRx.medicationStockQuantity ?? 0} units
              </p>
            </div>

            <form onSubmit={handleDispenseSubmit} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Units / Packs to Dispense *
                </label>
                <input
                  type="number"
                  min="1"
                  max={dispenseRx.medicationStockQuantity ?? 1}
                  required
                  value={dispenseQty}
                  onChange={(e) => setDispenseQty(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono"
                />
              </div>

              <div className="flex justify-end gap-3 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setDispenseRx(null)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 rounded-lg"
                >
                  {saving ? 'Dispensing...' : 'Confirm Dispense'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
