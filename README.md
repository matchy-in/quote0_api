# Quote0 API - Serverless Microservice

A serverless microservice that pushes upcoming events to a Quote/0 reminder device, with automatic bin collection schedule integration using AWS Lambda and DynamoDB.

<img src="https://img.shields.io/badge/AWS-Lambda-orange" alt="AWS Lambda"/>
<img src="https://img.shields.io/badge/Database-DynamoDB-blue" alt="DynamoDB"/>
<img src="https://img.shields.io/badge/Node.js-18+-green" alt="Node.js"/>
<img src="https://img.shields.io/badge/Serverless-Framework-red" alt="Serverless"/>

---

## Quick Start

```bash
# Install dependencies
npm install

# Deploy to AWS
npm run deploy

# View logs
npm run logs
```

**Ready in 10 minutes!** See [QUICKSTART.md](./QUICKSTART.md) for detailed setup.

---

## Features

- **Scheduled Updates** - Automatic bin sync and schedule screen push every hour, plus a dashboard refresh daily at 01:10 UTC
- **Bin Collection Integration** - Reading Council API with DynamoDB storage
- **Event Management** - Create single or batch events via POST endpoints
- **Quote/0 Display** - Push-only architecture via the Mindreset Canvas API
- **Weekly Schedule** - Save a Monday-Sunday schedule, read it back, and post a day's table to two Quote/0 devices via the Canvas API
- **API Authorization** - Bearer token authentication on all HTTP endpoints
- **Serverless** - AWS Lambda + DynamoDB (pay-per-use)
- **Auto-Scaling** - Handles traffic spikes automatically
- **Cost-Effective** - ~$1.18/month for typical usage

---

## Architecture

> **Push-only system**: Lambda functions actively push updates to Quote/0 via the Canvas API. The Quote/0 devices does NOT call this API.

```mermaid
---
config:
  layout: dagre
---
flowchart TB
 subgraph Clients["Clients"]
        phone["iPhone App / PC"]
        cron["EventBridge\nhourly + 01:10 UTC daily"]
  end
 subgraph Lambda["Lambda Functions"]
        create["POST /api/events(single event)"]
        batch["POST /api/events/batch(batch events)"]
        sched["scheduledUpdate(hourly cron)"]
  end
 subgraph DynamoDB["DynamoDB"]
        events[("events table")]
        bins[("bin_collection table")]
  end
 subgraph AWS["AWS Cloud"]
        gw["API Gateway HTTP API"]
        Lambda
        auth{{"Authorization Bearer Token"}}
        DynamoDB
  end
 subgraph External["External APIs - Quote/0"]
        quote0["Quote/0 Devices Canvas API"]
  end
 subgraph External2["External APIs - Reading Council"]
        n1["Reading Council Bin Collection API"]
  end
    phone -- POST + Auth header --> gw
    cron -- Trigger --> sched
    gw --> auth
    auth -- Valid token --> create & batch
    create -- Upsert event --> events
    batch -- Upsert events --> events
    sched -- Store bins --> bins
    create -- Query --> bins & events
    batch -- Query --> bins & events
    sched -- Query --> bins & events
    create -- Push display --> quote0
    batch -- Push display --> quote0
    sched -- Push display --> quote0
    sched -- Fetch bins --> n1

    n1@{ shape: rect}
    quote0@{ shape: rect}
```

---

## API Endpoints

All HTTP endpoints require an `Authorization: Bearer <API_AUTH_TOKEN>` header.

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/events` | List upcoming events (today to +90 days), sorted by date; `?from=&to=` for a range, `?all=true` for everything |
| POST | `/api/events` | Create single event and update Quote/0 |
| POST | `/api/events/batch` | Create multiple events (up to 100) and update Quote/0 |
| POST | `/api/events/publish` | Rebuild the dashboard (weather, next 3 events, bin) and push it to Quote/0, without creating an event |
| POST | `/api/schedule` | Save weekly schedule (`monday` to `sunday`) |
| GET | `/api/schedule` | Get weekly schedule (`?day=monday` for a single day) |
| POST | `/api/schedule/publish` | Post a day's schedule (date + 2-column table) to Quote/0 Canvas API |

**Note**: The GET endpoints are `/api/events` and `/api/schedule`.

### List Events

```bash
curl "https://<api-id>.execute-api.us-east-1.amazonaws.com/api/events?from=2026-12-01&to=2026-12-31" \
  -H "Authorization: Bearer <API_AUTH_TOKEN>"
```

Returns `{ "count": 2, "events": [{ "date": "2026-12-20", "id": "...", "event": "...", "created_at": "..." }] }`, sorted by date. `from` / `to` are optional and inclusive (`YYYY-MM-DD` or `YYYY/MM/DD`). With no parameters you get today to +90 days (a missing `to` defaults to `from` + 90 days, a missing `from` to today); these bounded lookups use cheap per-date queries. `?all=true` (or a range longer than 92 days) scans the whole table. The response also contains the `from` / `to` used (`null` for `all=true`).

### Publish the Dashboard

```bash
curl -X POST https://YOUR-API-URL/api/events/publish \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer YOUR_API_AUTH_TOKEN" \
  -d '{"devices":["48F6EE55503C"]}'
