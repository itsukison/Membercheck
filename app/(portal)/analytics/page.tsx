'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/AuthContext';
import { Users, TrendingUp, CreditCard, CheckCircle, Activity, ChevronDown, ChevronUp } from 'lucide-react';

function formatDate(dateStr: string): string {
  const d = new Date(dateStr);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) +
    ', ' + d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false });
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
  latest_booking_status: string | null;
  max_step_reached: number | null;
  has_payment_attempt: boolean;
};

type StepRow = {
  step: number;
  step_name: string;
  unique_users: number;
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

type FunnelMetric = {
  label: string;
  count: number;
  icon: React.ElementType;
};

const STEP_LABELS: Record<number, string> = {
  0: 'Auth',
  1: 'Plan',
  2: 'Location',
  3: 'Date & Time',
  4: 'Group Size',
  5: 'Add-ons',
  6: 'Client Info',
  7: 'Review',
};

function getDropoffStage(user: UserRow): { label: string; color: string } {
  if (user.paid_bookings > 0) return { label: 'Paid', color: 'bg-[#10b981]/10 text-emerald-900' };
  if (user.has_payment_attempt) return { label: 'Abandoned at Stripe', color: 'bg-[#f59e0b]/10 text-amber-900' };
  if (user.total_bookings > 0) return { label: 'Booked, not paid', color: 'bg-[#3b82f6]/10 text-blue-900' };
  if (user.max_step_reached !== null) {
    return { label: `Stopped at: ${STEP_LABELS[user.max_step_reached] ?? `Step ${user.max_step_reached}`}`, color: 'bg-[#777]/10 text-muted' };
  }
  const returnedAfterSignup = new Date(user.last_seen_at).getTime() - new Date(user.signed_up_at).getTime() > 30000;
  if (returnedAfterSignup) return { label: 'Signed up, returned', color: 'bg-[#777]/10 text-muted' };
  return { label: 'Signed up only', color: 'bg-mist text-muted' };
}

function describeEvent(event: EventRow): string {
  if (event.event_type === 'booking_step_entered') {
    const step = event.properties.step as number;
    const name = STEP_LABELS[step] ?? `Step ${step}`;
    return `Reached booking step: ${name}`;
  }
  if (event.event_type === 'payment_initiated') {
    const amount = event.properties.amount as number;
    return `Initiated payment — $${amount}`;
  }
  if (event.event_type === 'payment_cancelled') return 'Cancelled at Stripe checkout';
  if (event.event_type === 'payment_success') return 'Payment completed';
  return event.event_type.replace(/_/g, ' ');
}

export default function AnalyticsPage() {
  const { member, loading } = useAuth();
  const router = useRouter();
  const canViewFinances = member?.canViewFinances === true;

  useEffect(() => {
    if (!loading && !canViewFinances) router.replace('/dashboard');
  }, [canViewFinances, loading, router]);

  return canViewFinances ? <Analytics /> : null;
}

function Analytics() {
  const [users, setUsers] = useState<UserRow[]>([]);
  const [steps, setSteps] = useState<StepRow[]>([]);
  const [events, setEvents] = useState<EventRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expandedUser, setExpandedUser] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const [usersRes, stepsRes, eventsRes] = await Promise.all([
          supabase.rpc('get_analytics_users'),
          supabase.rpc('get_step_funnel'),
          supabase.rpc('get_recent_events', { p_limit: 30 }),
        ]);

        if (usersRes.error) throw new Error(usersRes.error.message);
        if (stepsRes.error) throw new Error(stepsRes.error.message);
        if (eventsRes.error) throw new Error(eventsRes.error.message);

        setUsers((usersRes.data as UserRow[]) ?? []);
        setSteps((stepsRes.data as StepRow[]) ?? []);
        setEvents((eventsRes.data as EventRow[]) ?? []);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load analytics');
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const totalSignups = users.length;
  const returnedUsers = users.filter(
    (u) =>
      new Date(u.last_seen_at).getTime() - new Date(u.signed_up_at).getTime() > 30000 ||
      u.total_bookings > 0
  ).length;
  const startedBooking = users.filter((u) => u.total_bookings > 0).length;
  const reachedPayment = users.filter((u) => u.has_payment_attempt).length;
  const completedPayment = users.filter((u) => u.paid_bookings > 0).length;

  const funnelMetrics: FunnelMetric[] = [
    { label: 'Signups', count: totalSignups, icon: Users },
    { label: 'Returned', count: returnedUsers, icon: TrendingUp },
    { label: 'Reached checkout', count: reachedPayment, icon: CreditCard },
    { label: 'Paid', count: completedPayment, icon: CheckCircle },
  ];

  const maxStepUsers = steps.length > 0 ? Math.max(...steps.map((s) => Number(s.unique_users))) : 0;

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <p className="text-muted font-medium text-sm">Loading analytics…</p>
      </div>
    );
  }

  if (error) {
    return (
      <div role="alert" className="notice">
        <p className="text-sm font-medium">{error}</p>
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      {/* Header */}
      <h1>Analytics</h1>

      {/* Funnel Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {funnelMetrics.map((metric, i) => {
          const Icon = metric.icon;
          const pct = totalSignups > 0 ? Math.round((metric.count / totalSignups) * 100) : 0;
          return (
            <div key={metric.label} className="tile p-4 sm:p-5"
              style={{ '--swatch': ['var(--blue)', 'var(--lemon)', 'var(--peach)', 'var(--mint)'][i] } as React.CSSProperties}>
              <div className="flex items-start justify-between mb-8">
                <Icon size={19} strokeWidth={1.5} className="mt-0.5" />
                {i > 0 && (
                  <span className="text-xs font-medium">{pct}%</span>
                )}
              </div>
              <p className="text-3xl tracking-tight font-semibold tabular-nums">{metric.count}</p>
              <p className="text-xs font-semibold mt-1">{metric.label}</p>
            </div>
          );
        })}
      </div>


      <div className="panel p-5 grid grid-cols-[1fr_auto] items-center gap-3 sm:flex sm:gap-6">
        <div>
          <p className="text-xs text-muted uppercase tracking-widest font-medium">Signup → Booking</p>
          <p className="text-2xl font-bold text-ink tabular-nums mt-1">
            {startedBooking} / {totalSignups}
          </p>
        </div>
        <div className="flex-1 bg-mist rounded-full h-2 max-w-xs max-sm:row-start-2 max-sm:col-span-2 max-sm:max-w-full">
          <div
            className="bg-[#49c6a2] h-2 rounded-full transition-all"
            style={{ width: totalSignups > 0 ? `${(startedBooking / totalSignups) * 100}%` : '0%' }}
          />
        </div>
        <span className="text-lg font-bold text-ink tabular-nums">
          {totalSignups > 0 ? Math.round((startedBooking / totalSignups) * 100) : 0}%
        </span>
      </div>

      {/* Step Funnel */}
      <div className="panel overflow-hidden">
        <div className="px-6 py-5 border-b border-line flex items-center gap-2">
          <Activity size={16} strokeWidth={1.5} className="text-muted" />
          <h2 className="font-semibold text-base text-ink">Booking steps</h2>
          {steps.length === 0 && (
            <span className="ml-auto text-xs text-muted">No activity yet</span>
          )}
        </div>
        <div className="p-6 space-y-3">
          {steps.length > 0 && (
            steps.map((s) => {
              const pct = maxStepUsers > 0 ? (Number(s.unique_users) / maxStepUsers) * 100 : 0;
              return (
                <div key={s.step} className="flex items-center gap-3">
                  <span className="text-xs text-muted w-24 flex-shrink-0">
                    {STEP_LABELS[s.step] ?? s.step_name}
                  </span>
                  <div className="flex-1 bg-mist rounded-full h-2">
                    <div
                      className="bg-[#83aaff] h-2 rounded-full transition-all"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <span className="text-xs font-medium text-ink w-6 text-right tabular-nums">
                    {s.unique_users}
                  </span>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* User Journey Table */}
      <div className="panel overflow-hidden">
        <div className="px-6 py-5 border-b border-line">
          <h2 className="font-semibold text-base text-ink">Client journeys</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-line bg-mist">
                <th className="px-6 py-3 text-left text-xs font-medium text-muted whitespace-nowrap">Name</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-muted whitespace-nowrap">Bookings</th>
                <th className="px-6 py-3 text-left text-xs font-medium text-muted whitespace-nowrap">Stage</th>
                <th className="px-2 py-3"></th>
              </tr>
            </thead>
            <tbody>
              {users.map((user) => {
                const stage = getDropoffStage(user);
                const isExpanded = expandedUser === user.user_id;
                return (
                  <React.Fragment key={user.user_id}>
                    <tr
                      onClick={() => setExpandedUser(isExpanded ? null : user.user_id)}
                      className="border-b border-line hover:bg-mist cursor-pointer transition-colors"
                    >
                      <td className="px-6 py-4 font-medium text-ink whitespace-nowrap">
                        <button aria-expanded={isExpanded} className="hover:underline">{user.name || user.email}</button>
                      </td>
                      <td className="px-6 py-4 text-ink tabular-nums whitespace-nowrap text-xs">
                        {Number(user.total_bookings)} total · {Number(user.paid_bookings)} paid
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap">
                        <span className={`px-2 py-1 rounded-full text-xs font-medium ${stage.color}`}>
                          {stage.label}
                        </span>
                      </td>
                      <td className="px-2 py-4 text-muted">
                        {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                      </td>
                    </tr>
                    {isExpanded && (
                      <tr className="border-b border-line bg-mist">
                        <td colSpan={4} className="px-6 py-4">
                          <div className="grid grid-cols-2 md:grid-cols-3 gap-3 text-xs">
                            <div><p className="text-muted mb-1">Email</p>{user.email}</div>
                            <div><p className="text-muted mb-1">Signed up</p>{formatDate(user.signed_up_at)}</div>
                            <div>
                              <p className="text-muted mb-1">Last Active</p>
                              <p className="text-ink font-medium">
                                {timeAgo(user.last_seen_at)}
                              </p>
                            </div>
                            <div>
                              <p className="text-muted mb-1">Max Step Reached</p>
                              <p className="text-ink font-medium">
                                {user.max_step_reached !== null
                                  ? `${STEP_LABELS[user.max_step_reached] ?? `Step ${user.max_step_reached}`}`
                                  : 'No step data yet'}
                              </p>
                            </div>
                            <div>
                              <p className="text-muted mb-1">Booking Status</p>
                              <p className="text-ink font-medium capitalize">
                                {user.latest_booking_status?.replace(/_/g, ' ') ?? 'No bookings'}
                              </p>
                            </div>
                            <div>
                              <p className="text-muted mb-1">Reached Stripe</p>
                              <p className="text-ink font-medium">
                                {user.has_payment_attempt ? 'Yes' : 'No'}
                              </p>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Recent Events Feed */}
      <div className="panel overflow-hidden">
        <div className="px-6 py-5 border-b border-line flex items-center gap-2">
          <Activity size={16} strokeWidth={1.5} className="text-muted" />
          <h2 className="font-semibold text-base text-ink">Recent activity</h2>
        </div>
        {events.length === 0 ? (
          <div className="px-6 py-8 text-center text-muted text-sm">
            No events tracked yet. Events will appear here as users move through the booking flow.
          </div>
        ) : (
          <div className="divide-y divide-line">
            {events.map((event) => (
              <div key={event.id} className="px-6 py-3 flex items-center gap-4 hover:bg-mist transition-colors">
                <div className="flex-1 min-w-0">
                  <p className="text-sm text-ink font-medium truncate">{event.name || event.email}</p>
                  <p className="text-xs text-muted mt-0.5">{describeEvent(event)}</p>
                </div>
                <p className="text-xs text-muted flex-shrink-0 whitespace-nowrap">
                  {timeAgo(event.created_at)}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
