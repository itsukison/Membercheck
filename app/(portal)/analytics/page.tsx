'use client';

import Monthly from './monthly';
import { allRows, type Ledger } from '@/lib/reporting';
import { analyticsAccess } from '@/lib/analytics-access';
import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/AuthContext';
import { supabase } from '@/lib/supabase';
import { ChevronDown, ChevronUp } from 'lucide-react';

function formatDate(dateStr: string): string {
  return new Date(dateStr).toLocaleString('en-US', {
    timeZone: 'Asia/Tokyo',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
}

function timeAgo(dateStr: string): string {
  const diff = Date.now() - new Date(dateStr).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

type UserRow = {
  user_id: string;
  email: string;
  name: string;
  signed_up_at: string;
  last_seen_at: string;
  total_bookings: number;
  paid_bookings: number;
  max_step_reached: number | null;
  has_payment_attempt: boolean;
};

type EventRow = {
  id: string;
  tourist_id: string;
  email: string;
  name: string;
  event_type: string;
  properties: Record<string, unknown>;
  created_at: string;
};

const STEP_LABELS: Record<number, string> = {
  0: 'Sign-in',
  1: 'Plan',
  2: 'Location',
  3: 'Date & Time',
  4: 'Group Size',
  5: 'Add-ons',
  6: 'Contact details',
  7: 'Review',
};

function getDropoffStage(user: UserRow): { label: string; color: string } {
  if (user.paid_bookings > 0) return { label: 'Paid', color: 'bg-emerald-50 text-emerald-800' };
  if (user.has_payment_attempt)
    return { label: 'Checkout started', color: 'bg-(--accent-soft) text-(--accent)' };
  if (user.total_bookings > 0)
    return { label: 'Booking created', color: 'bg-(--accent-soft) text-(--accent)' };
  if (user.max_step_reached !== null) {
    return {
      label: `Reached ${STEP_LABELS[user.max_step_reached] ?? `Step ${user.max_step_reached}`}`,
      color: 'bg-neutral-100 text-neutral-700',
    };
  }
  const returnedAfterSignup =
    new Date(user.last_seen_at).getTime() - new Date(user.signed_up_at).getTime() > 30000;
  if (returnedAfterSignup) return { label: 'Signed up, returned', color: 'bg-neutral-100 text-neutral-700' };
  return { label: 'Signed up only', color: 'bg-neutral-100 text-neutral-700' };
}

function describeEvent(event: EventRow): string {
  if (event.event_type === 'booking_step_entered') {
    const step = event.properties.step as number;
    const name = STEP_LABELS[step] ?? `Step ${step}`;
    return `Reached ${name}`;
  }
  if (event.event_type === 'payment_initiated') {
    const amount = event.properties.amount as number;
    return `Started payment of $${amount}`;
  }
  if (event.event_type === 'payment_cancelled') return 'Cancelled at Stripe checkout';
  if (event.event_type === 'payment_success') return 'Payment completed';
  return event.event_type.replace(/_/g, ' ');
}

export default function AnalyticsPage() {
  const { member, loading } = useAuth();
  const router = useRouter();
  const allowed = analyticsAccess(member);
  useEffect(() => {
    if (!loading && !allowed) router.replace('/dashboard');
  }, [loading, allowed, router]);

  return allowed ? (
    <Monthly key={member?.id}>
      {allowed === 'owner' && member?.canViewFinances
        ? (ledger, revision) => <Accounts key={revision} ledger={ledger} />
        : undefined}
    </Monthly>
  ) : null;
}

function Accounts({ ledger }: { ledger: Ledger | null | undefined }) {
  const [users, setUsers] = useState<UserRow[]>([]);
  const [page, setPage] = useState(0);
  const [events, setEvents] = useState<EventRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [expandedUser, setExpandedUser] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const [accounts, eventsRes] = await Promise.all([
          allRows<UserRow>((a, b) =>
            supabase
              .rpc('get_analytics_users')
              .order('signed_up_at', { ascending: false })
              .order('user_id')
              .range(a, b),
          ),
          supabase.rpc('get_recent_events', { p_limit: 30 }),
        ]);

        if (eventsRes.error) throw new Error(eventsRes.error.message);

        setUsers(accounts);
        setEvents((eventsRes.data as EventRow[]) ?? []);
      } catch {
        setError(true);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const totalSignups = users.length;
  const returnedUsers = users.filter(
    (u) =>
      new Date(u.last_seen_at).getTime() - new Date(u.signed_up_at).getTime() > 30000 || u.total_bookings > 0,
  ).length;
  const startedBooking = users.filter((u) => u.total_bookings > 0).length;
  const reachedPayment = users.filter((u) => u.has_payment_attempt).length;
  const verified = new Map<string, number>();
  for (const payment of Object.values(ledger?.payments ?? {})) {
    if (payment.outcome === 'paid') verified.set(payment.customer, 1 + (verified.get(payment.customer) ?? 0));
  }
  const completedPayment = ledger ? users.filter((u) => verified.has(u.user_id)).length : null;

  const metrics = [
    { label: 'Signups', count: totalSignups, description: 'All customer accounts' },
    { label: 'Active after signup', count: returnedUsers, description: 'Active after 30s or booked' },
    { label: 'Created a booking', count: startedBooking, description: 'Includes unpaid bookings' },
    { label: 'Started checkout', count: reachedPayment, description: 'Tried to pay with Stripe' },
    { label: 'Paying customers', count: completedPayment, description: 'At least one fully paid booking' },
  ];
  const pageSize = 10;
  const pages = Math.ceil(totalSignups / pageSize);

  if (loading)
    return (
      <p role="status" className="panel p-5 caption">
        Loading customer activity…
      </p>
    );
  if (error)
    return (
      <p role="alert" className="notice">
        Couldn’t load customer activity. Refresh to try again.
      </p>
    );
  return (
    <>
      <section className="panel overflow-hidden">
        <div className="panel-heading">
          <h2>Customer accounts</h2>
          <span className="caption">Percentages are out of all signups.</span>
        </div>
        <dl className="grid @[840px]:grid-cols-5 gap-px bg-(--line)">
          {metrics.map(({ label, count, description }, i) => (
            <div
              key={label}
              className="bg-white grid grid-cols-[1fr_auto] items-center px-4 py-3 @[840px]:block @[840px]:py-5"
            >
              <dt className="font-medium text-[13px]">{label}</dt>
              <dd className="row-span-2 flex gap-2 items-baseline @[840px]:my-1">
                <span className="text-xl font-semibold tracking-tight @[840px]:text-2xl">
                  {count?.toLocaleString('en-US') ?? '—'}
                </span>
                {i > 0 && count !== null && totalSignups > 0 && (
                  <span className="caption">{Math.round((100 * count) / totalSignups)}%</span>
                )}
              </dd>
              <dd className="caption text-xs">{description}</dd>
            </div>
          ))}
        </dl>
      </section>
      <section className="panel overflow-hidden">
        <div className="panel-heading">
          <h2>Customer activity</h2>
          <span className="caption">Select a customer for details.</span>
        </div>
        {users.length === 0 ? (
          <p className="p-5 caption">No signups yet.</p>
        ) : (
          <table className="customers table-fixed">
            <thead>
              <tr className="text-left">
                <th>Customer</th>
                <th className="hidden @[760px]:table-cell w-48">Signed up</th>
                <th className="hidden @[600px]:table-cell w-48">Bookings</th>
                <th className="w-32 @sm:w-48">Stage</th>
                <th className="w-8 @sm:w-12" aria-label="Details" />
              </tr>
            </thead>
            <tbody>
              {users.slice(page * pageSize, (page + 1) * pageSize).map((account) => {
                const user = { ...account, paid_bookings: verified.get(account.user_id) ?? 0 };
                const stage =
                  !ledger && user.total_bookings > 0
                    ? { label: 'Payment unverified', color: 'bg-neutral-100 text-neutral-700' }
                    : getDropoffStage(user);
                const expanded = expandedUser === user.user_id;
                const toggle = () => setExpandedUser(expanded ? null : user.user_id);
                const bookingCount =
                  Number(user.total_bookings) +
                  ' total · ' +
                  (ledger ? user.paid_bookings : '—') +
                  ' fully paid';
                return (
                  <React.Fragment key={user.user_id}>
                    <tr className="cursor-pointer" onClick={toggle}>
                      <td>
                        <button className="w-full text-left" aria-expanded={expanded}>
                          <span className="block truncate font-medium">
                            {user.name || 'Unnamed customer'}
                          </span>
                          <span className="block truncate text-(--muted)">{user.email}</span>
                        </button>
                      </td>
                      <td className="hidden @[760px]:table-cell">{formatDate(user.signed_up_at)}</td>
                      <td className="hidden @[600px]:table-cell">{bookingCount}</td>
                      <td>
                        <span
                          className={'inline-block rounded-md px-2 py-1 font-medium text-xs ' + stage.color}
                        >
                          {stage.label}
                        </span>
                      </td>
                      <td className="px-1">
                        {expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                      </td>
                    </tr>
                    {expanded && (
                      <tr className="bg-neutral-50">
                        <td colSpan={5}>
                          <dl className="grid grid-cols-2 gap-4 @[760px]:grid-cols-4">
                            <div className="col-span-2 break-all">
                              <dt className="caption">Customer</dt>
                              <dd>
                                {user.name} · {user.email}
                              </dd>
                            </div>
                            <div className="@[760px]:hidden">
                              <dt className="caption">Signed up</dt>
                              <dd>{formatDate(user.signed_up_at)}</dd>
                            </div>
                            <div className="@[600px]:hidden">
                              <dt className="caption">Bookings</dt>
                              <dd>{bookingCount}</dd>
                            </div>
                            <div>
                              <dt className="caption">Last active</dt>
                              <dd>{timeAgo(user.last_seen_at)}</dd>
                            </div>
                            <div>
                              <dt className="caption">Furthest step</dt>
                              <dd>
                                {user.max_step_reached === null
                                  ? 'No steps recorded'
                                  : (STEP_LABELS[user.max_step_reached] ?? 'Step ' + user.max_step_reached)}
                              </dd>
                            </div>
                            <div>
                              <dt className="caption">{ledger ? 'Other bookings' : 'Unverified bookings'}</dt>
                              <dd>
                                {user.paid_bookings <= user.total_bookings
                                  ? Number(user.total_bookings) - user.paid_bookings
                                  : '—'}
                              </dd>
                            </div>
                            <div>
                              <dt className="caption">Started checkout</dt>
                              <dd>{user.has_payment_attempt ? 'Yes' : 'No'}</dd>
                            </div>
                          </dl>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        )}
        {pages > 1 && (
          <div className="flex items-center justify-end gap-3 border-t border-(--line) p-3">
            <button className="control" disabled={!page} onClick={() => setPage(page - 1)}>
              Previous
            </button>
            <span className="caption">
              {page + 1} / {pages}
            </span>
            <button className="control" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>
              Next
            </button>
          </div>
        )}
      </section>
      <section className="panel">
        <div className="panel-heading">
          <h2>Recent activity</h2>
          <span className="caption">Latest 30 events</span>
        </div>
        {events.length === 0 ? (
          <p className="p-5 caption">No events recorded yet.</p>
        ) : (
          <ul className="divide-y divide-(--line)">
            {events.map((event) => (
              <li key={event.id} className="flex items-center gap-4 px-5 py-3">
                <div className="flex-1 min-w-0">
                  <p className="font-medium truncate">{event.name || event.email}</p>
                  <p className="caption">{describeEvent(event)}</p>
                </div>
                <time className="caption" dateTime={event.created_at}>
                  {timeAgo(event.created_at)}
                </time>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
