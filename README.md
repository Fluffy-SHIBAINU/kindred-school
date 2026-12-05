# Healthy Schools for Every Child - Protect Your Child

## Live demo

- Landing: https://kindred-school.onrender.com/
- Map: https://kindred-school.onrender.com/map/
- Builder: https://kindred-school.onrender.com/map/?role=builder
- Secret admin role on request

**30 seconds.** Open the map. Choose **I'm a parent**, then **Hernandez K-8** (a red school). Open a red or yellow card. To request a fix, change to **I work at a school** and press **Request cooling repair quote** or **Request ventilation fix**. Read the drafted letter and the 3 builders, then **Approve & send**. About 10 seconds later the bell shows the reply.

So someone acts before a kid gets sick, not after.

A map of Boston school buildings, and Massachusetts schools beside them. Green means the lines we can see are clear. Yellow is a still dot for a watch item. A moving icon is only a serious reading. A parent or a staff member can ask a bot to draft an alert, a letter, a committee note, or a repair request. Nothing is marked sent until a person clicks Approve.

Hackathon exercise. Public data, and a few simulated files that are labeled. Not Boston Public Schools policy. Not medical advice.

## Backend architecture

Parents, school admins, builders, and the district admin all use one Kindred AI School web app on Render. `server.py` keeps requests, messages, notifications, the audit log, and the learning store in Postgres when `DATABASE_URL` is set, and in SQLite when it is not. When a person asks for work, the server posts a signed webhook (`X-Kindred-Signature` HMAC) to the Grok Bot router **Kindred AI School Backend Handler**. That router sends the job to a specialist bot. Bots call back with `Authorization: Bearer` and `BOT_TOKEN`, for example `POST /api/bot/repair-requests/{id}/builders`, `POST /api/bot/repair-requests/{id}/letter`, and `POST /api/bot/repair-requests/{id}/verify`. The same payload posted again does not write a second copy. Nothing is sent until a person approves it.

```mermaid
flowchart LR
  people[Parent, School admin, Builder, District admin] --> app[Kindred AI School web app]
  app --> db[(Postgres or SQLite)]
  app -->|X-Kindred-Signature HMAC| router[Kindred AI School Backend Handler]
  router --> monitor[KS Data Monitor]
  router --> verifier[KS Data Verifier]
  router --> lookup[KS School Lookup]
  router --> repair[KS Escalation Repair]
  router --> letter[KS Letter Drafter]
  router --> alert[KS Parent Alert]
  router --> audit[KS Approval Audit]
  router --> health[KS Ops Health]
  router --> learn[KS Learning Feedback]
  repair -->|Bearer POST builders| app
  letter -->|Bearer POST drafts| app
  learn -->|Bearer POST proposals| app
```

KS Data Monitor watches sensor, water, and asthma readings. KS Data Verifier cross-checks them. KS School Lookup holds school and district facts. KS Escalation Repair finds three vetted builders with checked contacts and posts them back. KS Letter Drafter writes evidence-based letters. KS Parent Alert drafts parent notices. KS Approval Audit keeps the approval trail. KS Ops Health watches uptime. KS Learning Feedback learns from reviews.

A fix request is stored first, then researched. A person edits the draft and clicks Approve & send. In `SEND_MODE=demo` the mail relay does not use the real recipient. The reply shows up in the bell and the thread. The district admin reviews a school-grouped inbox and can approve priority, assign a builder, reply, or close. The builder writes a quote (amount, date, note). The admin accepts or rejects it. The builder marks the job in progress and done. Each status change is checked against the role, written to the audit log, and turned into a notification on the server. The path is drafting, sent, responded, assigned, in progress, done.

```mermaid
sequenceDiagram
  actor Person as Parent or school
  participant App as Kindred AI School
  participant Bots as Grok job bots
  actor Approver as Human
  participant Mail as Mail relay
  actor District as District admin
  actor Builder as Builder
  Person->>App: Pick a school and request a fix
  App->>Bots: Signed webhook
  Bots->>App: Draft letter and builders
  Approver->>App: Edit, then Approve and send
  App->>Mail: SEND_MODE demo
  Mail-->>Person: Reply in the bell and thread
  District->>App: Review and assign a builder
  Builder->>App: Quote, or take the assigned job
  App-->>Person: Done
```

