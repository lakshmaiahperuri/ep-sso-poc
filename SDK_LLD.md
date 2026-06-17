# SDK Low-Level Design

## 1. Goal

Build a publisher-side SDK with three major use cases:

1. `EventEmitter`
   - Accept domain events from publisher services.
   - Perform dedup validation.
   - Persist events into an `outbox` table.

2. `Message Relay Worker`
   - Poll unpublished rows from the `outbox` table.
   - Process and deliver messages/events.
   - Support multiple worker methods inside the SDK.

3. `Subscription API`
   - Exposed by publisher services through the SDK.
   - Called by consumer services through API Gateway.
   - Registers/updates/removes subscriptions in publisher services.

Only publisher services install this SDK.

---

## 2. High-Level Scope

### In Scope

- Publisher-side event emission
- Publisher-side outbox persistence
- Publisher-side relay worker execution
- Publisher-side subscription management API
- Consumer-to-publisher subscription registration path through API Gateway
- Retry, dedup, locking, and delivery status management

### Out of Scope

- API Gateway implementation
- Consumer-side SDK
- Actual broker-specific infrastructure provisioning
- Global cross-service schema registry

---

## 3. Architecture Overview

```text
Consumer Service
    |
    v
API Gateway
    |
    v
Publisher Service + SDK
    |
    +--> Subscription API Module
    |       |
    |       +--> subscriptions table
    |
    +--> EventEmitter Module
    |       |
    |       +--> dedup store / dedup query
    |       +--> outbox table
    |
    +--> Message Relay Worker Module
            |
            +--> outbox polling
            +--> payload builder
            +--> subscription resolver
            +--> dispatcher
            +--> retry / status updater
```

---

## 4. Main Design Principles

- Use the transactional outbox pattern for reliable event publication.
- Keep event write path separate from event delivery path.
- Make event emission idempotent.
- Make subscription operations explicit and auditable.
- Support multiple relay strategies behind a common worker interface.
- Keep broker transport pluggable.

---

## 5. SDK Package Structure

Suggested package layout:

```text
src/sdk
  /common
    constants/
    enums/
    errors/
    interfaces/
    utils/
  /config
    sdk-config.ts
    sdk-config.schema.ts
  /event-emitter
    event-emitter.module.ts
    event-emitter.service.ts
    event-dedup.service.ts
    event-validator.service.ts
    dto/
    interfaces/
  /outbox
    outbox.entity.ts
    outbox.repository.ts
    outbox-status.enum.ts
  /relay-worker
    relay-worker.module.ts
    relay-worker.service.ts
    relay-poller.service.ts
    relay-lock.service.ts
    relay-processor.service.ts
    retry-policy.service.ts
    dispatchers/
      broker.dispatcher.ts
      webhook.dispatcher.ts
      internal-http.dispatcher.ts
    strategies/
      sequential.strategy.ts
      batch.strategy.ts
      partitioned.strategy.ts
  /subscription-api
    subscription-api.module.ts
    subscription.controller.ts
    subscription.service.ts
    subscription-validator.service.ts
    dto/
    interfaces/
  /subscriptions
    subscription.entity.ts
    subscription.repository.ts
    subscription-status.enum.ts
  /delivery
    delivery-log.entity.ts
    delivery-log.repository.ts
  /transport
    transport.interface.ts
    kafka.transport.ts
    sns.transport.ts
    sqs.transport.ts
    http.transport.ts
```

---

## 6. Core Data Model

### 6.1 Outbox Table

Table: `outbox_events`

