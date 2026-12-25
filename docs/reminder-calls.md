# Automated reminder calls

When a transporter does not answer a load enquiry on WhatsApp, the system phones them, says the load in their language
and sends the enquiry on WhatsApp again. Requirements: FRD FR-TR-130 to FR-TR-193.

**State today:** works in test mode, and with **Plivo** once its keys are set (below). The Plivo part was tested against a
pretend Plivo only; the first real call is the *Test call* in Settings. Calling is off until an administrator turns it on.

## Connect Plivo (live server only)

1. In Plivo: complete the KYC and rent an Indian number (Phone Numbers). Calls are refused until the KYC application is accepted.
2. Set these on the **API** service in Railway, never in git or chat:
   `VOICE_PROVIDER=plivo`, `PLIVO_AUTH_ID`, `PLIVO_AUTH_TOKEN`, `PLIVO_FROM_NUMBER` (e.g. `918012345678`) and
   `VOICE_PUBLIC_URL` (the API's public address, without a path).
3. **Settings > Reminder calls > Test call:** call your own phone in each language.
4. Allow two or three transporters (*In the pilot*), then turn calling on.

Nothing has to be entered on Plivo's website: every call carries the webhook addresses, and only requests signed by Plivo
are accepted. On a laptop leave `VOICE_PROVIDER=test`: Plivo can't reach it.

## Try it (test mode, on a test database)

1. Leave the WhatsApp keys empty in `server/.env` and use a database that is not the live one.
2. Run `npm run db:setup`, then `npm run dev`.
3. **Transporters > (a transporter) > Reminder calls:** write how they agreed, tick *In the pilot*, choose *Allow calls*.
4. **Settings > Reminder calls:** turn on *Call transporters automatically* and set *Call after no answer for* to 5 minutes.
5. Create a requirement that goes to that transporter and don't answer it.
6. After 5 minutes, inside the calling hours, open **Agent workflow > (the requirement) > Reminder calls** and choose *Answer the call*.

A test call with no action for 10 minutes counts as not answered.

## Who is called

Only when all of these are true, checked again just before dialling: calling is on; inside the calling hours; the
transporter is active, agreed to calls and (while *Pilot only* is on) is in the pilot; the load is open at Quotations with a
loading date that has not passed; the enquiry is at most 48 hours old and has no answer; tries are left; no earlier call about it was
answered. One call covers all of a transporter's unanswered loads and reads out at most three.

Keys: 1 Tamil, 2 Telugu, 3 English, 8 repeat, 9 stop all future calls.

## Files (`server/src/modules/agent`)

| File | What it does |
| --- | --- |
| `agent.calls.js` | Who is called, retries, results, permission |
| `agent.calls.text.js` | What is said, and the Tamil and Telugu place names |
| `voice.client.js` | The calling company behind one interface: `test` or `plivo` |
| `voice.plivo.js` | Plivo: dialling, Tamil/Telugu/English speech, signature check |
| `voice.webhook.js` | What Plivo asks during a call (`/api/voice/plivo/...`) |

Database: `089_agent_calls.sql` (three new tables). Tests: `npm run test:calls --prefix server` (local MySQL only).

## Before calling real transporters

- Connect Plivo (above), and confirm with Plivo that a load enquiry may be made from your number series under TRAI's rules.
- Get the **Telugu** WhatsApp templates approved in Meta. A phone call doesn't open the 24-hour chat window, so without them the enquiry after a Telugu call is not delivered.
- Have native speakers check the Tamil and Telugu wording and place names.
- Set `AGENT_QUOTE_WINDOW_MINUTES` longer than the call wait time (Settings shows a warning).
- When a new location is added, add its spoken names to `agent.calls.text.js`; until then the call uses the English name and says so in its note.
