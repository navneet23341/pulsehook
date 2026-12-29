CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Producer companies that use PulseHook
CREATE TABLE accounts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    api_key_hash TEXT NOT NULL UNIQUE,      -- sha256 of the key, never the raw key
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Destination URLs, each subscribed to some event types
CREATE TABLE endpoints (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id UUID NOT NULL REFERENCES accounts(id),
    url TEXT NOT NULL,
    secret TEXT NOT NULL,                   -- used for HMAC signing
    event_types TEXT[] NOT NULL DEFAULT '{*}',   -- {'*'} = all events
    active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_endpoints_account ON endpoints (account_id) WHERE active;

-- What happened: one row per event, no retry state here
CREATE TABLE events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id UUID NOT NULL REFERENCES accounts(id),
    event_type TEXT NOT NULL,
    payload JSONB NOT NULL,
    idempotency_key TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (account_id, idempotency_key)
);

CREATE INDEX idx_events_account ON events (account_id);

-- One row per (event, endpoint): this is what workers pick up
CREATE TABLE deliveries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_id UUID NOT NULL REFERENCES events(id),
    endpoint_id UUID NOT NULL REFERENCES endpoints(id),
    status TEXT NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'in_progress', 'delivered', 'dead')),
    attempt_count INT NOT NULL DEFAULT 0,
    next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    locked_until TIMESTAMPTZ,               -- for crash recovery
    delivered_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (event_id, endpoint_id)
);

CREATE INDEX idx_deliveries_endpoint ON deliveries (endpoint_id);
-- Workers only ever look for pending rows that are due
CREATE INDEX idx_deliveries_due ON deliveries (next_attempt_at) WHERE status = 'pending';

-- History of every try, for debugging and the dashboard
CREATE TABLE delivery_attempts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    delivery_id UUID NOT NULL REFERENCES deliveries(id),
    attempted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    status_code INT,                        -- null if the request never got a response
    latency_ms INT,
    error TEXT
);
CREATE INDEX idx_attempts_delivery ON delivery_attempts (delivery_id, attempted_at);