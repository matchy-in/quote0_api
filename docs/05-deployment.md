# Deployment Guide

## Overview

This guide covers deploying the Quote0 API to AWS using the Serverless Framework. The project uses a fully serverless architecture with Lambda, DynamoDB, API Gateway, and EventBridge.

---

## Prerequisites

- AWS account with CLI configured
- Node.js 18+ installed
- Serverless Framework installed (`npm install -g serverless`)
- Project dependencies installed (`npm install`)

---

## Step 1: Configure AWS Credentials

```bash
# Configure AWS CLI
aws configure

# Or set environment variables
export AWS_ACCESS_KEY_ID=your_key
export AWS_SECRET_ACCESS_KEY=your_secret
export AWS_DEFAULT_REGION=us-east-1
```

---

## Step 2: Configure Environment Variables

Create `.env` file with your configuration:

```bash
# Quote/0 Device
QUOTE0_AUTH_TOKEN=your_quote0_bearer_token
# Quote/0 Canvas API (weekly schedule, 2 devices; uses QUOTE0_AUTH_TOKEN)
QUOTE0_CANVAS_1_API=https://dot.mindreset.tech/api/authV2/open/device/48F6EE55503C/canvas
QUOTE0_CANVAS_2_API=https://dot.mindreset.tech/api/authV2/open/device/48F6EE543F1C/canvas

# API Authorization
API_AUTH_TOKEN=your-secret-api-key

# Reading Council
UPRN=310022781
READING_API_URL=https://api.reading.gov.uk/api/collections
READING_API_TIMEOUT=5000
CACHE_TTL_HOURS=12
```

---

## Step 3: Deploy

### Development Deployment

```bash
npm run deploy
```

### Production Deployment

```bash
npm run deploy
```

### Expected Output

```
Deploying quote0-api to stage prod (us-east-1)

Service deployed to stack quote0-api-prod

endpoints:
  POST - https://abc123xyz.execute-api.us-east-1.amazonaws.com/api/events
  POST - https://abc123xyz.execute-api.us-east-1.amazonaws.com/api/events/batch

functions:
  createEvent: quote0-api-createEvent (1.5 MB)
  createEventsBatch: quote0-api-createEventsBatch (1.5 MB)
  scheduledUpdate: quote0-api-scheduledUpdate (1.5 MB)
```

---

## Step 4: Verify Deployment

### Test API Endpoints

```bash
# Test POST /api/events
curl -X POST https://YOUR-API-URL/api/events \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer YOUR_API_AUTH_TOKEN" \
  -d '{"date":"2026/02/10","event":"Test from deployment"}'

# Test POST /api/events/batch
curl -X POST https://YOUR-API-URL/api/events/batch \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer YOUR_API_AUTH_TOKEN" \
  -d '{
    "events": [
      {"date":"2026/02/10","event":"Test 1"},
      {"date":"2026/02/11","event":"Test 2"}
    ]
  }'

# Test authorization (should return 401)
curl -X POST https://YOUR-API-URL/api/events \
  -H "Content-Type: application/json" \
  -d '{"date":"2026/02/10","event":"No auth header"}'
```

### Verify DynamoDB Tables

```bash
# Check events table
aws dynamodb scan --table-name quote0-api-events

# Check bin collection table
aws dynamodb scan --table-name quote0-api-bin-collection
```

### Verify EventBridge Schedule

```bash
# Check rule exists and is enabled
aws events list-rules --name-prefix quote0-api
```

---

## Step 5: View Logs

```bash
# Tail scheduled update logs
npm run logs

# Tail create event logs
npm run logs:create

# Tail batch event logs
npm run logs:batch

# Or use AWS CLI directly
aws logs tail /aws/lambda/quote0-api-scheduledUpdate --follow
aws logs tail /aws/lambda/quote0-api-createEvent --follow
aws logs tail /aws/lambda/quote0-api-createEventsBatch --follow
```

---

## AWS Resources Created

| Resource | Name | Purpose |
|----------|------|---------|
| **Lambda Functions** | | |
| - createEvent | `quote0-api-createEvent` | POST /api/events |
| - createEventsBatch | `quote0-api-createEventsBatch` | POST /api/events/batch |
| - scheduledUpdate | `quote0-api-scheduledUpdate` | Hourly cron job (schedule screen) |
| **DynamoDB Tables** | | |
| - Events | `quote0-api-events` | Event storage |
| - Bin Collection | `quote0-api-bin-collection` | Bin schedule storage |
| **EventBridge** | | |
| - Schedule | `quote0-api-scheduled-update-hourly` | Hourly (`cron(0 * * * ? *)`) |
| **API Gateway** | | |
| - HTTP API | Auto-generated | REST API endpoints |
| **IAM** | | |
| - Lambda role | Auto-generated | DynamoDB + CloudWatch permissions |

