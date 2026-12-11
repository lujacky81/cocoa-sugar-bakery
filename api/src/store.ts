import { ConditionalCheckFailedException, DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { DynamoDBDocumentClient, GetCommand, PutCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb'
import type { BakeryEvent } from './events-types.ts'
import type { StoredSettings } from './settings-types.ts'

/** Everything the API keeps in its own database (DynamoDB). Tests use MemoryStore. */
export interface Store {
  getSettings(): Promise<StoredSettings | undefined>
  /** Save only if the stored version still equals expectedVersion (0 = nothing saved yet). Returns false on conflict. */
  putSettings(settings: StoredSettings, expectedVersion: number): Promise<boolean>
  /** Add 1 to a counter that disappears after ttlSeconds; returns the new value. */
  increment(key: string, ttlSeconds: number): Promise<number>
  getCount(key: string): Promise<number>
  /** Every saved event (one database item; a few hundred events fit easily). */
  getEvents(): Promise<BakeryEvent[]>
  putEvents(events: BakeryEvent[]): Promise<void>
}

export class DynamoStore implements Store {
  private db: DynamoDBDocumentClient
  constructor(private table: string) {
    this.db = DynamoDBDocumentClient.from(new DynamoDBClient({ region: process.env.AWS_REGION ?? 'us-east-1' }), {
      marshallOptions: { removeUndefinedValues: true },
    })
  }

  async getSettings() {
    const res = await this.db.send(new GetCommand({ TableName: this.table, Key: { pk: 'settings', sk: 'current' } }))
    if (!res.Item) return undefined
    const { pk: _pk, sk: _sk, ...settings } = res.Item
    return settings as StoredSettings
  }

  async putSettings(settings: StoredSettings, expectedVersion: number) {
    try {
      await this.db.send(
        new PutCommand({
          TableName: this.table,
          Item: { pk: 'settings', sk: 'current', ...settings },
          ConditionExpression: expectedVersion === 0 ? 'attribute_not_exists(pk)' : 'version = :v',
          ExpressionAttributeValues: expectedVersion === 0 ? undefined : { ':v': expectedVersion },
        }),
      )
      return true
    } catch (err) {
      if (err instanceof ConditionalCheckFailedException) return false
      throw err
    }
  }

  async increment(key: string, ttlSeconds: number) {
    const res = await this.db.send(
      new UpdateCommand({
        TableName: this.table,
        Key: { pk: 'counter', sk: key },
        UpdateExpression: 'ADD #c :one SET expiresAt = if_not_exists(expiresAt, :exp)',
        ExpressionAttributeNames: { '#c': 'count' },
        ExpressionAttributeValues: { ':one': 1, ':exp': Math.floor(Date.now() / 1000) + ttlSeconds },
        ReturnValues: 'UPDATED_NEW',
      }),
    )
    return Number(res.Attributes?.count ?? 1)
  }

  async getCount(key: string) {
    const res = await this.db.send(new GetCommand({ TableName: this.table, Key: { pk: 'counter', sk: key } }))
    // DynamoDB deletes expired items lazily, so check the expiry too.
    if (!res.Item || Number(res.Item.expiresAt) * 1000 < Date.now()) return 0
    return Number(res.Item.count ?? 0)
  }

  async getEvents() {
    const res = await this.db.send(new GetCommand({ TableName: this.table, Key: { pk: 'events', sk: 'current' } }))
    return (res.Item?.events as BakeryEvent[] | undefined) ?? []
  }

  async putEvents(events: BakeryEvent[]) {
    await this.db.send(new PutCommand({ TableName: this.table, Item: { pk: 'events', sk: 'current', events, updatedAt: new Date().toISOString() } }))
  }
}

export class MemoryStore implements Store {
  settings: StoredSettings | undefined
  counters = new Map<string, { count: number; expiresAt: number }>()

  async getSettings() {
    return this.settings && structuredClone(this.settings)
  }
  async putSettings(settings: StoredSettings, expectedVersion: number) {
    if ((this.settings?.version ?? 0) !== expectedVersion) return false
    this.settings = structuredClone(settings)
    return true
  }
  async increment(key: string, ttlSeconds: number) {
    const now = Date.now()
    const c = this.counters.get(key)
    const next = c && c.expiresAt > now ? { ...c, count: c.count + 1 } : { count: 1, expiresAt: now + ttlSeconds * 1000 }
    this.counters.set(key, next)
    return next.count
  }
  async getCount(key: string) {
    const c = this.counters.get(key)
    return c && c.expiresAt > Date.now() ? c.count : 0
  }
  events: BakeryEvent[] = []
  async getEvents() {
    return structuredClone(this.events)
  }
  async putEvents(events: BakeryEvent[]) {
    this.events = structuredClone(events)
  }
}

let defaultStore: Store | undefined
export function getStore(): Store {
  if (!defaultStore) {
    const table = process.env.TABLE_NAME
    if (!table) throw new Error('TABLE_NAME is not set')
    defaultStore = new DynamoStore(table)
  }
  return defaultStore
}
