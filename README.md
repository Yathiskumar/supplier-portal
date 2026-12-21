# Supplier Portal

A small supplier portal: an Express and MongoDB API, a Python document service, and a React front end with a 3D part viewer.

Work in progress. This README grows with each build step.

## Run

You need Docker with Docker Compose. Nothing else has to be installed.

```
docker compose up --build
```

The API is then at http://localhost:4000. The first start loads the seed data.

To start again from an empty database:

```
docker compose down -v
```

## Seeded users

All seeded users share one demo password: `portal-demo-1`.

| Email | Role | Supplier | Supplier state |
|---|---|---|---|
| buyer@portal.test | buyer | | |
| manager@portal.test | manager | | |
| aster@supplier.test | supplier | Aster Castings | candidate |
| borealis@supplier.test | supplier | Borealis Forge | approved |
| cobalt@supplier.test | supplier | Cobalt Precision | active |
| delta@supplier.test | supplier | Delta Stampings | blocked |

## Sign in

```
curl -X POST http://localhost:4000/auth/login \
  -H 'content-type: application/json' \
  -d '{"email":"buyer@portal.test","password":"portal-demo-1"}'
```

The response has a `token`. Send it on later requests as `Authorization: Bearer <token>`.

## Testing deadlines with the simulated clock

When an RFQ is sent, the API schedules two jobs: a reminder 24 hours before the deadline, and a close at the deadline. A worker loop checks for due jobs every 5 seconds.

To test this without waiting, a manager can move the portal's clock forward. Sign in as the manager, then:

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

## Tests

The API tests run against a throwaway in-memory MongoDB, so Docker does not have to be running. You need Node.js 22 or newer. The first run downloads a MongoDB binary.

```
cd api
npm install
npm test
```

They cover the supplier state machine, the bid list rule, the RFQ life cycle, the audit log, supplier isolation, and the deadline jobs with the simulated clock.

## API so far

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
| `GET /quotes/:id` | any signed-in user | one version, same rule |
| `GET /audit` | manager | the audit log, newest first |
| `GET /notifications` | supplier | the caller's own reminders |
| `GET /clock` | any signed-in user | the portal's current time |
| `POST /clock/advance`, `/clock/reset` | manager | move the simulated clock |

## Assumptions

- A supplier becomes Active when it wins business. Until the award step exists, the manager moves a supplier from Approved to Active directly.
- The brief does not say how a Blocked supplier comes back. Here a manager can return it only to the state it was blocked from.
- The buyer allocation matrix is out of scope for the build: any buyer can work on any RFQ.
- Reminders are stored as notifications for the supplier to read in the portal. No email is sent.
- The reminder goes only to invited suppliers that have not quoted yet.
- A supplier sees an RFQ only after it is sent, and never sees the bid list, because the names of the other invited suppliers are also another supplier's data.
