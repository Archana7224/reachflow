# ReachFlow — Email Campaign Scheduler

ReachFlow is a full-stack email campaign scheduling application that allows authenticated users to create email campaigns, schedule deliveries, manage sender limits, and monitor email activity.

## Features

- Google OAuth authentication and user sessions
- Email campaign creation and scheduling
- CSV-based recipient import
- Background email processing using BullMQ
- Persistent delayed jobs using Redis
- Configurable worker concurrency
- Sender-level hourly sending limits
- Minimum delay between consecutive email sends
- Automatic job rescheduling when rate limits are reached
- Slack notifications for sender hourly-limit events
- PostgreSQL database with Prisma ORM
- Elasticsearch-powered email indexing and search
- Bull Board queue monitoring dashboard
- Responsive React dashboard
- Light and dark theme support

## Technology Stack

### Frontend
- React
- TypeScript
- Vite
- Tailwind CSS
- Axios

### Backend
- Node.js
- Express.js
- TypeScript
- Prisma ORM
- Passport.js
- Google OAuth

### Infrastructure
- PostgreSQL
- Redis
- BullMQ
- Elasticsearch
- Docker Compose

### Integrations
- Nodemailer
- Ethereal Email SMTP
- Slack API
- Google OAuth

## Project Structure

```text
reachflow/
├── apps/
│   ├── backend/
│   │   ├── prisma/
│   │   └── src/
│   │       ├── config/
│   │       ├── middleware/
│   │       ├── routes/
│   │       ├── services/
│   │       └── workers/
│   └── frontend/
│       └── src/
├── docker-compose.yml
├── package.json
└── README.md
```

## Prerequisites

Install the following before running the application:

- Node.js 20 or newer
- npm
- Docker Desktop
- Google OAuth credentials

## Installation and Setup

### 1. Clone the repository

```bash
git clone <YOUR_REPOSITORY_URL>
cd reachflow
```

### 2. Install dependencies

```bash
npm install
```

### 3. Start infrastructure services

```bash
docker compose up -d
```

This starts PostgreSQL, Redis, and Elasticsearch.

### 4. Configure environment variables

Create a local environment file:

```bash
copy apps/backend/.env.example apps/backend/.env
```

Configure the required values in `apps/backend/.env`.

Important environment variables include:

| Variable | Purpose |
|---|---|
| DATABASE_URL | PostgreSQL connection |
| REDIS_HOST | Redis host |
| REDIS_PORT | Redis port |
| ELASTICSEARCH_URL | Elasticsearch endpoint |
| SESSION_SECRET | Session signing secret |
| TOKEN_ENCRYPTION_KEY | Encryption key |
| GOOGLE_CLIENT_ID | Google OAuth client ID |
| GOOGLE_CLIENT_SECRET | Google OAuth client secret |
| GOOGLE_CALLBACK_URL | Google OAuth callback |
| SLACK_CLIENT_ID | Slack OAuth client ID |
| SLACK_CLIENT_SECRET | Slack OAuth secret |
| WORKER_CONCURRENCY | Worker concurrency |
| MIN_SEND_INTERVAL_MS | Minimum sending interval |
| DEFAULT_HOURLY_LIMIT | Default hourly quota |
| SMTP_HOST | SMTP server |
| SMTP_PORT | SMTP port |
| SMTP_USER | SMTP username |
| SMTP_PASS | SMTP password |

Never commit `.env` files or expose OAuth credentials and secrets.

### 5. Apply database migrations

```bash
npx prisma migrate deploy --schema apps/backend/prisma/schema.prisma
```

### 6. Run the application

Open three separate terminal windows.

**Terminal 1 — Backend API**

```bash
npm run dev --workspace=backend
```

**Terminal 2 — Email Worker**

```bash
npm run dev:worker --workspace=backend
```

**Terminal 3 — Frontend**

```bash
npm run dev --workspace=frontend
```

Open the frontend:

http://localhost:5173

## Application Architecture

### Email Scheduling Workflow

1. The user signs in through Google OAuth.
2. The user creates an email campaign from the dashboard.
3. Recipient information is supplied through the compose interface or CSV upload.
4. The backend validates the request and stores campaign and email records in PostgreSQL.
5. BullMQ adds email jobs to Redis with the requested scheduling time.
6. The worker processes jobs when they become due.
7. Successful email deliveries are recorded in PostgreSQL.
8. Email information is indexed in Elasticsearch for searching.

### Persistent Scheduling

BullMQ uses Redis to manage waiting, active, completed, failed, and delayed jobs.

Redis append-only persistence is enabled, and Docker volumes preserve Redis and PostgreSQL data across container restarts.

The backend API and worker can be restarted without intentionally deleting scheduled jobs, provided the Redis and PostgreSQL data volumes are retained.

**Important:** Avoid `docker compose down -v` when you need to preserve application data.

### Rate Limiting

The application uses Redis-backed coordination for sender rate limits.

- Worker concurrency is configurable.
- Minimum time between individual sends is configurable.
- Sender hourly quotas are configurable.
- Jobs that reach their hourly quota are delayed for later processing rather than intentionally discarded.
- Shared Redis reservations coordinate sending across workers.

### Slack Notifications

Slack integration allows users to connect their workspace and receive notifications when a sender reaches its hourly sending limit.

### Email Search

Elasticsearch indexes email information and supports searching across indexed recipient, subject, and body fields.

## Monitoring

**Backend health endpoint**

http://localhost:4000/api/health

**Bull Board queue dashboard**

http://localhost:4000/admin/queues

These endpoints help monitor service health and background email processing.

## Production Builds

Build the backend:

```bash
npm run build --workspace=backend
```

Build the frontend:

```bash
npm run build --workspace=frontend
```

## Reliability and Design Considerations

- PostgreSQL is the primary persistent store for application data.
- Redis and BullMQ handle asynchronous email scheduling.
- Redis persistence helps retain delayed jobs across restarts.
- Worker concurrency and sending limits are configurable.
- Elasticsearch provides a searchable email index.
- Ethereal SMTP is intended for testing and demonstration, not production delivery.

SMTP delivery and database updates cannot be performed as one atomic transaction. If the SMTP server accepts an email and the worker crashes before recording success in PostgreSQL, a retry may result in duplicate delivery. Therefore, delivery should be considered at-least-once rather than guaranteed exactly-once.

## Security

- OAuth credentials and environment secrets must remain private.
- Local `.env` files must not be committed.
- Session cookies use HTTP-only settings.
- Production deployments should use HTTPS and secure cookie configuration.
- Token encryption keys should be strong and kept private.

## Future Improvements

- More detailed campaign analytics
- Enhanced activity and audit logs
- Advanced campaign management controls
- Production SMTP provider integration
- Automated integration and load testing

---

**ReachFlow — Email Campaign Scheduling Platform**