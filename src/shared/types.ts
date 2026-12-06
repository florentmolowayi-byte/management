export enum UserRole {
  ADMIN = 'admin',
  DOCTOR = 'doctor',
  RECEPTIONIST = 'receptionist',
  NURSE = 'nurse',
  PATIENT = 'patient',
}

export enum AppointmentStatus {
  PENDING = 'Pending',
  CONFIRMED = 'Confirmed',
  CHECKED_IN = 'Checked-In',
  COMPLETED = 'Completed',
  CANCELLED = 'Cancelled',
}

export enum InvoiceStatus {
  UNPAID = 'Unpaid',
  PARTIALLY_PAID = 'Partially Paid',
  PAID = 'Paid',
  VOID = 'Void',
}

export interface AuthUser {
  id: number;
  email: string;
  fullName: string;
  role: UserRole;
  phone: string | null;
  isActive: boolean;
  doctorId?: number | null;
  patientId?: number | null;
}

export interface Department {
  id: number;
  name: string;
  code: string;
  description: string | null;
  headDoctorName: string | null;
  floor: string | null;
  doctorCount?: number;
  nurseCount?: number;
  bedCount?: number;
  createdAt: string;
}

export interface StaffAccount {
  id: number;
  email: string;
  fullName: string;
  role: UserRole;
  roleId: number;
  phone: string | null;
  isActive: boolean;
  hasPassword: boolean;
  createdAt: string;
}

export interface Doctor {
  id: number;
  userId: number;
  fullName: string;
  email: string;
  phone: string | null;
  departmentId: number;
  departmentName: string;
  licenseNumber: string;
  specialty: string;
  consultationFee: number;
  availabilityJson: string;
  status: string;
  createdAt: string;
}

export interface Nurse {
  id: number;
  userId: number;
  fullName: string;
  email: string;
  phone: string | null;
  departmentId: number;
  departmentName: string;
  licenseNumber: string;
  specialty: string;
  shift: string;
  status: string;
  createdAt: string;
}

