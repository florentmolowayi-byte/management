import React, { useEffect, useRef, useState } from 'react';
import { Bot, CheckCheck, Clock, Send, X } from 'lucide-react';
import { api } from '../lib/api.ts';
import { Appointment, AppointmentMessage, AuthUser, UserRole } from '../shared/types.ts';
import { StatusText } from './StatusText.tsx';

interface AppointmentMessagesModalProps {
  appointment: Appointment;
  user: AuthUser;
  autoReplyEnabled?: boolean;
  autoReplyDelayMinutes?: number;
  onClose: () => void;
  onThreadUpdated: () => void;
}

function formatAiTriggerLabel(triggerType?: string): string {
  switch (triggerType) {
    case 'sla_message':
      return 'Scheduled status update';
    case 'sla_request':
      return 'Automated request acknowledgement';
    case 'instant_ai':
      return 'Instant AI reply';
    case 'manual_ai':
      return 'AI assistant reply';
    default:
      return 'Automated interim reply';
  }
}

function formatMessageTime(ts: string): string {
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

export function AppointmentMessagesModal({
  appointment,
  user,
  autoReplyEnabled = true,
  autoReplyDelayMinutes = 15,
  onClose,
  onThreadUpdated,
}: AppointmentMessagesModalProps) {
  const [messages, setMessages] = useState<AppointmentMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState('');
  const [autoReplyIfUnseen, setAutoReplyIfUnseen] = useState(user.role !== UserRole.DOCTOR);
  const [sending, setSending] = useState(false);
  const [generatingAi, setGeneratingAi] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  const isAssignedDoctor = user.role === UserRole.DOCTOR && user.doctorId === appointment.doctorId;

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    api
      .get<AppointmentMessage[]>(`/api/appointments/${appointment.id}/messages`)
      .then((data) => {
        if (!active) return;
        setMessages(data);
        if (isAssignedDoctor) {
          onThreadUpdated();
        }
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Unable to load messages.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [appointment.id]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, generatingAi]);

  const hasUnseenForDoctor = messages.some(
    (m) => !m.seenByDoctor && !m.isAiReply && m.senderRole !== 'doctor'
  );
  const isUnackPending =
    appointment.status === 'Pending' && !appointment.doctorAcknowledgedAt;

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    if (!draft.trim()) return;
    setError(null);
    setSending(true);
    try {
      const res = await api.post<{
        messages: AppointmentMessage[];
        aiError: string | null;
      }>(`/api/appointments/${appointment.id}/messages`, {
        message: draft.trim(),
        autoReplyIfUnseen: !isAssignedDoctor && autoReplyIfUnseen,
      });
      setMessages(res.messages);
      setDraft('');
      if (res.aiError) {
        setError(`Message sent, but AI auto-reply failed: ${res.aiError}`);
      }
      onThreadUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send message.');
    } finally {
      setSending(false);
    }
  }

  async function handleTriggerAiReply() {
    setError(null);
    setGeneratingAi(true);
    try {
      const res = await api.post<{ messages: AppointmentMessage[] }>(
        `/api/appointments/${appointment.id}/messages/ai-reply`
      );
      setMessages(res.messages);
      onThreadUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate AI reply.');
    } finally {
      setGeneratingAi(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-2xl max-w-2xl w-full h-[82vh] max-h-[720px] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 flex items-start justify-between gap-4 shrink-0">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span className="font-mono font-semibold text-sky-700">{appointment.appointmentCode}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {appointment.appointmentDate} {appointment.appointmentTime}
              </span>
              <span aria-hidden="true">·</span>
              <StatusText status={appointment.status} />
              {appointment.status === 'Pending' && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className={appointment.doctorAcknowledgedAt ? 'text-teal-700 font-medium' : 'text-amber-700'}>
                    {appointment.doctorAcknowledgedAt
                      ? 'Doctor acknowledged'
                      : 'Awaiting doctor acknowledgement'}
                  </span>
                </>
              )}
            </div>
            <h3 className="text-base font-semibold text-slate-900 mt-1 truncate">
              {appointment.patientName} &amp; {appointment.doctorName}
            </h3>
            <p className="text-xs text-slate-500 truncate">
              {appointment.departmentName} · {appointment.reason}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg shrink-0"
            aria-label="Close appointment messages"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Unseen by doctor / Unacknowledged Pending AI Auto-Reply Bar */}
        {!loading && (hasUnseenForDoctor || isUnackPending) && !isAssignedDoctor && (
          <div className="px-6 py-3 bg-sky-50 border-b border-sky-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
            <div className="flex items-start gap-2.5 text-xs text-sky-900">
              <Clock className="w-4 h-4 text-sky-700 shrink-0 mt-0.5" />
              <span>
                <span className="font-medium">{appointment.doctorName}</span>{' '}
                {hasUnseenForDoctor
                  ? 'has not seen the latest message yet.'
                  : 'has not acknowledged this pending request yet.'}
                {autoReplyEnabled
                  ? ` Auto-reply runs after ${autoReplyDelayMinutes} min if unacknowledged, or you can send an update now.`
                  : ' The AI assistant can send an interim reply with appointment details.'}
              </span>
            </div>
            <button
              type="button"
              onClick={handleTriggerAiReply}
              disabled={generatingAi || sending}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-sky-700 hover:bg-sky-800 disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Bot className="w-3.5 h-3.5" />
              <span>{generatingAi ? 'Generating Reply...' : 'Reply with AI Now'}</span>
            </button>
          </div>
        )}

        {/* Messages Thread */}
        <div className="flex-1 overflow-y-auto p-6 space-y-4 bg-slate-50/70">
          {loading ? (
            <div className="space-y-3">
              {[1, 2].map((n) => (
                <div key={n} className="h-16 bg-slate-200/70 rounded-xl animate-pulse" />
              ))}
            </div>
          ) : messages.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center px-6">
              <Bot className="w-8 h-8 text-slate-300 mb-2" />
              <p className="text-sm font-medium text-slate-900">No messages yet for this appointment</p>
              <p className="text-xs text-slate-500 mt-1 max-w-sm">
                Send a question about your appointment time, preparation, or status. If {appointment.doctorName} hasn&apos;t seen it yet, the AI assistant can reply immediately.
              </p>
            </div>
          ) : (
            messages.map((msg) => {
              const isOwn = msg.senderUserId === user.id && !msg.isAiReply;
              return (
                <div
                  key={msg.id}
                  className={`flex flex-col ${isOwn ? 'items-end' : 'items-start'}`}
                >
                  <div className="flex items-center gap-1.5 text-[11px] text-slate-500 mb-1 px-1">
                    {msg.isAiReply && <Bot className="w-3.5 h-3.5 text-teal-700" />}
                    <span className="font-medium text-slate-700">{msg.senderName}</span>
                    <span aria-hidden="true">·</span>
                    <span className={msg.isAiReply ? 'text-teal-700 font-medium' : 'capitalize'}>
                      {msg.isAiReply ? formatAiTriggerLabel(msg.triggerType) : msg.senderRole}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {formatMessageTime(msg.createdAt)}
                    </span>
                  </div>

                  <div
                    className={`max-w-[85%] rounded-xl px-4 py-3 text-sm leading-relaxed whitespace-pre-line border ${
                      msg.isAiReply
                        ? 'bg-teal-50 border-teal-200 text-slate-900'
                        : isOwn
                          ? 'bg-sky-700 border-sky-700 text-white'
                          : 'bg-white border-slate-200 text-slate-900'
                    }`}
                  >
                    {msg.message}
                  </div>

                  {!msg.isAiReply && msg.senderRole !== 'doctor' && (
                    <div className="mt-1 px-1 flex items-center gap-1 text-[11px]">
                      {msg.seenByDoctor ? (
                        <span className="inline-flex items-center gap-1 text-teal-700">
                          <CheckCheck className="w-3.5 h-3.5" />
                          <span>Seen by {appointment.doctorName}</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-amber-700">
                          <Clock className="w-3 h-3" />
                          <span>Not yet seen by doctor</span>
                        </span>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}

          {(sending && !isAssignedDoctor && autoReplyIfUnseen) || generatingAi ? (
            <div className="flex items-center gap-2 text-xs text-teal-700 px-1">
              <Bot className="w-4 h-4 shrink-0" />
              <span>AI assistant is drafting an interim reply...</span>
            </div>
          ) : null}

          <div ref={bottomRef} />
        </div>

        {/* Error notice */}
        {error && (
          <div className="px-6 py-2.5 bg-rose-50 border-t border-rose-200 text-xs text-rose-700 shrink-0">
            {error}
          </div>
        )}

        {/* Composer */}
        <form onSubmit={handleSend} className="p-4 border-t border-slate-200 bg-white space-y-2.5 shrink-0">
          {!isAssignedDoctor && (
            <label className="flex items-center gap-2 text-xs text-slate-600 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={autoReplyIfUnseen}
                onChange={(e) => setAutoReplyIfUnseen(e.target.checked)}
                className="rounded border-slate-300 text-sky-600 focus:ring-sky-600"
              />
              <span>
                Send instant AI reply if <span className="font-medium text-slate-800">{appointment.doctorName}</span> hasn&apos;t seen my message yet
                {autoReplyEnabled && (
                  <span className="text-slate-400"> · Scheduled follow-up runs after {autoReplyDelayMinutes} min</span>
                )}
              </span>
            </label>
          )}
          <div className="flex items-end gap-2.5">
            <textarea
              rows={2}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  if (draft.trim() && !sending) {
                    void handleSend(e);
                  }
                }
              }}
              placeholder={
                isAssignedDoctor
                  ? `Reply directly to ${appointment.patientName}...`
                  : `Message ${appointment.doctorName} about this appointment...`
              }
              className="flex-1 px-3.5 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600 resize-none"
            />
            <button
              type="submit"
              disabled={sending || generatingAi || !draft.trim()}
              className="inline-flex items-center gap-1.5 px-4 py-2.5 bg-sky-700 hover:bg-sky-800 disabled:opacity-50 text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Send className="w-4 h-4" />
              <span>{sending ? 'Sending...' : 'Send'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