---

## Updating a Deployment

```bash
# Pull latest code
git pull

# Install any new dependencies
npm install

# Redeploy
npm run deploy
```

To update a single function without full redeploy:

```bash
serverless deploy function --function createEvent
```

---

## Environment Variable Updates

After changing `.env`:

```bash
# Redeploy to pick up new environment variables
npm run deploy
```

Or update a specific Lambda's environment directly:

```bash
aws lambda update-function-configuration \
  --function-name quote0-api-createEvent \
  --environment "Variables={API_AUTH_TOKEN=new-token,QUOTE0_AUTH_TOKEN=...}"
```

---

## Removing a Deployment

```bash
# Remove development
npm run remove

# Remove production
npm run remove
```

**This deletes:**
- All Lambda functions
- API Gateway endpoints
- EventBridge rules
- CloudWatch log groups, alarms and the SNS topic

**The DynamoDB tables are kept.** They have `DeletionPolicy: Retain`, so `npm run remove` leaves `quote0-api-events`, `quote0-api-bin-collection` and `quote0-api-schedule` (and their data) in place. Delete them manually if you really want them gone; a later deploy fails with "table already exists" until you do (or import them into the stack). Point-in-time recovery is enabled on all three tables.

---

## Monitoring

### CloudWatch Logs

```bash
# View recent logs
aws logs tail /aws/lambda/quote0-api-scheduledUpdate --since 1h

# Search for errors
aws logs filter-log-events \
  --log-group-name /aws/lambda/quote0-api-scheduledUpdate \
  --filter-pattern "ERROR"
```

### Lambda Metrics

```bash
# View function info
serverless info

# View invocation metrics
aws cloudwatch get-metric-statistics \
  --namespace AWS/Lambda \
  --metric-name Invocations \
  --dimensions Name=FunctionName,Value=quote0-api-scheduledUpdate \
  --start-time $(date -u -d '24 hours ago' +%Y-%m-%dT%H:%M:%S) \
  --end-time $(date -u +%Y-%m-%dT%H:%M:%S) \
  --period 3600 \
  --statistics Sum
```

---

## Troubleshooting

### Deployment Fails with "Access Denied"

```bash
# Verify AWS credentials
aws sts get-caller-identity

# Reconfigure if needed
aws configure
```

### EventBridge Not Triggering

```bash
# Check rule status
aws events describe-rule --name quote0-api-scheduled-update-hourly

# Enable if disabled
aws events enable-rule --name quote0-api-scheduled-update-hourly
```

### Lambda Timeout

If functions time out, increase timeout in `serverless.yml`:

```yaml
functions:
  createEvent:
    timeout: 60  # seconds
  createEventsBatch:
    timeout: 90
  scheduledUpdate:
    timeout: 60
```

### DynamoDB Errors

```bash
# Check table exists
aws dynamodb describe-table --table-name quote0-api-events
aws dynamodb describe-table --table-name quote0-api-bin-collection

# Check IAM permissions
aws iam get-role-policy --role-name quote0-api-prod-us-east-1-lambdaRole --policy-name quote0-api-prod-lambda
```

### 401/403 on API Calls

- **401**: Missing `Authorization` header. Add `Authorization: Bearer YOUR_TOKEN`.
- **403**: Wrong token. Verify `API_AUTH_TOKEN` in your `.env` matches the token in your request.
- After changing `.env`, redeploy: `npm run deploy`

---

## Security Checklist

- [ ] `API_AUTH_TOKEN` is set to a strong random secret
- [ ] `QUOTE0_AUTH_TOKEN` is set correctly
- [ ] `.env` file is not committed to git (check `.gitignore`)
- [ ] IAM roles have minimal required permissions
- [ ] API Gateway uses HTTPS only
- [ ] CloudWatch logs are being generated

---

## Cost Estimate

| Component | Monthly Cost |
|-----------|-------------|
| Lambda executions (~1,000/month) | ~$0.37 |
| DynamoDB (~1,050 requests) | ~$0.30 |
| API Gateway (~1,000 requests) | ~$0.01 |
| EventBridge (30 invocations) | Free |
| CloudWatch Logs | ~$0.50 |
| **Total** | **~$1.18/month** |

