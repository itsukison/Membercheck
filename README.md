# Shion — Photography Studio Staff Portal

Internal team operations dashboard for the Shion photography studio. Manage team members, bookings, availability, and analytics.

## Tech Stack

- **Framework:** Next.js 15 (React 19, App Router)
- **Auth:** Supabase Auth (email/password, JWTs)
- **Database:** Supabase (PostgreSQL)
- **Styling:** Tailwind CSS 4
- **Payments:** Stripe SDK
- **Animation:** Motion (`motion/react`)
- **Icons:** Lucide React

## Setup

1. Install dependencies:
   ```
   npm install
   ```

2. Copy `.env.example` to `.env.local` and fill in your Supabase credentials:
   ```
   NEXT_PUBLIC_SUPABASE_URL=
   NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=
   SUPABASE_SERVICE_ROLE_KEY=
   ```

3. Run the development server:
   ```
   npm run dev
   ```

## Architecture

### Route Structure

| Route | Description |
|---|---|
| `/` | Landing page |
| `/login` | Staff login |
| `/signup` | Staff self-registration (studio code required) |
| `/dashboard` | Welcome screen with pending/today bookings |
| `/overview` | Weekly calendar with availability & bookings |
| `/bookings` | Full bookings table |
| `/bookings/[id]` | Single booking detail |
| `/admin/members` | Team member CRUD |

### Auth Flow

- Authentication is handled via `AuthContext` (`lib/AuthContext.tsx`).
- On load, the portal layout verifies the session and fetches the member record from the `members` table.
- Members with `status !== 'Active'` are signed out.
- Two roles: **Photographer** (manage own availability) and **Leader** (manage all members).
- Analytics, booking amounts, and refunds require Shion's active Leader account. Supabase checks her Auth user ID.

### Database

The booking schema is shared with the customer app. Apply the [booking permissions migration](supabase/migrations/20261218071029_restrict_staff_booking_finances.sql) as part of the same release as the portal update. The portal reads operational details from `staff_bookings`, while customer-only accounts retain access to their own bookings. Staff restrictions also apply when the staff account is listed as the customer. Key tables:

- **`members`** — `id`, `name`, `email`, `role`, `status`, `color`
- **`bookings`** — client bookings linked to members via `assigned_member_id`
- **`availability_slots`** — member availability with join table `availability_slot_locations`
- **`locations`** — studio locations
- **`plans`** — session plans/durations

## Airbnb Services pilot

See [integration design and staging checklist](docs/airbnb.md) for the assignment flow, permission changes, required migration and calendar setup. Airbnb syncs with a dedicated Google Calendar. The five-minute import worker uses Supabase Cron. Exports are disabled by default. Manual imports only preview availability.

## Member Colors

Each member has a `color` field (hex value) used to distinguish them in the weekly overview calendar. The palette includes 5 colors: pink, blue, green, amber, violet. Members can change their own color via the **Team Members** page. Leaders can set the color when creating or editing any member.

## Environment Variables

See `.env.example` for all required variables:
- `NEXT_PUBLIC_SUPABASE_URL` — Supabase project URL
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` — Supabase anon/public key
- `SUPABASE_SERVICE_ROLE_KEY` — Supabase service role key (admin operations)
- `RESEND_API_KEY` — (optional) for email notifications

## Build

```
npm run build
```

Outputs a standalone Next.js build to `.next/`.

## Restricted reporting

The page and `GET /api/admin/analytics` allow only Shion and Itsuki as active
leaders, by verified Supabase Auth ID. All other members are denied. Shion also
needs the existing `can_view_booking_finances` check to see the detailed report.
Only Shion can access individual payments, customer activity and refund controls.
For Itsuki, a server-only Supabase service client reads fixed report inputs and
returns monthly aggregates only. Never expose the service key to the browser.
Both reporting routes (including the Shion-only `GET /api/admin/payments`) require a dedicated server-only `STRIPE_REPORTING_KEY` for the same Stripe account as
the customer site. Use a restricted live key with Charges read access only in
Vercel production. Keep the existing refund key (`STRIPE_SECRET_KEY`) separate. No new database migration is
required. No refund or booking status is changed when opening a report.

- Payment months use Stripe charge creation in Tokyo time. A full or partial refund
  updates the original month. Amounts are USD before fees or dispute adjustments.
  Charge and payment intent IDs must agree when both are present. Ambiguous
  matches, non-USD charges, the studio account and reschedule fees do not count
  towards fully paid bookings. A failed reconciliation hides payment totals.
- Shoot months use scheduled dates. Capacity follows the two Tokyo locations,
  active shifts, half-hour starts, live holds and overlaps used in the booking app.
  The 30- and 50-minute counts are alternative limits. Past slots cannot be sold.
- The funnel uses signed-in sessions and ordered steps within one Tokyo calendar
  month. A later successful retry can complete a session. Direct plan links and
  resumed bookings can bypass early steps. Choose a later entry point to see them.
  Missing events cannot distinguish a deliberate exit from an unavailable time.
- The account summary covers all non-staff signups. Booking totals and distinct
  paying accounts use different units. Data is read on load or refresh. The
  finance route currently scans charge history in pages of 100, so monitor
  latency as the account grows.

Run `node --experimental-strip-types --test tests/reporting.test.mjs` on Node 22.6+
and `npm run build`. Verify a known partial and full refund using a finance-enabled
account after release. Check that a non-finance session receives HTTP 403.
