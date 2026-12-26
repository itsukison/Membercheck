'use client';

import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import type { Ledger } from '@/lib/reporting';

export function useLedger(enabled: boolean, revision = 0) {
  const [result, setResult] = useState<{ revision: number; ledger: Ledger | null }>();
  useEffect(() => {
    if (!enabled) return;
    const control = new AbortController();
    async function load() {
      const { data } = await supabase.auth.getSession();
      if (!data.session || control.signal.aborted) throw new Error();
      const response = await fetch('/api/admin/payments', {
        signal: control.signal,
        cache: 'no-store',
        headers: { Authorization: 'Bearer ' + data.session.access_token },
      });
      if (!response.ok) throw new Error();
      return (await response.json()) as Ledger;
    }
    load()
      .catch(() => null)
      .then((ledger) => {
        if (!control.signal.aborted) setResult({ ledger, revision });
      });
    return () => control.abort();
  }, [enabled, revision]);
  return enabled && result?.revision === revision ? result.ledger : undefined;
}
