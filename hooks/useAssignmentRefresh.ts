import { useEffect } from 'react';

// Returning to a tab must re-check the server's current assignment.
export function useAssignmentRefresh(load: () => Promise<void>) {
  useEffect(() => {
    const refresh = () => { void load(); };
    refresh();
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [load]);
}
