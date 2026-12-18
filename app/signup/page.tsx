'use client';
import React, { useState, useEffect } from 'react';
import { AuthFrame } from '@/components/auth-frame';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { CustomSelect } from '@/components/ui/custom-select';

export default function Signup() {
  const router = useRouter();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [studioCode, setStudioCode] = useState('');
  const [role, setRole] = useState<'Photographer' | 'Leader'>('Photographer');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    (async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) return;
      const { data: member } = await supabase
        .from('members')
        .select('id, status')
        .eq('id', session.user.id)
        .maybeSingle();
      if (member && member.status === 'Active') router.replace('/dashboard');
    })();
  }, [router]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);

    const res = await fetch('/api/auth/signup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, email, password, studioCode, role }),
    });

    if (!res.ok) {
      const { error: errMsg } = await res.json().catch(() => ({ error: 'Unknown error' }));
      setError(errMsg ?? 'Failed to create account.');
      setLoading(false);
      return;
    }

    const { error: signInError } = await supabase.auth.signInWithPassword({
      email: email.trim().toLowerCase(),
      password,
    });

    if (signInError) {
      setError('Account created, but auto sign-in failed. Please sign in manually.');
      setLoading(false);
      return;
    }

    router.replace('/dashboard');
  };


  return <AuthFrame>
    <h1>Create your account</h1>
    <form onSubmit={handleSubmit}>
      <label>Full name
        <input className="field" autoComplete="name" value={name} onChange={e => setName(e.target.value)} required/>
      </label>
      <label>Email
        <input type="email" className="field" autoComplete="email" placeholder="you@studio.com" value={email} onChange={e => setEmail(e.target.value)} required/>
      </label>
      <label>Password
        <input className="field" type="password" autoComplete="new-password" minLength={8} placeholder="At least 8 characters"
          value={password} onChange={e => setPassword(e.target.value)} required/>
      </label>
      <label>Studio code
        <input className="field" type="password" autoComplete="off" value={studioCode} onChange={e => setStudioCode(e.target.value)} required/>
      </label>
      <label>Role
        <CustomSelect name="role" value={role} onChange={value => setRole(value as typeof role)}
          options={['Photographer', 'Leader'].map(value => ({ label: value, value }))}/>
      </label>
      {error && <p role="alert" className="notice">{error}</p>}
      <button className="btn primary" disabled={loading} type="submit">
        {loading ? 'Creating account…' : 'Create account'}
      </button>
      <p className="text-center muted text-[13px]">Already have an account?{' '}
        <Link className="font-semibold text-ink hover:underline" href="/login">Sign in</Link>
      </p>
    </form>
  </AuthFrame>;
}