| Column | Type | Notes |
|---|---|---|
| `id` | UUID | Primary key |
| `event_id` | UUID | Public event identifier |
| `event_name` | varchar | Domain event name |
| `aggregate_type` | varchar | Example: `Order` |
| `aggregate_id` | varchar | Example: `ORD-123` |
| `event_version` | int | Payload schema version |
| `dedup_key` | varchar | Unique idempotency key |
| `payload` | json/jsonb | Event body |
| `headers` | json/jsonb | Correlation metadata |
| `status` | varchar | `PENDING`, `PROCESSING`, `PUBLISHED`, `FAILED`, `DEAD_LETTER` |
| `available_at` | timestamp | Retry scheduling support |
| `attempt_count` | int | Delivery attempts |
| `last_error` | text | Latest failure reason |
| `locked_by` | varchar | Worker instance id |
| `locked_at` | timestamp | Lock timestamp |
| `published_at` | timestamp | Success timestamp |
| `created_at` | timestamp | Insert timestamp |
| `updated_at` | timestamp | Update timestamp |

Indexes:

- Unique index on `dedup_key`
- Index on `(status, available_at, created_at)`
- Index on `(aggregate_type, aggregate_id)`
- Index on `event_name`

### 6.2 Subscription Table

Table: `event_subscriptions`

| Column | Type | Notes |
|---|---|---|
| `id` | UUID | Primary key |
| `subscriber_service` | varchar | Consumer service name |
| `publisher_service` | varchar | Owning publisher service |
| `event_name` | varchar | Event subscribed to |
| `target_type` | varchar | `QUEUE`, `TOPIC`, `WEBHOOK`, `INTERNAL_ENDPOINT` |
| `target_config` | json/jsonb | Broker topic, webhook URL, queue ARN, etc. |
| `filter_criteria` | json/jsonb | Optional filters |
| `status` | varchar | `ACTIVE`, `PAUSED`, `DELETED` |
| `version` | int | For optimistic locking |
| `created_by` | varchar | Caller identity |
| `created_at` | timestamp | Created time |
| `updated_at` | timestamp | Updated time |

Indexes:

- Unique index on `(subscriber_service, publisher_service, event_name, target_type)`
- Index on `(publisher_service, event_name, status)`

### 6.3 Delivery Log Table

Table: `event_delivery_logs`

Used for audit/debugging when a single outbox event fans out to multiple subscribers.

| Column | Type | Notes |
|---|---|---|
| `id` | UUID | Primary key |
| `outbox_id` | UUID | FK to outbox row |
| `subscription_id` | UUID | FK to subscription |
| `status` | varchar | `SUCCESS`, `FAILED`, `RETRYING`, `SKIPPED` |
| `attempt_count` | int | Per-subscription attempts |
| `last_error` | text | Last error |
| `delivered_at` | timestamp | Success time |
| `created_at` | timestamp | Created time |
| `updated_at` | timestamp | Updated time |

---

## 7. Module-Level LLD

## 7.1 EventEmitter Module

### Responsibility

- Accept event publication requests from publisher business code.
- Validate payload and metadata.
- Check dedup.
- Write into outbox inside the caller transaction boundary.

### Public Interface

```ts
interface EmitEventCommand<TPayload> {
  eventName: string;
  aggregateType: string;
  aggregateId: string;
  dedupKey: string;
  payload: TPayload;
  headers?: Record<string, string>;
  eventVersion?: number;
  occurredAt?: string;
}

interface EventEmitter {
  emit<TPayload>(command: EmitEventCommand<TPayload>): Promise<EmitResult>;
}

interface EmitResult {
  eventId: string;
  outboxId: string;
  status: 'INSERTED' | 'DUPLICATE';
}
```

### Internal Classes

- `EventEmitterService`
- `EventValidatorService`
- `EventDedupService`
- `OutboxRepository`

### Processing Steps

1. Validate required fields.
2. Generate `eventId` if not provided.
3. Build normalized header set:
   - `correlationId`
   - `causationId`
   - `publisherService`
   - `eventVersion`
4. Check if `dedupKey` already exists.
5. If duplicate:
   - return existing result
   - do not insert another outbox row
6. If not duplicate:
   - insert into `outbox_events` with `PENDING`
   - return `INSERTED`

### Dedup Logic

Dedup key recommended format:

