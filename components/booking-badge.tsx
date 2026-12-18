const labels: Record<string, string> = {
  pending_confirmation: 'Pending',
  pending_reschedule_confirmation: 'Rescheduled · pending',
  pending_payment: 'Awaiting payment',
  pending: 'Unpaid',
  partially_refunded: 'Partial refund',
};

function tone(status: string) {
  switch (status) {
    case 'confirmed':
    case 'paid': return 'mint';
    case 'cancelled':
    case 'disputed':
    case 'failed': return 'berry';
    case 'refunded':
    case 'partially_refunded': return 'blue';
    case 'pending_reschedule_confirmation': return 'lilac';
    case 'pending_confirmation': return 'peach';
    default: return undefined;
  }
}

export function BookingBadge({ value }: { value: string | null }) {
  const status = value || 'pending';
  const label = labels[status] ?? (status[0].toUpperCase() + status.slice(1).replaceAll('_', ' '));
  return <span className="badge bg-mist text-muted" data-tone={tone(status)}>{label}</span>;
}
