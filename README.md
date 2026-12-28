# Supplier Portal

A supplier portal for sending RFQs and comparing quotes. It has four parts, each in its own container:

| Container | What it is |
|---|---|
| `web` | React and TypeScript front end with a 3D part viewer (three.js through React Three Fiber), served by nginx |
| `api` | Node.js and Express API. All rules live here: roles, supplier isolation, the state machine, deadlines |
| `doc-service` | Python (FastAPI) service that reads a supplier's cost breakdown workbook |
| `mongo` | MongoDB, the system of record |

Contents: [Run](#run) · [Seeded data](#seeded-data) · [A short tour](#a-short-tour) · [Completion checks](#completion-checks) · [End-to-end check](#end-to-end-check) · [Click count](#sending-an-rfq-click-count) · [3D viewer](#3d-viewer) · [Live updates](#live-updates) · [Deadlines and the clock](#testing-deadlines-with-the-simulated-clock) · [Document service](#document-service) · [Tests](#tests) · [Audit log](#audit-log-and-its-hash-chain) · [API](#api) · [Not built](#what-is-not-built) · [Plan versus build](#plan-versus-build) · [After the plan review](#changes-after-the-plan-review) · [Assumptions](#assumptions) · [AI tools](#ai-tools-used)

## Run

You need Docker with Docker Compose. Nothing else has to be installed.

```
docker compose up --build
```

Open the portal at http://localhost:3000 and sign in with one of the seeded users below. The API is at http://localhost:4000 and the document service at http://localhost:8000. The first start loads the seed data.

To start again from an empty database:

```
docker compose down -v
```

## Seeded data

All seeded users share one demo password: `portal-demo-1`.

| Email | Role | Supplier | Supplier state |
|---|---|---|---|
| buyer@portal.test | buyer | | |
| manager@portal.test | manager | | |
| aster@supplier.test | supplier | Aster Castings | candidate |
| borealis@supplier.test | supplier | Borealis Forge | approved |
| cobalt@supplier.test | supplier | Cobalt Precision | active |
| delta@supplier.test | supplier | Delta Stampings | blocked |

Two parts are seeded, each with a 3D model:

| Part | Model | Why it is there |
|---|---|---|
| P-1001 Toy car assembly | `toycar.glb`, 3 parts | a small assembly, quick to try section and exploded views |
| P-1002 Concept car body | `carconcept-optimised.glb`, 109 parts | a heavier model, stored as original and optimised, to show the optimisation step |

No RFQ is seeded. Creating and sending one takes six clicks (see below), and it is the first thing to try.

## A short tour

1. Sign in as the buyer. **New RFQ**, type a title, **Create RFQ**. Tick the suppliers and **Send for approval**. Aster (candidate) and Delta (blocked) cannot be picked.
2. Sign in as the manager and **Approve bid list**. Sign in as the buyer again and **Send to suppliers**.
3. Sign in as `cobalt@supplier.test`. Open the RFQ, upload `doc-service/samples/sample_3_missing_inconsistent.xlsx`. The status moves from "Waiting to be read" to "Read" without a reload.
4. Still as Cobalt, click **Add comment** in the 3D viewer, click a spot on the model and write a question.
5. As the buyer, open the RFQ. The comparison grid shows Cobalt's figures with five highlighted cells. Correct or accept them in place, then **Confirm quote**. Answer Cobalt's comment in the viewer.
6. Sign in as `borealis@supplier.test`. It sees the RFQ, but none of Cobalt's quote, file or comments.
7. As the manager, open **Test clock** and move the time past the deadline. The RFQ closes and a late upload is refused. **Audit log** shows every step above.

## Completion checks

My plan gave every step a point at which I call it done. This is each of those checks and how to see it for yourself.

| # | Step | Done when | How to see it |
|---|---|---|---|
| 1 | Compose, seed data, sign-in, roles | a clean clone starts with one command | `docker compose up --build`, then sign in at http://localhost:3000 with a seeded user |
| 2 | State machine, RFQ life cycle, quote versions, isolation, audit log | tests pass for the state machine, bid list rule and isolation | `cd api && npm install && npm test`: `stateMachine`, `supplierState`, `bidList`, `isolation` and `auditChain` test files |
| 3 | Simulated clock, reminder, deadline close | moving the clock sends the reminder, then blocks late quotes | `deadline` test file. By hand: **Test clock** page as the manager, tour step 7 |
| 4 | Document service, template, three sample workbooks | pytest asserts the expected flags on all three | `docker compose run --rm --no-deps doc-service pytest` |
| 5 | Upload to buyer confirmation, through the API | a correction is stored next to the original value | `docker compose run --rm e2e` (see below), and the `upload` test file |
| 6 | Buyer and supplier screens, comparison grid | an RFQ is sent in six clicks or fewer | counted in [Click count](#sending-an-rfq-click-count): 5 for the buyer, 1 for the manager |
| 7 | 3D viewer, pins, per-supplier threads | pins hold their place and a supplier sees only its own thread | By hand: tour steps 4 to 6, then switch to the exploded view and the pin stays on its part. The thread rule is in the `isolation` test file |
| 8 | README, click count, 3D measurements | it runs from the README alone on a clean clone | I cloned the repository into an empty folder and followed only this file. Numbers are in [3D viewer](#3d-viewer) |
| 9 | Plus items: escalation, then model optimisation | only after steps 1 to 8 | [Escalation](#escalation) and [Model optimisation](#model-optimisation). Escalation is also in the `deadline` test file |

## End-to-end check

One script runs the main flow against the running project, through the same API calls the web app makes: the buyer sends an RFQ, a supplier uploads a workbook with mistakes, the document service flags them, the buyer corrects them and confirms.

With the project up (`docker compose up --build` in another terminal):

```
docker compose run --rm e2e
```

Nothing has to be installed for this; it runs `scripts/e2e.mjs` in a small Node.js container on the same network. With Node.js 22 or newer you can also run `node scripts/e2e.mjs` directly.

It prints one line per check and exits with 1 if any failed:

```
PASS  buyer sends the RFQ to the suppliers  (status sent)
PASS  supplier uploads a workbook; the API answers at once with status queued  (HTTP 202)
PASS  the document service reads the file in the background  (status done)
PASS  the mistakes in the workbook are flagged for the buyer  (flagged: tooling, logistics, margin, totalUnitPrice, currency)
PASS  confirming is refused while flags are open  (HTTP 409)
PASS  another supplier cannot read this quote  (HTTP 404)
PASS  buyer corrects every flagged figure  (5 corrected)
PASS  the supplier's original figures are kept next to the corrections
PASS  the supplier does not see the buyer's corrections
PASS  buyer confirms the quote  (HTTP 200)
PASS  every step is in the audit log  (8 entries for this quote)
PASS  the audit log's hash chain is unbroken  (14 entries checked)
```

Each run adds one new RFQ named "End-to-end check" with the time. It does not move the test clock or delete anything, so it is safe to run more than once.

## Sign in with curl

```
curl -X POST http://localhost:4000/auth/login \
  -H 'content-type: application/json' \
  -d '{"email":"buyer@portal.test","password":"portal-demo-1"}'
```

The response has a `token`. Send it on later requests as `Authorization: Bearer <token>`.

## Testing deadlines with the simulated clock

When an RFQ is sent, the API schedules two jobs: a reminder 24 hours before the deadline, and a close at the deadline. A worker loop checks for due jobs every 5 seconds.

To test this without waiting, a manager can move the portal's clock forward on the **Test clock** page. A banner shows while the clock is not on real time. The deadline is at 17:00 on its day, so a new RFQ with the default deadline closes after "21 days" only if it is already past 17:00; otherwise add one more day.

The same with curl, signed in as the manager:

```
# what time does the portal think it is?
curl http://localhost:4000/clock -H "Authorization: Bearer $TOKEN"

# move forward (any mix of days, hours, minutes); due jobs run at once
curl -X POST http://localhost:4000/clock/advance \
  -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"days": 20, "hours": 1}'

# back to real time
curl -X POST http://localhost:4000/clock/reset -H "Authorization: Bearer $TOKEN"
```

A late quote is refused by the quote route itself, not only by the close job, so a slow worker can never let one in.

These routes exist only because `SIMULATED_CLOCK` is `"true"` in `docker-compose.yml`. With it off they return 404.

## Document service

A separate Python service (FastAPI) reads a supplier's cost breakdown workbook and returns every figure with a confidence and, where there is doubt, a flag and a reason.

It runs at http://localhost:8000, with an interactive page at http://localhost:8000/docs. Try it with one of the samples:

```
curl -F "file=@doc-service/samples/sample_3_missing_inconsistent.xlsx" \
     -F rfq_currency=EUR http://localhost:8000/extract
```

The files in `doc-service/samples/`:

| File | What it is |
|---|---|
| `cost_breakdown_template.xlsx` | the empty template |
| `sample_1_clean.xlsx` | the template filled in correctly |
| `sample_2_reordered_renamed.xlsx` | an extra sheet, extra rows on top, columns re-ordered and renamed, one unknown column |
| `sample_3_missing_inconsistent.xlsx` | an empty cell, "TBD", a number typed as text, a total that does not add up, and USD where the RFQ is in EUR |

They are generated by `doc-service/scripts/make_samples.py`.

Flags the service can return:

| Flag | Meaning |
|---|---|
| `MISSING` | the cell is empty |
| `NOT_A_NUMBER` | the cell holds text that is not a number, such as "TBD" |
| `PARSED_FROM_TEXT` | a number was read out of text, such as "1.50 USD" |
| `NEGATIVE` | a cost below zero |
| `COLUMN_NOT_FOUND` | no column matches this field |
| `UNSURE_COLUMN` | a column was matched to this field, but only loosely |
| `TOTAL_MISMATCH` | the total does not equal the sum of its parts |
| `TOTAL_UNVERIFIED` | the total cannot be checked because parts are missing |
| `CURRENCY_MISMATCH` | the workbook's currency differs from the RFQ's |
| `CURRENCY_NOT_FOUND` | no currency was found in the workbook |

A file that cannot be read at all is rejected with a clear error: `NOT_A_WORKBOOK`, `EMPTY_FILE`, `HEADER_NOT_FOUND`, `NO_DATA_ROWS`, `PDF_NOT_SUPPORTED` or `FILE_TOO_LARGE`.

## Sending an RFQ: click count

From the RFQ list to "sent to suppliers", the buyer needs 5 clicks, plus typing the title.

| # | Click | Where |
|---|---|---|
| 1 | New RFQ | RFQ list |
| 2 | Create RFQ | the form (part, currency and a deadline 21 days ahead are already filled in) |
| 3 | The "select all" box in the bid list header | RFQ page (or one click per supplier) |
| 4 | Send for approval | RFQ page |
| 5 | Send to suppliers | RFQ page, after the manager's approval |

The manager's approval in between is 1 click by a different user (Approve bid list), so 6 clicks in total.

## 3D viewer

The viewer is on every RFQ page, for the buyer and for the invited suppliers. It has orbit and zoom with the mouse, **Fit to view**, a section cut along three directions, an exploded view, and **Reset view**. The model's source and licence are shown under it.

### Measured numbers

Measured in the production build (`docker compose up`), in Chrome, on a MacBook Air with an Apple M4 chip (10-core CPU, 10-core GPU), 16 GB memory, built-in 2560 x 1664 display at 60 Hz. The viewer shows the same numbers under the model, measured on the machine you open it on.

| | Toy car (P-1001) | Concept car, optimised (P-1002) | Concept car, original |
|---|---|---|---|
| File size | 5.4 MB | 2.4 MB | 11.8 MB |
| Triangles | 108,936 | 115,184 | 213,347 |
| Separate parts | 3 | 109 | 109 |
| Draw calls | 5 | 218 | 218 |
| Time to draw one frame | 1.8 ms | 2.7 ms | 2.9 ms |
| Frame rate | 59 per second (browser offers 59) | see note | see note |
| Load time, local | 0.04 s | 0.06 s | 0.09 s |
| Download at 1.6 Mbit/s (slow 4G) | 26 s | 11 s | 57 s |
| Download at 9 Mbit/s (fast 4G) | 4.7 s | 2.0 s | 10.2 s |

How these were measured:

- **Frame rate** is counted over 3 seconds while the viewer redraws every frame. Next to it the viewer counts how many frames the browser offers, so a browser that is capped (for example at 30 in low power mode) is not mistaken for a slow viewer.
- The concept car's frame rate was read while the laptop held the browser at 30 frames per second (low power mode): it showed 29, with 2.7 ms per frame. Its frame time is far inside the 16.7 ms budget, the same as the toy car's.
- **Time to draw one frame** is 30 renders in a row, ended with a pixel read-back so the graphics card has really finished. It is the honest number for comparing models, because the frame rate stops at the screen's limit. The budget for 60 frames per second is 16.7 ms.
- **Load time, local** is from the start of the request to the first drawn frame, with browser and server on the same machine.
- **Download on a slow connection** was timed with `curl --limit-rate` at 200 KB/s and 1,125 KB/s through nginx, the same speeds as Chrome's "Slow 4G" and "Fast 4G" presets. Add roughly the local load time for parsing.

### Loading on a slow connection

- The 3D code (three.js, about 1 MB) is a separate chunk. It is downloaded only when a page with a viewer opens, so sign-in, lists and the comparison grid do not wait for it.
- While the model downloads, the viewer shows a progress bar with the percentage. The rest of the page (the grid, the upload form, the comments list) is usable during that time.
- The model is served through the API with the same supplier check as everything else, so a supplier that is not invited cannot download it.
- The biggest win is a smaller file, which is what the optimisation step below is for.

### Model optimisation

`tools/model-optimise/optimise.mjs` prepares a model before it is stored. It uses glTF Transform, all offline:

```
cd tools/model-optimise
npm install
node optimise.mjs <input.glb> <output.glb> [--keep 0.5] [--texture 1024]
```

Steps: remove duplicates and unused data, weld vertices, simplify the geometry (keep half the triangles, error limit 0.1 percent), resize textures to 1024 px and store them as WebP, then compress with Meshopt. The decoder ships with the app, so nothing is fetched from the internet.

Result for the concept car:

| | Original | Optimised |
|---|---|---|
| File size | 11.78 MB | 2.36 MB (80 percent smaller) |
| Triangles | 213,347 | 115,184 |
| Texture data | 2.92 MB | 0.31 MB |
| Download at 1.6 Mbit/s | 57 s | 11 s |
| Time to draw one frame | 2.9 ms | 2.7 ms |

The viewer has an **Optimised / Original** switch for this part, so both can be compared on screen.

What did not improve, and why: draw calls stay at 218 and the frame time barely moves. The tool could merge the 109 parts into a few meshes, which would cut draw calls, but the exploded view and the pinned comments both need the parts to stay separate. On this model the gain is in download size, not in drawing speed.

### Pinned comments

- **Add comment**, then click the model. The click is ray-cast against the model; the hit gives the mesh, the point and the surface direction.
- One record is one pin: `{ rfqId, supplierId, anchor: { meshName, point, normal }, messages[] }`. The point and normal are stored **in the coordinates of the mesh that was hit**, not of the screen or the whole scene.
- Because of that, the pin is drawn as a child of its mesh. It stays on the same spot when the camera moves, and it moves with its part in the exploded view, with no per-frame code. A section cut that removes the surface hides the pin too.
- Clicking a comment in the side list glides the camera to that pin, looking at the surface from the front.
- A thread belongs to one supplier on one RFQ. A supplier reads and writes only its own thread; this is checked in the API, with tests. The buyer picks a supplier and sees that thread alone. The manager can read but not write.

### Staying responsive

- The canvas draws **on demand**: a frame is drawn only when the camera, a slider or the pins change. A page that sits open costs nothing.
- Comments and live status changes are React state outside the canvas. A new comment changes one small list of pins; the model is not loaded or built again.
- Picking uses a BVH (a spatial index over the triangles), so a click on a 100,000-triangle model is answered without a visible pause.
- Pins are sprites with a fixed size on screen, one small texture each.

## Live updates

The browser keeps one WebSocket open to the API (`/live`). When a quote, a comment or an RFQ changes, the open pages update within about a second: the buyer's grid shows a new upload, both sides see a new comment, the supplier sees the RFQ close.

- The API listens to MongoDB change streams, so a change is announced no matter which route or job made it.
- A message carries only `{ type, rfqId }`, never data. The browser then fetches through the normal API, so the socket cannot leak anything the API would not give.
- A supplier receives only events for RFQs it is invited to.
- The token is sent as the first message, not in the URL, and the socket is closed when the token expires.
- If the socket drops, the browser reconnects (1 s, 2 s, 4 s, up to 30 s) and refreshes everything once. Slow polling stays on as a fallback, so the portal still works where WebSockets are blocked.

## Escalation

The buyer has 5 days (`REVIEW_LIMIT_DAYS`) to confirm a quote after it is ready. If it is still unconfirmed, a job marks it as overdue and escalates it to the manager: it appears under "Overdue quote reviews" on the RFQ list, is marked in the comparison grid, and is written to the audit log. A quote that was confirmed, or replaced by a newer version, is skipped. The supplier does not see this mark. Try it with the test clock.

## From upload to buyer confirmation

1. The supplier uploads a workbook to `POST /rfqs/:id/quotes/upload`. The API saves the file, creates a new quote version with status `queued`, and adds a job, all in one transaction. It answers at once.
2. The worker hands the file to the document service (`POST /extract/async`), which answers 202. The status becomes `processing`.
3. The document service reads the workbook in the background and posts the result to `POST /internal/extractions/:quoteId` on the API. The status becomes `done`, or `failed` with a reason.
4. The buyer corrects flagged figures with `PATCH /quotes/:id/fields/:field` and then confirms with `POST /quotes/:id/confirm`. A correction is stored next to the supplier's original value, which is never overwritten. Confirming is refused while a flagged figure has not been checked.

Try it (sign in as `borealis@supplier.test`, on an RFQ that has been sent to it):

```
curl -X POST http://localhost:4000/rfqs/$RFQ_ID/quotes/upload \
  -H "Authorization: Bearer $TOKEN" \
  -F "file=@doc-service/samples/sample_3_missing_inconsistent.xlsx"
```

What happens when things go wrong:

| Situation | Behaviour |
|---|---|
| The document service is down | The upload is still accepted and stays `queued`. The job retries for over an hour (15 s, 30 s, ... up to 2 minutes apart), then marks the upload `failed` and asks for a new upload |
| The service accepted the file but never reported back | After 60 seconds the job sends the file again |
| The same result arrives twice | The second one is ignored |
| A broken workbook | Status `failed` with the reason, for example `NOT_A_WORKBOOK` |
| The deadline passes while a file waits in the queue | The quote counts: the deadline is checked when the file is uploaded, not when it is read |

### Who retries an upload, and what the supplier sees

The supplier never retries. Once the API has answered an upload, the file is saved and a job for it is in the database, written in the same transaction as the quote. From then on the **job worker inside the API** owns it:

- The worker sends the file to the document service. If the service is down, the worker tries again after 15 s, then 30 s, 45 s and so on, up to 2 minutes apart, for 40 tries (a little over an hour).
- The job is a row in MongoDB, not something held in memory, so the retries carry on after the API restarts.
- If every try fails, the worker marks the upload `failed` with a reason.

On the supplier's screen, in the same order:

| Status shown | Meaning |
|---|---|
| **Waiting to be read** | The file is saved and safe. It stays like this for as long as the document service is down. The supplier does not have to stay on the page or upload again |
| **Being read** | The document service has the file |
| **Read** | The figures and any flags are shown |
| **Could not be read** | Shown with the reason, and the supplier is asked to upload again. This is the only case where the supplier has to act |

The status changes on its own, without a reload. If the deadline passes while a file is waiting, the quote still counts, because the deadline is checked when the file arrives.

What I would add for production, described in the design document: the supplier's position in the queue, a banner for everyone when the document service is down, and a pause on new tries after repeated failures so a struggling service is not flooded.

The two services share a secret (`DOC_SERVICE_TOKEN` / `SERVICE_TOKEN` in `docker-compose.yml`). The callback route accepts only that secret, not a user token, and the document service posts results only to the address in its own configuration.

## Tests

The API tests run against a throwaway in-memory MongoDB, so Docker does not have to be running. You need Node.js 22 or newer. The first run downloads a MongoDB binary.

```
cd api
npm install
npm test
```

The document service tests run inside its container:

```
docker compose run --rm --no-deps doc-service pytest
```

They run the three samples and assert the expected flags, and they upload broken files.

The API tests cover the supplier state machine, the bid list rule, the RFQ life cycle, the audit log and its hash chain, supplier isolation, the deadline jobs with the simulated clock, and the upload path: the call-back, retries when the document service is down, buyer corrections and file isolation. They also cover pinned comments (a supplier cannot read or write another supplier's thread), the review escalation, and the live socket (no token, a supplier receiving only its own events).

## Audit log and its hash chain

Every state change, approval, upload, correction and confirmation writes one audit entry, in the same transaction as the change itself. The portal has no route that changes or deletes an entry.

That alone does not stop someone with direct access to the database. So each entry also carries a hash that ties it to the entry before it:

```
hash = SHA-256( previous entry's hash + this entry's content )
```

Changing an old entry changes its hash, and then the next entry no longer points to it, so one edit breaks the chain from that point on. A removed entry leaves a gap in the numbering. A small "end of chain" record holds the number and hash of the newest entry, which catches entries removed from the end.

- To check it: `GET /audit/verify` as the manager, or open the **Audit log** page, which shows the result at the top. It answers `ok: true` with the number of entries checked, or `ok: false` with the first entry that does not fit.
- Two changes saved at the same moment cannot both take the same place in the chain. Both read the end-of-chain record inside their transaction; MongoDB reports a conflict for one of them and it runs again.
- Tests (`api/test/auditChain.test.ts`): a normal log verifies; eight changes written at once still give one chain; an entry edited in the database, removed from the middle or removed from the end is found.

Its limit: this makes tampering visible, it does not prevent it. Someone with full database access could rebuild the whole chain. The design document closes that gap by sending the newest hash outside the portal once a day; that part is not built.

## API

| Route | Who | What |
|---|---|---|
| `POST /auth/login` | anyone | sign in, get a token |
| `GET /suppliers` | buyer, manager | all suppliers |
| `GET /suppliers/me` | supplier | the caller's own company |
| `POST /suppliers/:id/state` | manager | move a supplier to another state: `{ "to": "approved" }` |
| `POST /rfqs` | buyer | create a draft RFQ |
| `POST /rfqs/:id/bid-list` | buyer | add a supplier: `{ "supplierId": "..." }` |
| `DELETE /rfqs/:id/bid-list/:supplierId` | buyer | remove a supplier |
| `POST /rfqs/:id/submit` | buyer | send the bid list for approval |
| `POST /rfqs/:id/approve`, `/reject` | manager | decide on the bid list |
| `POST /rfqs/:id/send` | buyer | send the RFQ to the suppliers |
| `GET /rfqs`, `GET /rfqs/:id` | any signed-in user | staff see all; a supplier sees only RFQs sent to it |
| `POST /rfqs/:id/quotes` | supplier | submit a quote or a revision (a new version each time) |
| `GET /rfqs/:id/quotes` | any signed-in user | staff see all versions; a supplier sees only its own |
| `POST /rfqs/:id/quotes/upload` | supplier | upload a cost breakdown workbook (a new version, read in the background) |
| `GET /quotes/:id` | any signed-in user | one version, same rule |
| `PATCH /quotes/:id/fields/:field` | buyer | correct one figure: `{ "value": 1.5 }` |
| `POST /quotes/:id/confirm` | buyer | confirm a quote once every flagged figure is checked |
| `GET /files/:id` | any signed-in user | download an uploaded file; a supplier only its own |
| `POST /internal/extractions/:quoteId` | document service | deliver an extraction result (shared secret) |
| `GET /quotes/escalated` | buyer, manager | quotes whose review is overdue |
| `GET /parts` | any signed-in user | staff see the catalogue; a supplier sees only parts of RFQs sent to it |
| `GET /parts/:id/model` | any signed-in user | the part's 3D model, same rule (`?file=original` for the unoptimised file) |
| `GET /rfqs/:id/comments` | any signed-in user | pinned comments; a supplier only its own thread |
| `POST /rfqs/:id/comments` | buyer, supplier | pin a new comment on the model |
| `POST /comments/:id/replies` | buyer, supplier | answer in a thread |
| `WS /live` | any signed-in user | change notices, see Live updates |
| `GET /audit` | manager | the audit log, newest first |
| `GET /audit/verify` | manager | check the audit log's hash chain |
| `GET /notifications` | supplier | the caller's own reminders |
| `GET /clock` | any signed-in user | the portal's current time |
| `POST /clock/advance`, `/clock/reset` | manager | move the simulated clock |

## What is not built

Three of the optional items are not in this build. They are covered in the design document.

- **Local AI extraction.** The document service reads workbooks with rules and fuzzy column matching, and gives every figure a confidence. No model is involved.
- **Award.** The flow ends at confirmed, comparable quotes. There is no award recommendation step.
- **Languages.** The interface is in English only.

Also left out on purpose: supplier self-registration (suppliers are seeded), email (reminders are in-portal notifications), and the PLM and ERP connections (parts and models are seeded).

## Plan versus build

The build follows the plan I sent for Part A: the same four containers, the same libraries, and the same order of steps, with the path from upload to buyer confirmation finished before most of the screens. What changed:

| Plan | Build |
|---|---|
| Plus items: escalation first, then model optimisation | Both are built, in that order. Live updates over WebSocket were added as a third, because the upload status and the comparison grid were already polling and a change stream made that simple to replace |
| One seeded part | Two. The second is the larger model used for the optimisation numbers |
| Supplier state changes in the UI were on the list of things to cut first | Not cut. The Suppliers page lets the manager move a supplier between states |
| Reminders shown in the UI, not emailed | As planned |
| AI tools: Claude Code, and sometimes ChatGPT for a second opinion | Claude Code only. I did not use ChatGPT |
| Nothing else was on the cut list | Nothing required was cut. Local AI extraction, award and languages were never in the plan and are not built |

## Changes after the plan review

The review of my plan came back with three comments. By then the build was past all three points, so this is what I had, and what I changed.

| Comment | What the build had | What I changed and why |
|---|---|---|
| Audit log: tamper evidence, for example a hash chain | An append-only log written in the same transaction as each change. The hash chain was only in the design document | Built it. Append-only protects against the application, not against someone editing the database directly, and the chain is what makes that visible. It cost one extra read and write per entry, and entries are now written one after another instead of side by side, which is fine at this volume. See [Audit log](#audit-log-and-its-hash-chain) |
| Upload retries: who retries, and what the supplier sees | The behaviour was built (the job worker retries for over an hour and the supplier sees a waiting status) but the README mentioned it in one table row | No code change. I wrote it out in full: [Who retries an upload](#who-retries-an-upload-and-what-the-supplier-sees) |
| End-to-end check: one script for upload, flag, correction and confirmation | The same flow was covered by API tests, but those run against an in-memory database, not the running project | Added `scripts/e2e.mjs` and a Compose service for it. See [End-to-end check](#end-to-end-check) |

The completion checks from the plan are listed in [Completion checks](#completion-checks).

## Assumptions

- A supplier becomes Active when it wins business. As there is no award step, the manager moves a supplier from Approved to Active directly.
- An RFQ is for one part.
- The brief asks for an escalation "when an approval is left untouched". The bid list approval already belongs to the manager, so the step I escalate is the buyer's confirmation of a quote: after 5 days it goes to the manager.
- Pinned comments stay open after an RFQ closes, so buyer and supplier can finish a discussion. Quotes do not: a late quote is always refused.
- An RFQ's "closed" time is when the close job ran. After a jump of the test clock it can be later than the deadline itself; the deadline is what decides whether a quote is late.
- Sign-ins are not written to the audit log. State changes, approvals, uploads, corrections, confirmations and comments are.
- The brief does not say how a Blocked supplier comes back. Here a manager can return it only to the state it was blocked from.
- The buyer allocation matrix is out of scope for the build: any buyer can work on any RFQ.
- Reminders are stored as notifications for the supplier to read in the portal. No email is sent.
- The reminder goes only to invited suppliers that have not quoted yet.
- A supplier sees the values and flags read from its own file, so it can upload a better version. It does not see the buyer's corrections.
- A workbook has one row per part. The API takes the row whose part number matches the RFQ's part.
- Correcting a flagged figure to the same value counts as accepting it.
- The document service reads `.xlsx` workbooks. Scanned PDFs are rejected with a clear message; reading them is described in the design document.
- A total is accepted if it is within 2 cents, or 0.1 percent, of the sum of its parts, to allow for rounding.
- A supplier sees an RFQ only after it is sent, and never sees the bid list, because the names of the other invited suppliers are also another supplier's data.

## AI tools used

- **Claude Code** for nearly all of the coding help. I decided the design first (the data model, where isolation is enforced, the job queue, how pins are anchored) and then gave it small, specific tasks: scaffolding, seed data, the sample workbooks, repetitive handlers, first drafts of tests and of the screens. I built one feature at a time, ran it, and checked it in the browser before moving on.
- **ChatGPT**: my plan said I might ask it for a second opinion on a design question. In the end I did not use it. Claude Code was the only AI tool.

Everything it wrote I read and ran. The tests are the check I rely on most: 112 for the API (isolation, state machine, deadlines, uploads, comments, live updates, the audit chain) and 56 for the document service.

## Credits

- "Toy Car" by Guido Odendahl, Khronos glTF Sample Assets, CC0 1.0.
- "Car Concept" by Eric Chadwick, © 2024 Darmstadt Graphics Group GmbH, Khronos glTF Sample Assets, CC BY 4.0. Simplified and compressed for this portal.
- IBM Plex Sans, SIL Open Font License 1.1.
