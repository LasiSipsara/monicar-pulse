export type DependencyStatusValue = 'UP' | 'DOWN' | 'UNKNOWN';
export type ReadinessStatus = 'READY' | 'NOT_READY';
export type OverallHealthStatus = 'HEALTHY' | 'DEGRADED' | 'UNHEALTHY';

export interface DependencyStatus {
  name: string;
  status: DependencyStatusValue;
  responseTimeMs: number;
  lastCheckedAt: string;
}

export interface HealthSummary {
  total: number;
  up: number;
  down: number;
}

export interface HealthResponse {
  status: OverallHealthStatus;
  timestamp: string;
  dependencies: DependencyStatus[];
  summary: HealthSummary;
}

export interface DependencyReadinessOptions {
  healthEndpoint: string;
  requiredDependencies: string[];
  pollIntervalMs?: number;
  failureThreshold?: number;
  maxStalenessMs?: number;
  timeoutMs?: number;
  group?: string;
  onStateChange?: (event: StateChangeEvent) => void;
}

export interface DependencyState {
  consecutiveFailures: number;
  lastStatus: DependencyStatusValue;
  lastCheckedAt: string | null;
}

export interface ReadinessResult {
  status: ReadinessStatus;
  group: string;
  timestamp: string;
  dependencies: {
    name: string;
    status: DependencyStatusValue;
    ready: boolean;
    consecutiveFailures: number;
  }[];
}

export interface StateChangeEvent {
  previousStatus: ReadinessStatus;
  currentStatus: ReadinessStatus;
  group: string;
  timestamp: string;
  triggeredBy: string;
}
