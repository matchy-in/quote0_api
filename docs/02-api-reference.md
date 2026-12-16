# API Reference

## Overview

Quote0 API provides **two endpoints** for creating events:
- `POST /api/events` - Create a single event and **immediately update Quote/0 device**
- `POST /api/events/batch` - Create multiple events at once and **immediately update Quote/0 device**

and **three endpoints** for the weekly schedule (see [Weekly Schedule](#weekly-schedule) below and [06-weekly-schedule.md](./06-weekly-schedule.md)):
- `POST /api/schedule` - Save the Monday-Sunday schedule
- `GET /api/schedule` - Get the schedule (`?day=monday` for one day)
- `POST /api/schedule/publish` - Post a day's schedule to the Quote/0 Canvas API (by device serial number)

> **Architecture Note**: This is a **push-only** system. The Lambda function actively pushes updates to the Quote/0 device via the Mindreset Canvas API. The Quote/0 device does NOT call this API.

---

## Authorization

All HTTP endpoints require a Bearer token in the `Authorization` header:

```
Authorization: Bearer YOUR_API_AUTH_TOKEN
```

| Response | Meaning |
|----------|---------|
| **401 Unauthorized** | Missing Authorization header |
| **403 Forbidden** | Invalid API token |

If `API_AUTH_TOKEN` is not set in the environment, authorization is skipped (useful for local development).

---

## Base URL

```
Development: http://localhost:3000/api
Production:  https://{your-api-gateway-domain}/api
```

---

## GET /api/events

Lists stored events, sorted by date. Requires `Authorization: Bearer <API_AUTH_TOKEN>`.

| Query parameter | Required | Description |
|-----------------|----------|-------------|
| `from` | No | Earliest date, inclusive (`YYYY-MM-DD` or `YYYY/MM/DD`) |
| `to` | No | Latest date, inclusive |
| `all` | No | `true` returns every stored event (full table scan) |

Without parameters the upcoming window is returned (today to +90 days, Europe/London). A missing `to` defaults to `from` + 90 days and a missing `from` to today. Ranges up to 92 days use cheap per-date queries. `all=true` (or a longer range) scans the whole table.

### Example

```bash
curl "https://<api-id>.execute-api.us-east-1.amazonaws.com/api/events?from=2026-12-01&to=2026-12-31" \
  -H "Authorization: Bearer <API_AUTH_TOKEN>"
```

### Response (200)

```json
{
  "count": 2,
  "events": [
    { "date": "2026-12-20", "id": "b1c2...", "event": "Teppanyaki@markis home", "created_at": "2026-12-01T10:00:00.000Z" },
    { "date": "2026-12-25", "id": "d4e5...", "event": "Hotpot@Marco home", "created_at": "2026-12-01T10:01:00.000Z" }
  ]
}
```

| Status | Meaning |
|--------|---------|
| 200 | Events returned (`count` may be 0) |
| 400 | Invalid `from` or `to` date |
| 401 / 403 | Missing / invalid token |

---
## POST /api/events

### Description
Creates a new event in DynamoDB (or updates an existing one for the same date) and **immediately triggers a Quote/0 display update**.

### Workflow
1. Authorize request (Bearer token)
2. Upsert event to DynamoDB `events` table
3. Query tomorrow's bin collections from DynamoDB `bin_collection` table
4. Query today's events from DynamoDB `events` table
5. Rebuild the dashboard (weather, next 3 events, bin reminder)
6. **Push to the dashboard device** (`48F6EE543F1C`) via the Canvas API

### Request

```http
POST /api/events HTTP/1.1
Host: your-api-gateway.amazonaws.com
Content-Type: application/json
Authorization: Bearer YOUR_API_AUTH_TOKEN

{
  "date": "2026/02/10",
  "event": "AE Maths 3 upto page 63\nclass book week 20\nAE VR 3 chapter letter codes"
}
```

### Request Body

| Field | Type | Required | Description | Constraints |
|-------|------|----------|-------------|-------------|
| `date` | string | Yes | Event date | Format: `YYYY/MM/DD` or `YYYY-MM-DD` |
| `event` | string | Yes | Event description | Max 4 characters (3×27 + 3 line breaks), supports `\n` for line breaks |

### Response

**Success (201 Created)**

```json
{
  "date": "2026-02-10",
  "id": "a3f8b2c1-5e4d-4a9b-8c6d-1234567890ab",
  "event": "AE Maths 3 upto page 63\nclass book week 20\nAE VR 3 chapter letter codes",
  "created_at": "2026-02-05T10:30:00.123Z",
  "ttl": 1746316800,
  "quote0_updated": true
}
```

**Response Fields**:

| Field | Type | Description |
|-------|------|-------------|
| `date` | string | Event date (ISO format: YYYY-MM-DD) |
| `id` | string | Unique event ID (UUID) |
| `event` | string | Event text as stored |
| `created_at` | string | Timestamp when event was created (ISO 8601) |
| `ttl` | number | Unix timestamp when event will be auto-deleted (90 days after event date) |
| `quote0_updated` | boolean | Whether Quote/0 device was successfully updated |

**Error Responses**:

**400 Bad Request** - Missing Required Fields:
```json
{
  "error": "Bad Request",
  "message": "Missing required field: date"
}
```

**400 Bad Request** - Invalid Date Format:
```json
{
  "error": "Bad Request",
  "message": "Invalid date format. Use YYYY/MM/DD or YYYY-MM-DD"
}
```

**422 Unprocessable Entity** - Event Text Too Long:
```json
{
  "error": "Unprocessable Entity",
  "message": "Event text exceeds maximum length of 84 characters"
}
```

**500 Internal Server Error** - Database or Quote/0 Error:
```json
{
  "error": "Internal server error",
  "message": "Error description"
}
```

### Example Usage

#### cURL

```bash
curl -X POST https://your-api.com/api/events \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer YOUR_API_AUTH_TOKEN" \
  -d '{
    "date": "2026/02/10",
    "event": "Dentist appointment 3pm"
  }'
```

#### JavaScript (Fetch API)

```javascript
const createEvent = async (date, event) => {
  const response = await fetch('https://your-api.com/api/events', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': 'Bearer YOUR_API_AUTH_TOKEN',
    },
    body: JSON.stringify({ date, event }),
  });

  if (response.ok) {
    const data = await response.json();
    console.log('Event created and Quote/0 updated:', data);
    return data;
  } else {
    const error = await response.json();
    throw new Error(error.message);
  }
};

// Usage
createEvent('2026/02/10', 'Dentist appointment 3pm\nBring insurance card')
  .then(data => console.log('Success:', data))
  .catch(error => console.error('Error:', error));
```

#### Swift (iOS)

```swift
import Foundation

struct EventRequest: Codable {
    let date: String
    let event: String
}

struct EventResponse: Codable {
    let date: String
    let id: String
    let event: String
    let created_at: String
    let ttl: Int
    let quote0_updated: Bool
}

func createEvent(date: String, event: String, completion: @escaping (Result<EventResponse, Error>) -> Void) {
    let url = URL(string: "https://your-api.com/api/events")!
    var request = URLRequest(url: url)
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue("Bearer YOUR_API_AUTH_TOKEN", forHTTPHeaderField: "Authorization")
    
    let eventRequest = EventRequest(date: date, event: event)
    
    do {
        request.httpBody = try JSONEncoder().encode(eventRequest)
        
        let task = URLSession.shared.dataTask(with: request) { data, response, error in
            if let error = error {
                completion(.failure(error))
                return
            }
            
            guard let data = data else {
                completion(.failure(NSError(domain: "No data", code: 0)))
                return
            }
            
            do {
                let eventResponse = try JSONDecoder().decode(EventResponse.self, from: data)
                completion(.success(eventResponse))
            } catch {
                completion(.failure(error))
            }
        }
        
        task.resume()
    } catch {
        completion(.failure(error))
    }
}

// Usage
createEvent(date: "2026/02/10", event: "Dentist appointment 3pm") { result in
    switch result {
    case .success(let response):
        print("✅ Event created: \(response.id)")
        print("📟 Quote/0 updated: \(response.quote0_updated)")
    case .failure(let error):
        print("❌ Error: \(error.localizedDescription)")
    }
}
```

---

## POST /api/events/batch

### Description
Creates multiple events in DynamoDB in a single request and **immediately triggers a Quote/0 display update**.

This endpoint is more efficient than calling `POST /api/events` multiple times when you need to create several events at once.

### Workflow
1. Authorize request (Bearer token)
2. Validate all events in the batch
3. Upsert all events to DynamoDB `events` table (sequentially to avoid throttling)
3. Query tomorrow's bin collections from DynamoDB `bin_collection` table
4. Query today's events from DynamoDB `events` table
5. Rebuild the dashboard (weather, next 3 events, bin reminder)
6. **Push to the dashboard device** (`48F6EE543F1C`) via the Canvas API

### Request

```http
POST /api/events/batch HTTP/1.1
Host: your-api-gateway.amazonaws.com
Content-Type: application/json
Authorization: Bearer YOUR_API_AUTH_TOKEN

{
  "events": [
    {
      "date": "2026/02/10",
      "event": "AE Maths 3 upto page 63"
    },
    {
      "date": "2026/02/11",
      "event": "Doctor appointment 2pm"
    },
    {
      "date": "2026/02/12",
      "event": "School project due"
    }
  ]
}
```

### Request Body

| Field | Type | Required | Description | Constraints |
|-------|------|----------|-------------|-------------|
| `events` | array | Yes | Array of events to create | Min 1, Max 100 events per request |
| `events[].date` | string | Yes | Event date | Format: `YYYY/MM/DD` or `YYYY-MM-DD` |
| `events[].event` | string | Yes | Event description | Max 84 characters (3×27 + 3 line breaks), supports `\n` for line breaks |

### Response

**Success (201 Created)** - All events created successfully:

```json
{
  "message": "Batch complete: 3/3 events created",
  "created": [
    {
      "date": "2026-02-10",
      "id": "a3f8b2c1-5e4d-4a9b-8c6d-1234567890ab",
      "event": "AE Maths 3 upto page 63",
      "created_at": "2026-02-05T10:30:00.123Z",
      "ttl": 1746316800
    },
    {
      "date": "2026-02-11",
      "id": "b4f9c3d2-6f5e-5b0c-9d7e-2345678901bc",
      "event": "Doctor appointment 2pm",
      "created_at": "2026-02-05T10:30:00.456Z",
      "ttl": 1746403200
    },
    {
      "date": "2026-02-12",
      "id": "c5g0d4e3-7g6f-6c1d-0e8f-3456789012cd",
      "event": "School project due",
      "created_at": "2026-02-05T10:30:00.789Z",
      "ttl": 1746489600
    }
  ],
  "errors": [],
  "succeeded": 3,
  "failed": 0,
  "total": 3,
  "quote0_updated": true
}
```

**Partial Success (207 Multi-Status)** - Some events failed:

```json
{
  "message": "Batch complete: 2/3 events created",
  "created": [
    {
      "date": "2026-02-10",
      "id": "a3f8b2c1-5e4d-4a9b-8c6d-1234567890ab",
      "event": "AE Maths 3 upto page 63",
      "created_at": "2026-02-05T10:30:00.123Z",
      "ttl": 1746316800
    },
    {
      "date": "2026-02-11",
      "id": "b4f9c3d2-6f5e-5b0c-9d7e-2345678901bc",
      "event": "Doctor appointment 2pm",
      "created_at": "2026-02-05T10:30:00.456Z",
      "ttl": 1746403200
    }
  ],
  "errors": [
    {
      "date": "2026-02-12",
      "event": "This is a very long event text that exceeds the maximum allowed length of 84 characters for the display",
      "error": "ValidationException: Event text exceeds maximum length"
    }
  ],
  "succeeded": 2,
  "failed": 1,
  "total": 3,
  "quote0_updated": true
}
```

**Response Fields**:

| Field | Type | Description |
|-------|------|-------------|
| `message` | string | Summary of batch operation |
| `created` | array | Array of successfully created events |
| `errors` | array | Array of events that failed with error messages |
| `succeeded` | number | Count of successfully created events |
| `failed` | number | Count of failed events |
| `total` | number | Total number of events in the batch |
| `quote0_updated` | boolean | Whether Quote/0 device was successfully updated |

**Error Responses**:

**400 Bad Request** - Invalid Events Array:
```json
{
  "error": "Bad Request",
  "message": "Missing required field: events (must be an array)"
}
```

**400 Bad Request** - Empty Array:
```json
{
  "error": "Bad Request",
  "message": "events array cannot be empty"
}
```

**400 Bad Request** - Batch Size Limit:
```json
{
  "error": "Bad Request",
  "message": "Maximum 100 events per batch request"
}
```

**422 Unprocessable Entity** - Validation Errors:
```json
{
  "error": "Unprocessable Entity",
  "message": "Validation errors in batch",
  "errors": [
    "Event 0: Missing required field 'date'",
    "Event 2: Invalid date format 'invalid-date'. Use YYYY/MM/DD or YYYY-MM-DD",
    "Event 3: Event text exceeds maximum length of 84 characters"
  ]
}
```

**500 Internal Server Error** - Database or Quote/0 Error:
```json
{
  "error": "Internal server error",
  "message": "Error description"
}
```

### Example Usage

#### cURL

```bash
curl -X POST https://your-api.com/api/events/batch \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer YOUR_API_AUTH_TOKEN" \
  -d '{
    "events": [
      {
        "date": "2026/02/10",
        "event": "Dentist appointment 3pm"
      },
      {
        "date": "2026/02/11",
        "event": "Team meeting 10am"
      },
      {
        "date": "2026/02/12",
        "event": "Pick up dry cleaning"
      }
    ]
  }'
```

#### JavaScript (Fetch API)

```javascript
const createEventsBatch = async (events) => {
  const response = await fetch('https://your-api.com/api/events/batch', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': 'Bearer YOUR_API_AUTH_TOKEN',
    },
    body: JSON.stringify({ events }),
  });

  if (response.ok || response.status === 207) {
    const data = await response.json();
    console.log(`✅ Batch complete: ${data.succeeded}/${data.total} events created`);
    
    if (data.failed > 0) {
      console.warn('⚠️ Some events failed:', data.errors);
    }
    
    return data;
  } else {
    const error = await response.json();
    throw new Error(error.message);
  }
};

// Usage - Create multiple events at once
const events = [
  { date: '2026/02/10', event: 'Dentist appointment 3pm' },
  { date: '2026/02/11', event: 'Team meeting 10am' },
  { date: '2026/02/12', event: 'Pick up dry cleaning' }
];

createEventsBatch(events)
  .then(data => {
    console.log('Batch result:', data);
    console.log('Quote/0 updated:', data.quote0_updated);
  })
  .catch(error => console.error('Error:', error));
```

#### Swift (iOS)

```swift
import Foundation

struct BatchEventRequest: Codable {
    let events: [EventItem]
}

struct EventItem: Codable {
    let date: String
    let event: String
}

struct BatchEventResponse: Codable {
    let message: String
    let created: [EventResponse]
    let errors: [EventError]
    let succeeded: Int
    let failed: Int
    let total: Int
    let quote0_updated: Bool
}

struct EventError: Codable {
    let date: String
    let event: String
    let error: String
}

func createEventsBatch(events: [EventItem], completion: @escaping (Result<BatchEventResponse, Error>) -> Void) {
    let url = URL(string: "https://your-api.com/api/events/batch")!
    var request = URLRequest(url: url)
    request.httpMethod = "POST"
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.setValue("Bearer YOUR_API_AUTH_TOKEN", forHTTPHeaderField: "Authorization")
    
    let batchRequest = BatchEventRequest(events: events)
    
    do {
        request.httpBody = try JSONEncoder().encode(batchRequest)
        
        let task = URLSession.shared.dataTask(with: request) { data, response, error in
            if let error = error {
                completion(.failure(error))
                return
            }
            
            guard let data = data else {
                completion(.failure(NSError(domain: "No data", code: 0)))
                return
            }
            
            do {
                let batchResponse = try JSONDecoder().decode(BatchEventResponse.self, from: data)
                completion(.success(batchResponse))
            } catch {
                completion(.failure(error))
            }
        }
        
        task.resume()
    } catch {
        completion(.failure(error))
    }
}

// Usage - Create multiple events
let events = [
    EventItem(date: "2026/02/10", event: "Dentist appointment 3pm"),
    EventItem(date: "2026/02/11", event: "Team meeting 10am"),
    EventItem(date: "2026/02/12", event: "Pick up dry cleaning")
]

createEventsBatch(events: events) { result in
    switch result {
    case .success(let response):
        print("✅ Batch complete: \(response.succeeded)/\(response.total) events created")
        print("📟 Quote/0 updated: \(response.quote0_updated)")
        
        if response.failed > 0 {
            print("⚠️ \(response.failed) events failed:")
            response.errors.forEach { error in
                print("  - \(error.date): \(error.error)")
            }
        }
        
    case .failure(let error):
        print("❌ Error: \(error.localizedDescription)")
    }
}
```

#### PowerShell

```powershell
# Create batch events
$events = @{
    events = @(
        @{
            date = "2026/02/10"
            event = "Dentist appointment 3pm"
        },
        @{
            date = "2026/02/11"
            event = "Team meeting 10am"
        },
        @{
            date = "2026/02/12"
            event = "Pick up dry cleaning"
        }
    )
}

$body = $events | ConvertTo-Json -Depth 3
$headers = @{
    "Authorization" = "Bearer YOUR_API_AUTH_TOKEN"
}

$response = Invoke-RestMethod -Uri "https://your-api.com/api/events/batch" `
    -Method POST `
    -ContentType "application/json" `
    -Headers $headers `
    -Body $body

Write-Host "✅ Batch complete: $($response.succeeded)/$($response.total) events created"
Write-Host "📟 Quote/0 updated: $($response.quote0_updated)"

if ($response.failed -gt 0) {
    Write-Host "⚠️ $($response.failed) events failed:"
    $response.errors | ForEach-Object {
        Write-Host "  - $($_.date): $($_.error)"
    }
}
```

---

## POST /api/events/publish

Rebuilds the dashboard (weather, next 3 events from today, tomorrow's bin reminder) and pushes it to Quote/0 through the Canvas API without creating an event. Requires `Authorization: Bearer <API_AUTH_TOKEN>`.

Body (required): `{"devices": ["48F6EE543F1C"]}` - device serial numbers. There is no default; a missing `devices` returns `400`.

| Status | Meaning |
|--------|---------|
| 200 | Dashboard sent (`dashboard` data and per-device `results`) |
| 502 | At least one device failed |
| 400 | Invalid JSON, missing `devices`, or unknown device serial |

---

## Weekly Schedule

All three endpoints require `Authorization: Bearer <API_AUTH_TOKEN>`.

### POST /api/schedule

Body: any of `monday` ... `sunday`, each a list of `{"time": "HHMM-HHMM", "task": "..."}` (max 20 items/day, task max 60 chars). Omitted days are unchanged; `[]` clears a day.

```bash
curl -X POST https://YOUR-API-URL/api/schedule \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer YOUR_API_AUTH_TOKEN" \
  -d '{"monday":[{"time":"1500-1530","task":"tidy up lunch bag"},{"time":"1530-1600","task":"TV + Snack"}]}'
```

| Status | Meaning |
|--------|---------|
| 201 | `{"message":"Schedule saved","days":["monday"]}` |
| 400 | Invalid JSON or no day provided |
| 422 | Validation errors (`errors` array) |

### GET /api/schedule

Returns `{"schedule": {"monday": [...], ...}}`, or `{"day": "monday", "items": [...]}` with `?day=monday` (`400` for an invalid day).

### POST /api/schedule/publish

Body: `{"devices": ["48F6EE55503C"], "date": "2026-11-20", "day": "friday"}`. `devices` is **required** (missing gives `400`); `date` and `day` are optional and default to today (Europe/London) and that date's weekday. `devices` takes device serial numbers (from `QUOTE0_CANVAS_1_API` / `QUOTE0_CANVAS_2_API`); results are keyed by serial.

| Status | Meaning |
|--------|---------|
| 200 | All devices updated |
| 502 | At least one device failed; see per-device `results` |
| 404 | No schedule saved for that day |
| 400 | Missing `devices`, or invalid `date`, `day` or `devices` |

---

## Quote/0 Display Format

Screens are sent to the devices through the Canvas API (`windowData` with table rows of literal text):

- **Dashboard** (`48F6EE543F1C`, after creating events, `POST /api/events/publish` and the daily job): title row `dd/mm Ddd` with weather and max/min temperature on the right; 3 rows of upcoming events from today (`dd/mm` + detail, including today's events); 1 row with tomorrow's bin reminder.
- **Schedule** (`48F6EE55503C`, `POST /api/schedule/publish` and the hourly job): title row with the date, time and full weekday on the far right; 4 rows `time | task` chosen from the current time.

The payload and the device response are logged to CloudWatch as `[Quote0Canvas] Payload:` / `Response:`. See [06-weekly-schedule.md](./06-weekly-schedule.md).

---
## External API Integration

### Reading Council Bin Collection API

The scheduled service internally calls this API to fetch bin collection schedules:

```http
GET https://api.reading.gov.uk/api/collections/310022781
```

**Response Example**:
```json
{
  "uprn": "310022781",
  "success": true,
  "collections": [
    {
      "service": "Domestic Waste Collection Service",
      "date": "03/02/2026 00:00:00",
      "day": "Tuesday"
    },
    {
      "service": "Recycling Collection Service",
      "date": "05/02/2026 00:00:00",
      "day": "Thursday"
    }
  ]
}
```

**Processing**:
1. Store all collections in DynamoDB `bin_collection` table
2. Query tomorrow's collections from database
3. Map service names:
   - `"Domestic Waste Collection Service"` → `"Grey bin"`
   - `"Recycling Collection Service"` → `"Red bin"`
   - `"Food Waste Collection Service"` → `"Food waste"`
4. Format as signature: `"collect Red bin, Food waste tmr"`

---

## Rate Limiting

**Current Implementation**: No rate limiting (single household use)

**Future Considerations** (if expanding to multiple users):
- POST /api/events: 60 requests/hour per IP

---

## Authentication

**Implementation**: Bearer token authorization on all HTTP endpoints.

All requests must include:
```
Authorization: Bearer YOUR_API_AUTH_TOKEN
```

Set the `API_AUTH_TOKEN` environment variable to your secret token. If not set, authorization is skipped (for local dev).

| Response | Meaning |
|----------|---------|
| **401 Unauthorized** | Missing Authorization header |
| **403 Forbidden** | Invalid API token |

---

## Testing

### Manual Testing

**Test POST endpoint**:
```bash
curl -X POST http://localhost:3000/api/events \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer YOUR_API_AUTH_TOKEN" \
  -d '{
    "date": "2026/02/10",
    "event": "Test event"
  }'
```

### Automated Testing

**Example Test (Jest/Node.js)**:

```javascript
const request = require('supertest');
const app = require('../src/app');

describe('POST /api/events', () => {
  it('should create a new event and update Quote/0', async () => {
    const event = {
      date: '2026/02/10',
      event: 'Test event',
    };

    const response = await request(app)
      .post('/api/events')
      .send(event)
      .expect(201)
      .expect('Content-Type', /json/);

    expect(response.body).toHaveProperty('id');
    expect(response.body).toHaveProperty('quote0_updated');
    expect(response.body.event).toBe('Test event');
    expect(response.body.quote0_updated).toBe(true);
  });

  it('should reject invalid date format', async () => {
    const event = {
      date: 'invalid-date',
      event: 'Test event',
    };

    await request(app)
      .post('/api/events')
      .send(event)
      .expect(400);
  });

  it('should reject event text exceeding 84 characters', async () => {
    const event = {
      date: '2026/02/10',
      event: 'A'.repeat(88), // 88 characters
    };

    await request(app)
      .post('/api/events')
      .send(event)
      .expect(422);
  });
});
```

---

For implementation details, see [04-implementation.md](./04-implementation.md).
