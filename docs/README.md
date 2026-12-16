# Quote0 API - Microservice Documentation

## Overview

A **serverless** microservice that **pushes** screens to two Quote/0 (Mindreset Dot) devices through the **Canvas API**, using **AWS Lambda**, **DynamoDB**, and **EventBridge**:

- **Schedule device** `48F6EE55503C`: today's weekly-schedule rows (title row + 4 rows chosen from the current time), refreshed hourly.
- **Dashboard device** `48F6EE543F1C`: date + weather, next 3 upcoming events, tomorrow's bin reminder.

> **Architecture**: This is a **push-only** system. Lambda functions actively push updates to Quote/0 via the Canvas API. The Quote/0 devices do NOT call this API.

## Key Features

- **Hourly Schedule Update**: Every hour, syncs bin collections and pushes today's schedule (4 rows from the current time) to `48F6EE55503C`
- **Daily Dashboard Refresh**: At 01:10 UTC, rebuilds the dashboard (weather, next 3 events, bin reminder) and pushes it to `48F6EE543F1C`
- **Bin Collection Storage**: Stores Reading Council bin data in DynamoDB
- **Event Management**: Create events (single or batch); the dashboard device updates immediately. `POST /api/events/publish` rebuilds the dashboard without creating an event
- **Weekly Schedule**: Save a Monday-Sunday schedule (max 20 items/day), read it back, and publish a day to a device
- **API Authorization**: Bearer token authentication on all HTTP endpoints
- **Fully Serverless**: AWS Lambda + DynamoDB + EventBridge (no servers to manage)

## Architecture

```
┌───────────────────────────────────────────────────────────┐
│  Hourly rule: quote0-api-scheduled-update-hourly          │
│  (scheduledUpdate, cron(0 * * * ? *))                     │
│                                                           │
│  1. Fetch bin collections from Reading API                │
│  2. Store in DynamoDB bin-collection table                │
│  3. Query tomorrow's bins from DB                         │
│  4. Read today's schedule, pick 4 rows from current time  │
│  5. Push to schedule device 48F6EE55503C (Canvas API)     │
└───────────────────────────────────────────────────────────┘

┌───────────────────────────────────────────────────────────┐
│  Daily rule: quote0-api-publish-events-daily              │
│  (scheduledPublishEvents, cron(10 1 * * ? *))             │
│                                                           │
│  1. Weather (Open-Meteo), next 3 events, tomorrow's bin   │
│  2. Push dashboard to 48F6EE543F1C (Canvas API)           │
└───────────────────────────────────────────────────────────┘

┌───────────────────────────────────────────────────────────┐
│  POST /api/events, /api/events/batch                      │
│  Authorization: Bearer <API_AUTH_TOKEN>                    │
│                                                           │
│  1. Authorize and validate                                │
│  2. Upsert event(s) to DynamoDB events table              │
│  3. Rebuild dashboard and push to 48F6EE543F1C            │
└───────────────────────────────────────────────────────────┘

┌───────────────────────────────────────────────────────────┐
│  POST /api/schedule, GET /api/schedule,                   │
│  POST /api/schedule/publish, POST /api/events/publish     │
│                                                           │
│  Save/read the weekly schedule; publish a day's 4 rows or │
│  the dashboard to the devices you specify                 │
└───────────────────────────────────────────────────────────┘
```

## Table of Contents

1. [System Architecture](./01-architecture.md) - Serverless design and components
2. [API Reference](./02-api-reference.md) - Endpoint documentation
3. [Scheduled Service](./03-scheduled-service.md) - Scheduled jobs implementation
4. [Implementation Guide](./04-implementation.md) - Step-by-step setup instructions
5. [Deployment Guide](./05-deployment.md) - AWS Lambda deployment
6. [Weekly Schedule & Canvas API](./06-weekly-schedule.md) - Monday-Sunday schedule and posting to the Quote/0 devices

## Quick Start

### Prerequisites
- Node.js 18+
- AWS account with CLI configured
- Serverless Framework installed
- Quote/0 devices with Canvas API endpoints (Dot. app)

### Installation