```

`devices` (device serial numbers) is required; a request without it returns `400`. It creates no event: it rebuilds the dashboard (weather, next 3 events, tomorrow's bin reminder) and pushes it. Returns `502` if a device fails. The response contains the `dashboard` data that was sent and per-device `results`.

### Weekly Schedule

Save (days omitted are left unchanged; send `[]` to clear a day; `time` must be `HHMM-HHMM`, max 20 items/day, task max 60 chars):

```bash
curl -X POST https://YOUR-API-URL/api/schedule \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer YOUR_API_AUTH_TOKEN" \
  -d '{
    "monday": [
      {"time": "1500-1530", "task": "tidy up lunch bag"},
      {"time": "1530-1600", "task": "TV + Snack"},
      {"time": "1600-1730", "task": "Playtime"},
      {"time": "1730-1800", "task": "Piano practice"}
    ],
    "tuesday": []
  }'
```

Read:

```bash
curl https://YOUR-API-URL/api/schedule?day=monday -H "Authorization: Bearer YOUR_API_AUTH_TOKEN"
```

Publish to the devices (`devices` is required and takes device serial numbers, otherwise `400`; `date` defaults to today in Europe/London):

```bash
curl -X POST https://YOUR-API-URL/api/schedule/publish \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer YOUR_API_AUTH_TOKEN" \
  -d '{"date":"2026-11-20","devices":["48F6EE55503C"]}'
```

The Canvas screen has 5 rows: a title row (date and time, with the full weekday name at the far right) and 4 time/task rows: the current item and the next three (optional `"time":"1530"` in the body overrides "now" for testing). Returns `502` if any device fails; per-device results are in the response. Posts go to the device's loop list with `refreshNow: true` ([Canvas API docs](https://dot.mindreset.tech/docs/service/open/canvas_api)).

### Create a Single Event

```bash
curl -X POST https://YOUR-API-URL/api/events \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer YOUR_API_AUTH_TOKEN" \
  -d '{"date":"2026/02/10","event":"Meeting at 10am"}'
```

### Create Events in Batch

```bash
curl -X POST https://YOUR-API-URL/api/events/batch \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer YOUR_API_AUTH_TOKEN" \
  -d '{
    "events": [
      {"date": "2026/02/10", "event": "Maths homework p.63"},
      {"date": "2026/02/11", "event": "Doctor 2pm"}
    ]
  }'
```

See [BATCH-EVENTS-GUIDE.md](./BATCH-EVENTS-GUIDE.md) for full batch documentation.

---

## Tech Stack

| Component | Technology | Why |
|-----------|-----------|-----|
| **Runtime** | AWS Lambda (Node.js 18) | Serverless, auto-scaling |
| **Database** | Amazon DynamoDB | No connection management, pay-per-request |
| **Scheduling** | AWS EventBridge | Native cron support, reliable |
| **API** | API Gateway HTTP API | Low latency, cost-effective |
| **External API** | Reading Council Bin API | Public bin collection data |

---

## Project Structure

```
quote0_api/
├── serverless.yml                # AWS infrastructure definition
├── package.json                  # Node.js dependencies
├── QUICKSTART.md                 # 10-minute setup guide
├── BATCH-EVENTS-GUIDE.md         # Batch endpoint documentation
├── src/
│   ├── lambda/
│   │   └── handlers.js           # Lambda function handlers (with auth)
│   └── services/
│       ├── dynamoDbService.js        # DynamoDB operations (events)
│       ├── binCollectionDbService.js  # DynamoDB operations (bin collections)
│       ├── binCollectionService.js    # Reading Council API integration
│       ├── dashboardService.js        # Dashboard screen (weather, events, bin)
│       ├── weatherService.js          # Open-Meteo weather
│       ├── quote0CanvasService.js     # Quote/0 Canvas API client
│       ├── scheduleDbService.js       # DynamoDB operations (weekly schedule)
│       ├── scheduledUpdateService.js  # Scheduled update orchestration
│       └── schedulePublishService.js  # Today's schedule screen (4 rows) -> Canvas API
└── docs/
    ├── README.md               # Documentation index
    ├── 01-architecture.md      # System architecture
    ├── 02-api-reference.md     # API documentation
    ├── 03-scheduled-service.md # Scheduling details
    ├── 04-implementation.md    # Implementation guide
    └── 05-deployment.md        # Deployment guide
```

---

## Documentation

- **[Quick Start Guide](./QUICKSTART.md)** - Get running in 10 minutes
- **[Batch Events Guide](./BATCH-EVENTS-GUIDE.md)** - Batch event creation
- **[Architecture](./docs/01-architecture.md)** - System design and components
- **[API Reference](./docs/02-api-reference.md)** - Complete API documentation
- **[Scheduled Service](./docs/03-scheduled-service.md)** - EventBridge configuration
- **[Implementation](./docs/04-implementation.md)** - Development guide
- **[Deployment](./docs/05-deployment.md)** - Production deployment

---

## Development

### Local Testing

```bash
# Install dependencies
npm install

