import {
  AlertCircle,
  CheckCircle2,
  Clock,
  MinusCircle,
  UserCheck,
} from 'lucide-react';

interface StatusTextProps {
  status: string;
}

export function StatusText({ status }: StatusTextProps) {
  const normalized = status.toLowerCase();

  if (
    normalized === 'completed' ||
    normalized === 'paid' ||
    normalized === 'available' ||
    normalized === 'active' ||
    normalized === 'in stock' ||
    normalized === 'dispensed' ||
    normalized === 'present' ||
    normalized === 'on duty' ||
    normalized === 'mild'
  ) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-teal-700 dark:text-teal-400 whitespace-nowrap">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-teal-600 dark:text-teal-400" />
        <span>{status}</span>
      </span>
    );
  }

  if (
    normalized === 'confirmed' ||
    normalized === 'checked-in' ||
    normalized === 'approved' ||
    normalized === 'in progress' ||
    normalized === 'sample collected' ||
    normalized === 'occupied'
  ) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-700 dark:text-sky-400 whitespace-nowrap">
        <UserCheck className="w-3.5 h-3.5 shrink-0 text-sky-600 dark:text-sky-400" />
        <span>{status}</span>
      </span>
    );
  }

  if (
    normalized === 'pending' ||
    normalized === 'partially paid' ||
    normalized === 'moderate' ||
    normalized === 'on leave' ||
    normalized === 'low stock' ||
    normalized === 'late' ||
    normalized === 'cleaning' ||
    normalized === 'ordered' ||
    normalized === 'urgent'
  ) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-400 whitespace-nowrap">
        <Clock className="w-3.5 h-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
        <span>{status}</span>
      </span>
    );
  }

  if (
    normalized === 'cancelled' ||
    normalized === 'unpaid' ||
    normalized === 'severe' ||
    normalized === 'inactive' ||
    normalized === 'void' ||
    normalized === 'out of stock' ||
    normalized === 'absent' ||
    normalized === 'maintenance' ||
    normalized === 'stat'
  ) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-rose-700 dark:text-rose-400 whitespace-nowrap">
        <AlertCircle className="w-3.5 h-3.5 shrink-0 text-rose-600 dark:text-rose-400" />
        <span>{status}</span>
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 whitespace-nowrap">
      <MinusCircle className="w-3.5 h-3.5 shrink-0 text-slate-400 dark:text-slate-500" />
      <span>{status}</span>
    </span>
  );
}