```bash
# Clone repository
git clone <repository-url>
cd quote0_api

# Install dependencies
npm install

# Configure environment variables
# Create .env file with:
# UPRN=310022781
# QUOTE0_AUTH_TOKEN=your-quote0-bearer-token
# QUOTE0_CANVAS_1_API=https://dot.mindreset.tech/api/authV2/open/device/48F6EE55503C/canvas
# QUOTE0_CANVAS_2_API=https://dot.mindreset.tech/api/authV2/open/device/48F6EE543F1C/canvas
# API_AUTH_TOKEN=your-secret-api-key

# Deploy to AWS
npm run deploy

# View logs
npm run logs
```

**See [QUICKSTART.md](../QUICKSTART.md) for complete 10-minute setup guide!**

### API Endpoints

All HTTP endpoints require `Authorization: Bearer <API_AUTH_TOKEN>` header.

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/api/events` | List all events, sorted by date (`?from=`, `?to=` optional) |
| POST | `/api/events` | Create single event and refresh the dashboard |
| POST | `/api/events/batch` | Create multiple events and refresh the dashboard |
| POST | `/api/events/publish` | Rebuild the dashboard and push it to the given `devices` (required) |
| POST | `/api/schedule` | Save weekly schedule (monday-sunday, max 20 items/day) |
| GET | `/api/schedule` | Get weekly schedule (`?day=monday` for one day) |
| POST | `/api/schedule/publish` | Push a day's 4 schedule rows to Quote/0 (`devices` serial numbers required) |
| POST | `/test/scheduled-update` | Manually trigger the hourly scheduled update (test only) |

See [06-weekly-schedule.md](./06-weekly-schedule.md) for the schedule APIs.

### Display Format

Both screens are sent as Canvas `windowData` (table rows of literal text):

- **Schedule screen**: title row (`dd/mm HH:MM`, full weekday on the far right) + 4 rows `time | task`.
- **Dashboard screen**: title row (`dd/mm Ddd`, weather + max/min on the right), 3 event rows (`dd/mm | detail`, including today's events), 1 row for tomorrow's bin reminder.

## Scheduled Service

| Rule | Schedule (UTC) | Function | Action |
|------|----------------|----------|--------|
| `quote0-api-scheduled-update-hourly` | `cron(0 * * * ? *)` | `scheduledUpdate` | Bin sync + push today's schedule to `48F6EE55503C` |
| `quote0-api-publish-events-daily` | `cron(10 1 * * ? *)` | `scheduledPublishEvents` | Rebuild + push dashboard to `48F6EE543F1C` |

Creating events via the API also refreshes the dashboard immediately.

## DynamoDB Tables

### 1. quote0-api-events
- **Primary Key**: `date` (YYYY-MM-DD) + `id` (UUID)
- **Purpose**: Store user-created events
- **TTL**: Auto-delete 90 days after event date

### 2. quote0-api-bin-collection
- **Primary Key**: `date` (YYYY-MM-DD) + `service` (service name)
- **Purpose**: Store bin collection schedules from Reading API
- **TTL**: Auto-delete 90 days after collection date

### 3. quote0-api-schedule
- **Primary Key**: `day` (`monday` ... `sunday`)
- **Purpose**: Store the weekly schedule (`items`: list of `time` + `task`)
- **TTL**: None

## Service Mapping

Bin collection services are mapped to friendly names:

| API Service | Display Name |
|-------------|--------------|
| Domestic Waste Collection Service | Grey bin |
| Recycling Collection Service | Red bin |
| Food Waste Collection Service | Food waste |

## Security

### API Authorization
- All HTTP endpoints require `Authorization: Bearer <API_AUTH_TOKEN>`
- Missing header: 401 Unauthorized
- Invalid token: 403 Forbidden
- Scheduled EventBridge triggers: No auth needed (internal)

### Outbound Authentication
- Canvas API: `Authorization: Bearer <QUOTE0_AUTH_TOKEN>`

## External Dependencies

- **Reading Council API**: `https://api.reading.gov.uk/api/collections/310022781`
- **Open-Meteo**: weather forecast (Reading by default)
- **Mindreset Canvas API**: one endpoint per device

## Project Status

- **Version**: 2.0.0
- **Status**: Active Development
- **Architecture**: Push-only (Serverless) with Bearer token auth

---

For detailed documentation, see the individual guide files in this directory.
