/**
 * Copy every item from one DynamoDB table to another (DynamoDB cannot rename a table).
 *
 * Usage:
 *   node scripts/copy-table.js <sourceTable> <destTable> [--dry-run]
 *
 * Example (PowerShell):
 *   $env:NODE_OPTIONS = "--use-system-ca"
 *   node scripts/copy-table.js quote0-api-dev-events quote0-api-events
 *
 * The source table is only read. Items that already exist in the destination (same key) are overwritten.
 */

const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
const { DynamoDBDocumentClient, ScanCommand, BatchWriteCommand } = require('@aws-sdk/lib-dynamodb');

const [source, dest, flag] = process.argv.slice(2);
const dryRun = flag === '--dry-run';

if (!source || !dest || source === dest) {
  console.error('Usage: node scripts/copy-table.js <sourceTable> <destTable> [--dry-run]');
  process.exit(1);
}

const doc = DynamoDBDocumentClient.from(new DynamoDBClient({ region: process.env.AWS_REGION || 'us-east-1' }));
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function writeBatch(items) {
  let request = { [dest]: items.map(Item => ({ PutRequest: { Item } })) };
  for (let attempt = 0; attempt < 8 && Object.keys(request).length; attempt++) {
    const res = await doc.send(new BatchWriteCommand({ RequestItems: request }));
    request = res.UnprocessedItems && Object.keys(res.UnprocessedItems).length ? res.UnprocessedItems : {};
    if (Object.keys(request).length) await sleep(200 * 2 ** attempt);
  }
  if (Object.keys(request).length) throw new Error('Some items were not written after retries');
}

(async () => {
  let scanned = 0;
  let written = 0;
  let startKey;
  do {
    const page = await doc.send(new ScanCommand({ TableName: source, ExclusiveStartKey: startKey }));
    const items = page.Items || [];
    scanned += items.length;
    for (let i = 0; i < items.length; i += 25) {
      const chunk = items.slice(i, i + 25);
      if (!dryRun) await writeBatch(chunk);
      written += chunk.length;
    }
    startKey = page.LastEvaluatedKey;
  } while (startKey);

  console.log(`${dryRun ? '[dry run] ' : ''}${source} -> ${dest}: scanned ${scanned}, ${dryRun ? 'would write' : 'wrote'} ${written}`);
})().catch(err => {
  console.error('Copy failed:', err.message);
  process.exit(1);
});
