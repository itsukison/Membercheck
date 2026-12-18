'use client';
import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase';

export default function Login() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    // If already signed in as a valid staff member, skip to dashboard
    (async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;
      const { data: member } = await supabase
        .from('members')
        .select('id')
        .eq('id', session.user.id)
        .maybeSingle();
      if (member) router.replace('/dashboard');
    })();
  }, [router]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    const { data, error: signInError } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    if (signInError || !data.session) {
      setError('Invalid email or password.');
      setLoading(false);
      return;
    }

    // Verify the authenticated user is a staff member
    const { data: member, error: memberError } = await supabase
      .from('members')
      .select('id, status')
      .eq('id', data.session.user.id)
      .maybeSingle();

    if (memberError || !member) {
      await supabase.auth.signOut();
      setError('This account is not authorized for the team portal.');
      setLoading(false);
      return;
    }

    if (member.status !== 'Active') {
      await supabase.auth.signOut();
      setError(`Your account status is ${member.status}. Please contact your team lead.`);
      setLoading(false);
      return;
    }

    router.replace('/dashboard');
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-8 bg-[#fcfbf9] relative overflow-hidden">
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          backgroundImage: 'linear-gradient(#e8e6e1 1px, transparent 1px), linear-gradient(90deg, #e8e6e1 1px, transparent 1px)',
          backgroundSize: '32px 32px',
          backgroundPosition: 'center top'
        }}
      />

      <form
        onSubmit={handleSubmit}
        className="relative z-10 w-full max-w-md bg-[#fcfbf9] p-10 border border-[#111] shadow-[4px_4px_0px_0px_rgba(17,17,17,1)]"
      >
        <h1 className="font-serif text-4xl text-[#111] mb-2">Team Portal</h1>
        <p className="text-[#777] mb-8">Sign in to manage your schedule.</p>

        <div className="space-y-6">
          <div>
            <label className="block text-sm font-medium text-[#111] mb-2">Email</label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              className="w-full bg-transparent border-b-2 border-[#111] py-2 focus:outline-none focus:border-[#ff4d94] transition-colors rounded-none"
              placeholder="you@shion.photography"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-[#111] mb-2">Password</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              className="w-full bg-transparent border-b-2 border-[#111] py-2 focus:outline-none focus:border-[#ff4d94] transition-colors rounded-none"
              placeholder="••••••••"
            />
          </div>

          {error && (
            <div className="text-sm text-[#ff4d94] border border-[#ff4d94] p-3 bg-[#ff4d94]/5">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="block w-full bg-[#111] text-white text-center py-3 font-medium hover:bg-[#ff4d94] transition-colors mt-8 disabled:opacity-50"
          >
            {loading ? 'Signing in…' : 'Sign In'}
          </button>

          <p className="text-center text-sm text-[#777]">
            Don&apos;t have an account?{' '}
            <Link href="/signup" className="text-[#111] hover:text-[#ff4d94] transition-colors font-medium">
              Create one →
            </Link>
          </p>
        </div>
      </form>
    </div>
  );
}
