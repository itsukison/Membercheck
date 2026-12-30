'use client';

import { useState, type FormEvent } from 'react';
import { Copy, Plus, RefreshCw, ExternalLink } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { accounts, labels, linkFor, type Row, type SocialReport, type Metric } from '@/lib/social';

export const date = (d: string) =>
  new Date(d).toLocaleString('en-US', {
    timeZone: 'Asia/Tokyo',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
const localDate = () => new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 16);
const metrics = Object.keys(labels) as Metric[];
export const shortName = (r: Row) =>
  ({ ig_main: 'Main IG', ig_sub: 'Travel IG', tt_main: 'Main TikTok', tt_sub: 'Travel TikTok' })[r.account];
export const live = (r: Row) => !!r.verified_at && (r.route !== 'reel' || !!r.post_id);

const primary = 'control social-primary';
const field = 'control w-full min-w-0';
type Save = (body: Record<string, unknown>) => Promise<void>;
function form(e: FormEvent<HTMLFormElement>) {
  e.preventDefault();
  return Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>;
}
function LinkEditor({ r, save }: { r: Row; save: Save }) {
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const reel = r.route === 'reel';
  const url = linkFor(r.code);
  return (
    <section className="panel">
      <div className="panel-heading">
        <div className="min-w-0">
          <h2 className="wrap-anywhere">{r.title}</h2>
          <p className="caption">
            {accounts[r.account]} · {r.route === 'dm' ? 'Shared DM' : reel ? 'Reel' : 'Profile link'}
          </p>
        </div>
        {reel && (
          <a
            className="control"
            href="https://app.manychat.com/fb5159444/cms"
            target="_blank"
            rel="noreferrer"
          >
            Manychat <ExternalLink size={14} />
          </a>
        )}
      </div>
      <div className="p-4 sm:p-5 space-y-4">
        <div className="flex items-center gap-2">
          <input
            aria-label="Tracking link"
            className={field}
            readOnly
            onFocus={(e) => e.target.select()}
            value={url}
          />
          <button
            type="button"
            className="control shrink-0"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(url);
                setCopyFailed(false);
                setCopied(true);
              } catch {
                setCopied(false);
                setCopyFailed(true);
              }
            }}
          >
            <Copy size={14} />
            {copied ? 'Copied' : 'Copy link'}
          </button>
        </div>
        {copyFailed && <p className="caption">Select the link above to copy it manually.</p>}
        {reel && (
          <p className="caption">
            Use this link on the booking button for this Reel’s Japan reply. Verify the correct DM before
            marking it active.{' '}
            {r.scheduled_at && !r.published_at ? 'Scheduled ' + date(r.scheduled_at) + ' JST.' : ''}
          </p>
        )}
        <form
          className="grid gap-4 @[600px]:grid-cols-2"
          onSubmit={(e) => {
            const d = form(e);
            void save({
              ...d,
              action: 'edit',
              code: r.code,
              verified: d.active === 'on',
              fromLaunch: d.fromLaunch === 'on',
              published: d.published ? d.published + ':00+09:00' : null,
            });
          }}
        >
          <label>
            Link name
            <input className={field} name="title" required maxLength={120} defaultValue={r.title} />
          </label>
          {reel && (
            <>
              <label>
                Format
                <input
                  name="format"
                  maxLength={50}
                  className={field}
                  defaultValue={r.format ?? ''}
                  list="formats"
                  placeholder="Choose or type a format"
                />
              </label>
              <datalist id="formats">
                <option>Traditional</option>
                <option>Tokyo POV</option>
                <option>Countdown</option>
              </datalist>
              <label>
                Zernio post ID
                <input
                  name="post_id"
                  readOnly={!!r.post_id}
                  className={field}
                  defaultValue={r.post_id ?? ''}
                />
              </label>
              {r.published_at ? (
                <p className="caption self-end">Published {date(r.published_at)} JST</p>
              ) : (
                <label>
                  Published at (Tokyo)
                  <input type="datetime-local" max={localDate()} className={field} name="published" />
                </label>
              )}
            </>
          )}
          <label className="flex items-center gap-2">
            <input name="active" type="checkbox" defaultChecked={!!r.verified_at} />
            Correct link verified
          </label>
          {reel &&
            r.published_at &&
            (!r.verified_at || Date.parse(r.verified_at) > Date.parse(r.published_at)) && (
              <label className="flex items-center gap-2">
                <input type="checkbox" name="fromLaunch" />I verified this link was active from publication
              </label>
            )}
          <button className={primary + ' justify-self-end col-span-full'}>Save link details</button>
        </form>
        {r.route !== 'bio' && (
          <details className="border-t border-(--line) pt-2">
            <summary>Record social totals</summary>
            <p className="caption">
              Enter cumulative totals for this automation. Leave missing figures blank. Save again at the same
              time to correct a reading.
            </p>
            <form
              className="mt-3 grid grid-cols-2 @lg:grid-cols-3 gap-3"
              onSubmit={(e) => {
                const { observed, ...values } = form(e);
                void save({ action: 'totals', code: r.code, observed: observed + ':00+09:00', values });
              }}
            >
              <label className="col-span-2">
                As of (Tokyo)
                <input
                  className={field}
                  name="observed"
                  type="datetime-local"
                  defaultValue={localDate()}
                  required
                />
              </label>
              {metrics
                .filter((k) => reel || k !== 'views')
                .map((k) => (
                  <label key={k}>
                    {labels[k]}
                    <input className={field} type="number" min={0} max={999999999} name={k} placeholder="—" />
                  </label>
                ))}
              <button className={primary + ' self-end'}>Save totals</button>
            </form>
          </details>
        )}
      </div>
    </section>
  );
}

