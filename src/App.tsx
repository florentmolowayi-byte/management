import { useEffect, useState } from 'react';
import {
  BedDouble,
  Calendar,
  Clock,
  CreditCard,
  FileHeart,
  FlaskConical,
  LayoutDashboard,
  LogOut,
  Menu,
  Pill,
  Shield,
  Stethoscope,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { api, setAuthToken } from './lib/api.ts';
import { AuthUser, SystemSettings, UserRole } from './shared/types.ts';
import { AuthPortal } from './components/AuthPortal.tsx';
import { DashboardModule } from './components/DashboardModule.tsx';
import { PatientsModule } from './components/PatientsModule.tsx';
import { DoctorsModule } from './components/DoctorsModule.tsx';
import { AppointmentsModule } from './components/AppointmentsModule.tsx';
import { EmrModule } from './components/EmrModule.tsx';
import { PharmacyModule } from './components/PharmacyModule.tsx';
import { BillingModule } from './components/BillingModule.tsx';
import { AdminModule } from './components/AdminModule.tsx';
import { AttendanceModule } from './components/AttendanceModule.tsx';
import { LaboratoryModule } from './components/LaboratoryModule.tsx';
import { BedsRoomsModule } from './components/BedsRoomsModule.tsx';
import { SalaryModule } from './components/SalaryModule.tsx';

interface NavItem {
  id: string;
  label: string;
  icon: typeof LayoutDashboard;
  roles: UserRole[];
}

const NAV_ITEMS: NavItem[] = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    icon: LayoutDashboard,
    roles: [UserRole.ADMIN, UserRole.DOCTOR, UserRole.RECEPTIONIST, UserRole.NURSE, UserRole.PATIENT],
  },
  {
    id: 'appointments',
    label: 'Appointments',
    icon: Calendar,
    roles: [UserRole.ADMIN, UserRole.DOCTOR, UserRole.RECEPTIONIST, UserRole.NURSE, UserRole.PATIENT],
  },
  {
    id: 'patients',
    label: 'Patients',
    icon: Users,
    roles: [UserRole.ADMIN, UserRole.DOCTOR, UserRole.RECEPTIONIST, UserRole.NURSE, UserRole.PATIENT],
  },
  {
    id: 'doctors',
    label: 'Doctors & Nurses',
    icon: Stethoscope,
    roles: [UserRole.ADMIN, UserRole.DOCTOR, UserRole.RECEPTIONIST, UserRole.NURSE, UserRole.PATIENT],
  },
  {
    id: 'emr',
    label: 'Medical Records',
    icon: FileHeart,
    roles: [UserRole.ADMIN, UserRole.DOCTOR, UserRole.NURSE, UserRole.PATIENT],
  },
  {
    id: 'pharmacy',
    label: 'Pharmacy',
    icon: Pill,
    roles: [UserRole.ADMIN, UserRole.DOCTOR, UserRole.NURSE, UserRole.PATIENT],
  },
  {
    id: 'laboratory',
    label: 'Laboratory',
    icon: FlaskConical,
    roles: [UserRole.ADMIN, UserRole.DOCTOR, UserRole.NURSE, UserRole.RECEPTIONIST, UserRole.PATIENT],
  },
  {
    id: 'beds',
    label: 'Beds & Rooms',
    icon: BedDouble,
    roles: [UserRole.ADMIN, UserRole.DOCTOR, UserRole.NURSE, UserRole.RECEPTIONIST],
  },
  {
    id: 'attendance',
    label: 'Attendance',
    icon: Clock,
    roles: [UserRole.ADMIN, UserRole.DOCTOR, UserRole.NURSE, UserRole.RECEPTIONIST],
  },
  {
    id: 'billing',
    label: 'Billing & Invoices',
    icon: CreditCard,
    roles: [UserRole.ADMIN, UserRole.RECEPTIONIST, UserRole.PATIENT],
  },
  {
    id: 'salary',
    label: 'Salary',
    icon: Wallet,
    roles: [UserRole.ADMIN, UserRole.DOCTOR, UserRole.NURSE, UserRole.RECEPTIONIST],
  },
  {
    id: 'admin',
    label: 'Administration',
    icon: Shield,
    roles: [UserRole.ADMIN],
  },
];

