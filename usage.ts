import express from 'express';
import { DependencyReadiness } from 'dependency-readiness';

const app = express();

// --- 1. Initialise the probe ---
const readiness = new DependencyReadiness({
  healthEndpoint: 'http://health-monitor.internal/health',
  requiredDependencies: ['cache-redis', 'analytics-mysql'],

  // Optional — shown here with their defaults:
  pollIntervalMs: 15_000,       // poll every 15 s
  failureThreshold: 2,          // mark NOT_READY after 2 consecutive DOWN reports
  maxStalenessMs: 60_000,       // ignore health data older than 60 s
  timeoutMs: 5_000,             // HTTP request timeout
  group: 'order-service',       // reflected in all JSON responses

  // Optional callback — fires whenever READY ↔ NOT_READY flips
  onStateChange(event) {
    console.warn('[readiness]', event);
  },
});

// --- 2. Listen to state changes via the EventEmitter API ---
readiness.on('stateChange', (event) => {
  // ship this to your observability platform
  console.info('[stateChange]', JSON.stringify(event));
});

// --- 3. Start polling before the server accepts traffic ---
readiness.start();

// --- 4. Kubernetes readiness probe endpoint ---
// GET /readyz → 200 { status: 'READY', group: 'order-service', ... }
//             → 503 { status: 'NOT_READY', ... }
app.get('/readyz', readiness.middleware());

// --- 5. Programmatic check inside business logic ---
app.post('/orders', (req, res) => {
  const { status } = readiness.getReadiness();

  if (status === 'NOT_READY') {
    return res.status(503).json({ error: 'Service dependencies unavailable' });
  }

  // ... handle order
  res.json({ ok: true });
});

app.listen(3000, () => console.log('listening on :3000'));

// --- 6. Graceful shutdown ---
process.on('SIGTERM', () => {
  readiness.stop();
  process.exit(0);
});
