# Fieldstock

Responsive React asset dashboard with a Node.js/Express REST API and a relational SQLite database.

## Run locally

Open two terminals in the project folder:

```sh
npm install
npm run dev
```

In the second terminal:

```sh
npm run dev:api
```

- Frontend: `http://localhost:5173`
- Backend API index: `http://localhost:3001/api`
- Health check: `http://localhost:3001/api/health`

The Vite development server proxies `/api` requests to the backend.

## Demo API accounts

| Role | Username | Password |
| --- | --- | --- |
| Admin | `admin` | `admin123` |
| Base Commander (North Base) | `commander` | `commander123` |
| Logistics Officer | `logistics` | `logistics123` |

These are local demonstration credentials only. Do not deploy them to a public service.

## API

- `POST /api/login`, `GET /api/session`, `POST /api/logout`
- `GET /api/dashboard`, `GET /api/assets`
- `GET /api/activity?scope=purchases|transfers|assignments|expenditures`
- `GET /api/audit`
- `POST /api/transactions`

The frontend signs in through the API and uses its HTTP-only session cookie to load dashboard totals, inventory, activity, and audit events. New records are submitted to the API and the affected data is reloaded after a successful save. Sign out ends the server session.

The API uses SQLite persistence, role checks, base-scope checks for Base Commanders, transaction validation, and audit events. Logistics Officers can only access purchases and transfers. The credentials above are for local demonstration only; replace the seeded accounts before deploying.

## Role-based access

| Role | Access |
| --- | --- |
| Admin | All dashboard pages, records, and bases |
| Base Commander | Dashboard, inventory, activity, and audit log for the assigned base; can record operations only for that base |
| Logistics Officer | Purchases and transfers across bases; cannot access dashboard, inventory, assignments, expenditures, or audit log |

These restrictions are enforced by the API as well as the frontend. To try each role locally, sign out and use the corresponding demo account above.

## Checks

```sh
npm test
npm run lint
npm run build
```
