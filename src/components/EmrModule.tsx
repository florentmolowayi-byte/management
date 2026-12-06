import React, { useEffect, useState } from 'react';
import {
  Activity,
  Edit2,
  Eye,
  EyeOff,
  FileText,
  HeartPulse,
  Pill,
  Plus,
  Search,
  Stethoscope,
  X,
} from 'lucide-react';
import { api } from '../lib/api.ts';
import {
  Appointment,
  AuthUser,
  Doctor,
  MedicalRecord,
  Medication,
  Patient,
  PatientVital,
  UserRole,
} from '../shared/types.ts';
import { StatusText } from './StatusText.tsx';

interface EmrModuleProps {
  user: AuthUser;
  initialPatientId?: number | null;
}

function formatUtcTimestamp(raw: string): string {
  if (!raw) return '—';
  const normalized = raw.includes('T')
    ? raw.endsWith('Z') || /[+-]\d{2}:?\d{2}$/.test(raw)
      ? raw
      : `${raw}Z`
    : `${raw.replace(' ', 'T')}Z`;
  const parsed = new Date(normalized);
  if (Number.isNaN(parsed.getTime())) return raw;
  return parsed.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function createDefaultRecordForm(patientId: string, doctorId: string) {
  return {
    patientId,
    doctorId,
    appointmentId: '',
    visitDate: new Date().toISOString().slice(0, 10),
    chiefComplaint: '',
    consultationNotes: '',
    physicalExam: '',
    nursingNotes: '',
    isReleasedToPatient: true,
    icdCode: '',
    diagnosisName: '',
    severity: 'Moderate',
    medicationId: '',
    dosage: '',
    frequency: 'Twice daily',
    duration: '7 days',
    instructions: '',
  };
}

function createDefaultVitalsForm(patientId: string) {
  return {
    patientId,
    appointmentId: '',
    temperatureC: '36.8',
    bloodPressureSystolic: '120',
    bloodPressureDiastolic: '78',
    heartRateBpm: '74',
    respiratoryRate: '16',
    spo2Percent: '99',
    weightKg: '',
    heightCm: '',
    observations: '',
  };
}

export function EmrModule({ user, initialPatientId }: EmrModuleProps) {
  const isPatient = user.role === UserRole.PATIENT;

  const [patients, setPatients] = useState<Patient[]>([]);
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [medications, setMedications] = useState<Medication[]>([]);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [selectedPatientId, setSelectedPatientId] = useState<string>(
    isPatient
      ? String(user.patientId || '')
      : initialPatientId
        ? String(initialPatientId)
        : 'all'
  );
  const [search, setSearch] = useState('');

  const [records, setRecords] = useState<MedicalRecord[]>([]);
  const [vitals, setVitals] = useState<PatientVital[]>([]);
  const [subTab, setSubTab] = useState<'records' | 'vitals' | 'medications'>('records');
  const [loading, setLoading] = useState(true);
  const [recordsLoading, setRecordsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Modals
  const [showRecordModal, setShowRecordModal] = useState(false);
  const [editingRecord, setEditingRecord] = useState<MedicalRecord | null>(null);
  const [showVitalsModal, setShowVitalsModal] = useState(false);
  const [nursingModalRecord, setNursingModalRecord] = useState<MedicalRecord | null>(null);
  const [nursingText, setNursingText] = useState('');
  const [diagModalRecord, setDiagModalRecord] = useState<MedicalRecord | null>(null);
  const [rxModalRecord, setRxModalRecord] = useState<MedicalRecord | null>(null);
  const [allergyModalPatient, setAllergyModalPatient] = useState<Patient | null>(null);
  const [allergyText, setAllergyText] = useState('');
  const [saving, setSaving] = useState(false);
  const [togglingReleaseId, setTogglingReleaseId] = useState<number | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);

  const [recordForm, setRecordForm] = useState(() => createDefaultRecordForm('', ''));
  const [vitalsForm, setVitalsForm] = useState(() => createDefaultVitalsForm(''));
  const [diagForm, setDiagForm] = useState({
    icdCode: '',
    diagnosisName: '',
    severity: 'Moderate',
    notes: '',
  });
  const [rxForm, setRxForm] = useState({
    medicationId: '',
    dosage: '1 tablet',
    frequency: 'Twice daily',
    duration: '7 days',
    instructions: '',
  });

  const canCreateRecord = user.role === UserRole.DOCTOR || user.role === UserRole.ADMIN;
  const canRecordVitals =
    user.role === UserRole.NURSE || user.role === UserRole.DOCTOR || user.role === UserRole.ADMIN;
  const canEditNursingNotes =
    user.role === UserRole.NURSE || user.role === UserRole.DOCTOR || user.role === UserRole.ADMIN;

  function canEditRecord(rec: MedicalRecord): boolean {
    if (user.role === UserRole.ADMIN) return true;
    if (user.role === UserRole.DOCTOR && user.doctorId) {
      return rec.doctorId === user.doctorId;
    }
    return false;
  }

  async function loadPatientClinicalData(pid: string) {
    setRecordsLoading(true);
    try {
      const query = !isPatient && pid && pid !== 'all' ? `?patientId=${encodeURIComponent(pid)}` : '';
      const [recs, vits] = await Promise.all([
        api.get<MedicalRecord[]>(`/api/medical-records${query}`),
        api.get<PatientVital[]>(`/api/vitals${query}`),
      ]);
      setRecords(recs);
      setVitals(vits);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load clinical records.');
    } finally {
      setRecordsLoading(false);
    }
  }

  async function loadBase() {
    setLoading(true);
    try {
      const [pats, docs, meds, appts] = await Promise.all([
        api.get<Patient[]>('/api/patients'),
        api.get<Doctor[]>('/api/doctors'),
        api.get<Medication[]>('/api/medications'),
        api.get<Appointment[]>('/api/appointments'),
      ]);
      setPatients(pats);
      setDoctors(docs);
      setMedications(meds);
      setAppointments(appts);

      const nextPid = isPatient
        ? String(user.patientId || pats[0]?.id || '')
        : initialPatientId
          ? String(initialPatientId)
          : 'all';
      setSelectedPatientId(nextPid);
      setError(null);
      await loadPatientClinicalData(nextPid);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load EMR directory.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadBase();
  }, [user.id]);

  useEffect(() => {
    if (!isPatient && initialPatientId) {
      const next = String(initialPatientId);
      setSelectedPatientId(next);
    }
  }, [initialPatientId, isPatient]);

  useEffect(() => {
    if (!loading) {
      loadPatientClinicalData(selectedPatientId);
    }
  }, [selectedPatientId]);

  const activePatient =
    selectedPatientId && selectedPatientId !== 'all'
      ? patients.find((p) => String(p.id) === selectedPatientId) || null
      : isPatient
        ? patients[0] || null
        : null;

  const isAllPatientsView = !isPatient && selectedPatientId === 'all';

  function openNewConsultationModal() {
    const defaultPid =
      activePatient?.id ? String(activePatient.id) : String(patients[0]?.id || '');
    const defaultDoctorId =
      user.role === UserRole.DOCTOR && user.doctorId
        ? String(user.doctorId)
        : String(doctors[0]?.id || '');
    setEditingRecord(null);
    setModalError(null);
    setRecordForm(createDefaultRecordForm(defaultPid, defaultDoctorId));
    setShowRecordModal(true);
  }

  function openEditConsultationModal(rec: MedicalRecord) {
    setEditingRecord(rec);
    setModalError(null);
    setRecordForm({
      ...createDefaultRecordForm(String(rec.patientId), String(rec.doctorId)),
      appointmentId: rec.appointmentId ? String(rec.appointmentId) : '',
      visitDate: rec.visitDate,
      chiefComplaint: rec.chiefComplaint,
      consultationNotes: rec.consultationNotes,
      physicalExam: rec.physicalExam || '',
      nursingNotes: rec.nursingNotes || '',
      isReleasedToPatient: rec.isReleasedToPatient,
    });
    setShowRecordModal(true);
  }

  function openNewVitalsModal() {
    const defaultPid =
      activePatient?.id ? String(activePatient.id) : String(patients[0]?.id || '');
    setModalError(null);
    setVitalsForm(createDefaultVitalsForm(defaultPid));
    setShowVitalsModal(true);
  }

  async function handleSaveRecord(e: React.FormEvent) {
    e.preventDefault();
    setModalError(null);

    if (editingRecord) {
      setSaving(true);
      try {
        await api.put(`/api/medical-records/${editingRecord.id}`, {
          visitDate: recordForm.visitDate,
          chiefComplaint: recordForm.chiefComplaint,
          consultationNotes: recordForm.consultationNotes,
          physicalExam: recordForm.physicalExam,
          nursingNotes: recordForm.nursingNotes,
          isReleasedToPatient: recordForm.isReleasedToPatient,
        });
        setShowRecordModal(false);
        setEditingRecord(null);
        setSuccessMsg('Consultation note updated.');
        await loadPatientClinicalData(selectedPatientId);
      } catch (err) {
        setModalError(err instanceof Error ? err.message : 'Failed to update consultation.');
      } finally {
        setSaving(false);
      }
      return;
    }

    const targetPatientId = Number(recordForm.patientId);
    const targetDoctorId =
      user.role === UserRole.DOCTOR && user.doctorId
        ? user.doctorId
        : Number(recordForm.doctorId);

    if (!targetPatientId) {
      setModalError('Please select a patient.');
      return;
    }
    if (!targetDoctorId) {
      setModalError('Please select an attending doctor.');
      return;
    }
    if (recordForm.medicationId && !recordForm.dosage.trim()) {
      setModalError('Please enter a dosage for the selected medication, or set Medication to None.');
      return;
    }

    setSaving(true);
    try {
      await api.post('/api/medical-records', {
        patientId: targetPatientId,
        doctorId: targetDoctorId,
        appointmentId: recordForm.appointmentId ? Number(recordForm.appointmentId) : null,
        visitDate: recordForm.visitDate,
        chiefComplaint: recordForm.chiefComplaint,
        consultationNotes: recordForm.consultationNotes,
        physicalExam: recordForm.physicalExam,
        nursingNotes: recordForm.nursingNotes,
        isReleasedToPatient: recordForm.isReleasedToPatient,
        diagnosis: recordForm.diagnosisName.trim()
          ? {
              icdCode: recordForm.icdCode || 'R69',
              diagnosisName: recordForm.diagnosisName,
              severity: recordForm.severity,
            }
          : undefined,
        prescription:
          recordForm.medicationId && recordForm.dosage.trim()
            ? {
                medicationId: Number(recordForm.medicationId),
                dosage: recordForm.dosage.trim(),
                frequency: recordForm.frequency.trim() || 'Once daily',
                duration: recordForm.duration.trim() || '7 days',
                instructions: recordForm.instructions.trim(),
              }
            : undefined,
      });
      setShowRecordModal(false);
      setRecordForm(createDefaultRecordForm('', ''));
      setSuccessMsg('Consultation note saved.');
      setSubTab('records');
      await loadPatientClinicalData(selectedPatientId);
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Failed to save consultation.');
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleRelease(rec: MedicalRecord) {
    setTogglingReleaseId(rec.id);
    setError(null);
    try {
      const next = !rec.isReleasedToPatient;
      await api.patch(`/api/medical-records/${rec.id}/release`, {
        isReleasedToPatient: next,
      });
      setSuccessMsg(
        next
          ? 'Consultation summary released to Patient Portal.'
          : 'Consultation summary reverted to clinician draft.'
      );
      await loadPatientClinicalData(selectedPatientId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update release status.');
    } finally {
      setTogglingReleaseId(null);
    }
  }

  async function handleRecordVitals(e: React.FormEvent) {
    e.preventDefault();
    const targetPatientId = Number(vitalsForm.patientId);
    if (!targetPatientId) {
      setModalError('Please select a patient.');
      return;
    }
    setModalError(null);
    setSaving(true);
    try {
      await api.post('/api/vitals', {
        ...vitalsForm,
        patientId: targetPatientId,
        appointmentId: vitalsForm.appointmentId ? Number(vitalsForm.appointmentId) : null,
      });
      setShowVitalsModal(false);
      setVitalsForm(createDefaultVitalsForm(''));
      setSuccessMsg('Vital signs recorded.');
      setSubTab('vitals');
      await loadPatientClinicalData(selectedPatientId);
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Failed to save vitals.');
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveNursingNotes(e: React.FormEvent) {
    e.preventDefault();
    if (!nursingModalRecord) return;
    setModalError(null);
    setSaving(true);
    try {
      await api.patch(`/api/medical-records/${nursingModalRecord.id}/nursing-notes`, {
        nursingNotes: nursingText,
      });
      setNursingModalRecord(null);
      setSuccessMsg('Nursing notes updated.');
      await loadPatientClinicalData(selectedPatientId);
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Failed to update nursing notes.');
    } finally {
      setSaving(false);
    }
  }

  async function handleAddDiagnosis(e: React.FormEvent) {
    e.preventDefault();
    if (!diagModalRecord) return;
    setModalError(null);
    setSaving(true);
    try {
      await api.post(`/api/medical-records/${diagModalRecord.id}/diagnoses`, diagForm);
      setDiagModalRecord(null);
      setDiagForm({ icdCode: '', diagnosisName: '', severity: 'Moderate', notes: '' });
      setSuccessMsg('Clinical diagnosis added.');
      await loadPatientClinicalData(selectedPatientId);
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Failed to add diagnosis.');
    } finally {
      setSaving(false);
    }
  }

  async function handleAddPrescription(e: React.FormEvent) {
    e.preventDefault();
    if (!rxModalRecord) return;
    if (!rxForm.medicationId) {
      setModalError('Please select a medication.');
      return;
    }
    setModalError(null);
    setSaving(true);
    try {
      await api.post(`/api/medical-records/${rxModalRecord.id}/prescriptions`, {
        ...rxForm,
        medicationId: Number(rxForm.medicationId),
      });
      setRxModalRecord(null);
      setRxForm({
        medicationId: '',
        dosage: '1 tablet',
        frequency: 'Twice daily',
        duration: '7 days',
        instructions: '',
      });
      setSuccessMsg('Prescription issued.');
      await loadPatientClinicalData(selectedPatientId);
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Failed to add prescription.');
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveAllergies(e: React.FormEvent) {
    e.preventDefault();
    if (!allergyModalPatient) return;
    setModalError(null);
    setSaving(true);
    try {
      const updated = await api.patch<{ allergies: string }>(
        `/api/patients/${allergyModalPatient.id}/allergies`,
        { allergies: allergyText }
      );
      setPatients((prev) =>
        prev.map((p) =>
          p.id === allergyModalPatient.id ? { ...p, allergies: updated.allergies } : p
        )
      );
      setAllergyModalPatient(null);
      setSuccessMsg('Patient allergies updated.');
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Failed to update allergies.');
    } finally {
      setSaving(false);
    }
  }

  const q = search.trim().toLowerCase();

  const filteredRecords = records.filter((rec) => {
    if (!q) return true;
    return (
      rec.patientName.toLowerCase().includes(q) ||
      rec.patientCode.toLowerCase().includes(q) ||
      rec.doctorName.toLowerCase().includes(q) ||
      rec.chiefComplaint.toLowerCase().includes(q) ||
      rec.consultationNotes.toLowerCase().includes(q) ||
      rec.diagnoses.some(
        (d) =>
          d.diagnosisName.toLowerCase().includes(q) || d.icdCode.toLowerCase().includes(q)
      ) ||
      rec.prescriptions.some((rx) => rx.medicationName.toLowerCase().includes(q))
    );
  });

  const filteredVitals = vitals.filter((v) => {
    if (!q) return true;
    return (
      (v.patientName || '').toLowerCase().includes(q) ||
      (v.recordedByName || '').toLowerCase().includes(q) ||
      (v.observations || '').toLowerCase().includes(q)
    );
  });

  const allPrescriptions = records.flatMap((r) =>
    r.prescriptions.map((rx) => ({
      ...rx,
      visitDate: r.visitDate,
      patientName: r.patientName,
      patientCode: r.patientCode,
    }))
  );

  const filteredPrescriptions = allPrescriptions.filter((rx) => {
    if (!q) return true;
    return (
      (rx.patientName || '').toLowerCase().includes(q) ||
      (rx.patientCode || '').toLowerCase().includes(q) ||
      (rx.medicationName || '').toLowerCase().includes(q) ||
      (rx.doctorName || '').toLowerCase().includes(q) ||
      (rx.status || '').toLowerCase().includes(q)
    );
  });

  const modalPatientAppointments = appointments.filter(
    (a) => String(a.patientId) === recordForm.patientId
  );

  const vitalsModalAppointments = appointments.filter(
    (a) => String(a.patientId) === vitalsForm.patientId
  );

  return (
    <div className="space-y-6">
      {/* Patient Selector & Quick Actions */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div className="flex flex-col sm:flex-row sm:items-end gap-3 flex-1">
            {!isPatient && (
              <div className="min-w-[260px]">
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  Active Patient Chart
                </label>
                <select
                  value={selectedPatientId}
                  onChange={(e) => {
                    setSuccessMsg(null);
                    setSelectedPatientId(e.target.value);
                  }}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white font-medium text-slate-900"
                >
                  <option value="all">All Patients ({patients.length})</option>
                  {patients.map((p) => (
                    <option key={p.id} value={String(p.id)}>
                      {p.firstName} {p.lastName} · {p.patientCode}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="relative flex-1 max-w-sm">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search complaint, diagnosis, medication..."
                className="w-full pl-10 pr-4 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {canRecordVitals && patients.length > 0 && (
              <button
                type="button"
                onClick={openNewVitalsModal}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-teal-700 hover:bg-teal-800 text-white text-xs font-medium rounded-lg whitespace-nowrap"
              >
                <HeartPulse className="w-4 h-4" />
                <span>Record Vital Signs</span>
              </button>
            )}
            {canCreateRecord && patients.length > 0 && (
              <button
                type="button"
                onClick={openNewConsultationModal}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-sky-700 hover:bg-sky-800 text-white text-xs font-medium rounded-lg whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                <span>New Consultation Note</span>
              </button>
            )}
          </div>
        </div>

        {activePatient && (
          <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-slate-600">
            <div>
              <span className="text-slate-400">Patient:</span>{' '}
              <span className="font-semibold text-slate-900">
                {activePatient.firstName} {activePatient.lastName}
              </span>
            </div>
            <div>
              <span className="text-slate-400">MRN:</span>{' '}
              <span className="font-mono font-medium text-slate-900">{activePatient.patientCode}</span>
            </div>
            <div>
              <span className="text-slate-400">DOB:</span>{' '}
              <span className="font-mono text-slate-900">{activePatient.dateOfBirth}</span>
            </div>
            <div>
              <span className="text-slate-400">Blood:</span>{' '}
              <span className="font-medium text-slate-900">
                {activePatient.bloodGroup || 'Unrecorded'}
              </span>
            </div>
            <div className="inline-flex items-center gap-1.5">
              <span className="text-slate-400">Allergies:</span>
              <span className="font-medium text-amber-800">
                {activePatient.allergies || 'No known allergies'}
              </span>
              {canEditNursingNotes && (
                <button
                  type="button"
                  onClick={() => {
                    setModalError(null);
                    setAllergyText(activePatient.allergies || '');
                    setAllergyModalPatient(activePatient);
                  }}
                  className="text-[11px] font-medium text-sky-700 hover:underline ml-1"
                >
                  Edit
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {error && (
        <div className="p-4 bg-rose-50 border border-rose-200 rounded-xl text-sm text-rose-700 flex items-center justify-between gap-3">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="text-rose-500 hover:text-rose-800"
            aria-label="Dismiss error"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {successMsg && (
        <div className="p-4 bg-teal-50 border border-teal-200 rounded-xl text-sm text-teal-800 flex items-center justify-between gap-3">
          <span>{successMsg}</span>
          <button
            type="button"
            onClick={() => setSuccessMsg(null)}
            className="text-teal-600 hover:text-teal-900"
            aria-label="Dismiss message"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg w-fit">
        <button
          type="button"
          onClick={() => setSubTab('records')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors ${
            subTab === 'records' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <FileText className="w-3.5 h-3.5" />
          <span className="tabular-nums">Consultations &amp; Diagnoses ({filteredRecords.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setSubTab('vitals')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors ${
            subTab === 'vitals' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Activity className="w-3.5 h-3.5" />
          <span className="tabular-nums">Vital Signs ({filteredVitals.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setSubTab('medications')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors ${
            subTab === 'medications' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Pill className="w-3.5 h-3.5" />
          <span className="tabular-nums">Prescriptions ({filteredPrescriptions.length})</span>
        </button>
      </div>

      {loading || recordsLoading ? (
        <div className="space-y-3">
          {[1, 2].map((n) => (
            <div key={n} className="h-40 bg-white border border-slate-200 rounded-xl animate-pulse" />
          ))}
        </div>
      ) : subTab === 'records' ? (
        filteredRecords.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-12 text-center">
            <Stethoscope className="w-8 h-8 text-slate-300 mx-auto mb-2" />
            <p className="text-sm font-medium text-slate-900">
              {q ? 'No consultation records match your search' : 'No consultation records on file'}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              {isPatient
                ? 'Released clinical summaries from completed visits will appear here.'
                : q
                  ? 'Try clearing your search filter or switching to All Patients.'
                  : activePatient
                    ? `No consultations recorded yet for ${activePatient.firstName} ${activePatient.lastName}.`
                    : 'Add a consultation note to record clinical findings, diagnoses, and medications.'}
            </p>
            {!isPatient && activePatient && !q && (
              <div className="mt-4 flex items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setSelectedPatientId('all')}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                >
                  View All Patients
                </button>
                {canCreateRecord && (
                  <button
                    type="button"
                    onClick={openNewConsultationModal}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 rounded-lg"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>New Consultation Note</span>
                  </button>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            {filteredRecords.map((rec) => {
              const editable = canEditRecord(rec);
              return (
                <div key={rec.id} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                  <div className="flex flex-col xl:flex-row xl:items-start justify-between gap-3 border-b border-slate-100 pb-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                        <span className="font-mono font-medium text-sky-700">{rec.visitDate}</span>
                        <span>·</span>
                        {isAllPatientsView && (
                          <>
                            <button
                              type="button"
                              onClick={() => setSelectedPatientId(String(rec.patientId))}
                              className="font-semibold text-slate-900 hover:text-sky-700 hover:underline"
                            >
                              {rec.patientName} ({rec.patientCode})
                            </button>
                            <span>·</span>
                          </>
                        )}
                        <span className="font-medium text-slate-800">{rec.doctorName}</span>
                        <span>·</span>
                        <span
                          className={
                            rec.isReleasedToPatient
                              ? 'text-teal-700 font-medium'
                              : 'text-amber-700 font-medium'
                          }
                        >
                          {rec.isReleasedToPatient ? 'Released to Patient' : 'Clinician Draft'}
                        </span>
                      </div>
                      <h3 className="text-base font-semibold text-slate-900 mt-1">
                        {rec.chiefComplaint}
                      </h3>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {editable && (
                        <>
                          <button
                            type="button"
                            onClick={() => openEditConsultationModal(rec)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                            <span>Edit</span>
                          </button>
                          <button
                            type="button"
                            disabled={togglingReleaseId === rec.id}
                            onClick={() => handleToggleRelease(rec)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md disabled:opacity-60 ${
                              rec.isReleasedToPatient
                                ? 'text-amber-700 bg-amber-50 hover:bg-amber-100'
                                : 'text-teal-700 bg-teal-50 hover:bg-teal-100'
                            }`}
                          >
                            {rec.isReleasedToPatient ? (
                              <>
                                <EyeOff className="w-3.5 h-3.5" />
                                <span>Set Draft</span>
                              </>
                            ) : (
                              <>
                                <Eye className="w-3.5 h-3.5" />
                                <span>Release</span>
                              </>
                            )}
                          </button>
                        </>
                      )}
                      {canEditNursingNotes && (
                        <button
                          type="button"
                          onClick={() => {
                            setModalError(null);
                            setNursingModalRecord(rec);
                            setNursingText(rec.nursingNotes || '');
                          }}
                          className="px-2.5 py-1.5 text-xs font-medium text-teal-700 bg-teal-50 hover:bg-teal-100 rounded-md"
                        >
                          Nursing Notes
                        </button>
                      )}
                      {canCreateRecord && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setModalError(null);
                              setDiagForm({
                                icdCode: '',
                                diagnosisName: '',
                                severity: 'Moderate',
                                notes: '',
                              });
                              setDiagModalRecord(rec);
                            }}
                            className="px-2.5 py-1.5 text-xs font-medium text-sky-700 bg-sky-50 hover:bg-sky-100 rounded-md"
                          >
                            + Diagnosis
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setModalError(null);
                              setRxForm({
                                medicationId: String(medications[0]?.id || ''),
                                dosage: '1 tablet',
                                frequency: 'Twice daily',
                                duration: '7 days',
                                instructions: '',
                              });
                              setRxModalRecord(rec);
                            }}
                            className="px-2.5 py-1.5 text-xs font-medium text-sky-700 bg-sky-50 hover:bg-sky-100 rounded-md"
                          >
                            + Prescription
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 text-sm">
                    <div className="space-y-3">
                      <div>
                        <p className="text-xs font-medium text-slate-500 mb-1">Consultation Notes</p>
                        <p className="text-slate-800 leading-relaxed whitespace-pre-line">
                          {rec.consultationNotes}
                        </p>
                      </div>
                      {rec.physicalExam && (
                        <div>
                          <p className="text-xs font-medium text-slate-500 mb-1">
                            Physical Examination
                          </p>
                          <p className="text-slate-700 text-xs leading-relaxed whitespace-pre-line">
                            {rec.physicalExam}
                          </p>
                        </div>
                      )}
                    </div>

                    <div className="space-y-4">
                      <div>
                        <p className="text-xs font-medium text-slate-500 mb-1.5">Diagnoses</p>
                        {rec.diagnoses.length === 0 ? (
                          <p className="text-xs text-slate-400">No diagnoses attached.</p>
                        ) : (
                          <div className="space-y-2">
                            {rec.diagnoses.map((d) => (
                              <div
                                key={d.id}
                                className="flex items-start justify-between gap-2 text-xs bg-slate-50 px-3 py-2 rounded-lg"
                              >
                                <div>
                                  <span className="font-mono font-semibold text-slate-700">
                                    {d.icdCode}
                                  </span>
                                  <span className="mx-1.5 text-slate-400">·</span>
                                  <span className="font-medium text-slate-900">
                                    {d.diagnosisName}
                                  </span>
                                  {d.notes && (
                                    <p className="text-[11px] text-slate-500 mt-0.5">{d.notes}</p>
                                  )}
                                </div>
                                <StatusText status={d.severity} />
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      <div>
                        <p className="text-xs font-medium text-slate-500 mb-1.5">
                          Visit Prescriptions
                        </p>
                        {rec.prescriptions.length === 0 ? (
                          <p className="text-xs text-slate-400">No medications prescribed.</p>
                        ) : (
                          <div className="space-y-2">
                            {rec.prescriptions.map((rx) => (
                              <div
                                key={rx.id}
                                className="flex items-start justify-between gap-2 text-xs bg-slate-50 px-3 py-2 rounded-lg"
                              >
                                <div>
                                  <p className="font-medium text-slate-900">
                                    {rx.medicationName} ({rx.strength})
                                  </p>
                                  <p className="text-[11px] text-slate-600">
                                    {rx.dosage} · {rx.frequency} · {rx.duration}
                                    {rx.instructions ? ` — ${rx.instructions}` : ''}
                                  </p>
                                </div>
                                <StatusText status={rx.status} />
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      <div>
                        <p className="text-xs font-medium text-slate-500 mb-1">
                          Nursing Observations
                        </p>
                        <p className="text-xs text-slate-700 bg-slate-50 px-3 py-2 rounded-lg whitespace-pre-line">
                          {rec.nursingNotes || 'No nursing notes recorded for this visit.'}
                        </p>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : subTab === 'vitals' ? (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {filteredVitals.length === 0 ? (
            <div className="p-12 text-center text-sm text-slate-500">
              {q
                ? 'No vital signs match your search.'
                : activePatient
                  ? `No vital signs recorded yet for ${activePatient.firstName} ${activePatient.lastName}.`
                  : 'No vital signs recorded yet.'}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-500">
                    <th className="py-3 px-4">Recorded</th>
                    {isAllPatientsView && <th className="py-3 px-4">Patient</th>}
                    <th className="py-3 px-4">BP (mmHg)</th>
                    <th className="py-3 px-4">HR (bpm)</th>
                    <th className="py-3 px-4">Temp (°C)</th>
                    <th className="py-3 px-4">SpO2 (%)</th>
                    <th className="py-3 px-4">Wt / Ht</th>
                    <th className="py-3 px-4">Nursing Observations</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filteredVitals.map((v) => (
                    <tr key={v.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 text-xs whitespace-nowrap">
                        <p className="font-mono text-slate-900 tabular-nums">
                          {formatUtcTimestamp(v.recordedAt)}
                        </p>
                        <p className="text-slate-500">{v.recordedByName}</p>
                      </td>
                      {isAllPatientsView && (
                        <td className="py-3 px-4 text-xs font-medium text-slate-900 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setSelectedPatientId(String(v.patientId))}
                            className="hover:text-sky-700 hover:underline"
                          >
                            {v.patientName}
                          </button>
                        </td>
                      )}
                      <td className="py-3 px-4 font-mono text-xs text-slate-900 tabular-nums">
                        {v.bloodPressureSystolic && v.bloodPressureDiastolic
                          ? `${v.bloodPressureSystolic}/${v.bloodPressureDiastolic}`
                          : '—'}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-slate-900 tabular-nums">
                        {v.heartRateBpm ?? '—'}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-slate-900 tabular-nums">
                        {v.temperatureC ?? '—'}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-slate-900 tabular-nums">
                        {v.spo2Percent ? `${v.spo2Percent}%` : '—'}
                      </td>
                      <td className="py-3 px-4 font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                        {v.weightKg ? `${v.weightKg}kg` : '—'} /{' '}
                        {v.heightCm ? `${v.heightCm}cm` : '—'}
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-700 max-w-xs">
                        {v.observations || '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {filteredPrescriptions.length === 0 ? (
            <div className="p-12 text-center text-sm text-slate-500">
              {q
                ? 'No prescriptions match your search.'
                : activePatient
                  ? `No prescriptions recorded for ${activePatient.firstName} ${activePatient.lastName}.`
                  : 'No prescriptions recorded yet.'}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-500">
                    <th className="py-3 px-4">Date</th>
                    {isAllPatientsView && <th className="py-3 px-4">Patient</th>}
                    <th className="py-3 px-4">Medication</th>
                    <th className="py-3 px-4">Dosage &amp; Regimen</th>
                    <th className="py-3 px-4">Prescriber</th>
                    <th className="py-3 px-4">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filteredPrescriptions.map((rx) => (
                    <tr key={rx.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                        {rx.visitDate}
                      </td>
                      {isAllPatientsView && (
                        <td className="py-3 px-4 text-xs whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => setSelectedPatientId(String(rx.patientId))}
                            className="font-medium text-slate-900 hover:text-sky-700 hover:underline"
                          >
                            {rx.patientName}
                          </button>
                          <p className="font-mono text-[11px] text-slate-500">{rx.patientCode}</p>
                        </td>
                      )}
                      <td className="py-3 px-4">
                        <p className="font-medium text-slate-900">
                          {rx.medicationName} ({rx.strength})
                        </p>
                        <p className="text-xs text-slate-500">{rx.dosageForm}</p>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-700">
                        <p className="font-medium text-slate-900">
                          {rx.dosage} · {rx.frequency} · {rx.duration}
                        </p>
                        <p className="text-slate-500">{rx.instructions || 'Take as directed'}</p>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-700 whitespace-nowrap">
                        {rx.doctorName}
                      </td>
                      <td className="py-3 px-4">
                        <StatusText status={rx.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* New / Edit Consultation Modal */}
      {showRecordModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between border-b border-slate-200 pb-4">
              <h3 className="text-lg font-semibold text-slate-900">
                {editingRecord
                  ? `Edit Consultation — ${editingRecord.patientName}`
                  : activePatient
                    ? `New Consultation — ${activePatient.firstName} ${activePatient.lastName}`
                    : 'New Consultation Note'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setShowRecordModal(false);
                  setEditingRecord(null);
                }}
                className="p-1.5 text-slate-400 hover:text-slate-700"
                aria-label="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {modalError && (
              <div className="mt-4 p-3 rounded-lg bg-rose-50 border border-rose-200 text-sm text-rose-700">
                {modalError}
              </div>
            )}
            <form onSubmit={handleSaveRecord} className="mt-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {!editingRecord && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Patient *
                    </label>
                    <select
                      required
                      value={recordForm.patientId}
                      onChange={(e) =>
                        setRecordForm({
                          ...recordForm,
                          patientId: e.target.value,
                          appointmentId: '',
                        })
                      }
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="">Select patient...</option>
                      {patients.map((p) => (
                        <option key={p.id} value={String(p.id)}>
                          {p.firstName} {p.lastName} · {p.patientCode}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                {!editingRecord && user.role !== UserRole.DOCTOR && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Attending Doctor *
                    </label>
                    <select
                      required
                      value={recordForm.doctorId}
                      onChange={(e) => setRecordForm({ ...recordForm, doctorId: e.target.value })}
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="">Select doctor...</option>
                      {doctors.map((d) => (
                        <option key={d.id} value={String(d.id)}>
                          {d.fullName}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Visit Date *
                  </label>
                  <input
                    type="date"
                    required
                    value={recordForm.visitDate}
                    onChange={(e) => setRecordForm({ ...recordForm, visitDate: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                {!editingRecord && (
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Link Appointment
                    </label>
                    <select
                      value={recordForm.appointmentId}
                      onChange={(e) =>
                        setRecordForm({ ...recordForm, appointmentId: e.target.value })
                      }
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                    >
                      <option value="">Walk-in / Standalone</option>
                      {modalPatientAppointments.map((a) => (
                        <option key={a.id} value={String(a.id)}>
                          {a.appointmentCode} ({a.appointmentDate})
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Chief Complaint *
                </label>
                <input
                  type="text"
                  required
                  value={recordForm.chiefComplaint}
                  onChange={(e) => setRecordForm({ ...recordForm, chiefComplaint: e.target.value })}
                  placeholder="Primary reason for the clinical visit"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Consultation Notes *
                </label>
                <textarea
                  rows={3}
                  required
                  value={recordForm.consultationNotes}
                  onChange={(e) =>
                    setRecordForm({ ...recordForm, consultationNotes: e.target.value })
                  }
                  placeholder="History of present illness, assessment, and treatment plan..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Physical Exam Findings
                </label>
                <input
                  type="text"
                  value={recordForm.physicalExam}
                  onChange={(e) => setRecordForm({ ...recordForm, physicalExam: e.target.value })}
                  placeholder="Optional examination summary"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Nursing Notes (Optional)
                </label>
                <input
                  type="text"
                  value={recordForm.nursingNotes}
                  onChange={(e) => setRecordForm({ ...recordForm, nursingNotes: e.target.value })}
                  placeholder="Triage or follow-up nursing observations"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>

              {!editingRecord && (
                <>
                  <div className="pt-3 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-4 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        ICD-10 Code
                      </label>
                      <input
                        type="text"
                        placeholder="J06.9"
                        value={recordForm.icdCode}
                        onChange={(e) => setRecordForm({ ...recordForm, icdCode: e.target.value })}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg uppercase font-mono"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Primary Diagnosis (Optional)
                      </label>
                      <input
                        type="text"
                        placeholder="Acute upper respiratory infection"
                        value={recordForm.diagnosisName}
                        onChange={(e) =>
                          setRecordForm({ ...recordForm, diagnosisName: e.target.value })
                        }
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Severity
                      </label>
                      <select
                        value={recordForm.severity}
                        onChange={(e) => setRecordForm({ ...recordForm, severity: e.target.value })}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                      >
                        <option value="Mild">Mild</option>
                        <option value="Moderate">Moderate</option>
                        <option value="Severe">Severe</option>
                      </select>
                    </div>
                  </div>

                  <div className="pt-3 border-t border-slate-200 space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Medication (Optional)
                        </label>
                        <select
                          value={recordForm.medicationId}
                          onChange={(e) =>
                            setRecordForm({
                              ...recordForm,
                              medicationId: e.target.value,
                              dosage: e.target.value && !recordForm.dosage ? '1 tablet' : recordForm.dosage,
                            })
                          }
                          className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                        >
                          <option value="">None</option>
                          {medications.map((m) => (
                            <option key={m.id} value={String(m.id)}>
                              {m.name} {m.strength}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Dosage {recordForm.medicationId ? '*' : ''}
                        </label>
                        <input
                          type="text"
                          placeholder="1 tablet"
                          disabled={!recordForm.medicationId}
                          value={recordForm.dosage}
                          onChange={(e) => setRecordForm({ ...recordForm, dosage: e.target.value })}
                          className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg disabled:bg-slate-50 disabled:text-slate-400"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Frequency
                        </label>
                        <input
                          type="text"
                          placeholder="Twice daily"
                          disabled={!recordForm.medicationId}
                          value={recordForm.frequency}
                          onChange={(e) =>
                            setRecordForm({ ...recordForm, frequency: e.target.value })
                          }
                          className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg disabled:bg-slate-50 disabled:text-slate-400"
                        />
                      </div>
                    </div>

                    {recordForm.medicationId && (
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">
                            Duration
                          </label>
                          <input
                            type="text"
                            placeholder="7 days"
                            value={recordForm.duration}
                            onChange={(e) =>
                              setRecordForm({ ...recordForm, duration: e.target.value })
                            }
                            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="block text-xs font-medium text-slate-700 mb-1">
                            Patient Instructions
                          </label>
                          <input
                            type="text"
                            placeholder="Take after meals..."
                            value={recordForm.instructions}
                            onChange={(e) =>
                              setRecordForm({ ...recordForm, instructions: e.target.value })
                            }
                            className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </>
              )}

              <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={recordForm.isReleasedToPatient}
                  onChange={(e) =>
                    setRecordForm({ ...recordForm, isReleasedToPatient: e.target.checked })
                  }
                  className="rounded border-slate-300 text-sky-600"
                />
                <span>Release clinical summary to Patient Portal</span>
              </label>

              <div className="pt-4 border-t border-slate-200 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setShowRecordModal(false);
                    setEditingRecord(null);
                  }}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-medium text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-60 rounded-lg"
                >
                  {saving
                    ? 'Saving...'
                    : editingRecord
                      ? 'Save Changes'
                      : 'Save Consultation'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Record Vital Signs Modal */}
      {showVitalsModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-lg w-full max-h-[90vh] overflow-y-auto p-6">
            <div className="flex items-center justify-between border-b border-slate-200 pb-4">
              <h3 className="text-lg font-semibold text-slate-900">Record Vital Signs</h3>
              <button
                type="button"
                onClick={() => setShowVitalsModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700"
                aria-label="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {modalError && (
              <div className="mt-4 p-3 rounded-lg bg-rose-50 border border-rose-200 text-sm text-rose-700">
                {modalError}
              </div>
            )}
            <form onSubmit={handleRecordVitals} className="mt-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Patient *</label>
                  <select
                    required
                    value={vitalsForm.patientId}
                    onChange={(e) =>
                      setVitalsForm({
                        ...vitalsForm,
                        patientId: e.target.value,
                        appointmentId: '',
                      })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">Select patient...</option>
                    {patients.map((p) => (
                      <option key={p.id} value={String(p.id)}>
                        {p.firstName} {p.lastName} · {p.patientCode}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Link Appointment
                  </label>
                  <select
                    value={vitalsForm.appointmentId}
                    onChange={(e) =>
                      setVitalsForm({ ...vitalsForm, appointmentId: e.target.value })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">Standalone Reading</option>
                    {vitalsModalAppointments.map((a) => (
                      <option key={a.id} value={String(a.id)}>
                        {a.appointmentCode} ({a.appointmentDate})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Temp (°C)</label>
                  <input
                    type="number"
                    step="0.1"
                    value={vitalsForm.temperatureC}
                    onChange={(e) => setVitalsForm({ ...vitalsForm, temperatureC: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    BP Systolic
                  </label>
                  <input
                    type="number"
                    value={vitalsForm.bloodPressureSystolic}
                    onChange={(e) =>
                      setVitalsForm({ ...vitalsForm, bloodPressureSystolic: e.target.value })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    BP Diastolic
                  </label>
                  <input
                    type="number"
                    value={vitalsForm.bloodPressureDiastolic}
                    onChange={(e) =>
                      setVitalsForm({ ...vitalsForm, bloodPressureDiastolic: e.target.value })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Heart Rate (bpm)
                  </label>
                  <input
                    type="number"
                    value={vitalsForm.heartRateBpm}
                    onChange={(e) => setVitalsForm({ ...vitalsForm, heartRateBpm: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">SpO2 (%)</label>
                  <input
                    type="number"
                    value={vitalsForm.spo2Percent}
                    onChange={(e) => setVitalsForm({ ...vitalsForm, spo2Percent: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Resp Rate</label>
                  <input
                    type="number"
                    value={vitalsForm.respiratoryRate}
                    onChange={(e) =>
                      setVitalsForm({ ...vitalsForm, respiratoryRate: e.target.value })
                    }
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Weight (kg)
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    placeholder="70"
                    value={vitalsForm.weightKg}
                    onChange={(e) => setVitalsForm({ ...vitalsForm, weightKg: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Height (cm)
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    placeholder="172"
                    value={vitalsForm.heightCm}
                    onChange={(e) => setVitalsForm({ ...vitalsForm, heightCm: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Nursing Observations
                </label>
                <textarea
                  rows={2}
                  value={vitalsForm.observations}
                  onChange={(e) => setVitalsForm({ ...vitalsForm, observations: e.target.value })}
                  placeholder="Triage assessment, patient comfort, symptoms noted..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="pt-4 border-t border-slate-200 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setShowVitalsModal(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg"
                >
                  {saving ? 'Saving...' : 'Save Vital Signs'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Update Nursing Notes Modal */}
      {nursingModalRecord && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-6">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-lg font-semibold text-slate-900">Update Nursing Notes</h3>
              <button
                type="button"
                onClick={() => setNursingModalRecord(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700"
                aria-label="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {modalError && (
              <div className="mt-3 p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
                {modalError}
              </div>
            )}
            <form onSubmit={handleSaveNursingNotes} className="mt-4 space-y-4">
              <textarea
                rows={4}
                required
                value={nursingText}
                onChange={(e) => setNursingText(e.target.value)}
                placeholder="Enter nursing observations and care notes..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
              />
              <div className="flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setNursingModalRecord(null)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg"
                >
                  {saving ? 'Saving...' : 'Save Notes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Diagnosis Modal */}
      {diagModalRecord && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-6">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-lg font-semibold text-slate-900">Add Clinical Diagnosis</h3>
              <button
                type="button"
                onClick={() => setDiagModalRecord(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700"
                aria-label="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {modalError && (
              <div className="mt-3 p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
                {modalError}
              </div>
            )}
            <form onSubmit={handleAddDiagnosis} className="mt-4 space-y-3">
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">ICD-10</label>
                  <input
                    type="text"
                    value={diagForm.icdCode}
                    onChange={(e) => setDiagForm({ ...diagForm, icdCode: e.target.value })}
                    placeholder="I10"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg uppercase font-mono"
                  />
                </div>
                <div className="col-span-2">
                  <label className="block text-xs font-medium text-slate-700 mb-1">Severity</label>
                  <select
                    value={diagForm.severity}
                    onChange={(e) => setDiagForm({ ...diagForm, severity: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="Mild">Mild</option>
                    <option value="Moderate">Moderate</option>
                    <option value="Severe">Severe</option>
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Diagnosis Name *
                </label>
                <input
                  type="text"
                  required
                  value={diagForm.diagnosisName}
                  onChange={(e) => setDiagForm({ ...diagForm, diagnosisName: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Clinical Notes
                </label>
                <textarea
                  rows={2}
                  value={diagForm.notes}
                  onChange={(e) => setDiagForm({ ...diagForm, notes: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setDiagModalRecord(null)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-medium text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-60 rounded-lg"
                >
                  {saving ? 'Saving...' : 'Add Diagnosis'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Prescription Modal */}
      {rxModalRecord && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-6">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-lg font-semibold text-slate-900">Prescribe Medication</h3>
              <button
                type="button"
                onClick={() => setRxModalRecord(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700"
                aria-label="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {modalError && (
              <div className="mt-3 p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
                {modalError}
              </div>
            )}
            <form onSubmit={handleAddPrescription} className="mt-4 space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Medication *
                </label>
                <select
                  required
                  value={rxForm.medicationId}
                  onChange={(e) => setRxForm({ ...rxForm, medicationId: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">Select medication...</option>
                  {medications.map((m) => (
                    <option key={m.id} value={String(m.id)}>
                      {m.name} ({m.strength})
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Dosage *</label>
                  <input
                    type="text"
                    required
                    value={rxForm.dosage}
                    onChange={(e) => setRxForm({ ...rxForm, dosage: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Frequency *
                  </label>
                  <input
                    type="text"
                    required
                    value={rxForm.frequency}
                    onChange={(e) => setRxForm({ ...rxForm, frequency: e.target.value })}
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">Duration *</label>
                <input
                  type="text"
                  required
                  value={rxForm.duration}
                  onChange={(e) => setRxForm({ ...rxForm, duration: e.target.value })}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Patient Instructions
                </label>
                <input
                  type="text"
                  value={rxForm.instructions}
                  onChange={(e) => setRxForm({ ...rxForm, instructions: e.target.value })}
                  placeholder="Take with food..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setRxModalRecord(null)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-medium text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-60 rounded-lg"
                >
                  {saving ? 'Issuing...' : 'Issue Prescription'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Update Patient Allergies Modal */}
      {allergyModalPatient && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-2xl max-w-md w-full p-6">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900">Update Recorded Allergies</h3>
                <p className="text-xs text-slate-500">
                  {allergyModalPatient.firstName} {allergyModalPatient.lastName} ·{' '}
                  {allergyModalPatient.patientCode}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAllergyModalPatient(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700"
                aria-label="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {modalError && (
              <div className="mt-3 p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
                {modalError}
              </div>
            )}
            <form onSubmit={handleSaveAllergies} className="mt-4 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 mb-1">
                  Known Allergies
                </label>
                <textarea
                  rows={3}
                  value={allergyText}
                  onChange={(e) => setAllergyText(e.target.value)}
                  placeholder="Leave blank if no known allergies (e.g. Penicillin, Peanuts)"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setAllergyModalPatient(null)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-medium text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-60 rounded-lg"
                >
                  {saving ? 'Saving...' : 'Save Allergies'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