const DEFAULT_SETTINGS: SystemSettings = {
  hospitalName: 'NEAR EAST HOSPİTOL',
  hospitalAddress: '420 Meridian Avenue, Suite 200, Boston, MA 02116',
  hospitalPhone: '(617) 555-0190',
  hospitalEmail: 'care@meridian.demo',
  appointmentSlotMinutes: 30,
  currencySymbol: '$',
  taxRatePercent: 0,
  dataRetentionDays: 2555,
  aiAutoReplyEnabled: true,
  aiAutoReplyDelayMinutes: 15,
  aiAutoReplyForPendingRequests: true,
  aiAutoReplyCustomNote: '',
};

export default function App() {
  const [authStatus, setAuthStatus] = useState<{
    loaded: boolean;
    requiresSetup: boolean;
    adminPasscodeConfigured: boolean;
    hospitalName: string;
  }>({
    loaded: false,
    requiresSetup: false,
    adminPasscodeConfigured: false,
    hospitalName: DEFAULT_SETTINGS.hospitalName,
  });

  const [user, setUser] = useState<AuthUser | null>(null);
  const [settings, setSettings] = useState<SystemSettings>(DEFAULT_SETTINGS);
  const [activeTab, setActiveTab] = useState<string>('dashboard');
  const [emrPatientId, setEmrPatientId] = useState<number | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  async function checkStatus() {
    try {
      const data = await api.get<{
        requiresSetup: boolean;
        adminPasscodeConfigured: boolean;
        hospitalName: string;
      }>('/api/auth/status');
      setAuthStatus({ loaded: true, ...data });
    } catch {
      setAuthStatus((prev) => ({ ...prev, loaded: true }));
    }
  }

  useEffect(() => {
    checkStatus();
  }, []);

  useEffect(() => {
    if (!user) return;
    api
      .get<SystemSettings>('/api/settings')
      .then((s) => setSettings(s))
      .catch(() => {
        // fallback defaults
      });
  }, [user]);

  async function handleSignOut() {
    try {
      await api.post('/api/auth/logout');
    } catch {
      // clear local memory anyway
    }
    setAuthToken(null);
    setUser(null);
    setActiveTab('dashboard');
    setEmrPatientId(null);
  }

  if (!authStatus.loaded) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <p className="text-sm text-slate-500">Loading NEAR EAST HOSPİTOL...</p>
      </div>
    );
  }

  if (!user) {
    return (
      <AuthPortal
        requiresSetup={authStatus.requiresSetup}
        adminPasscodeConfigured={authStatus.adminPasscodeConfigured}
        hospitalName={authStatus.hospitalName}
        onAuthenticated={(loggedInUser) => {
          setUser(loggedInUser);
          setActiveTab('dashboard');
        }}
        onSetupComplete={() => checkStatus()}
      />
    );
  }

  const visibleNav = NAV_ITEMS.filter((item) => item.roles.includes(user.role));
  const currentNav = visibleNav.find((n) => n.id === activeTab) || visibleNav[0];

  function handleNavigate(tabId: string) {
    if (visibleNav.some((n) => n.id === tabId)) {
      setActiveTab(tabId);
      setMobileMenuOpen(false);
    }
  }

  const roleLabel =
    user.role === UserRole.ADMIN
      ? 'Administrator'
      : user.role === UserRole.DOCTOR
        ? 'Doctor'
        : user.role === UserRole.RECEPTIONIST
          ? 'Receptionist'
          : user.role === UserRole.NURSE
            ? 'Nurse'
            : 'Patient';

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Mobile Sidebar Backdrop */}
      {mobileMenuOpen && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/40 lg:hidden"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-64 bg-white border-r border-slate-200 flex flex-col justify-between transition-transform duration-150 lg:static lg:translate-x-0 ${
          mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <div>
          <div className="h-16 px-6 border-b border-slate-200 flex items-center justify-between">
            <div className="flex items-center gap-2.5 min-w-0">
              <img
                src="/assets/aistudio/YDU_LOGO-300x300_44ed2aa5.png"
                alt="NEAR EAST HOSPİTOL logo"
                className="w-8 h-8 object-contain shrink-0"
              />
              <span className="text-sm font-bold tracking-tight text-slate-900 font-display whitespace-nowrap truncate">
                NEAR EAST HOSPİTOL
              </span>
            </div>
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="lg:hidden p-1 text-slate-400 hover:text-slate-700"
              aria-label="Close navigation"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          <nav className="p-4 space-y-1">
            {visibleNav.map((item) => {
              const Icon = item.icon;
              const active = currentNav.id === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNavigate(item.id)}
                  className={`w-full flex items-center gap-3 px-3.5 py-2.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-sky-50 text-sky-800'
                      : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                  }`}
                >
                  <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-sky-700' : 'text-slate-400'}`} />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="p-4 border-t border-slate-200">
          <div className="px-3 py-2">
            <p className="text-xs font-semibold text-slate-900 truncate">{user.fullName}</p>
            <p className="text-[11px] text-slate-500 truncate">
              {roleLabel} · {user.email}
            </p>
          </div>
          <button
            type="button"
            onClick={handleSignOut}
            className="mt-2 w-full flex items-center gap-2.5 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-lg transition-colors"
          >
            <LogOut className="w-4 h-4 text-slate-500" />
            <span>Sign Out</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar Contract */}
        <header className="h-16 bg-white border-b border-slate-200 px-4 sm:px-8 flex items-center justify-between gap-8 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 -ml-2 text-slate-600 hover:text-slate-900 rounded-lg"
              aria-label="Open navigation"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-400 hidden sm:inline whitespace-nowrap">{settings.hospitalName}</span>
              <span className="text-slate-300 hidden sm:inline">/</span>
              <h1 className="font-semibold text-slate-900 truncate">{currentNav.label}</h1>
            </div>
          </div>

          <div className="flex items-center gap-4 shrink-0">
            <span className="hidden sm:inline text-xs text-slate-600 whitespace-nowrap">
              {user.fullName} · {roleLabel}
            </span>
            <button
              type="button"
              onClick={handleSignOut}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              Sign Out
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-8 max-w-[1400px] w-full mx-auto">
          {currentNav.id === 'dashboard' && (
            <DashboardModule
              user={user}
              currencySymbol={settings.currencySymbol}
              onNavigate={handleNavigate}
            />
          )}
          {currentNav.id === 'patients' && (
            <PatientsModule
              user={user}
              onOpenEmrForPatient={(pid) => {
                setEmrPatientId(pid);
                handleNavigate('emr');
              }}
            />
          )}
          {currentNav.id === 'doctors' && (
            <DoctorsModule user={user} currencySymbol={settings.currencySymbol} />
          )}
          {currentNav.id === 'appointments' && (
            <AppointmentsModule
              user={user}
              settings={settings}
              onSettingsRefresh={() => {
                api
                  .get<SystemSettings>('/api/settings')
                  .then((s) => setSettings(s))
                  .catch(() => {
                    // keep current settings
                  });
              }}
            />
          )}
          {currentNav.id === 'emr' && (
            <EmrModule user={user} initialPatientId={emrPatientId} />
          )}
          {currentNav.id === 'pharmacy' && (
            <PharmacyModule user={user} currencySymbol={settings.currencySymbol} />
          )}
          {currentNav.id === 'laboratory' && <LaboratoryModule user={user} />}
          {currentNav.id === 'beds' && (
            <BedsRoomsModule user={user} currencySymbol={settings.currencySymbol} />
          )}
          {currentNav.id === 'attendance' && <AttendanceModule user={user} />}
          {currentNav.id === 'billing' && (
            <BillingModule user={user} settings={settings} />
          )}
          {currentNav.id === 'salary' && (
            <SalaryModule user={user} settings={settings} />
          )}
          {currentNav.id === 'admin' && (
            <AdminModule
              settings={settings}
              onSettingsUpdated={(next) => setSettings(next)}
            />
          )}
        </main>
      </div>
    </div>
  );
}