Correct, Wrong, Needs edit, and Missing evidence on the admin cards go to the learning API. That writes shared lessons. Every bot reads those lessons before its next job, so the Letter Drafter, Escalation Repair, and Data Monitor improve together. A proposal still waits for a person before it changes the map.

```mermaid
flowchart LR
  clicks[Correct / Wrong / Needs edit / Missing evidence] --> api[Learning API]
  api --> lessons[Shared lessons]
  lessons --> drafter[KS Letter Drafter]
  lessons --> repair[KS Escalation Repair]
  lessons --> monitor[KS Data Monitor]
  drafter --> human[Human approval]
  repair --> human
  monitor --> human
```

## Run

```bash
pip install -r requirements.txt
python server.py
```

Open http://127.0.0.1:8000

`PORT` changes the port. `XAI_API_KEY` turns on Kindred AI Bot for the draft wording. With no key, the same buttons use a fixed template, so the demo still runs.

## Database

The app reads `DATABASE_URL`. A `postgres://` or `postgresql://` URL uses Postgres through `psycopg`. Anything else uses SQLite at `data/healthy.sqlite`, or `SQLITE_PATH` if that is set. Tables are created on startup. Demo rows are inserted only when a table is empty. Startup does not wipe existing rows.

On Render, set `DATABASE_URL` on the **kindred-school** web service to the **internal** connection string of the Postgres instance **kindred-school-db** (Postgres 16, Ohio, same region as the service):

1. Open the `kindred-school-db` instance and copy the Internal Database URL.
2. Open the kindred-school web service → Environment.
3. Add `DATABASE_URL` and paste that internal URL.
4. Save. Render redeploys, and the service creates the schema on boot.

`GET /api/health` reports `database` as `postgres` or `sqlite`, and `webhook` counts for pending, delivered, failed, and skipped.

After QA, delete rows whose text starts with `QA` (care, repair, feedback, notifications, audit, and pending proposals that cite that feedback). This does not run on startup.

```bash
python scripts/cleanup_qa.py
```

Or, while the server is up, `POST /api/admin/cleanup` with `{"role":"admin"}`. A missing role is treated as a parent and is refused.

## Data