```text
{publisherService}:{aggregateType}:{aggregateId}:{eventName}:{businessOperationId}
```

Dedup options:

- Strict database uniqueness using unique index on `dedup_key`
- Optional short-lived cache to reduce repeated DB hits

Preferred approach:

- DB unique constraint as source of truth
- Catch unique violation and return `DUPLICATE`

---

## 7.2 Message Relay Worker Module

### Responsibility

- Poll outbox rows.
- Lock eligible records.
- Resolve target subscriptions.
- Dispatch event to all matched subscribers.
- Update event and delivery statuses.

### Public Interface

```ts
interface RelayWorker {
  start(): Promise<void>;
  stop(): Promise<void>;
  pollOnce(): Promise<number>;
}
```

### Internal Services

- `RelayWorkerService`
- `RelayPollerService`
- `RelayLockService`
- `RelayProcessorService`
- `SubscriptionResolverService`
- `RetryPolicyService`
- `DispatcherFactory`
- `DeliveryLogRepository`
- `OutboxRepository`

### Polling Query

Worker fetches rows where:

- `status IN ('PENDING', 'FAILED')`
- `available_at <= now()`
- not currently locked
- limited by batch size

Recommended locking approach:

- `SELECT ... FOR UPDATE SKIP LOCKED`

This allows multiple worker instances to run safely.

### Worker Sub-Methods Inside SDK

Suggested methods inside use case 2:

1. `pollBatch()`
   - Pull next N outbox rows.

2. `lockBatch(records)`
   - Mark selected records as `PROCESSING`.

3. `resolveSubscriptions(event)`
   - Get active subscriptions matching `publisherService + eventName`.

4. `applyFilters(event, subscriptions)`
   - Remove subscriptions whose filters do not match payload.

5. `buildDeliveryMessages(event, subscriptions)`
   - Create per-target delivery payloads.

6. `dispatch(message)`
   - Send to transport implementation.

7. `recordDeliveryResult(result)`
   - Update delivery log.

8. `markEventPublished(outboxId)`
   - Mark outbox record as `PUBLISHED` once all required deliveries succeed.

9. `scheduleRetry(outboxId, error)`
   - Update `attempt_count`, `available_at`, `last_error`, `status='FAILED'`.

10. `moveToDeadLetter(outboxId, error)`
   - Mark `DEAD_LETTER` after max retries.

### Worker Modes

The SDK can expose multiple worker strategies:

- `SequentialRelayStrategy`
  - Process one event at a time.
  - Simplest and safest.

- `BatchRelayStrategy`
  - Process multiple outbox rows concurrently.
  - Good for throughput.

- `PartitionedRelayStrategy`
  - Preserve ordering per aggregate or partition key.
  - Good when consumer needs event ordering.

### Delivery Rule

Two common choices:

1. Event is `PUBLISHED` only when all subscriptions succeed.
2. Event is `PUBLISHED` once the broker accepts the publisher-side handoff, and per-subscription failures are tracked separately.

Recommended choice for this SDK:

- If subscriptions represent fan-out routing owned by publisher service, treat the outbox row as complete only after all intended deliveries are processed.
- Persist per-subscription delivery logs to avoid losing partial failure details.

### Retry Policy

```ts
interface RetryPolicy {
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
  multiplier: number;
}
```

Recommended default:

- `maxAttempts = 10`
- exponential backoff
- jitter enabled

### Failure Handling

- Transport timeout -> retry
- Temporary broker/network error -> retry
- Permanent validation/config error -> dead-letter directly
- Missing subscription -> mark event as `PUBLISHED` with zero deliveries or `SKIPPED` based on business decision

Recommended behavior:

- No active subscription should not fail the outbox row unless business explicitly requires at least one subscriber.

---

## 7.3 Subscription API Module

### Responsibility

- Receive subscription requests routed from API Gateway.
- Validate caller and payload.
- Create/update/delete subscription entries.
- Expose query APIs for subscription discovery if needed.

