# System Architecture

## Overview

Quote0 API is a lightweight serverless microservice that drives two Quote/0 (Mindreset Dot) devices through the **Canvas API**:

- **Schedule device** `48F6EE55503C` (`SCHEDULE_DEVICE`): today's weekly-schedule rows (title row + 4 rows chosen from the current time).
- **Dashboard device** `48F6EE543F1C` (`DASHBOARD_DEVICE`): date + weather (max/min), the next 3 upcoming events and tomorrow's bin reminder.

It uses a **push-only** architecture: Lambda functions actively push to the devices; the devices never call this API. See [../flowchart.mmd](../flowchart.mmd) for the overall flow.

## Architecture Diagram

```
┌──────────────────────────────────────────────────────────────────────┐
│                      Quote0 Microservice (AWS)                        │
│                                                                      │
│  EventBridge (UTC)                                                   │
│  ┌────────────────────────────────────────────────────────────┐     │
│  │ quote0-api-scheduled-update-hourly   cron(0 * * * ? *)     │     │
│  │   scheduledUpdate                                          │     │
│  │   1. Fetch bin collections (Reading API)                   │     │
│  │   2. Store in bin-collection table                         │     │
│  │   3. Query tomorrow's bins                                 │     │
│  │   4. Read today's schedule, pick 4 rows from current time, │     │
│  │      push to SCHEDULE_DEVICE (48F6EE55503C)                │     │
│  ├────────────────────────────────────────────────────────────┤     │
│  │ quote0-api-publish-events-daily      cron(10 1 * * ? *)    │     │
│  │   scheduledPublishEvents                                   │     │
│  │   Rebuild dashboard (weather, next 3 events, bin reminder) │     │
│  │   and push to DASHBOARD_DEVICE (48F6EE543F1C)              │     │
│  └────────────────────────────────────────────────────────────┘     │
│                                                                      │
│  HTTP API (Authorization: Bearer <API_AUTH_TOKEN>)                   │
│  ┌────────────────────────────────────────────────────────────┐     │
│  │ POST /api/events            create/upsert one event        │     │
│  │ POST /api/events/batch      create up to 100 events        │     │
│  │      -> both refresh the dashboard device afterwards       │     │
│  │ POST /api/events/publish    rebuild dashboard, push to the │     │
│  │                             given devices (required)       │     │
│  │ POST /api/schedule          save Mon-Sun (max 20 items/day)│     │
│  │ GET  /api/schedule          read the schedule              │     │
│  │ POST /api/schedule/publish  push a day's 4 rows to Canvas  │     │
│  └────────────────────────────────────────────────────────────┘     │
│                                                                      │
│  Core services                                                       │
│  - binCollectionService / binCollectionDbService                     │
│  - dynamoDbService (events, getUpcomingEvents)                       │
│  - scheduleDbService (weekly schedule)                               │
│  - schedulePublishService (today's 4 rows -> schedule device)        │
│  - dashboardService + weatherService (dashboard -> dashboard device) │
│  - quote0CanvasService (Canvas payloads, retries, device serials)    │
│                                                                      │
│  DynamoDB tables                                                     │
│  - quote0-api-events           PK date, SK id (TTL 90 days)          │
│  - quote0-api-bin-collection   PK date, SK service (TTL)             │
│  - quote0-api-schedule         PK day (no TTL)                       │
└──────────────────────────────────────────────────────────────────────┘
          │ External APIs
          v
 Reading Council (bins)   Open-Meteo (weather)   Mindreset Canvas API (2 devices)
```

## Components

### 1. Hourly Scheduled Update (`scheduledUpdate`)

**Rule**: `quote0-api-scheduled-update-hourly`, `cron(0 * * * ? *)` (every hour, UTC).

```
1. Fetch bin collections from the Reading Council API
2. Store them in the bin-collection table
3. Query tomorrow's collections
4. Read today's schedule (Europe/London weekday), choose 4 rows from the current time
5. Push the schedule screen to SCHEDULE_DEVICE via the Canvas API
```

Success reflects the device push result. Implementation: `scheduledUpdateService` + `schedulePublishService`.

### 2. Daily Dashboard Refresh (`scheduledPublishEvents`)

**Rule**: `quote0-api-publish-events-daily`, `cron(10 1 * * ? *)` (01:10 UTC).

Rebuilds the dashboard from stored data (no Reading API call): title `dd/mm Ddd` with weather and max/min on the right, next 3 events from today (future events show `dd/mm` + detail), tomorrow's bin reminder. Pushes to `DASHBOARD_DEVICE`.

### 3. POST /api/events and POST /api/events/batch

Authorize, validate, upsert to DynamoDB, then call `dashboardService.refresh()` so the dashboard device updates immediately.

```
1. Validate Authorization header
2. Parse and validate request body
3. Upsert event(s) to DynamoDB
4. Rebuild dashboard and push to DASHBOARD_DEVICE
5. Return result with quote0_updated status
```

Responses: 201 (success), 207 (batch partial), 401/403 (auth), 400/422 (validation).

### 4. POST /api/events/publish

Rebuilds the dashboard and pushes it to the `devices` supplied in the body (serial numbers; `devices` is required, otherwise 400). Creates no event.

### 5. Weekly Schedule APIs