| What | Where it comes from | In this app |
|---|---|---|
| Classroom CO2, temperature, HVAC | [TerraBase](https://bostonschoolsiaq.terrabase.com/) public API | Cached in `web/schools.json`. **Refresh air** pulls the live API and keeps the cache if the pull fails. |
| Student asthma | MA DPH school-nurse file, in the [MassDEP Cumulative Impact Analysis](https://www.mass.gov/info-details/cumulative-impact-analysis-in-air-quality-permitting) workbook, updated Dec 5, 2025 | Real percents. State average 10.5%. |
| Drinking water | [BPS SY2025–26 fixture tables](https://www.bostonpublicschools.org/students-families/bps-water/boston-school-water-quality) | Eight schools transcribed. A table that exists but is not transcribed is not treated as a failure. |
| 2015 ventilation and air | BuildBPS public assessment | Real, and ten years old. |
| Enrollment | DESE, via the hackathon building file | Derived. |
| Boiler ratings and work orders | Hackathon `SIMULATED_` files | Simulated. Labeled on the card. Never a moving icon by themselves. |

The tier lines live in `web/thresholds.json`.

Leased and duplicate campuses are one school each (Snowden, Curley, Eliot, Henderson, Kilmer, Roosevelt, Kennedy, and Bromfield). The marker sits on the first building. Enrollment is added together, and the worse reading is kept. Old school codes still resolve. Schools that share a building but are different programs stay separate, nudged a few meters apart.

## How a draft gets out

```mermaid
flowchart LR
  map[Map] --> bot[Bot drafts from the school evidence]
  bot --> person[Person reads the draft]
  person -->|Approve| log[Audit log]
  person -->|Feedback| learn[Learning bot]
  learn --> pending[Pending change]
  pending -->|Approve| lines[thresholds.json]
  lines --> map
```

Approve writes a row in the database and marks the draft sent. Email and text are not sent. A child’s asthma note stays in the browser.

With no Kindred AI Bot configured, the site still learns on its own. Mark heat or air **Wrong** twice and it proposes a looser line. Two **Needs edit** marks propose a new closing sentence. The proposal sits in **Kindred AI Bots** until a person approves it. Approval rewrites `thresholds.json` and the map is scored again. Reject leaves the lines alone.

## Kindred AI Bot learning loop

Feedback goes to an external Kindred AI Bot. The bot proposes a change. A person approves it, and the map is scored again. The in-app learner above is only the fallback, used when `BOT_TOKEN` is not set. When the token is set, **Kindred AI Bots** shows Kindred AI Bot proposals first.

```mermaid
flowchart LR
  site[Site] --> webhook[Webhook]
  webhook --> bot[Kindred AI Bot]
  bot --> proposal[Proposal API]
  proposal --> human[Human approve]
  human --> rescore[Rescoring]
```

Each Correct, Wrong, Needs edit, or Missing evidence mark is saved, then posted in the background to `BOT_WEBHOOK_URL` when that variable is set. The header is `X-Kindred-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256>`, key `BOT_WEBHOOK_SECRET`, message `t.` plus the exact JSON bytes. It is not `X-Bot-Secret`. The call waits at most 5 seconds and retries twice. Each try is stored in `webhook_deliveries`. The payload includes the latest lessons from `GET /api/learning/lessons`. If no bot writes builders within `WEBHOOK_FALLBACK_SECONDS` (default 8), the server attaches the seeded builders and marks the source `seed` or `example`. The bot can also poll `GET /api/bot/feedback?since=<iso>`.

Kindred AI Bot sends a proposal to `POST /api/bot/proposals`. Both of those routes require `Authorization: Bearer` and `BOT_TOKEN`. A missing or wrong token is 401. The proposal lands in the same list as the fallback learner, labeled **Proposed by Kindred AI Bot** plus the bot's name, with the reason underneath. Approve writes `thresholds.json` and scores the map again. Reject does not.

`BOT_WEBHOOK_URL` is the bot's inbound hook. `BOT_WEBHOOK_SECRET` is the shared secret on that hook. `BOT_TOKEN` is the bearer token the bot uses to call this site, and the switch that turns the fallback learner off.

## Mail

Approve & send can hand the letter to Resend. `SEND_MODE` defaults to `demo`: the mail relay does not contact the real recipient. `SEND_MODE=live` is the only mode that uses the real address. With no `RESEND_API_KEY`, nothing is posted. The page does not label the message as simulated.

`MAIL_FROM` defaults to `Kindred AI School <onboarding@resend.dev>`. `REPLY_TO` is optional. Use `{id}` in it when the reply address should carry the request id, such as `requests+{id}@domain`. The requester's own email is never written into the letter.

In demo mode, about 10 seconds after send, the server adds one reply to the thread, marks the request responded, writes an audit row, and rings the bell. The reply and the builder fallback are stored with a due time, so a restart still finishes them. `POST /api/inbound/email` is there for a later real reply. It accepts `{to, from, subject, text}`, reads the id from `req-<id>@` or `+<id>@`, and accepts either `Authorization: Bearer` with `BOT_TOKEN` or the same `X-Kindred-Signature`.

## Real and simulated

Real: TerraBase readings, the asthma file, the water numbers that were transcribed, the 2015 ratings, and the audit log of what a person approved.

Simulated: sending the email or the letter, facilities actually receiving the repair request, boiler ratings and work-order history, and any sentence Kindred AI Bot writes when `XAI_API_KEY` is set. The numbers inside those sentences still come from the evidence above.
