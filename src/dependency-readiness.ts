import { EventEmitter } from 'events';
import axios, { AxiosInstance } from 'axios';
import {
  DependencyReadinessOptions,
  DependencyState,
  DependencyStatusValue,
  HealthResponse,
  ReadinessResult,
  ReadinessStatus,
  StateChangeEvent,
} from './types';

const DEFAULTS = {
  pollIntervalMs: 15_000,
  failureThreshold: 2,
  maxStalenessMs: 60_000,
  timeoutMs: 5_000,
  group: 'default',
};

export class DependencyReadiness extends EventEmitter {
  private readonly opts: Required<Omit<DependencyReadinessOptions, 'onStateChange'>> & {
    onStateChange?: DependencyReadinessOptions['onStateChange'];
  };

  private readonly http: AxiosInstance;
  private readonly depState: Map<string, DependencyState> = new Map();

  private lastHealthData: HealthResponse | null = null;
  private lastPollAt: Date | null = null;
  private currentStatus: ReadinessStatus = 'READY';
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private running = false;

  /**
   * Create a DependencyReadiness instance and initialize options, axios http client, and dependency state.
   */
  constructor(options: DependencyReadinessOptions) {
    super();

    this.opts = {
      pollIntervalMs: DEFAULTS.pollIntervalMs,
      failureThreshold: DEFAULTS.failureThreshold,
      maxStalenessMs: DEFAULTS.maxStalenessMs,
      timeoutMs: DEFAULTS.timeoutMs,
      group: DEFAULTS.group,
      ...options,
    };

    console.log(`[DependencyReadiness] Initialized with options:`, this.opts);

    this.http = axios.create({
      timeout: this.opts.timeoutMs,
      headers: { Accept: 'application/json' },
    });

    for (const name of this.opts.requiredDependencies) {
      this.depState.set(name, {
        consecutiveFailures: 0,
        lastStatus: 'UNKNOWN',
        lastCheckedAt: null,
      });
      console.log(`[DependencyReadiness] Tracking dependency: ${name}`);
    }
  }

  /**
   * Start the polling loop for health checks, unless already running.
   */
  start(): void {
    if (this.running) return;
    this.running = true;
    console.log('[DependencyReadiness] Starting polling...');
    this.poll();
    this.pollTimer = setInterval(() => this.poll(), this.opts.pollIntervalMs);
  }

  /**
   * Stop the polling loop and reset running state.
   */
  stop(): void {
    if (this.pollTimer !== null) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    this.running = false;
    console.log('[DependencyReadiness] Polling stopped.');
  }

    /**
     * Fetch health endpoint and process returned data.
     */
    private async poll(): Promise<void> {
    console.log('[DependencyReadiness] Polling health endpoint...');
    try {
      const response = await this.http.get<HealthResponse>(this.opts.healthEndpoint).catch((err) => {
        console.error('[DependencyReadiness] Error fetching health data:', err);
        throw err;
      });
      const health = response.data;

      this.lastHealthData = health;
      this.lastPollAt = new Date();

      console.log('[DependencyReadiness] Health data received:', JSON.stringify(health));
      this.processHealthData(health);
    } catch (err) {
      console.error('[DependencyReadiness] Poll failed:',err);
    }
  }


    /**
   * Process incoming health payload and update internal dependency state.
   */
  private processHealthData(health: HealthResponse): void {
    const indexed = new Map(health.dependencies.map((d) => [d.name, d]));
    const now = Date.now();

    for (const [name, state] of this.depState.entries()) {
      const dep = indexed.get(name);

      if (!dep) {
        state.lastCheckedAt = new Date().toISOString();
        console.warn(`[DependencyReadiness] Dependency not reported: ${name}`);
        continue;
      }

      const dataAge = now - new Date(dep.lastCheckedAt).getTime();
      const isStale = dataAge > this.opts.maxStalenessMs;

      if (isStale) {
        console.warn(`[DependencyReadiness] Stale data for dependency: ${name}`);
        continue;
      }

      state.lastCheckedAt = dep.lastCheckedAt;

      if (dep.status === 'DOWN') {
        state.consecutiveFailures += 1;
        state.lastStatus = 'DOWN';
        console.warn(`[DependencyReadiness] Dependency DOWN: ${name}, failures=${state.consecutiveFailures}`);
      } else {
        state.consecutiveFailures = 0;
        state.lastStatus = dep.status as DependencyStatusValue;
        console.log(`[DependencyReadiness] Dependency UP: ${name}`);
      }
    }

    this.recalculateReadiness();
  }


    /**
   * Recompute overall service readiness and emit event if state changes.
   */
  private recalculateReadiness(): void {
    const allReady = Array.from(this.depState.values()).every((s) => this.isDependencyReady(s));
    const next: ReadinessStatus = allReady ? 'READY' : 'NOT_READY';

    if (next !== this.currentStatus) {
      const event: StateChangeEvent = {
        previousStatus: this.currentStatus,
        currentStatus: next,
        group: this.opts.group,
        timestamp: new Date().toISOString(),
        triggeredBy: this.findTriggeringDependency(),
      };

      console.log('[DependencyReadiness] Readiness changed:', event);
      this.currentStatus = next;
      this.emit('stateChange', event);
      this.opts.onStateChange?.(event);
    }
  }

  

  /**
   * Identify the first dependency responsible for non-ready state.
   */
  private findTriggeringDependency(): string {
    for (const [name, state] of this.depState.entries()) {
      if (state.consecutiveFailures >= this.opts.failureThreshold) return name;
    }
    return 'unknown';
  }


  /**
   * Return current readiness result, including group status and dependency details.
   */
  getReadiness(): ReadinessResult {
    const deps = Array.from(this.depState.entries()).map(([name, state]) => ({
      name,
      status: state.lastStatus,
      ready: this.isDependencyReady(state),
      consecutiveFailures: state.consecutiveFailures,
    }));

    const result: ReadinessResult = {
      status: this.currentStatus,
      group: this.opts.group,
      timestamp: new Date().toISOString(),
      dependencies: deps,
    };

    console.log('[DependencyReadiness] Current readiness:', result);
    return result;
  }

    /**
   * Determine if a dependency is considered ready based on status and failure threshold.
   */
  private isDependencyReady(state: DependencyState): boolean {
    return state.lastStatus !== 'DOWN' || state.consecutiveFailures < this.opts.failureThreshold;
  }

  /**
   * Express-style middleware that returns readiness status to HTTP requests.
   */
  middleware() {
    return (req: any, res: any, next: any): void => {
      const result = this.getReadiness();
      const statusCode = result.status === 'READY' ? 200 : 503;
      console.log(`[DependencyReadiness] HTTP middleware responding ${statusCode}`);
      res.status(statusCode).json(result);
    };
  }


}