# Run offline (requires serverless-offline)
npm start

# Test endpoints locally (include auth header if API_AUTH_TOKEN is set)
curl -X POST http://localhost:3000/api/events \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer YOUR_API_AUTH_TOKEN" \
  -d '{"date":"2026/02/10","event":"Test event"}'
```

### Deploy

```bash
# Deploy to development
npm run deploy

# Deploy to production
npm run deploy
```

### Monitoring

```bash
# View logs
npm run logs

# Invoke function manually
npm run invoke

# View DynamoDB data
aws dynamodb scan --table-name quote0-api-events
```

---

## Cost

**Typical monthly cost:**

| Service | Usage | Cost |
|---------|-------|------|
| Lambda | ~1,000 executions, 512MB | $0.37 |
| DynamoDB | ~1,050 requests, < 1GB storage | $0.30 |
| API Gateway | ~1,000 requests | $0.01 |
| CloudWatch | ~5GB logs | $0.50 |
| **Total** | | **~$1.18/month** |

AWS Free Tier covers most of this for the first 12 months.

---

## Scheduled Updates

The service automatically pushes updates to Quote/0 at:

| Time (UTC) | Purpose |
|------------|---------|
| Every hour (:00) | Bin collection sync (Reading API) and schedule screen update on `48F6EE55503C` (`scheduledUpdate`, rule `quote0-api-scheduled-update-hourly`) |
| 01:10 | Dashboard refresh only (weather, next 3 events, bin reminder); no Reading API call (`scheduledPublishEvents`, rule `quote0-api-publish-events-daily`) |

Additionally, creating events via `POST /api/events` or `POST /api/events/batch` triggers an immediate Quote/0 update.

The update pushes a **dashboard** to Quote/0 device `48F6EE543F1C` (`DASHBOARD_DEVICE`) through the Canvas API: a title row with the date and today's weather on the right (Sunny/Cloudy/Rainy/Windy/..., max/min temperature, from [Open-Meteo](https://open-meteo.com), Reading by default; override with `WEATHER_LAT` / `WEATHER_LON`), the next 3 upcoming events from today onwards (every event shows `dd/mm` + detail), and tomorrow's bin reminder. Device `48F6EE55503C` (`SCHEDULE_DEVICE`) is used for the weekly schedule (pass it in `devices` for `POST /api/schedule/publish`). The hourly EventBridge job (`scheduledUpdate`) pushes today's schedule (4 rows from the current London time) to `48F6EE55503C`, while the daily job (`scheduledPublishEvents`) and event creation refresh the dashboard on `48F6EE543F1C`. Add a Canvas API item to each device's loop list in the Dot. app.

**Note:** Time is in UTC. Adjust in `serverless.yml` for your timezone.

---

## Security

- IAM roles with minimal permissions
- DynamoDB encryption at rest
- API Gateway with HTTPS only
- **Bearer token authorization** on all HTTP endpoints (`API_AUTH_TOKEN`)
- Bearer token authentication for outbound Quote/0 API calls (`QUOTE0_AUTH_TOKEN`)
- Environment variables for secrets
- No hardcoded credentials
- CloudWatch logs for audit trail

---

## Environment Variables

| Variable | Description | Example |
|----------|-------------|---------|
| `UPRN` | Your property reference number | `310022781` |
| `QUOTE0_AUTH_TOKEN` | Bearer token for the Quote/0 Canvas API | `dot_app_...` |
| `QUOTE0_CANVAS_1_API` | Canvas API endpoint, device 1 (schedule) | `https://dot.mindreset.tech/api/authV2/open/device/48F6EE55503C/canvas` |
| `QUOTE0_CANVAS_2_API` | Canvas API endpoint, device 2 (dashboard) | `https://dot.mindreset.tech/api/authV2/open/device/48F6EE543F1C/canvas` |
| `API_AUTH_TOKEN` | Bearer token to protect your API endpoints (required; empty = all requests rejected) | `your-secret-key` |
| `ALERT_EMAIL` | Optional: email for CloudWatch alarm notifications on failed scheduled jobs | `you@example.com` |
| `READING_API_URL` | Reading Council API URL | `https://api.reading.gov.uk/api/collections` |
| `READING_API_TIMEOUT` | API timeout in ms | `5000` |
| `CACHE_TTL_HOURS` | Cache duration | `12` |

---

## DynamoDB Tables

| Table | Purpose | Primary Key |
|-------|---------|-------------|
| `events` | User-created events | `date` (HASH) + `id` (RANGE) |
| `bin_collection` | Bin collection schedules | `date` (HASH) + `service` (RANGE) |
| `schedule` | Weekly schedule, one item per weekday | `day` (HASH) |

`events` and `bin_collection` use TTL for auto-deletion after 90 days.

---

## Roadmap

- [x] Support multiple Quote/0 devices (Canvas API, 2 devices)
- [ ] Automatically publish the daily schedule on a timer
- [ ] Web dashboard for event management
- [ ] More external API integrations (weather, calendar)
- [ ] Email/SMS notifications

---

**Built for Quote/0 users**
