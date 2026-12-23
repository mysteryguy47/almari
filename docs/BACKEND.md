# Backend and encryption design

Supabase (Postgres, Auth, Storage, Realtime) stores and relays. It never holds a key, so it can never read a family's papers, numbers or passwords. This page is the reference for the code in `supabase/migrations`, `src/lib/crypto`, `src/sync` and for the security audit.

## What the server can and cannot see

| Server sees | Server never sees |
| --- | --- |
| Account emails (Supabase Auth) | Names, relations, dates of birth, ID numbers |
| Which account belongs to which family | Document titles, numbers, dates, files |
| How many records a family has, their kinds, sizes and times | Passwords, bank and card details, notes |
| Who can read a record (whole family, or one account) | Task titles, family name, activity text |
| Devices: a name like "Chrome on Mac", last seen | Any key |
| For browsers with reminders on: a push address and the times of the next reminders | What a reminder is about |
| When a record was deleted, and which files it had, until they are cleared | What was deleted |

## Keys

All cryptography is libsodium (`libsodium-wrappers` on the web): XChaCha20-Poly1305 for content, X25519 sealed boxes for sharing keys, BLAKE2b-based KDF for subkeys.

- **Account master key (AMK)**, 32 random bytes, made on the first device. It has a version (1, 2, …). The account's X25519 key pair is derived from it (`crypto_box_seed_keypair(kdf(AMK, "almident"))`), so the secret key is never stored anywhere on its own.
- **Keyring**: every AMK version the account has had. Stored on the server only as `keyring_box` (sealed with the current AMK) and `recovery_box` (sealed with the Recovery Kit key).
- **Family key (FK)**, 32 random bytes per family. The server keeps one copy per member, sealed to that member's public key (`family_keys`).
- **Item key**, 32 random bytes per record. `key_box` is the item key sealed with the family key (shared items) or sealed to one account's public key (private items). `data_box` is the record's JSON encrypted with the item key. Making an item private or shared re-seals only the item key.
- **File key**, 32 random bytes per file, kept inside the document record. Files are encrypted before upload and stay encrypted in the browser's storage.
- **Vault key** (web): 32 random bytes. Everything the web app saves on the device (records, keys, the sign-in, sync state) is encrypted with it (AES-GCM). It is kept only in sealed boxes (XChaCha20-Poly1305), in a small header (`src/store/vault.web.ts`):
  - sealed with a key made from the PIN by Argon2id (64 MB, 3 passes; libsodium's sumo build). Opening Almari means typing the PIN; until then nothing is read, decrypted or drawn.
  - sealed with a key made from the 12 recovery words, for families kept in this browser only.
  - sealed with a random secret that only the server keeps (`device_unlock`), and gives only to the same account, signed in afresh (an emailed code or the password), for a device that has not been removed. That is "Forgot your PIN?" for account families.
  - before a PIN is set, the key itself, protected by the device key alone.
  Locking again (a minute in the background) saves and reloads the page, which drops everything decrypted. Unsaved text in a form cannot hold the page open then (`src/lib/reload.web.ts`).
- **Device key**: a non-extractable WebCrypto AES-GCM key kept in IndexedDB. It seals the vault header. On Android the saved data is encrypted with a key in Android Keystore instead, in the app's private storage, and the PIN is checked by the app.
- Every box binds its context as associated data (family id, record id, kind), so the server cannot move a box to another record without the app noticing.

## Who can read a record

`records.visible_to` is null (the whole family) or one account. It follows the app's own rule (`src/domain/access.ts`):

- Only me → the account that saved it.
- Common items, profile-only members' items → whole family.
- Personal items of an account member → whole family, or only that account when the family keeps personal papers private.
- An owner who has not joined yet → whole family until they join, on the screens too (from 23 Dec 2026; before that nobody saw it). Once they join, the first device that hears of it re-seals it for them.

So in a family that keeps personal papers private, saving something for another adult hands it over: it leaves the saver's device with the next sync. The app says so in the form and after Save, and never calls such a person's papers missing (`keepsToThemselves` in the same file).

Any app that can read a record and sees its visibility is out of date re-seals it ("reconcile"). Sharing → private can be done by anyone; private → sharing only by the owner, the next time they open Almari.

## Sync

- Every change is saved on the device first, then queued in an outbox with the last version the device saw (`base`).
- `push_records` takes a per-family lock, so server sequence numbers follow commit order within a family. A record whose server version moved on since `base` comes back as a conflict.
- Conflicts merge on the device: fields only one side changed are kept; when both changed the same field, the change reaching the server later wins, and the other value goes into the item's history. List fields that are sets (mutedBy, dismissedNudges) merge as sets. An edit restores an item the other side deleted.
- `pull_records` returns everything after the device's cursor. Records the caller may no longer read come back as hidden stubs, so the device drops them.
- Realtime tells open apps to pull when their family changes. Apps also pull on start, on focus, when back online and every minute.
- A device whose account has left or been removed from a family drops that family at the next sync.

### When the connection drops

A request can be lost on its way there, or the answer on its way back, and the app cannot tell which. So nothing may depend on hearing how a request ended. The rule, everywhere: **the device does it first and saves it, remembers what the server has not confirmed, and every sync finishes it.**

| What | Remembered in | Finished by |
| --- | --- | --- |
| Changes to records | `outbox` | `push`: sent again, the server answers with what it has |
| New files | `pendingUploads` | `uploadFiles` |
| Files taken out of a paper | `files` on the change, then `pendingRemovals` once the server has it | `removeOldFiles`; only the device that took a file out erases it, since someone else may have moved it to a paper only they can see |
| Families started here, or moved to the cloud | `cloud.starting` | `startFamilies` in `runtime.ts`; if the server cannot take it, it stays on this phone |
| Families being left, deleted or kept on this phone only | `cloud.leaving` | `finishLeaving`: their own papers first, then the place |
| A new account's keys | the keyring, before the server is told | `setUpNewAccount`: the same key again |
| Deleting the account | `cloud.deleting`, just before the last step | if the account is gone, the next sync finds out (`device_gone`) and clears the device; if not, the person does it again, and each step can be repeated |

- Work on the list of families runs one piece at a time (`inTurn`): a list read just before a new family reached the server would take that family off the device.
- What is about to be sent is saved on the device first, so an app closed halfway sends it again.
- `src/sync/fetch.ts` turns two more endings into plain failed requests: a connection that goes silent (Android sets no time limit), and an answer cut off halfway (Android's fetch hands over what came as if it were all, and supabase-js takes an empty answer for "nothing").
- `npm run test:dropped` runs the app's own store, sync and actions against the local server and loses every single call in turn (`tests/backend/dropped.ts`).

## Joining a family

- An invite is made for an email. It holds the family key and name, encrypted with a secret that exists only in the invite link's `#fragment` (browsers never send it to a server).
- Opening the link and signing in with that email joins at once.
- Used, cancelled or run out (30 days), an invite is kept 30 days more so its link can still say what happened, then removed by a nightly job (`purge_old_invites`): the privacy policy promises it.
- Signing in with an invited email without the link shows the invite; any family member's app completes it at its next sync by sealing the family key to the new member.

## A new device, and recovery

1. **Another of your own devices approves**: both screens show the same six symbols (36 bits; the plan said four, six makes a forged key far harder to pass off); the keyring is sealed to the new device.
2. **A family member approves**: the new device gets a new AMK version and the family keys; your other devices are signed out. Your Only-me items stay locked until you use the Recovery Kit: Home and the kit's page say so (`src/sync/kit.ts`). The older AMK version is then in that kit alone, so a new kit made before the old one is used here would lose it for good, and the page asks first (from 23 Dec 2026).
3. **Recovery Kit**: 24 words (BIP39) and a QR code, printed and kept in the almari. They open `recovery_box`, which holds the whole keyring. A new kit replaces `recovery_box` and clears `kit_created_at`; the date comes only once the person has saved or written down the words (from 23 Dec 2026). So every device says "Made" only of a kit that somebody has, whatever failed in between.
4. None of these: shared papers come back when a family member approves; Only-me items cannot be recovered, by design.

A removed device wipes its data the next time it connects, even after a password change has ended its sign-in: it asks `device_gone` with its own random number, which takes no sign-in, and a locked browser asks at its lock screen. The other devices of a deleted account clear themselves the same way, except for a family kept on one of them only. They act on the server's word alone (`devices.revoked_at`, or `gone_devices`, filled by a trigger when an account's devices are deleted), never because the server does not know them: after a restored backup, the copy on that device may be the only one. Only the person who uses a device can remove it (`revoke_device`); family members cannot remove each other's.

## Recently deleted

Deleted records stay in Recently deleted for 30 days on every device. The server keeps `deleted_at` and the deleted record's file ids. Every night (`pg_cron`, 03:17 UTC) `purge_expired_records` empties records deleted more than 32 days ago and lists their files in `expired_files`; the next app to sync removes those files from storage and clears the list (`clear_expired_files`).

## Reminders

- Android schedules them on the phone (`src/lib/notify.ts`), from the family data it already has.
- The web uses Web Push with no content (`src/lib/notify.web.ts`, `public/sw.js`). Turning reminders on gives the server the browser's push address (`save_push_device`) and, whenever the family changes, the times of the next 60 reminders (`set_push_times`): times only. Every five minutes, when something is due, `pg_cron` calls the `send-reminders` edge function through `pg_net`; it takes what is due (`take_due_pushes`) and sends each browser one empty push, signed with the VAPID key. The service worker shows "Something in Almari needs you"; Almari shows what once it is unlocked. Addresses the push service says are gone are dropped; failed sends are tried again in ten minutes; times more than six hours late are dropped.
- On iPhone, Safari allows web push only once Almari is added to the Home Screen; the Reminders screen says so.

### Deploying the vault lock (H1)

The migration `20261215160000_device_unlock.sql`, and the email for "Forgot your PIN?": in the dashboard, Authentication → Email Templates → Magic Link, subject "Your Almari code", with the text of `supabase/templates/magic_link.html` (it must contain `{{ .Token }}`). Without that change the email holds only a link, and the code box cannot be used.

### Deploying web reminders

The VAPID key pair and the shared secret are in `supabase/web-push.secret.env` (git-ignored; only the public key is in the app). Once, on the production project:

```bash
npx supabase secrets set --env-file supabase/web-push.secret.env
npx supabase functions deploy send-reminders --no-verify-jwt
```

Then in the SQL editor (the function's address and the `REMINDERS_SECRET` value):

```sql
select vault.create_secret('https://<project-ref>.supabase.co/functions/v1/send-reminders', 'almari_reminders_url');
select vault.create_secret('<REMINDERS_SECRET>', 'almari_reminders_secret');
```

Until both Vault entries exist the five-minute job does nothing. Keep the private key: a new key pair would make every browser turn reminders on again.

## Sign-in

- Supabase Auth: email and password (with email confirmation), Google, reset by email link, a Google user can add a password.
- Wrong passwords are limited by Supabase Auth's own rate limits. The app's earlier five-tries pause was removed (report H8): anyone could trigger it to lock a person out of their own account, and it held back only the app, not a script calling Supabase directly. A real server-side limit needs Supabase's Password Verification Hook (Teams plan).
- Deleting an account: the app takes the person's own papers and member card out of the families that go on without them, erases the files of families nobody else is in, then `delete_my_account` removes their memberships, keys, devices, the invites they had accepted and the auth user. A family with no account member left is deleted with all its records and files.
- Any member may remove any file of a family (the server cannot know what a file belongs to). So before the app erases a whole family's files it asks the server who is in it (`src/sync/erase.ts`): a device knows nobody in a family still waiting for its key, and deleting an account there used to erase everyone's files (22 Dec 2026). Nothing else may call `listFiles`.
- **When someone asks by email to have their account deleted** (the `/delete-account` page promises it), do these in the Supabase dashboard, in this order, once the request has come from the account's own address:
  1. SQL editor, the families only they are in: `select m.family_id from family_members m join auth.users u on u.id = m.user_id where u.email = '…' and not exists (select 1 from family_members o where o.family_id = m.family_id and o.user_id <> m.user_id);`
  2. Storage → `family-files`: delete the folder named after each of those ids. Then `delete from families where id in ('…');`
  3. `delete from invites where accepted_by = (select id from auth.users where email = '…');`
  4. Authentication → Users: delete the user.

  In families others are in, their card then says "No longer in this family" and anyone there can remove it. What they had shared stays until then.

## Honest limits

- Key distribution trusts the server to hand out the right public keys (trust on first use). The six-symbol check covers device approval; invites and joins rely on the server and on the email match. The audit should look here first.
- Password guessing is held back only by Supabase Auth's rate limits. Tighten them in the dashboard (Authentication → Rate Limits) or add a captcha.
- When someone leaves or is removed, the family key is changed (`rotate_family_key`): the next app of a remaining member to sync makes a new key, seals it to every remaining member, and re-seals the family's records under it. Until that happens, and for anything already on their device, the person who left keeps what they had. Open invites are cancelled and made again with the new key.
- Web reminders tell the server when a browser should be woken, so it learns the times of a family's reminders (not what they are about).
- On the web the PIN locks the vault key, but a 4-digit PIN has 10,000 values: someone who copies the browser's files can try them all, at Argon2id's cost (about 0.1 s each on a fast computer, so hours, not years). Wrong tries in the app make it wait; a copy is not slowed by that. WebAuthn PRF (a passkey) would remove this limit where browsers support it.
- On Android the PIN is checked by the app; the data's protection is Android Keystore and the app's private storage.

## Where it lives, and how it is tested

| Part | Code | Tests |
| --- | --- | --- |
| Tables, access rules, server functions, file bucket | `supabase/migrations/` | `tests/backend/rules.test.ts`: 27 rules against a real local Supabase |
| Encryption | `src/lib/crypto/` | `src/lib/crypto/__tests__/` |
| Records, merging, the sync engine | `src/sync/model.ts`, `merge.ts`, `engine.ts` | `src/sync/__tests__/` and `tests/backend/sync.test.ts`: two family members' devices against the server |
| Leaving, deleting an account, removing someone, erasing a family's files | `src/sync/actions.ts`, `erase.ts` | `src/sync/__tests__/leaving.test.ts`, and `tests/backend/vault.test.ts` against the server |
| Removed devices, and other devices of a deleted account | `src/sync/runtime.ts` (`letGo`), `account.ts`, `supabase/migrations/20261222200000_gone_devices.sql` | `tests/backend/gone-device.test.ts` |
| Dropped connections | `src/sync/runtime.ts`, `engine.ts`, `fetch.ts` | `tests/backend/dropped-*.test.ts`: eleven stories, each with every one of its calls lost in turn; `src/sync/__tests__/memberships.test.ts`, `fetch.test.ts` |
| Device set-up, approval, Recovery Kit, starting fresh | `src/sync/vault.ts` | `tests/backend/vault.test.ts` |
| Key changes, Recently deleted expiry, web push | `supabase/migrations/2026121513*`, `…140000`, `…150000`, `supabase/functions/send-reminders` | `tests/backend/rotation*.test.ts`, `sync.test.ts`, `web-push.test.ts`; browser runs `h5-web-push*.json` (turn on and off, the note, a real push through pg_cron, the function and Google's push service) |
| Sign-in, invites, removals, devices in the app | `src/sync/account.ts`, `actions.ts`, `runtime.ts` | Scripted browser runs: sign-up with real confirmation emails, invites by link and by email, Only me, file sync, live updates, offline, own-device and family approval, the kit by words and by photo, password reset, PIN lockout, leaving, deleting an account, the production build |

`npx supabase start` runs the local Supabase (Docker); `npm run test:backend` runs the server tests against it, and `npm run test:dropped` the dropped-connection stories (minutes, not seconds; `DROPS=all npm run test:dropped` for every kind of trouble).