export default function TrackingLinks({
  report,
  refresh,
  loading,
  links,
}: {
  report: SocialReport;
  refresh: () => void;
  loading: boolean;
  links: Row[];
}) {
  const [code, setCode] = useState('');
  const [create, setCreate] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState(false);
  const save: Save = async (body) => {
    if (busy) return;
    setBusy(String(body.action));
    setError(false);
    setMessage('');
    try {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session) throw new Error();
      const res = await fetch('/api/admin/social', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + session.access_token, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error();
      const result = await res.json();
      if (result.code) {
        setCreate('');
        setCode(result.code);
      }
      setError(body.action === 'sync' && !result.status?.startsWith('Synced'));
      setMessage(result.status || 'Link created');
      refresh();
    } catch {
      setError(true);
      setMessage(
        body.action === 'sync'
          ? 'Sync failed. Check the connection and try again.'
          : 'Couldn’t save. Check the dates, link name and post ID, then try again.',
      );
    } finally {
      setBusy('');
    }
  };
  const selected = links.find((r) => r.code === code);
  const pending = links.filter((r) => r.route === 'reel' && !live(r));
  return (
    <fieldset className="space-y-4 min-w-0 social-links" disabled={!!busy || loading}>
      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>Tracking links</h2>
            <p className="caption">
              {report.configured ? (report.sync?.status ?? 'Ready to sync') : 'Zernio not connected'}{' '}
              {report.configured && report.sync && ' · ' + date(report.sync.attempted_at) + ' JST'}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              className="control"
              disabled={!report.configured}
              onClick={() => save({ action: 'sync' })}
            >
              <RefreshCw size={14} className={busy === 'sync' ? 'motion-safe:animate-spin' : ''} />
              Sync
            </button>
            <button
              className={create ? 'control' : primary}
              aria-expanded={!!create}
              onClick={() => {
                setCreate(create ? '' : 'reel');
                setMessage('');
              }}
            >
              {!create && <Plus size={15} />}
              {create ? 'Cancel' : 'New link'}
            </button>
          </div>
        </div>
        {create && (
          <form
            className="p-4 @sm:p-5 grid gap-4 @[600px]:grid-cols-2 bg-neutral-50 border-b border-(--line)"
            onSubmit={(e) => save({ ...form(e), action: 'create', route: create })}
          >
            <label>
              Link type
              <select
                aria-label="Link type"
                className={field}
                value={create}
                onChange={(e) => setCreate(e.target.value)}
              >
                <option value="reel">Main Instagram Reel</option>
                <option value="bio">Profile link</option>
              </select>
            </label>
            <label>
              Link name
              <input
                className={field}
                name="title"
                required
                maxLength={120}
                aria-label="New link name"
                placeholder="e.g. Shibuya at night"
              />
            </label>
            {create === 'reel' ? (
              <label>
                Zernio post ID (optional)
                <input className={field} name="post_id" aria-label="New post ID" maxLength={100} />
              </label>
            ) : (
              <label>
                Account
                <select name="account" className={field} aria-label="New link account">
                  {Object.entries(accounts).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <button className={primary + ' self-end justify-self-end'}>Generate link</button>
          </form>
        )}
        <div className="p-4 @sm:p-5 space-y-3">
          {pending.length > 0 && (
            <div className="notice flex flex-wrap gap-2 items-center justify-between">
              <span>
                {pending.length === 1 ? '1 Reel needs setup' : pending.length + ' Reels need setup'}
              </span>
              <button
                type="button"
                className="font-medium underline underline-offset-2"
                onClick={() => {
                  setCode(pending[0].code);
                  setCreate('');
                  setMessage('');
                }}
              >
                Review {pending.length > 1 ? 'first Reel' : 'Reel'}
              </button>
            </div>
          )}
          <select
            className={field}
            aria-label="Manage tracking link"
            value={code}
            onChange={(e) => {
              setCode(e.target.value);
              setCreate('');
              setMessage('');
            }}
          >
            <option value="">Choose a link to manage</option>
            {links.map((r) => (
              <option key={r.code} value={r.code}>
                {live(r) ? 'Verified' : 'Needs setup'} · {r.title} · {shortName(r)}
              </option>
            ))}
          </select>
          <p role="status" className={message && error ? 'notice' : 'caption'}>
            {busy
              ? busy === 'sync'
                ? 'Syncing Reels…'
                : 'Saving…'
              : message ||
                (selected?.route === 'reel'
                  ? !selected.post_id
                    ? 'Add the Zernio post ID to finish setup.'
                    : !selected.verified_at
                      ? 'Check the booking link in the reply before marking it verified.'
                      : 'Link verified.'
                  : 'Shared messages and profile links track the account only.')}
          </p>
        </div>
      </section>
      {selected && !create && (
        <LinkEditor
          key={[
            selected.code,
            selected.verified_at,
            selected.published_at,
            selected.post_id,
            selected.title,
            selected.format,
          ].join('|')}
          r={selected}
          save={save}
        />
      )}
    </fieldset>
  );
}