Most of this is covered by AWS Free Tier for the first 12 months.

---

## Production Checklist

Before deploying to production:

- [ ] Set strong `API_AUTH_TOKEN`
- [ ] Configure production `QUOTE0_CANVAS_1_API`, `QUOTE0_CANVAS_2_API` and `QUOTE0_AUTH_TOKEN`
- [ ] Test all endpoints with production credentials
- [ ] Verify EventBridge schedule is enabled
- [ ] Set up CloudWatch alarms for Lambda errors (optional)
- [ ] Configure API Gateway throttling (optional)

---

For implementation details, see [04-implementation.md](./04-implementation.md).
For API documentation, see [02-api-reference.md](./02-api-reference.md).

---

## Alerts

`serverless.yml` creates an SNS topic `quote0-api-alerts` and two CloudWatch alarms, `quote0-api-scheduledUpdate-errors` and `quote0-api-scheduledPublishEvents-errors`. The scheduled functions now **throw** when a run fails (bin sync error, or a device push that is not accepted), so the Lambda `Errors` metric rises and the alarm fires. Scheduled functions are not retried (`maximumRetryAttempts: 0`), which avoids duplicate pushes.

To get an email, add `ALERT_EMAIL=you@example.com` to `.env` before `npm run deploy`, then confirm the subscription email from AWS. Without `ALERT_EMAIL` the alarms still exist and show in the CloudWatch console.

## API security

- `API_AUTH_TOKEN` and `QUOTE0_AUTH_TOKEN` have no defaults in `serverless.yml`; set them in `.env` (gitignored).
- The API fails closed: if `API_AUTH_TOKEN` is empty every request gets `500`. For local development only you can set `ALLOW_NO_AUTH=true` to skip auth.
- The `Authorization` header must be `Bearer <token>`; the token is compared in constant time.
- No CORS headers are sent, and there is no HTTP test route for the scheduled job. Trigger it with `aws lambda invoke --function-name quote0-api-scheduledUpdate ...`.

## Environment variables at deploy time

`serverless.yml` sets `useDotenv: true`, so `npm run deploy` reads values from `.env` (e.g. `QUOTE0_AUTH_TOKEN`, `API_AUTH_TOKEN`). Each deploy replaces the Lambda environment with the resolved values, so a variable missing from `.env` (and from the shell) becomes empty. Check with `npx serverless print`.


---

## Single environment and naming

There is one deployment (stage `prod`, the default), so there are no `dev`/`prod` script variants. Use `npm run deploy` and `npm run remove`.

Lambda functions and EventBridge rules have fixed names without a stage: `quote0-api-createEvent`, `quote0-api-createEventsBatch`, `quote0-api-publishEvents`, `quote0-api-saveSchedule`, `quote0-api-getSchedule`, `quote0-api-publishSchedule`, `quote0-api-scheduledUpdate`, `quote0-api-scheduledPublishEvents`; rules `quote0-api-scheduled-update-hourly` and `quote0-api-publish-events-daily`. CloudWatch log groups are `/aws/lambda/<function name>`.

The CloudFormation stack and DynamoDB tables keep the `prod` stage in their names (`quote0-api-prod`, `quote0-api-events`, `quote0-api-bin-collection`, `quote0-api-schedule`). Renaming a table makes CloudFormation create a new empty table and delete the old one, so the data would have to be migrated first.

---

## Migrating from the stage-named tables

Tables are now named `quote0-api-events`, `quote0-api-bin-collection` and `quote0-api-schedule` (no stage). DynamoDB cannot rename a table, so move to the new names like this (PowerShell, with `NODE_OPTIONS=--use-system-ca` / `AWS_CA_BUNDLE` set if your network re-signs HTTPS):

```powershell
# 1. Deploy: creates the new tables and deletes the old quote0-api-prod-* tables (their data is lost)
npm run deploy

# 2. Copy the data you want to keep from the old dev tables into the new ones
node scripts/copy-table.js quote0-api-dev-events quote0-api-events
node scripts/copy-table.js quote0-api-dev-bin-collection quote0-api-bin-collection
node scripts/copy-table.js quote0-api-dev-schedule quote0-api-schedule

# 3. After checking the new tables, remove the old dev stack (deletes quote0-api-dev-* tables)
npx serverless remove --stage dev
```

Use `--dry-run` as a third argument to `copy-table.js` to count items without writing.
