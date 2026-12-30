# Social bookings

The owner opens **Analytics → Social**. The Social tab and both read and write APIs require owner access and permission to see booking finances. The summary report remains separate.

## Release order

1. Apply [the shared migration](../supabase/migrations/20261230070000_social_attribution.sql) once to a test instance with the booking schema. Verify the service role can read booking IDs, creation times and tourist IDs. Anonymous users and signed-in users must have no direct access to social tables or functions.
2. Deploy the Membercheck changes with the existing Supabase server credentials and Stripe reporting key. Set a private `CRON_SECRET` for the daily job in [vercel.json](../vercel.json). The job removes expired visitor identifiers even without Zernio. Confirm it succeeds after release. Monitor failed jobs.
3. For automatic imports, configure server-only `ZERNIO_API_KEY` and `ZERNIO_MAIN_INSTAGRAM_ID`. During a pilot, set `SOCIAL_PILOT_POSTS` to comma-separated Zernio post IDs. Only these posts will be imported. Remove this limit on an approved wider rollout. Use a read-only key with access to posts, analytics and comments. The ID is the Zernio connected account for @studio.on.snap on Instagram. Verify permissions and any plan costs before enabling. No publishing or messaging permissions are needed.
4. Deploy the photo app with server-only `SOCIAL_TRACKING=true` set at build time and runtime, plus its existing service role key. Leave it disabled until tracking disclosures, storage preferences and the daily cleanup job are ready. Test in a separate environment using test payments. Keep unrelated work out of both releases.
5. Confirm the test report reconciles and privacy signals are honored. Obtain owner approval for production migration, deployments, live link changes and any external test messages. Repeat checks in production with authorized test traffic only.

## Connect each source

Use **Tracking links** to select a registered source. Copy its URL. To keep an existing Studio ON deep link, preserve its path and other parameters and set only the same `src` query parameter. Never put customer identifiers in the URL.

| Placement | Source |
| --- | --- |
| Main Instagram bio | `ig_main_bio` |
| Shared Japan automation | `ig_main_manychat` |
| Travel Instagram bio | `ig_sub_bio` |
| Main TikTok bio | `tt_main_bio` |
| Travel TikTok bio, when supported | `tt_sub_bio` |

Use **New link** for additional profile destinations. The shared route gives credit to the account only. Existing untagged traffic stays unknown.

## Set up a Reel

1. Select **Sync** after scheduling. The daily sync runs at 00:20 Tokyo time. Check that the scheduled Reel appears under the correct account. If it is missing, create a main Instagram Reel link with its Zernio post ID. Use the ID in Zernio’s post editor, not the Instagram shortcode. An external Reel imported from metrics uses its platform post ID. Match existing records before creating another one.
2. Give the post a short name and a consistent format, such as Traditional or Tokyo POV. The link stays the same when you rename it. Keep the same Japan prompt for both formats.
3. In [Manychat](https://help.manychat.com/en/articles/17742037-quick-automation-auto-dm-links-from-comments), use a specific Reel trigger or the single next Reel slot after checking publishing order. Preserve the opening opt-in. Put the unique URL on the booking button. The dashboard does not publish Manychat automations.
4. With approval, test one traditional Reel, one POV Reel and a control post using eligible first comments. Verify each starts one conversation and sends the correct booking button after opt-in. Check the resulting tagged visit. On missing, wrong or duplicate replies, stop the pilot and restore the shared flow. Never run a second competing comment bot.
5. Mark the link verified after checking it. Confirm coverage from publication only when that is known. Repeat for every new Reel. An unverified or late link can still receive credit for observed visits, but is excluded from comparisons that require complete coverage.
6. Read the individual automation’s opening DMs, booking links sent and link clicks from Insights. Enter cumulative counts under **Record social totals** with their Tokyo observation time. Record at ages 7, 30 and 90 days for comparisons. The latest reading replaces older values in the display. Correct a reading with the same timestamp. Leave missing values blank and keep shared automation totals separate.

[Zernio post metrics](https://docs.zernio.com/multi-tenant/analytics) supply views. [Comments](https://docs.zernio.com/products/comments) count visible top-level requests containing the word Japan, excluding replies and the studio account. These counts may differ from automation runs. The sync checks a rolling 100 days of posts, skips unregistered posts published before the registry existed, and rotates through up to 24 comment threads with activity per run. Published videos outside Zernio require an identifiable Reel URL or manual setup. Raw comments are not saved. A failed import keeps older readings and shows the sync status. Check each metric’s timestamp.

## Interpret and verify

- The website accepts registered codes only. A repeated visit to the same link within 30 minutes in the same browser counts once unless another tagged source intervenes. Direct returns preserve earlier links. The first and last eligible visits in the 90 days up to booking creation are frozen when a Stripe session is created. Resuming a checkout preserves the pair.
- A random first-party HTTP-only cookie supports anonymous returns. DNT and Global Privacy Control disable tracking. A verified sign-in can connect visits across browsers. Blocked storage, anonymous browser changes or tracking failures can leave sources unknown. No attribution write is required to complete payment.
- Monthly visits, checkout starts, payments and scheduled shoots each use their own Tokyo dates. For a single source, conversion follows unique tracked visitors from the visit month through later payments. Counts across different links can include the same traveler. Never add first and last click totals. Compare bookings plus unknowns with the existing fully paid count for the same month.
- Revenue equals matched captured USD less refunds, before fees or dispute adjustments. A partial refund leaves residual revenue but removes the fully paid count. Full refunds, disputes, cancellations, internal bookings, reschedule fees and unmatched charges also do not count as fully paid.
- Format comparisons use Reels published in the selected month. Day 7 uses the earliest view reading from 7 to less than 8 elapsed days. Days 30 and 90 work the same way. The website figures follow visits through that reading, including later conversions. Social metrics use the earliest reading in that age band. Missing readings are unavailable. Small samples and untracked visits limit what can be inferred.
- At seven days check coverage, duplicate replies, unknown share and reconciliation. At 30 days review early format differences. After the 90-day window, revisit settled bookings and revenue per 1,000 views.

## Recovery

Disable website capture by removing the tracking flag and rebuilding. Keep daily cleanup running. Remove the Zernio key to pause imports. Restore the shared DM link if per-Reel routing fails. Keep existing source codes and historical payment snapshots for reconciliation.
