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