### Assumed Traffic Flow

```text
Consumer Service
  -> API Gateway
    -> Publisher Service /sdk/subscriptions/*
```

Only publisher services host these APIs.

### Endpoints

#### Create Subscription

`POST /sdk/subscriptions`

Request:

```json
{
  "subscriberService": "inventory-service",
  "eventName": "OrderCreated",
  "targetType": "QUEUE",
  "targetConfig": {
    "topic": "order-created",
    "queue": "inventory-order-created"
  },
  "filterCriteria": {
    "region": "APAC"
  }
}
```

Response:

```json
{
  "subscriptionId": "uuid",
  "status": "ACTIVE"
}
```

#### Update Subscription

`PUT /sdk/subscriptions/:id`

#### Pause Subscription

`PATCH /sdk/subscriptions/:id/pause`

#### Resume Subscription

`PATCH /sdk/subscriptions/:id/resume`

#### Delete Subscription

`DELETE /sdk/subscriptions/:id`

#### List Subscriptions

`GET /sdk/subscriptions?eventName=OrderCreated`

### Internal Classes

- `SubscriptionController`
- `SubscriptionService`
- `SubscriptionValidatorService`
- `SubscriptionRepository`

### Validation Rules

- `subscriberService` mandatory
- `eventName` must be supported by publisher
- `targetType` must be valid
- `targetConfig` schema depends on `targetType`
- duplicate active subscription should be prevented
- only trusted gateway/caller can invoke API

### Publisher Route Resolution

Since consumer reaches publisher through API Gateway, routing can be based on:

- publisher service identifier in gateway config
- path prefix per publisher
- service discovery

Example:

```text
/publishers/order-service/sdk/subscriptions
```

or

```text
/order-service/sdk/subscriptions
```

---

## 8. End-to-End Sequence Flows

## 8.1 Event Emission Flow

```text
Business Service
  -> SDK EventEmitter.emit()
      -> validate event
      -> check dedup
      -> insert into outbox_events
      -> return eventId/outboxId
```

## 8.2 Relay Worker Flow

```text
RelayWorker.pollOnce()
  -> fetch eligible outbox rows
  -> lock rows
  -> for each row:
       -> resolve active subscriptions
       -> filter subscriptions
       -> dispatch to transport(s)
       -> write delivery logs
       -> mark published / retry / dead-letter
```

## 8.3 Subscription Registration Flow

```text
Consumer Service
  -> API Gateway
    -> Publisher Subscription API
      -> validate request
      -> insert/update event_subscriptions
      -> return status
```

---

## 9. Suggested TypeScript Interfaces

```ts
export interface SdkModuleOptions {
  publisherServiceName: string;
  pollIntervalMs: number;
  batchSize: number;
  lockTimeoutMs: number;
  retryPolicy: RetryPolicy;
  supportedEvents: string[];
}

export interface OutboxEvent {
  id: string;
  eventId: string;
  eventName: string;
  aggregateType: string;
  aggregateId: string;
  dedupKey: string;
  payload: Record<string, unknown>;
  headers: Record<string, string>;
  status: OutboxStatus;
  attemptCount: number;
  availableAt: Date;
}

export interface Subscription {
  id: string;
  subscriberService: string;
  publisherService: string;
  eventName: string;
  targetType: TargetType;
  targetConfig: Record<string, unknown>;
  filterCriteria?: Record<string, unknown>;
  status: SubscriptionStatus;
}

export interface Transport {
  send(message: DeliveryMessage): Promise<DispatchResult>;
}
```

---

## 10. NestJS Mapping

Since the current project uses NestJS, recommended integration is:

- `SdkModule.forRoot(options)` for global configuration
- `EventEmitterModule` exported for publisher business services
- `RelayWorkerModule` registered in worker process or background bootstrap
- `SubscriptionApiModule` imported in publisher HTTP app

Suggested Nest modules:

