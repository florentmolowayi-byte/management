import React, { useEffect, useState } from 'react';
import { Bot, CheckCircle2, Clock, MessageSquare, Play, Save, X } from 'lucide-react';
import { api } from '../lib/api.ts';
import { AppointmentAutomationStatus, AuthUser, UserRole } from '../shared/types.ts';

interface AppointmentAutomationModalProps {
  user: AuthUser;
  onClose: () => void;
  onAutomationChanged: () => void;
  onOpenAppointmentMessages: (appointmentId: number) => void;
}

const DELAY_PRESETS = [1, 5, 15, 30, 60];

function formatTriggerLabel(triggerType: string): string {
  switch (triggerType) {
    case 'sla_message':
      return 'Scheduled Message Follow-up';
    case 'sla_request':
      return 'Pending Request Update';
    case 'instant_ai':
      return 'Instant Unseen Reply';
    case 'manual_ai':
      return 'On-Demand AI Reply';
    default:
      return 'AI Reply';
  }
}

function formatUtcTimestamp(ts: string): string {
  const trimmed = ts.trim();
  const iso = trimmed.includes('T')
    ? trimmed.endsWith('Z') || /[+-]\d{2}:\d{2}$/.test(trimmed)
      ? trimmed
      : `${trimmed}Z`
    : `${trimmed.replace(' ', 'T')}Z`;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return ts;
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function AppointmentAutomationModal({
  user,
  onClose,
  onAutomationChanged,
  onOpenAppointmentMessages,
}: AppointmentAutomationModalProps) {
  const isAdmin = user.role === UserRole.ADMIN;
  const canRunSweep =
    user.role === UserRole.ADMIN ||
    user.role === UserRole.DOCTOR ||
    user.role === UserRole.RECEPTIONIST;

  const [status, setStatus] = useState<AppointmentAutomationStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [sweepErrors, setSweepErrors] = useState<Array<{ appointmentCode: string; error: string }>>([]);

  const [enabled, setEnabled] = useState(true);
  const [delayMinutes, setDelayMinutes] = useState('15');
  const [forPendingRequests, setForPendingRequests] = useState(true);
  const [customNote, setCustomNote] = useState('');

  async function loadStatus() {
    setLoading(true);
    try {
      const data = await api.get<AppointmentAutomationStatus>('/api/appointments/automation/status');
      setStatus(data);
      setEnabled(data.config.aiAutoReplyEnabled);
      setDelayMinutes(String(data.config.aiAutoReplyDelayMinutes));
      setForPendingRequests(data.config.aiAutoReplyForPendingRequests);
      setCustomNote(data.config.aiAutoReplyCustomNote || '');
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load automation status.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadStatus();
  }, []);

  async function handleSaveConfig(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const parsedDelay = Math.round(Number(delayMinutes));
    if (!Number.isFinite(parsedDelay) || parsedDelay < 1 || parsedDelay > 1440) {
      setError('Response delay must be between 1 and 1,440 minutes (24 hours).');
      return;
    }

    setSaving(true);
    try {
      const updated = await api.put<AppointmentAutomationStatus>(
        '/api/appointments/automation/config',
        {
          aiAutoReplyEnabled: enabled,
          aiAutoReplyDelayMinutes: parsedDelay,
          aiAutoReplyForPendingRequests: forPendingRequests,
          aiAutoReplyCustomNote: customNote,
        }
      );
      setStatus(updated);
      setDelayMinutes(String(updated.config.aiAutoReplyDelayMinutes));
      setNotice('Automated AI message settings saved.');
      onAutomationChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save automation settings.');
    } finally {
      setSaving(false);
    }
  }

  async function handleRunSweep() {
    setError(null);
    setNotice(null);
    setSweepErrors([]);
    setRunning(true);
    try {
      const result = await api.post<{
        skipped: boolean;
        reason?: string;
        processedMessages: number;
        processedRequests: number;
        errors: Array<{ appointmentCode: string; error: string }>;
        status: AppointmentAutomationStatus;
      }>('/api/appointments/automation/run');

      setStatus(result.status);
      if (result.errors?.length) {
        setSweepErrors(result.errors);
      }

      if (result.skipped) {
        setNotice(result.reason || 'Automation check skipped.');
      } else if (result.processedMessages === 0 && result.processedRequests === 0) {
        if (!result.errors?.length) {
          setNotice('Checked queue — no overdue unacknowledged messages or pending requests right now.');
        }
      } else {
        setNotice(
          `Sent ${result.processedMessages} message follow-up(s) and ${result.processedRequests} pending request update(s).`
        );
        onAutomationChanged();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to run overdue check.');
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-2xl max-w-3xl w-full max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4 shrink-0">
          <div>
            <div className="flex items-center gap-2 text-xs font-medium text-sky-700">
              <Bot className="w-4 h-4" />
              <span>Automated Appointment Messaging</span>
            </div>
            <h3 className="text-lg font-semibold text-slate-900 mt-0.5">
              AI Unacknowledged Follow-Up Rules
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Automatically sends a polite confirmation or interim status update on the doctor&apos;s behalf when a patient message or pending appointment request goes unacknowledged past the configured time.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg shrink-0"
            aria-label="Close AI automation settings"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {error && (
            <div className="p-3.5 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
              {error}
            </div>
          )}
          {notice && (
            <div className="p-3.5 rounded-lg bg-teal-50 border border-teal-200 text-xs text-teal-800 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 text-teal-600" />
              <span>{notice}</span>
            </div>
          )}
          {sweepErrors.length > 0 && (
            <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1">
              <p className="font-semibold">Some automated replies could not be generated:</p>
              {sweepErrors.map((item, idx) => (
                <p key={idx}>
                  <span className="font-mono font-medium">{item.appointmentCode}</span>: {item.error}
                </p>
              ))}
            </div>
          )}

          {loading || !status ? (
            <div className="space-y-4">
              <div className="grid grid-cols-3 gap-4">
                {[1, 2, 3].map((n) => (
                  <div key={n} className="h-20 bg-slate-100 rounded-xl animate-pulse" />
                ))}
              </div>
              <div className="h-44 bg-slate-100 rounded-xl animate-pulse" />
            </div>
          ) : (
            <>
              {/* Live Queue Metrics */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-4">
                  <p className="text-xs text-slate-500">Overdue Unseen Messages</p>
                  <p
                    className={`mt-1.5 text-2xl font-semibold font-mono tabular-nums ${
                      status.summary.overdueMessagesCount > 0 ? 'text-amber-700' : 'text-slate-900'
                    }`}
                  >
                    {status.summary.overdueMessagesCount}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Waiting &gt; {status.config.aiAutoReplyDelayMinutes} min
                  </p>
                </div>

                <div className="bg-slate-50 border border-slate-200 rounded-xl p-4">
                  <p className="text-xs text-slate-500">Overdue Pending Requests</p>
                  <p
                    className={`mt-1.5 text-2xl font-semibold font-mono tabular-nums ${
                      status.summary.overdueRequestsCount > 0 ? 'text-amber-700' : 'text-slate-900'
                    }`}
                  >
                    {status.summary.overdueRequestsCount}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    {status.summary.unacknowledgedPendingCount} total pending doctor review
                  </p>
                </div>

                <div className="bg-slate-50 border border-slate-200 rounded-xl p-4">
                  <p className="text-xs text-slate-500">AI Replies Sent</p>
                  <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-teal-700">
                    {status.summary.totalAiRepliesSent}
                  </p>
                  <p className="text-[11px] text-slate-500 mt-0.5">Background check runs every 60s</p>
                </div>
              </div>

              {/* Manual Run Banner */}
              {canRunSweep && (
                <div className="border border-slate-200 rounded-xl px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start gap-2.5 text-xs text-slate-600">
                    <Clock className="w-4 h-4 text-sky-700 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-medium text-slate-900">
                        Run immediate SLA check
                      </p>
                      <p className="text-slate-500 mt-0.5">
                        Checks for any patient messages or pending requests past the {status.config.aiAutoReplyDelayMinutes}-minute threshold and dispatches polite AI updates right away.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={handleRunSweep}
                    disabled={running}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>{running ? 'Sending Replies...' : 'Check & Send Overdue Now'}</span>
                  </button>
                </div>
              )}

              {/* Configuration Form */}
              <form onSubmit={handleSaveConfig} className="space-y-4 border-t border-slate-200 pt-5">
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-semibold text-slate-900">Wait-Time &amp; Behavior Settings</h4>
                  {!isAdmin && (
                    <span className="text-xs text-slate-500">Managed by Administrator</span>
                  )}
                </div>

                <label className="flex items-start gap-3 cursor-pointer">
                  <input
                    type="checkbox"
                    disabled={!isAdmin}
                    checked={enabled}
                    onChange={(e) => setEnabled(e.target.checked)}
                    className="mt-0.5 rounded border-slate-300 text-sky-600 focus:ring-sky-600 disabled:opacity-60"
                  />
                  <div>
                    <span className="text-sm font-medium text-slate-900">
                      Enable scheduled AI auto-replies
                    </span>
                    <p className="text-xs text-slate-500">
                      When enabled, the server checks every minute and replies once per unacknowledged patient message or request.
                    </p>
                  </div>
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      Doctor Response Window (minutes)
                    </label>
                    <div className="flex flex-wrap items-center gap-1.5 mb-2">
                      {DELAY_PRESETS.map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          disabled={!isAdmin}
                          onClick={() => setDelayMinutes(String(preset))}
                          className={`px-2.5 py-1 text-xs font-mono rounded-md border transition-colors disabled:opacity-60 ${
                            Number(delayMinutes) === preset
                              ? 'bg-sky-700 text-white border-sky-700'
                              : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                          }`}
                        >
                          {preset}m
                        </button>
                      ))}
                    </div>
                    <input
                      type="number"
                      min={1}
                      max={1440}
                      disabled={!isAdmin}
                      value={delayMinutes}
                      onChange={(e) => setDelayMinutes(e.target.value)}
                      className="w-36 px-3 py-2 text-sm border border-slate-300 rounded-lg font-mono disabled:bg-slate-50"
                    />
                    <span className="ml-2 text-xs text-slate-500">min (1–1440)</span>
                  </div>

                  <label className="flex items-start gap-2.5 pb-2 cursor-pointer">
                    <input
                      type="checkbox"
                      disabled={!isAdmin}
                      checked={forPendingRequests}
                      onChange={(e) => setForPendingRequests(e.target.checked)}
                      className="mt-0.5 rounded border-slate-300 text-sky-600 focus:ring-sky-600 disabled:opacity-60"
                    />
                    <span className="text-xs text-slate-700 leading-relaxed">
                      Also auto-acknowledge <span className="font-medium">Pending</span> appointment requests if the doctor hasn&apos;t acknowledged or confirmed them in time.
                    </span>
                  </label>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    Clinic Instructions Included in AI Replies (Optional)
                  </label>
                  <textarea
                    rows={2}
                    disabled={!isAdmin}
                    maxLength={400}
                    value={customNote}
                    onChange={(e) => setCustomNote(e.target.value)}
                    placeholder="e.g., Please arrive 15 minutes early with photo ID and recent lab results."
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg disabled:bg-slate-50"
                  />
                </div>

                {isAdmin && (
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={saving}
                      className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-60 rounded-lg transition-colors"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>{saving ? 'Saving...' : 'Save Automation Rules'}</span>
                    </button>
                  </div>
                )}
              </form>

              {/* Recent Automated Replies Log */}
              <div className="border-t border-slate-200 pt-5 space-y-3">
                <h4 className="text-sm font-semibold text-slate-900">
                  Recent Automated Replies ({status.recentAutomatedReplies.length})
                </h4>
                {status.recentAutomatedReplies.length === 0 ? (
                  <p className="text-xs text-slate-500 py-4 text-center bg-slate-50 rounded-lg border border-slate-200">
                    No automated AI replies have been sent yet.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                    {status.recentAutomatedReplies.map((item) => (
                      <div key={item.id} className="p-3.5 bg-white hover:bg-slate-50/70 flex items-start justify-between gap-4">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                            <span className="font-mono font-semibold text-sky-700">
                              {item.appointmentCode}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="font-medium text-slate-900">{item.patientName}</span>
                            <span aria-hidden="true">·</span>
                            <span className="text-teal-700 font-medium">
                              {formatTriggerLabel(item.triggerType)}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">
                              {formatUtcTimestamp(item.createdAt)}
                            </span>
                          </div>
                          <p className="text-xs text-slate-700 line-clamp-2">{item.message}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => onOpenAppointmentMessages(item.appointmentId)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-sky-700 hover:bg-sky-50 rounded-md whitespace-nowrap shrink-0"
                        >
                          <MessageSquare className="w-3.5 h-3.5" />
                          <span>View</span>
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
