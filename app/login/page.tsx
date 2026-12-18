'use client';
import React, { useState, useEffect } from 'react';
import { AuthFrame } from '@/components/auth-frame';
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
      email: email.trim(),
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


  return <AuthFrame>
    <h1>Sign in</h1>
    <form onSubmit={handleSubmit}>
      <label>Email
        <input type="email" className="field" autoComplete="email" placeholder="you@studio.com" value={email} onChange={e => setEmail(e.target.value)} required/>
      </label>
      <label>Password
        <input className="field" type="password" autoComplete="current-password"
          value={password} onChange={e => setPassword(e.target.value)} required/>
      </label>
      {error && <p role="alert" className="notice">{error}</p>}
      <button className="btn primary" disabled={loading} type="submit">
        {loading ? 'Signing in…' : 'Sign in'}
      </button>
      <p className="text-center muted text-[13px]">New to the studio?{' '}
        <Link className="font-semibold text-ink hover:underline" href="/signup">Create account</Link>
      </p>
    </form>
  </AuthFrame>;
}