```ts
@Module({
  imports: [
    SdkModule.forRoot({
      publisherServiceName: 'order-service',
      pollIntervalMs: 5000,
      batchSize: 100,
      lockTimeoutMs: 30000,
      supportedEvents: ['OrderCreated', 'OrderCancelled'],
      retryPolicy: {
        maxAttempts: 10,
        baseDelayMs: 1000,
        maxDelayMs: 60000,
        multiplier: 2,
      },
    }),
  ],
})
export class AppModule {}
```

Recommended bootstrap split:

- `main.ts` for HTTP app and subscription API
- `worker.ts` for relay worker process

This separation avoids coupling HTTP lifecycle with background delivery lifecycle.

---

## 11. Concurrency and Ordering

### Concurrency

- Multiple worker instances allowed.
- Use DB row locking with `SKIP LOCKED`.
- Use `lockTimeoutMs` for stale lock recovery.

### Ordering

If strict per-aggregate ordering is required:

- include `aggregate_id` as partition key
- ensure only one worker handles a partition at a time

If not required:

- batch concurrent processing is enough

---

## 12. Security

### Subscription API Security

- Accept calls only from API Gateway or trusted internal network.
- Validate JWT, mTLS, or signed gateway headers.
- Enforce publisher ownership so one publisher cannot register for another publisher by mistake.

### Event Payload Security

- Avoid sensitive PII in event payload unless encrypted/masked.
- Store audit headers such as `correlationId`, `traceId`, `requestedBy`.

---

## 13. Observability

Expose SDK metrics:

- `outbox_pending_count`
- `outbox_failed_count`
- `outbox_dead_letter_count`
- `relay_poll_duration_ms`
- `relay_dispatch_success_total`
- `relay_dispatch_failure_total`
- `subscription_create_total`
- `subscription_update_total`

Structured logs:

- event emission accepted
- dedup hit
- relay batch fetched
- dispatch success/failure
- dead-letter moved
- subscription created/updated/deleted

Tracing:

- propagate `traceId` and `correlationId`

---

## 14. Recommended Error Model

Custom errors:

- `DuplicateEventError`
- `InvalidEventError`
- `UnsupportedEventError`
- `SubscriptionValidationError`
- `TransportDispatchError`
- `RetryExhaustedError`

Map them into:

- API response errors for subscription endpoints
- retryable/non-retryable worker decisions

---

## 15. Deployment Model

### Publisher Service Components

1. HTTP app
   - business APIs
   - subscription APIs

2. Worker app
   - relay background process

### Scale Pattern

- HTTP app scaled independently
- Worker app scaled independently

This is preferred over embedding worker inside every API pod because it gives cleaner control over throughput and lock contention.

---

## 16. Recommended Initial MVP

For first version, keep it simple:

- One database-backed outbox
- One unique `dedup_key`
- One worker strategy: batch polling
- One transport implementation
- One subscription API with create/list/delete
- One delivery log table
- One retry policy with dead-letter support

Later enhancements:

- multi-transport support
- partition ordering
- subscription filter DSL
- replay API
- dashboard/metrics integration

---

## 17. Open Design Decisions

These need product/architecture confirmation:

1. Is transport broker-based, webhook-based, or both?
2. Should outbox success require all subscriber deliveries to succeed?
3. Is event ordering required per aggregate?
4. Will subscriptions be static per publisher or dynamically managed by consumers?
5. Does API Gateway perform auth only, or routing plus transformation?

---

## 18. Final Recommendation

Use this SDK design:

- `EventEmitter` writes idempotent records into `outbox_events`
- `RelayWorker` polls, locks, resolves subscriptions, dispatches, retries, and updates status
- `Subscription API` is hosted only in publisher services and is reached from consumers through API Gateway

This gives:

- reliable event publication
- clear separation of write and relay paths
- dynamic subscription management
- compatibility with NestJS publisher services
- support for future multi-worker and multi-transport expansion
