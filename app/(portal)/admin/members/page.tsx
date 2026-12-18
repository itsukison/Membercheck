'use client';
import React, { useState, useEffect } from 'react';
import { Dialog } from '@/components/dialog';
import { Avatar } from '@/components/studio';
import { palette, swatch } from '@/lib/calendar';
import { Pencil, Plus, UserRound } from 'lucide-react';
import { CustomSelect } from '@/components/ui/custom-select';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/AuthContext';

type Member = {
  id: string;
  name: string;
  role: 'Photographer' | 'Leader';
  email: string;
  status: 'Active' | 'On Leave' | 'Inactive';
  color: string;
};

const PALETTE_COLORS = Object.keys(palette);

export default function AdminMembers() {
  const { member: currentMember } = useAuth();
  const [members, setMembers] = useState<Member[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingMember, setEditingMember] = useState<Member | null>(null);
  const [role, setRole] = useState<'Photographer' | 'Leader'>('Photographer');
  const [status, setStatus] = useState<'Active' | 'On Leave' | 'Inactive'>('Active');
  const [color, setColor] = useState('#3b82f6');
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function loadMembers() {
      const { data, error } = await supabase
        .from('members')
        .select('id, name, role, email, status, color')
        .order('created_at', { ascending: true })
        .abortSignal(controller.signal);
      if (controller.signal.aborted) return;

      if (error) {
        setError(error.message);
      } else {
        setMembers((data ?? []) as Member[]);
        setError(null);
      }
      setLoading(false);
    }
    loadMembers();
    return () => controller.abort();
  }, [revision]);

  const openAddModal = () => {
    setEditingMember(null);
    setRole('Photographer');
    setStatus('Active');
    setColor('#3b82f6');
    setModalError(null);
    setIsModalOpen(true);
  };

  const openEditModal = (m: Member) => {
    setEditingMember(m);
    setRole(m.role);
    setStatus(m.status);
    setColor(m.color ?? '#3b82f6');
    setModalError(null);
    setIsModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setModalError(null);
    setSaving(true);
    const formData = new FormData(e.currentTarget);
    const name = formData.get('name') as string;
    const email = formData.get('email') as string;

    if (editingMember) {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        setModalError('Not signed in.');
        setSaving(false);
        return;
      }

      const res = await fetch('/api/admin/update-member', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ id: editingMember.id, name, role, status, color }),
      });

      if (!res.ok) {
        const { error: errMsg } = await res.json().catch(() => ({ error: 'Unknown error' }));
        setModalError(errMsg ?? 'Failed to update member.');
        setSaving(false);
        return;
      }
    } else {
      const password = formData.get('password') as string;
      if (!password || password.length < 8) {
        setModalError('Password must be at least 8 characters.');
        setSaving(false);
        return;
      }

      const { data: { session } } = await supabase.auth.getSession();
      if (!session) {
        setModalError('Not signed in.');
        setSaving(false);
        return;
      }

      const res = await fetch('/api/admin/create-member', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ name, email, password, role, status, color }),
      });

      if (!res.ok) {
        const { error: errMsg } = await res.json().catch(() => ({ error: 'Unknown error' }));
        setModalError(errMsg ?? 'Failed to create member.');
        setSaving(false);
        return;
      }
    }

    setRevision(value => value + 1);
    setSaving(false);
    setIsModalOpen(false);
  };

  const canAddMembers = currentMember?.role === 'Leader';


  return <div className="max-w-5xl mx-auto space-y-8">
    <header className="page-head">
      <h1>Team</h1>
      {canAddMembers && <button className="btn primary" onClick={openAddModal}><Plus size={16}/>Add member</button>}
    </header>
    {error && <p className="notice" role="alert">{error}</p>}
    {loading && <p className="muted">Loading team…</p>}
    {!loading && !members.length && !error && <p className="muted">No members yet.</p>}
    <div className="divide-y divide-line">
      {members.map(m => (
        <article key={m.id} className="flex items-center gap-3 py-4">
          <Avatar name={m.name} color={m.color}/>
          <div className="flex-1">
            <h2 className="text-base">{m.name}</h2>
            <a href={`mailto:${m.email}`} className="muted text-[13px] hover:underline">{m.email}</a>
          </div>
          {m.role === 'Leader' && <span className="text-xs font-medium">Leader</span>}
          {m.status !== 'Active' && <span className="badge bg-mist text-muted">{m.status}</span>}
          {(canAddMembers || currentMember?.id === m.id) &&
            <button className="icon-button" aria-label={`Edit ${m.name}`} onClick={() => openEditModal(m)}><Pencil size={15}/></button>}
        </article>
      ))}
    </div>
    {isModalOpen && <Dialog icon={UserRound} color={swatch(color)} context={editingMember?.name || 'Team'} title={editingMember ? 'Edit member' : 'Add member'} busy={saving} close={() => setIsModalOpen(false)}>
      <form onSubmit={handleSave} className="space-y-4">
        <label className="block">Full name<input name="name" defaultValue={editingMember?.name} required className="field"/></label>
        <label className="block">Email<input name="email" type="email" defaultValue={editingMember?.email} disabled={!!editingMember} required className="field"/></label>
        {!editingMember && <label className="block">Initial password
          <input name="password" type="password" autoComplete="new-password" minLength={8} required className="field" placeholder="At least 8 characters"/>
        </label>}
        <div className="grid sm:grid-cols-2 gap-3">
          <label>Role
            <CustomSelect name="role" value={role} onChange={val => setRole(val as Member['role'])}
              options={['Photographer', 'Leader'].map(value => ({ value, label: value }))}/>
          </label>
          <label>Status
            <CustomSelect name="status" value={status} onChange={val => setStatus(val as Member['status'])}
              options={['Active', 'On Leave', 'Inactive'].map(value => ({ value, label: value }))}/>
          </label>
        </div>
        <fieldset>
          <legend className="text-[13px] font-medium mb-3">Calendar color</legend>
          <div className="flex gap-3">
            {PALETTE_COLORS.map(c => <button type="button" key={c} aria-pressed={color === c}
              aria-label={palette[c].slice(6, -1)} onClick={() => setColor(c)}
              className="size-9 rounded-full aria-pressed:ring-2 ring-ink ring-offset-2" style={{ background: swatch(c) }}/>)}
          </div>
        </fieldset>
        {modalError && <p role="alert" className="notice">{modalError}</p>}
        <footer className="flex gap-2 justify-end pt-4">
          <button type="button" className="btn" disabled={saving} onClick={() => setIsModalOpen(false)}>Cancel</button>
          <button type="submit" className="btn primary" disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
        </footer>
      </form>
    </Dialog>}
  </div>;
}
