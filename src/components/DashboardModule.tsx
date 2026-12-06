import { useEffect, useState } from 'react';
import {
  BarChart,
  Bar,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  Cell,
} from 'recharts';
import { Calendar, CheckSquare, Clock, Stethoscope, Users, CreditCard } from 'lucide-react';
import { api } from '../lib/api.ts';
import { AuthUser, DashboardSummary, UserRole } from '../shared/types.ts';
import { StatusText } from './StatusText.tsx';

interface DashboardModuleProps {
  user: AuthUser;
  currencySymbol: string;
  onNavigate: (tab: string) => void;
}

const DEPT_COLORS = ['#0284c7', '#0d9488', '#0369a1', '#14b8a6', '#475569'];

export function DashboardModule({ user, currencySymbol, onNavigate }: DashboardModuleProps) {
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    api
      .get<DashboardSummary>('/api/dashboard/summary')
      .then((data) => {
        if (active) {
          setSummary(data);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load dashboard.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="h-28 bg-white border border-slate-200 rounded-xl animate-pulse" />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 h-80 bg-white border border-slate-200 rounded-xl animate-pulse" />
          <div className="lg:col-span-5 h-80 bg-white border border-slate-200 rounded-xl animate-pulse" />
        </div>
      </div>
    );
  }

  if (error || !summary) {
    return (
      <div className="bg-white border border-rose-200 rounded-xl p-6 text-sm text-rose-700">
        {error || 'Dashboard data unavailable.'}
      </div>
    );
  }

  const { metrics } = summary;
  const showFinancials = user.role === UserRole.ADMIN || user.role === UserRole.RECEPTIONIST || user.role === UserRole.PATIENT;

  const kpiCards = [
    {
      label: user.role === UserRole.PATIENT ? 'My Medical Profile' : 'Registered Patients',
      value: metrics.totalPatients,
      sub: user.role === UserRole.PATIENT ? 'Active Portal Record' : 'Centralized EMR Directory',
      icon: Users,
      accent: 'text-sky-700 bg-sky-50',
      target: 'patients',
    },
    {
      label: 'Attending Doctors',
      value: metrics.totalDoctors,
      sub: 'Across clinical departments',
      icon: Stethoscope,
      accent: 'text-teal-700 bg-teal-50',
      target: 'doctors',
    },
    {
      label: "Today's Appointments",
      value: metrics.todayAppointments,
      sub: `${metrics.pendingAppointments} pending confirmation`,
      icon: Calendar,
      accent: 'text-sky-700 bg-sky-50',
      target: 'appointments',
    },
    {
      label: 'Completed Consultations',
      value: metrics.completedConsultations,
      sub: 'Recorded clinical visits',
      icon: CheckSquare,
      accent: 'text-teal-700 bg-teal-50',
      target: user.role === UserRole.RECEPTIONIST ? 'appointments' : 'emr',
    },
  ];

  return (
    <div className="space-y-6">
      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {kpiCards.map((kpi) => {
          const Icon = kpi.icon;
          return (
            <button
              key={kpi.label}
              type="button"
              onClick={() => onNavigate(kpi.target)}
              className="text-left bg-white border border-slate-200 hover:border-sky-300 rounded-xl p-5 transition-colors"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-medium text-slate-500">{kpi.label}</p>
                  <p className="mt-2 text-3xl font-semibold text-slate-900 font-mono tabular-nums">
                    {kpi.value}
                  </p>
                </div>
                <div className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${kpi.accent}`}>
                  <Icon className="w-4 h-4" />
                </div>
              </div>
              <p className="mt-3 text-xs text-slate-500">{kpi.sub}</p>
            </button>
          );
        })}
      </div>

      {/* Optional Financial Summary Banner for Admin/Receptionist/Patient */}
      {showFinancials && (
        <div className="bg-white border border-slate-200 rounded-xl px-5 py-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-teal-50 text-teal-700 flex items-center justify-center">
              <CreditCard className="w-4 h-4" />
            </div>
            <div>
              <p className="text-xs font-medium text-slate-500">
                {user.role === UserRole.PATIENT ? 'Outstanding Balance' : 'Collected Billing Revenue'}
              </p>
              <p className="text-lg font-semibold text-slate-900 font-mono tabular-nums">
                {currencySymbol}{metrics.monthlyRevenue.toFixed(2)}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-6">
            <div>
              <p className="text-xs text-slate-500">Open Invoices</p>
              <p className="text-sm font-semibold text-amber-700 font-mono tabular-nums">
                {metrics.unpaidInvoicesCount} awaiting settlement
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('billing')}
              className="px-3.5 py-2 text-xs font-medium text-sky-700 bg-sky-50 hover:bg-sky-100 rounded-lg transition-colors whitespace-nowrap"
            >
              Open Billing Ledger
            </button>
          </div>
        </div>
      )}

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6">
          <div className="flex items-center justify-between gap-4 mb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">7-Day Appointment &amp; Consultation Volume</h2>
              <p className="text-xs text-slate-500 mt-0.5">Scheduled visits compared with completed consultations</p>
            </div>
            <div className="flex items-center gap-4 text-xs text-slate-600">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-sky-600 inline-block" />
                Scheduled
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-teal-600 inline-block" />
                Completed
              </span>
            </div>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={summary.appointmentsByDay} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#ffffff',
                    borderColor: '#e2e8f0',
                    borderRadius: '8px',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="scheduled" name="Scheduled" fill="#0284c7" radius={[4, 4, 0, 0]} maxBarSize={28} />
                <Bar dataKey="completed" name="Completed" fill="#0d9488" radius={[4, 4, 0, 0]} maxBarSize={28} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6">
          <div className="mb-4">
            <h2 className="text-base font-semibold text-slate-900">Visits by Clinical Department</h2>
            <p className="text-xs text-slate-500 mt-0.5">Active outpatient distribution across units</p>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={summary.appointmentsByDepartment}
                layout="vertical"
                margin={{ top: 4, right: 16, left: 16, bottom: 0 }}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" horizontal={false} />
                <XAxis type="number" allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <YAxis
                  type="category"
                  dataKey="department"
                  width={120}
                  tick={{ fontSize: 12, fill: '#334155' }}
                  axisLine={false}
                  tickLine={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#ffffff',
                    borderColor: '#e2e8f0',
                    borderRadius: '8px',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="count" name="Appointments" radius={[0, 4, 4, 0]} maxBarSize={22}>
                  {summary.appointmentsByDepartment.map((entry, idx) => (
                    <Cell key={entry.department} fill={DEPT_COLORS[idx % DEPT_COLORS.length]} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Upcoming Queue & Recent Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Upcoming Appointment Queue</h2>
              <p className="text-xs text-slate-500">Pending, confirmed, and checked-in visits</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('appointments')}
              className="text-xs font-medium text-sky-700 hover:text-sky-800 whitespace-nowrap"
            >
              View All
            </button>
          </div>
          {summary.upcomingAppointments.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No upcoming appointments scheduled.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-medium text-slate-500">
                    <th className="py-2.5 px-4">Date &amp; Time</th>
                    <th className="py-2.5 px-4">Patient</th>
                    <th className="py-2.5 px-4">Physician</th>
                    <th className="py-2.5 px-4">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {summary.upcomingAppointments.map((appt) => (
                    <tr key={appt.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                        {appt.appointmentDate} · {appt.appointmentTime}
                      </td>
                      <td className="py-3 px-4">
                        <p className="font-medium text-slate-900 text-sm">{appt.patientName}</p>
                        <p className="text-xs font-mono text-slate-500">{appt.patientCode}</p>
                      </td>
                      <td className="py-3 px-4">
                        <p className="text-slate-800 text-sm">{appt.doctorName}</p>
                        <p className="text-xs text-slate-500">{appt.departmentName}</p>
                      </td>
                      <td className="py-3 px-4">
                        <StatusText status={appt.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Recent Hospital Activities</h2>
              <p className="text-xs text-slate-500">Role-attributed workflow events</p>
            </div>
            <Clock className="w-4 h-4 text-slate-400" />
          </div>
          {summary.recentActivities.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500">
              No recent activity recorded yet.
            </div>
          ) : (
            <div className="divide-y divide-slate-100">
              {summary.recentActivities.map((act) => (
                <div key={act.id} className="px-6 py-3.5">
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                    <span className="font-medium text-slate-700 capitalize">{act.userRole}</span>
                    <span className="font-mono tabular-nums">
                      {new Date(act.createdAt).toLocaleString('en-US', {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                  <p className="mt-1 text-sm text-slate-800">{act.details}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