- `POST /api/schedule` / `GET /api/schedule`: save and read the Monday-Sunday schedule in the schedule table (`scheduleDbService`). Maximum 20 items per day; `time` is `HHMM-HHMM`; `task` up to 60 characters.
- `POST /api/schedule/publish`: optional `date`, `day`, `devices` (default `SCHEDULE_DEVICE`) and `time`; pushes the title row (date, time, full weekday) plus 4 rows chosen by `selectRows`.
- Details: [06-weekly-schedule.md](./06-weekly-schedule.md)

### 6. Bin Collection Services

`binCollectionService` fetches from the Reading Council API; `binCollectionDbService` stores and queries collections and maps service names:

```javascript
{
  'Domestic Waste Collection Service': 'Grey bin',
  'Recycling Collection Service': 'Red bin',
  'Food Waste Collection Service': 'Food waste'
}
```

### 7. Events Service (`dynamoDbService`)

Create/update/upsert/batch events, query a date, and `getUpcomingEvents(fromDate, limit = 3, days = 30)` for the dashboard.

```
Table Name: quote0-api-events
Partition Key: date (String, YYYY-MM-DD)
Sort Key: id (String, UUID)
Attributes: event, created_at, updated_at, ttl (90 days)
Billing Mode: PAY_PER_REQUEST
```

### 8. Canvas Service (`quote0CanvasService`)

- Builds the Canvas `windowData` payloads (schedule and dashboard) with literal text rows (the Canvas API rejects `$for`/`get` helpers in row cells).
- Resolves devices by serial number (`1`/`2` still work as shortcuts) and sends `Authorization: Bearer <QUOTE0_AUTH_TOKEN>`.
- Retries up to 3 times on network errors, 5xx and 429.
- Logs `[Quote0Canvas] POST <url>`, `Payload:` and `Response:` to CloudWatch.

## Data Flow

### Hourly schedule update

```
EventBridge (every hour)
    |
scheduledUpdate -> Reading API -> bin-collection table
    |
schedulePublishService
    |  read today's items from schedule table
    |  selectRows(items, now, 4)
    v
quote0CanvasService.postSchedule -> Canvas API -> 48F6EE55503C
```

### Dashboard refresh (daily, event creation, /api/events/publish)

```
trigger
    |
dashboardService.refresh()
    |  weatherService (Open-Meteo)
    |  dynamoDbService.getUpcomingEvents
    |  binCollectionDbService (tomorrow)
    v
quote0CanvasService.postDashboard -> Canvas API -> 48F6EE543F1C
```

### Event creation (POST /api/events)

```
iPhone App / PC -> API Gateway -> authorize -> validate -> upsert event
    -> dashboardService.refresh() -> 201 Created with quote0_updated
```

## Technology Stack

- **Runtime**: Node.js 18 on AWS Lambda, Serverless Framework v3 (`useDotenv: true`)
- **API**: API Gateway HTTP API, Bearer token on all HTTP endpoints
- **Database**: DynamoDB (pay-per-request): events, bin-collection, schedule tables
- **Scheduling**: EventBridge hourly and daily rules
- **External APIs**: Reading Council (no auth), Open-Meteo (no auth), Mindreset Canvas API (one endpoint per device)

## Deployment Architecture

```
EventBridge rules (hourly, 01:10 UTC daily)
        |
        v
Lambda: scheduledUpdate, scheduledPublishEvents,
        createEvent, createEventsBatch, publishEvents,
        saveSchedule, getSchedule, publishSchedule
        |
        +--> DynamoDB (events, bin-collection, schedule)
        +--> Reading Council API, Open-Meteo
        +--> Mindreset Canvas API (48F6EE55503C, 48F6EE543F1C)
```

All resources use fixed names without a stage suffix (e.g. `quote0-api-createEvent`, table `quote0-api-events`).

## Scalability & Performance

- 1 household; about 24 hourly updates + 1 daily refresh + a few API calls per day.
- HTTP handlers time out at 28 s; `scheduledPublishEvents` at 60 s.

## Error Handling

- **Reading API failure**: the update fails and is retried at the next hourly run; stored bin data stays available.
- **Weather failure**: the weather text is left blank; the dashboard is still pushed.
- **Database failure**: error response and log; the device keeps its last screen.
- **Device unreachable**: 3 retries with backoff; a failed push gives `success: false` (scheduled jobs) or `502` (publish APIs).

## Security

- **Bearer token**: all HTTP endpoints require `Authorization: Bearer <API_AUTH_TOKEN>` (401 missing, 403 invalid). The API fails closed: with no `API_AUTH_TOKEN` configured every request is rejected (`500`); local development can opt out with `ALLOW_NO_AUTH=true`. The header must be `Bearer <token>` and is compared in constant time. No CORS headers are sent.
- **Scheduled triggers**: internal EventBridge, no auth.
- **Outbound**: Canvas API uses `Authorization: Bearer <QUOTE0_AUTH_TOKEN>`.
- **Infrastructure**: minimal IAM, DynamoDB encryption at rest, HTTPS only, secrets in environment variables.

---

For API details, see [02-api-reference.md](./02-api-reference.md).
For scheduled service implementation, see [03-scheduled-service.md](./03-scheduled-service.md).