export interface Patient {
  id: number;
  patientCode: string;
  userId: number | null;
  firstName: string;
  lastName: string;
  dateOfBirth: string;
  gender: string;
  bloodGroup: string | null;
  phone: string;
  email: string | null;
  address: string | null;
  emergencyContactName: string | null;
  emergencyContactPhone: string | null;
  allergies: string | null;
  insuranceProvider: string | null;
  insuranceNumber: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Appointment {
  id: number;
  appointmentCode: string;
  patientId: number;
  patientName: string;
  patientCode: string;
  doctorId: number;
  doctorName: string;
  doctorSpecialty: string;
  departmentId: number;
  departmentName: string;
  appointmentDate: string;
  appointmentTime: string;
  durationMinutes: number;
  reason: string;
  status: AppointmentStatus;
  notes: string | null;
  checkedInAt: string | null;
  createdAt: string;
  doctorAcknowledgedAt?: string | null;
  aiRequestAckSentAt?: string | null;
  messageCount?: number;
  unseenByDoctorCount?: number;
  unrepliedUnseenCount?: number;
}

export interface AppointmentMessage {
  id: number;
  appointmentId: number;
  senderUserId: number | null;
  senderRole: string;
  senderName: string;
  message: string;
  isAiReply: boolean;
  triggerType?: string;
  seenByDoctor: boolean;
  seenByDoctorAt: string | null;
  aiAutoRepliedAt?: string | null;
  createdAt: string;
}

export interface AppointmentAutomationStatus {
  config: {
    aiAutoReplyEnabled: boolean;
    aiAutoReplyDelayMinutes: number;
    aiAutoReplyForPendingRequests: boolean;
    aiAutoReplyCustomNote: string;
  };
  summary: {
    overdueMessagesCount: number;
    overdueRequestsCount: number;
    totalAiRepliesSent: number;
    unacknowledgedPendingCount: number;
  };
  recentAutomatedReplies: Array<{
    id: number;
    appointmentId: number;
    appointmentCode: string;
    patientName: string;
    doctorName: string;
    triggerType: string;
    message: string;
    createdAt: string;
  }>;
}

export interface PatientVital {
  id: number;
  patientId: number;
  patientName?: string;
  appointmentId: number | null;
  recordedBy: number;
  recordedByName: string;
  temperatureC: number | null;
  bloodPressureSystolic: number | null;
  bloodPressureDiastolic: number | null;
  heartRateBpm: number | null;
  respiratoryRate: number | null;
  spo2Percent: number | null;
  weightKg: number | null;
  heightCm: number | null;
  observations: string | null;
  recordedAt: string;
}

export interface Diagnosis {
  id: number;
  medicalRecordId: number;
  patientId: number;
  doctorId: number;
  doctorName?: string;
  icdCode: string;
  diagnosisName: string;
  severity: string;
  notes: string | null;
  diagnosedAt: string;
}

export interface Medication {
  id: number;
  name: string;
  genericName: string;
  category: string;
  dosageForm: string;
  strength: string;
  unitPrice: number;
  stockQuantity: number;
  reorderLevel: number;
  stockStatus: string;
}

export interface Prescription {
  id: number;
  medicalRecordId: number;
  patientId: number;
  patientName?: string;
  patientCode?: string;
  doctorId: number;
  doctorName?: string;
  medicationId: number;
  medicationName: string;
  strength: string;
  dosageForm: string;
  unitPrice?: number;
  medicationStockQuantity?: number;
  medicationStockStatus?: string;
  dosage: string;
  frequency: string;
  duration: string;
  instructions: string | null;
  status: string;
  prescribedAt: string;
  dispensedAt?: string | null;
  dispensedByName?: string | null;
}

export interface MedicalRecord {
  id: number;
  patientId: number;
  patientName: string;
  patientCode: string;
  doctorId: number;
  doctorName: string;
  appointmentId: number | null;
  visitDate: string;
  chiefComplaint: string;
  consultationNotes: string;
  physicalExam: string | null;
  nursingNotes: string | null;
  isReleasedToPatient: boolean;
  createdAt: string;
  diagnoses: Diagnosis[];
  prescriptions: Prescription[];
}

export interface InvoiceLineItem {
  description: string;
  quantity: number;
  unitPrice: number;
  amount: number;
}

export interface Payment {
  id: number;
  receiptNumber: string;
  invoiceId: number;
  patientId: number;
  amount: number;
  paymentMethod: string;
  referenceCode: string | null;
  receivedByName: string;
  paidAt: string;
}

export interface Invoice {
  id: number;
  invoiceNumber: string;
  patientId: number;
  patientName: string;
  patientCode: string;
  appointmentId: number | null;
  items: InvoiceLineItem[];
  subtotal: number;
  taxAmount: number;
  discountAmount: number;
  totalAmount: number;
  paidAmount: number;
  status: InvoiceStatus;
  dueDate: string;
  createdAt: string;
  payments: Payment[];
}

export interface AuditLog {
  id: number;
  userId: number | null;
  userEmail: string;
  userRole: string;
  action: string;
  resourceType: string;
  resourceId: string | null;
  details: string;
  createdAt: string;
}

export interface SystemSettings {
  hospitalName: string;
  hospitalAddress: string;
  hospitalPhone: string;
  hospitalEmail: string;
  appointmentSlotMinutes: number;
  currencySymbol: string;
  taxRatePercent: number;
  dataRetentionDays: number;
  aiAutoReplyEnabled: boolean;
  aiAutoReplyDelayMinutes: number;
  aiAutoReplyForPendingRequests: boolean;
  aiAutoReplyCustomNote: string;
}

export interface DashboardSummary {
  metrics: {
    totalPatients: number;
    totalDoctors: number;
    todayAppointments: number;
    pendingAppointments: number;
    completedConsultations: number;
    unpaidInvoicesCount: number;
    monthlyRevenue: number;
  };
  appointmentsByDay: Array<{
    date: string;
    label: string;
    scheduled: number;
    completed: number;
  }>;
  appointmentsByDepartment: Array<{
    department: string;
    count: number;
  }>;
  recentActivities: AuditLog[];
  upcomingAppointments: Appointment[];
}

export interface StaffOption {
  id: number;
  fullName: string;
  email: string;
  role: UserRole;
  phone: string | null;
}

export interface AttendanceRecord {
  id: number;
  userId: number;
  staffName: string;
  staffEmail: string;
  staffRole: string;
  attendanceDate: string;
  shift: string;
  checkInTime: string | null;
  checkOutTime: string | null;
  status: string;
  notes: string | null;
  verificationMethod?: string;
  faceConfidence?: number | null;
  checkInPhoto?: string | null;
  checkOutPhoto?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StaffFaceProfile {
  userId: number;
  staffName: string;
  staffRole: string;
  photoDataUrl: string;
  enrolledAt: string;
  updatedAt: string;
}

export interface LabOrder {
  id: number;
  orderCode: string;
  patientId: number;
  patientName: string;
  patientCode: string;
  doctorId: number | null;
  doctorName: string | null;
  testName: string;
  category: string;
  priority: string;
  status: string;
  specimenType: string | null;
  resultSummary: string | null;
  referenceRange: string | null;
  isAbnormal: boolean;
  isReleasedToPatient: boolean;
  orderedAt: string;
  completedAt: string | null;
  completedByName: string | null;
  notes: string | null;
}

export interface RoomBed {
  id: number;
  roomNumber: string;
  bedCode: string;
  departmentId: number;
  departmentName: string;
  wardName: string;
  roomType: string;
  floor: string;
  dailyRate: number;
  status: string;
  patientId: number | null;
  patientName: string | null;
  patientCode: string | null;
  attendingDoctorId: number | null;
  attendingDoctorName: string | null;
  admittedAt: string | null;
  notes: string | null;
  updatedAt: string;
}

export interface SalaryRecord {
  id: number;
  payrollCode: string;
  userId: number;
  staffName: string;
  staffEmail: string;
  staffRole: string;
  payPeriod: string;
  baseSalary: number;
  allowances: number;
  overtimePay: number;
  deductions: number;
  netSalary: number;
  status: string;
  paymentMethod: string | null;
  paidAt: string | null;
  notes: string | null;
  createdAt: string;
}
