"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import {
  Activity,
  Zap,
  Server,
  BarChart3,
  Shield,
  Brain,
  Database,
  Users,
  Terminal,
  RefreshCw,
  Power,
  PowerOff,
  ChevronRight,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Clock,
  DollarSign,
  Cpu,
  Globe,
  Lock,
  TrendingUp,
  TrendingDown,
  Minus,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Separator } from "@/components/ui/separator";
import { Progress } from "@/components/ui/progress";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Input } from "@/components/ui/input";

// ============================================================
// TYPES (Client-side)
// ============================================================

interface ProviderData {
  id: string;
  name: string;
  enabled: boolean;
  priority: number;
  status: string;
  models: Array<{ id: string; name: string; enabled: boolean }>;
  stats: {
    id: string;
    successRate: number;
    avgLatency: number;
    avgCost: number;
    qualityScore: number;
    usageCount: number;
    totalTokensIn: number;
    totalTokensOut: number;
    totalCost: number;
  } | null;
}

interface CircuitData {
  provider: string;
  state: string;
  failureCount: number;
  successCount: number;
  lastFailure: number | null;
  avgLatency: number;
  errorRate: number;
  reason?: string;
}

interface MetricsSummary {
  totalRequests: number;
  successfulRequests: number;
  failedRequests: number;
  avgLatencyMs: number;
  totalCost: number;
  totalTokensIn: number;
  totalTokensOut: number;
  providerBreakdown: Record<string, {
    requests: number;
    successRate: number;
    avgLatencyMs: number;
    totalCost: number;
  }>;
  taskTypeBreakdown: Record<string, number>;
}

interface HealthData {
  status: string;
  activeProviders: number;
  totalProviders: number;
  circuitBreakersOpen: number;
  redis: boolean;
  turso: boolean;
}

interface QTableEntry {
  stateAction: string;
  qValue: number;
}

interface TrustData {
  orgId: string;
  trustScore: number;
  stability: number;
  snr: number;
  alignment: number;
  explorationRatio: number;
  tier: string;
  totalUpdates: number;
  effectiveWeight: number;
}

// ============================================================
// TAB DEFINITIONS
// ============================================================

type TabId =
  | "overview"
  | "providers"
  | "metrics"
  | "circuit"
  | "qtable"
  | "memory"
  | "trust"
  | "terminal";

const TABS: Array<{ id: TabId; label: string; icon: React.ReactNode }> = [
  { id: "overview", label: "Grid", icon: <Activity className="w-3.5 h-3.5" /> },
  { id: "providers", label: "Providers", icon: <Server className="w-3.5 h-3.5" /> },
  { id: "metrics", label: "Metrics", icon: <BarChart3 className="w-3.5 h-3.5" /> },
  { id: "circuit", label: "Circuits", icon: <Shield className="w-3.5 h-3.5" /> },
  { id: "qtable", label: "Q-Table", icon: <Brain className="w-3.5 h-3.5" /> },
  { id: "memory", label: "Memory", icon: <Database className="w-3.5 h-3.5" /> },
  { id: "trust", label: "Trust", icon: <Users className="w-3.5 h-3.5" /> },
  { id: "terminal", label: "Terminal", icon: <Terminal className="w-3.5 h-3.5" /> },
];

// ============================================================
// CUSTOM HOOKS
// ============================================================

function usePolling<T>(url: string, intervalMs: number = 15000, fallback: T) {
  const [data, setData] = useState<T>(fallback);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchData = useCallback(async () => {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (json.success) {
        setData(json.data);
        setError(null);
      } else {
        setError(json.error || "Unknown error");
      }
    } catch (err: any) {
      setError(err?.message || "Fetch failed");
    } finally {
      setLoading(false);
    }
  }, [url]);

  useEffect(() => {
    fetchData();
    const interval = setInterval(fetchData, intervalMs);
    return () => clearInterval(interval);
  }, [fetchData, intervalMs]);

  return { data, loading, error, refetch: fetchData };
}

// ============================================================
// UTILITY COMPONENTS
// ============================================================

function StatusDot({ status }: { status: string }) {
  const cls =
    status === "healthy" || status === "active" || status === "closed"
      ? "status-dot-healthy"
      : status === "degraded" || status === "half_open"
      ? "status-dot-degraded"
      : status === "critical" || status === "open" || status === "disabled"
      ? "status-dot-critical"
      : "status-dot-disabled";

  return <span className={`status-dot ${cls}`} />;
}

function FormatNumber(n: number, decimals: number = 2): string {
  if (n >= 1000000) return `${(n / 1000000).toFixed(decimals)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(decimals)}K`;
  return n.toFixed(decimals);
}

function FormatCost(n: number): string {
  if (n < 0.01) return `${(n * 1000).toFixed(1)}m`;
  if (n < 1) return `${(n * 100).toFixed(1)}¢`;
  return `$${n.toFixed(2)}`;
}

function TimeAgo(ts: number | null): string {
  if (!ts) return "never";
  const diff = Date.now() - ts;
  if (diff < 60000) return `${Math.floor(diff / 1000)}s ago`;
  if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)}h ago`;
  return `${Math.floor(diff / 86400000)}d ago`;
}

function MetricCard({
  label,
  value,
  sub,
  icon,
  trend,
  color,
}: {
  label: string;
  value: string;
  sub?: string;
  icon?: React.ReactNode;
  trend?: "up" | "down" | "neutral";
  color?: string;
}) {
  return (
    <Card className="metric-card bg-card/50 border-border/50">
      <CardContent className="p-4">
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs text-muted-foreground uppercase tracking-wider">
            {label}
          </span>
          <div className="flex items-center gap-1">
            {icon}
            {trend === "up" && (
              <TrendingUp className="w-3 h-3 text-grid-green" />
            )}
            {trend === "down" && (
              <TrendingDown className="w-3 h-3 text-grid-red" />
            )}
          </div>
        </div>
        <div className={`text-2xl font-bold ${color || "text-foreground"}`}>
          {value}
        </div>
        {sub && (
          <div className="text-xs text-muted-foreground mt-1">{sub}</div>
        )}
      </CardContent>
    </Card>
  );
}

function SectionHeader({
  title,
  icon,
  badge,
  action,
}: {
  title: string;
  icon: React.ReactNode;
  badge?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between mb-4">
      <div className="flex items-center gap-2">
        <div className="text-primary">{icon}</div>
        <h2 className="text-sm font-semibold uppercase tracking-wider">
          {title}
        </h2>
        {badge && (
          <Badge variant="outline" className="text-[10px] font-mono border-primary/30 text-primary/70">
            {badge}
          </Badge>
        )}
      </div>
      {action}
    </div>
  );
}

function LoadingSkeleton() {
  return (
    <div className="space-y-3 animate-pulse">
      {[...Array(3)].map((_, i) => (
        <div
          key={i}
          className="h-12 bg-muted/30 rounded-md"
          style={{ width: `${85 + Math.random() * 15}%` }}
        />
      ))}
    </div>
  );
}

// ============================================================
// TAB PANELS
// ============================================================

function OverviewTab({
  health,
  providers,
  metrics,
}: {
  health: HealthData;
  providers: ProviderData[];
  metrics: MetricsSummary;
}) {
  return (
    <div className="space-y-6">
      {/* Grid Status Banner */}
      <Card className={`border-border/50 ${health.status === "healthy" ? "grid-glow-green" : health.status === "degraded" ? "grid-glow" : "grid-glow-red"}`}>
        <CardContent className="p-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <StatusDot status={health.status} />
              <div>
                <div className="text-sm font-bold uppercase tracking-wider">
                  Grid Status: {health.status.toUpperCase()}
                </div>
                <div className="text-xs text-muted-foreground">
                  {health.activeProviders}/{health.totalProviders} providers active
                  {health.circuitBreakersOpen > 0 &&
                    ` · ${health.circuitBreakersOpen} circuit(s) open`}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <Badge variant="outline" className="text-[10px] font-mono">
                <span className={`mr-1 ${health.redis ? "text-grid-green" : "text-grid-red"}`}>
                  ●
                </span>
                Redis
              </Badge>
              <Badge variant="outline" className="text-[10px] font-mono">
                <span className={`mr-1 ${health.turso ? "text-grid-green" : "text-grid-red"}`}>
                  ●
                </span>
                Turso
              </Badge>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Key Metrics Row */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <MetricCard
          label="Total Requests"
          value={FormatNumber(metrics.totalRequests, 0)}
          sub={`${metrics.successfulRequests} success · ${metrics.failedRequests} failed`}
          icon={<Zap className="w-3.5 h-3.5 text-primary" />}
        />
        <MetricCard
          label="Avg Latency"
          value={`${Math.round(metrics.avgLatencyMs)}ms`}
          sub="per request average"
          icon={<Clock className="w-3.5 h-3.5 text-grid-blue" />}
          trend={metrics.avgLatencyMs > 2000 ? "up" : "neutral"}
        />
        <MetricCard
          label="Total Cost"
          value={FormatCost(metrics.totalCost)}
          sub={`tokens: ${FormatNumber(metrics.totalTokensIn + metrics.totalTokensOut, 0)}`}
          icon={<DollarSign className="w-3.5 h-3.5 text-grid-yellow" />}
        />
        <MetricCard
          label="Success Rate"
          value={
            metrics.totalRequests > 0
              ? `${((metrics.successfulRequests / metrics.totalRequests) * 100).toFixed(1)}%`
              : "—"
          }
          sub={`${metrics.failedRequests} failures`}
          icon={
            metrics.totalRequests > 0 &&
            metrics.successfulRequests / metrics.totalRequests > 0.95 ? (
              <CheckCircle2 className="w-3.5 h-3.5 text-grid-green" />
            ) : (
              <AlertTriangle className="w-3.5 h-3.5 text-grid-yellow" />
            )
          }
          color={
            metrics.totalRequests > 0 &&
            metrics.successfulRequests / metrics.totalRequests > 0.95
              ? "text-grid-green"
              : metrics.totalRequests > 0 &&
                metrics.successfulRequests / metrics.totalRequests > 0.8
              ? "text-grid-yellow"
              : "text-grid-red"
          }
        />
      </div>

      {/* Provider Status Grid */}
      <SectionHeader
        title="Provider Fleet"
        icon={<Server className="w-4 h-4" />}
        badge={`${providers.filter((p) => p.enabled).length}/${providers.length} active`}
      />

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {providers.map((provider) => (
          <Card
            key={provider.id}
            className={`bg-card/50 border-border/50 ${provider.enabled ? "" : "opacity-50"}`}
          >
            <CardContent className="p-4">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <StatusDot status={provider.enabled ? "active" : "disabled"} />
                  <span className="font-semibold text-sm">{provider.name}</span>
                  <Badge
                    variant="outline"
                    className={`text-[10px] font-mono ${
                      provider.priority === 1
                        ? "border-grid-green/30 text-grid-green"
                        : provider.priority === 2
                        ? "border-grid-blue/30 text-grid-blue"
                        : "border-muted-foreground/30 text-muted-foreground"
                    }`}
                  >
                    P{provider.priority}
                  </Badge>
                </div>
                <span className="text-xs text-muted-foreground font-mono">
                  {provider.id}
                </span>
              </div>

              {provider.stats && provider.stats.usageCount > 0 ? (
                <div className="grid grid-cols-3 gap-2 text-xs">
                  <div>
                    <div className="text-muted-foreground">Success</div>
                    <div className="font-mono font-semibold">
                      {(provider.stats.successRate * 100).toFixed(1)}%
                    </div>
                  </div>
                  <div>
                    <div className="text-muted-foreground">Latency</div>
                    <div className="font-mono font-semibold">
                      {Math.round(provider.stats.avgLatency)}ms
                    </div>
                  </div>
                  <div>
                    <div className="text-muted-foreground">Quality</div>
                    <div className="font-mono font-semibold">
                      {provider.stats.qualityScore.toFixed(2)}
                    </div>
                  </div>
                  <div>
                    <div className="text-muted-foreground">Requests</div>
                    <div className="font-mono font-semibold">
                      {FormatNumber(provider.stats.usageCount, 0)}
                    </div>
                  </div>
                  <div>
                    <div className="text-muted-foreground">Cost</div>
                    <div className="font-mono font-semibold">
                      {FormatCost(provider.stats.totalCost)}
                    </div>
                  </div>
                  <div>
                    <div className="text-muted-foreground">Tokens</div>
                    <div className="font-mono font-semibold">
                      {FormatNumber(
                        provider.stats.totalTokensIn + provider.stats.totalTokensOut,
                        0
                      )}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="text-xs text-muted-foreground italic">
                  No usage data yet
                </div>
              )}

              <div className="mt-2 flex flex-wrap gap-1">
                {provider.models
                  .filter((m) => m.enabled)
                  .map((m) => (
                    <Badge
                      key={m.id}
                      variant="secondary"
                      className="text-[9px] font-mono"
                    >
                      {m.name}
                    </Badge>
                  ))}
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}

function ProvidersTab({
  providers,
  onToggle,
}: {
  providers: ProviderData[];
  onToggle: (id: string, enabled: boolean) => void;
}) {
  return (
    <div className="space-y-4">
      <SectionHeader
        title="Provider Registry"
        icon={<Server className="w-4 h-4" />}
        badge={`${providers.length} registered`}
        action={
          <Badge variant="outline" className="text-[10px]">
            <Lock className="w-2.5 h-2.5 mr-1" />
            API Keys Managed via Env
          </Badge>
        }
      />

      <div className="space-y-3">
        {providers.map((provider) => (
          <Card
            key={provider.id}
            className={`bg-card/50 border-border/50 transition-all ${
              provider.enabled
                ? "hover:border-primary/30"
                : "opacity-60"
            }`}
          >
            <CardContent className="p-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <div className="flex items-center gap-2">
                    <StatusDot
                      status={provider.enabled ? "active" : "disabled"}
                    />
                    <div>
                      <div className="font-semibold text-sm flex items-center gap-2">
                        {provider.name}
                        <Badge
                          variant="outline"
                          className="text-[10px] font-mono text-muted-foreground"
                        >
                          {provider.id}
                        </Badge>
                        <Badge
                          variant="outline"
                          className="text-[10px] font-mono"
                        >
                          Priority: {provider.priority}
                        </Badge>
                      </div>
                      <div className="text-xs text-muted-foreground mt-0.5">
                        {provider.models.filter((m) => m.enabled).length} models
                        available
                        {provider.stats && provider.stats.usageCount > 0 &&
                          ` · ${FormatNumber(provider.stats.usageCount, 0)} requests served`}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    {provider.stats && provider.stats.usageCount > 0 && (
                      <div className="text-right text-xs font-mono hidden md:block">
                        <div>
                          SR:{" "}
                          <span
                            className={
                              provider.stats.successRate > 0.9
                                ? "text-grid-green"
                                : provider.stats.successRate > 0.7
                                ? "text-grid-yellow"
                                : "text-grid-red"
                            }
                          >
                            {(provider.stats.successRate * 100).toFixed(1)}%
                          </span>
                        </div>
                        <div>
                          Lat:{" "}
                          <span
                            className={
                              provider.stats.avgLatency < 500
                                ? "text-grid-green"
                                : provider.stats.avgLatency < 2000
                                ? "text-grid-yellow"
                                : "text-grid-red"
                            }
                          >
                            {Math.round(provider.stats.avgLatency)}ms
                          </span>
                        </div>
                      </div>
                    )}
                    <Switch
                      checked={provider.enabled}
                      onCheckedChange={(checked) =>
                        onToggle(provider.id, checked)
                      }
                    />
                  </div>
                </div>
              </div>

              {/* Models */}
              <div className="mt-3 pt-3 border-t border-border/30">
                <div className="flex flex-wrap gap-1.5">
                  {provider.models.map((model) => (
                    <Badge
                      key={model.id}
                      variant={model.enabled ? "secondary" : "outline"}
                      className="text-[10px] font-mono"
                    >
                      {model.name}
                    </Badge>
                  ))}
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}

function MetricsTab({ metrics }: { metrics: MetricsSummary }) {
  const [period, setPeriod] = useState("24");

  const {
    data: fetchedMetrics,
    refetch,
  } = usePolling<MetricsSummary>(
    `/api/metrics?orgId=default&period=${period}`,
    30000,
    metrics
  );

  const m = fetchedMetrics;

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Usage Metrics"
        icon={<BarChart3 className="w-4 h-4" />}
        action={
          <div className="flex items-center gap-2">
            <Select value={period} onValueChange={setPeriod}>
              <SelectTrigger className="w-32 h-7 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="1">Last 1h</SelectItem>
                <SelectItem value="6">Last 6h</SelectItem>
                <SelectItem value="24">Last 24h</SelectItem>
                <SelectItem value="72">Last 3d</SelectItem>
                <SelectItem value="168">Last 7d</SelectItem>
              </SelectContent>
            </Select>
            <Button variant="ghost" size="sm" onClick={() => refetch()}>
              <RefreshCw className="w-3 h-3" />
            </Button>
          </div>
        }
      />

      {/* Summary Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <MetricCard
          label="Total Requests"
          value={FormatNumber(m.totalRequests, 0)}
          icon={<Activity className="w-3.5 h-3.5 text-primary" />}
        />
        <MetricCard
          label="Avg Latency"
          value={`${Math.round(m.avgLatencyMs)}ms`}
          icon={<Clock className="w-3.5 h-3.5 text-grid-blue" />}
        />
        <MetricCard
          label="Total Cost"
          value={FormatCost(m.totalCost)}
          icon={<DollarSign className="w-3.5 h-3.5 text-grid-yellow" />}
        />
        <MetricCard
          label="Total Tokens"
          value={FormatNumber(m.totalTokensIn + m.totalTokensOut, 0)}
          sub={`in: ${FormatNumber(m.totalTokensIn, 0)} · out: ${FormatNumber(m.totalTokensOut, 0)}`}
          icon={<Cpu className="w-3.5 h-3.5 text-grid-green" />}
        />
      </div>

      {/* Provider Breakdown */}
      <SectionHeader
        title="Provider Breakdown"
        icon={<Server className="w-4 h-4" />}
        badge={`${Object.keys(m.providerBreakdown).length} providers`}
      />

      {Object.keys(m.providerBreakdown).length > 0 ? (
        <div className="space-y-2">
          {Object.entries(m.providerBreakdown).map(([provider, data]) => (
            <Card key={provider} className="bg-card/50 border-border/50">
              <CardContent className="p-3">
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold font-mono">
                      {provider}
                    </span>
                    <Badge
                      variant="outline"
                      className="text-[10px] font-mono"
                    >
                      {data.requests} req
                    </Badge>
                  </div>
                  <span className="text-xs text-muted-foreground">
                    {FormatCost(data.totalCost)}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-3 text-xs">
                  <div>
                    <span className="text-muted-foreground">Success: </span>
                    <span
                      className={`font-mono ${
                        data.successRate > 0.95
                          ? "text-grid-green"
                          : data.successRate > 0.8
                          ? "text-grid-yellow"
                          : "text-grid-red"
                      }`}
                    >
                      {(data.successRate * 100).toFixed(1)}%
                    </span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Latency: </span>
                    <span className="font-mono">
                      {Math.round(data.avgLatencyMs)}ms
                    </span>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Share: </span>
                    <span className="font-mono">
                      {m.totalRequests > 0
                        ? `${((data.requests / m.totalRequests) * 100).toFixed(1)}%`
                        : "—"}
                    </span>
                  </div>
                </div>
                <Progress
                  value={data.successRate * 100}
                  className="mt-2 h-1"
                />
              </CardContent>
            </Card>
          ))}
        </div>
      ) : (
        <Card className="bg-card/50 border-border/50">
          <CardContent className="p-6 text-center text-muted-foreground text-sm">
            No request data yet. Send some inference requests to see metrics.
          </CardContent>
        </Card>
      )}

      {/* Task Type Breakdown */}
      {Object.keys(m.taskTypeBreakdown).length > 0 && (
        <>
          <SectionHeader
            title="Task Type Distribution"
            icon={<Brain className="w-4 h-4" />}
          />
          <div className="flex flex-wrap gap-2">
            {Object.entries(m.taskTypeBreakdown)
              .sort((a, b) => b[1] - a[1])
              .map(([type, count]) => (
                <Badge
                  key={type}
                  variant="secondary"
                  className="text-xs font-mono"
                >
                  {type}: {count}
                </Badge>
              ))}
          </div>
        </>
      )}
    </div>
  );
}

function CircuitTab({
  circuits,
  onToggle,
}: {
  circuits: CircuitData[];
  onToggle: (provider: string, action: string) => void;
}) {
  return (
    <div className="space-y-4">
      <SectionHeader
        title="Circuit Breaker Panel"
        icon={<Shield className="w-4 h-4" />}
        badge={`${circuits.filter((c) => c.state === "closed").length}/${circuits.length} closed`}
      />

      {/* Rules Legend */}
      <Card className="bg-card/50 border-border/50">
        <CardContent className="p-3">
          <div className="text-xs text-muted-foreground space-y-1">
            <div className="flex items-center gap-2">
              <span className="status-dot status-dot-critical" />
              <span>OPEN: &gt; 5 consecutive failures → provider disabled</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="status-dot status-dot-degraded" />
              <span>DEGRADED: error rate &gt; 20% or latency &gt; 3000ms</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="status-dot status-dot-healthy" />
              <span>CLOSED: healthy — normal operation</span>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Circuit Cards */}
      <div className="space-y-3">
        {circuits.map((circuit) => (
          <Card
            key={circuit.provider}
            className={`bg-card/50 border-border/50 ${
              circuit.state === "open"
                ? "border-grid-red/30"
                : circuit.state === "half_open"
                ? "border-grid-yellow/30"
                : ""
            }`}
          >
            <CardContent className="p-4">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center gap-2">
                  <StatusDot status={circuit.state} />
                  <span className="font-semibold text-sm uppercase">
                    {circuit.provider}
                  </span>
                  <Badge
                    variant="outline"
                    className={`text-[10px] font-mono uppercase ${
                      circuit.state === "closed"
                        ? "border-grid-green/30 text-grid-green"
                        : circuit.state === "open"
                        ? "border-grid-red/30 text-grid-red"
                        : "border-grid-yellow/30 text-grid-yellow"
                    }`}
                  >
                    {circuit.state.replace("_", " ")}
                  </Badge>
                  {circuit.reason && (
                    <span className="text-xs text-muted-foreground italic">
                      ({circuit.reason})
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {circuit.state === "open" && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 text-xs text-grid-green hover:text-grid-green"
                      onClick={() =>
                        onToggle(circuit.provider, "reset")
                      }
                    >
                      <Power className="w-3 h-3 mr-1" />
                      Reset
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 text-xs"
                    onClick={() =>
                      onToggle(
                        circuit.provider,
                        circuit.state === "open" ? "close" : "open"
                      )
                    }
                  >
                    {circuit.state === "open" ? (
                      <Power className="w-3 h-3 mr-1" />
                    ) : (
                      <PowerOff className="w-3 h-3 mr-1" />
                    )}
                    {circuit.state === "open" ? "Enable" : "Force Open"}
                  </Button>
                </div>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                <div>
                  <span className="text-muted-foreground">Failures: </span>
                  <span
                    className={`font-mono ${
                      circuit.failureCount > 3
                        ? "text-grid-red"
                        : circuit.failureCount > 0
                        ? "text-grid-yellow"
                        : ""
                    }`}
                  >
                    {circuit.failureCount}
                  </span>
                </div>
                <div>
                  <span className="text-muted-foreground">Successes: </span>
                  <span className="font-mono">{circuit.successCount}</span>
                </div>
                <div>
                  <span className="text-muted-foreground">Error Rate: </span>
                  <span
                    className={`font-mono ${
                      circuit.errorRate > 0.2
                        ? "text-grid-red"
                        : circuit.errorRate > 0.1
                        ? "text-grid-yellow"
                        : "text-grid-green"
                    }`}
                  >
                    {(circuit.errorRate * 100).toFixed(1)}%
                  </span>
                </div>
                <div>
                  <span className="text-muted-foreground">Avg Latency: </span>
                  <span
                    className={`font-mono ${
                      circuit.avgLatency > 3000
                        ? "text-grid-red"
                        : circuit.avgLatency > 1000
                        ? "text-grid-yellow"
                        : "text-grid-green"
                    }`}
                  >
                    {Math.round(circuit.avgLatency)}ms
                  </span>
                </div>
              </div>

              {circuit.lastFailure && (
                <div className="mt-2 text-xs text-muted-foreground">
                  Last failure: {TimeAgo(circuit.lastFailure)}
                </div>
              )}

              <Progress
                value={(1 - circuit.errorRate) * 100}
                className={`mt-2 h-1 ${
                  circuit.errorRate > 0.2
                    ? "[&>div]:bg-grid-red"
                    : circuit.errorRate > 0.1
                    ? "[&>div]:bg-grid-yellow"
                    : ""
                }`}
              />
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}

function QTableTab() {
  const [scope, setScope] = useState<"global" | "tenant">("global");
  const { data, refetch } = usePolling<{
    table: Record<string, number>;
    size: number;
  }>(
    `/api/qtable${scope === "tenant" ? "?orgId=default&environment=dev" : ""}`,
    15000,
    { table: {}, size: 0 }
  );

  const entries = Object.entries(data.table).sort((a, b) => b[1] - a[1]);

  // Group by task type
  const grouped: Record<string, Array<{ provider: string; value: number }>> = {};
  for (const [key, value] of entries) {
    const [taskType, provider] = key.split(":");
    if (!grouped[taskType]) grouped[taskType] = [];
    grouped[taskType].push({ provider, value });
  }

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Q-Table (Learned Routing Policy)"
        icon={<Brain className="w-4 h-4" />}
        badge={`${data.size} state-action pairs`}
        action={
          <div className="flex items-center gap-2">
            <Select value={scope} onValueChange={(v) => setScope(v as "global" | "tenant")}>
              <SelectTrigger className="w-32 h-7 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="global">Global</SelectItem>
                <SelectItem value="tenant">Tenant (default)</SelectItem>
              </SelectContent>
            </Select>
            <Button variant="ghost" size="sm" onClick={() => refetch()}>
              <RefreshCw className="w-3 h-3" />
            </Button>
          </div>
        }
      />

      {/* RL Info */}
      <Card className="bg-card/50 border-border/50">
        <CardContent className="p-3">
          <div className="text-xs text-muted-foreground space-y-1">
            <div>
              <span className="text-foreground font-semibold">Q(s,a)</span> =
              current estimated value of selecting provider for task type
            </div>
            <div>
              <span className="text-foreground font-semibold">Update:</span>{" "}
              Q_new = Q_old + α(Reward − Q_old) where α=0.1
            </div>
            <div>
              <span className="text-foreground font-semibold">Exploration:</span>{" "}
              ε-greedy with ε=0.1 (10% random exploration)
            </div>
          </div>
        </CardContent>
      </Card>

      {entries.length > 0 ? (
        <div className="space-y-4">
          {Object.entries(grouped).map(([taskType, providers]) => (
            <Card key={taskType} className="bg-card/50 border-border/50">
              <CardHeader className="pb-2 pt-3 px-4">
                <CardTitle className="text-xs font-semibold uppercase tracking-wider flex items-center gap-2">
                  <span className="text-primary">{taskType}</span>
                  <ChevronRight className="w-3 h-3 text-muted-foreground" />
                </CardTitle>
              </CardHeader>
              <CardContent className="px-4 pb-3">
                <div className="space-y-2">
                  {providers
                    .sort((a, b) => b.value - a.value)
                    .map(({ provider, value }) => (
                      <div
                        key={`${taskType}:${provider}`}
                        className="flex items-center gap-3"
                      >
                        <span className="text-xs font-mono text-muted-foreground w-20">
                          {provider}
                        </span>
                        <div className="flex-1">
                          <Progress
                            value={Math.max(0, Math.min(100, (value + 1) * 50))}
                            className="h-2"
                          />
                        </div>
                        <span
                          className={`text-xs font-mono w-12 text-right font-bold ${
                            value > 0
                              ? "text-grid-green"
                              : value < -0.3
                              ? "text-grid-red"
                              : "text-muted-foreground"
                          }`}
                        >
                          {value.toFixed(3)}
                        </span>
                      </div>
                    ))}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      ) : (
        <Card className="bg-card/50 border-border/50">
          <CardContent className="p-6 text-center text-muted-foreground text-sm">
            <Brain className="w-8 h-8 mx-auto mb-2 text-muted-foreground/30" />
            <div>Q-Table is empty</div>
            <div className="text-xs mt-1">
              The system will begin learning routing policies after processing
              inference requests.
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function MemoryTab() {
  const [testInput, setTestInput] = useState("");
  const [terminalLog, setTerminalLog] = useState<
    Array<{ time: string; msg: string; color: string }>
  >([]);

  const addLog = (msg: string, color: string = "text-muted-foreground") => {
    const time = new Date().toLocaleTimeString("en-US", { hour12: false });
    setTerminalLog((prev) => [...prev.slice(-50), { time, msg, color }]);
  };

  const testSTM = async () => {
    addLog("Testing STM (Short-Term Memory)...", "text-primary");
    try {
      // Add a test message
      await fetch("/api/memory", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "stm",
          sessionId: "test-session",
          role: "user",
          content: testInput || "Hello from the Grid test!",
        }),
      });
      addLog("  → STM write: OK", "text-grid-green");

      // Read back
      const res = await fetch(
        "/api/memory?type=stm&sessionId=test-session&limit=5"
      );
      const json = await res.json();
      if (json.success) {
        addLog(`  → STM read: ${json.data.length} messages retrieved`, "text-grid-green");
        json.data.forEach((m: any) => {
          addLog(`    [${m.role}] ${m.content.substring(0, 60)}...`, "text-muted-foreground");
        });
      }
    } catch (err: any) {
      addLog(`  → STM error: ${err.message}`, "text-grid-red");
    }
  };

  const clearSTM = async () => {
    try {
      await fetch("/api/memory?type=stm&sessionId=test-session", {
        method: "DELETE",
      });
      addLog("STM cleared for test-session", "text-grid-yellow");
    } catch {
      addLog("Failed to clear STM", "text-grid-red");
    }
  };

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Memory System"
        icon={<Database className="w-4 h-4" />}
        badge="STM + LTM"
      />

      {/* Architecture Info */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <Card className="bg-card/50 border-border/50">
          <CardHeader className="pb-2 pt-3 px-4">
            <CardTitle className="text-xs font-semibold uppercase tracking-wider flex items-center gap-2">
              <Zap className="w-3.5 h-3.5 text-primary" />
              Short-Term Memory (STM)
            </CardTitle>
          </CardHeader>
          <CardContent className="px-4 pb-3">
            <div className="text-xs text-muted-foreground space-y-1.5">
              <div>
                <span className="text-foreground">Database:</span> Upstash Redis
              </div>
              <div>
                <span className="text-foreground">Pattern:</span> Sliding Window
                (last 10 messages)
              </div>
              <div>
                <span className="text-foreground">TTL:</span> 24 hours
                inactivity
              </div>
              <div>
                <span className="text-foreground">Use Case:</span>{" "}
                Conversation history, current task context
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="bg-card/50 border-border/50">
          <CardHeader className="pb-2 pt-3 px-4">
            <CardTitle className="text-xs font-semibold uppercase tracking-wider flex items-center gap-2">
              <Globe className="w-3.5 h-3.5 text-grid-blue" />
              Long-Term Memory (LTM)
            </CardTitle>
          </CardHeader>
          <CardContent className="px-4 pb-3">
            <div className="text-xs text-muted-foreground space-y-1.5">
              <div>
                <span className="text-foreground">Database:</span> Pinecone
                (Serverless)
              </div>
              <div>
                <span className="text-foreground">Embedding:</span> Cohere v4,
                1024 dims, AWS Bedrock
              </div>
              <div>
                <span className="text-foreground">Search:</span> Semantic
                (cosine similarity)
              </div>
              <div>
                <span className="text-foreground">Use Case:</span> Persistent
                knowledge, codebases, documents
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Memory Test */}
      <Card className="bg-card/50 border-border/50">
        <CardHeader className="pb-2 pt-3 px-4">
          <CardTitle className="text-xs font-semibold uppercase tracking-wider">
            Memory Test Console
          </CardTitle>
        </CardHeader>
        <CardContent className="px-4 pb-3">
          <div className="flex gap-2 mb-3">
            <Input
              value={testInput}
              onChange={(e) => setTestInput(e.target.value)}
              placeholder="Enter test message..."
              className="h-8 text-xs font-mono"
              onKeyDown={(e) => e.key === "Enter" && testSTM()}
            />
            <Button size="sm" variant="secondary" onClick={testSTM} className="h-8">
              Write STM
            </Button>
            <Button size="sm" variant="ghost" onClick={clearSTM} className="h-8 text-xs">
              Clear
            </Button>
          </div>

          {terminalLog.length > 0 && (
            <div className="bg-black/40 rounded-md p-3 terminal-font terminal-scroll max-h-48 overflow-y-auto">
              {terminalLog.map((log, i) => (
                <div key={i} className="flex gap-2 whitespace-nowrap">
                  <span className="text-muted-foreground/50">[{log.time}]</span>
                  <span className={log.color}>{log.msg}</span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function TrustTab() {
  const { data: trustData } = usePolling<TrustData[]>(
    "/api/trust",
    30000,
    []
  );

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Tenant Trust Scoring"
        icon={<Users className="w-4 h-4" />}
        badge="Federated Learning"
      />

      {/* Trust Architecture */}
      <Card className="bg-card/50 border-border/50">
        <CardContent className="p-3">
          <div className="text-xs text-muted-foreground space-y-1">
            <div>
              <span className="text-foreground font-semibold">Formula:</span>{" "}
              trust = 0.35*stability + 0.25*snr + 0.25*alignment +
              0.15*(1-exploration)
            </div>
            <div>
              <span className="text-foreground font-semibold">Tiers:</span>{" "}
              Gold (≥0.85) → Standard (≥0.6) → Variable (≥0.3) → Risk
            </div>
            <div>
              <span className="text-foreground font-semibold">Purpose:</span>{" "}
              Determines tenant influence on global Q-table (Anti-Whale
              Protection)
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Tier Legend */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
        <Card className="bg-card/50 border-grid-green/20">
          <CardContent className="p-3 text-center">
            <div className="text-grid-green font-bold text-sm">Gold</div>
            <div className="text-[10px] text-muted-foreground">0.85 – 1.0</div>
            <div className="text-[10px] text-muted-foreground">0.9x pricing</div>
          </CardContent>
        </Card>
        <Card className="bg-card/50 border-grid-blue/20">
          <CardContent className="p-3 text-center">
            <div className="text-grid-blue font-bold text-sm">Standard</div>
            <div className="text-[10px] text-muted-foreground">0.60 – 0.85</div>
            <div className="text-[10px] text-muted-foreground">1.0x pricing</div>
          </CardContent>
        </Card>
        <Card className="bg-card/50 border-grid-yellow/20">
          <CardContent className="p-3 text-center">
            <div className="text-grid-yellow font-bold text-sm">Variable</div>
            <div className="text-[10px] text-muted-foreground">0.30 – 0.60</div>
            <div className="text-[10px] text-muted-foreground">1.5x pricing</div>
          </CardContent>
        </Card>
        <Card className="bg-card/50 border-grid-red/20">
          <CardContent className="p-3 text-center">
            <div className="text-grid-red font-bold text-sm">Risk</div>
            <div className="text-[10px] text-muted-foreground">0.00 – 0.30</div>
            <div className="text-[10px] text-muted-foreground">2.5x pricing</div>
          </CardContent>
        </Card>
      </div>

      {/* Tenant Trust Profiles */}
      {trustData.length > 0 ? (
        <div className="space-y-3">
          {trustData.map((tenant) => (
            <Card key={tenant.orgId} className="bg-card/50 border-border/50">
              <CardContent className="p-4">
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-2">
                    <Badge
                      variant="outline"
                      className={`text-xs font-mono ${
                        tenant.tier === "gold"
                          ? "border-grid-green/30 text-grid-green"
                          : tenant.tier === "standard"
                          ? "border-grid-blue/30 text-grid-blue"
                          : tenant.tier === "variable"
                          ? "border-grid-yellow/30 text-grid-yellow"
                          : "border-grid-red/30 text-grid-red"
                      }`}
                    >
                      {tenant.tier.toUpperCase()}
                    </Badge>
                    <span className="text-sm font-semibold font-mono">
                      {tenant.orgId}
                    </span>
                  </div>
                  <div className="text-2xl font-bold font-mono">
                    {tenant.trustScore.toFixed(3)}
                  </div>
                </div>

                <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-xs">
                  <div>
                    <div className="text-muted-foreground">Stability</div>
                    <Progress
                      value={tenant.stability * 100}
                      className="mt-1 h-1.5"
                    />
                    <div className="font-mono mt-0.5">
                      {tenant.stability.toFixed(3)}
                    </div>
                  </div>
                  <div>
                    <div className="text-muted-foreground">SNR</div>
                    <Progress
                      value={tenant.snr * 100}
                      className="mt-1 h-1.5"
                    />
                    <div className="font-mono mt-0.5">
                      {tenant.snr.toFixed(3)}
                    </div>
                  </div>
                  <div>
                    <div className="text-muted-foreground">Alignment</div>
                    <Progress
                      value={tenant.alignment * 100}
                      className="mt-1 h-1.5"
                    />
                    <div className="font-mono mt-0.5">
                      {tenant.alignment.toFixed(3)}
                    </div>
                  </div>
                  <div>
                    <div className="text-muted-foreground">Exploration</div>
                    <Progress
                      value={tenant.explorationRatio * 100}
                      className="mt-1 h-1.5"
                    />
                    <div className="font-mono mt-0.5">
                      {tenant.explorationRatio.toFixed(3)}
                    </div>
                  </div>
                  <div>
                    <div className="text-muted-foreground">Eff. Weight</div>
                    <div className="font-mono font-bold mt-1.5 text-sm">
                      {tenant.effectiveWeight.toFixed(3)}
                    </div>
                    <div className="text-muted-foreground">
                      {tenant.totalUpdates} updates
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      ) : (
        <Card className="bg-card/50 border-border/50">
          <CardContent className="p-6 text-center text-muted-foreground text-sm">
            No tenant trust data yet. Trust scores will be computed after
            sufficient telemetry is collected.
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function TerminalTab() {
  const [logs, setLogs] = useState<
    Array<{ time: string; level: string; msg: string }>
  >([]);
  const [command, setCommand] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scrollRef.current?.scrollTo(0, scrollRef.current.scrollHeight);
  }, [logs]);

  const addSystemLog = (level: string, msg: string) => {
    const time = new Date().toLocaleTimeString("en-US", { hour12: false });
    setLogs((prev) => [...prev, { time, level, msg }]);
  };

  const executeCommand = async (cmd: string) => {
    const trimmed = cmd.trim().toLowerCase();
    addSystemLog("INPUT", `$ ${cmd}`);

    if (trimmed === "help") {
      addSystemLog("INFO", "Available commands: help, status, providers, health, clear");
    } else if (trimmed === "status") {
      addSystemLog("INFO", "Fetching grid health...");
      try {
        const res = await fetch("/api/health");
        const json = await res.json();
        if (json.success) {
          addSystemLog(
            "OK",
            `Grid: ${json.data.status} | Providers: ${json.data.activeProviders}/${json.data.totalProviders} | Redis: ${json.data.redis ? "UP" : "DOWN"} | Turso: ${json.data.turso ? "UP" : "DOWN"}`
          );
        }
      } catch {
        addSystemLog("ERROR", "Failed to fetch health");
      }
    } else if (trimmed === "providers") {
      try {
        const res = await fetch("/api/providers");
        const json = await res.json();
        if (json.success) {
          json.data.forEach((p: any) => {
            addSystemLog(
              p.enabled ? "OK" : "WARN",
              `  ${p.id.padEnd(8)} | ${p.enabled ? "ACTIVE" : "DISABLED"} | Priority: ${p.priority} | Models: ${p.models.length}`
            );
          });
        }
      } catch {
        addSystemLog("ERROR", "Failed to fetch providers");
      }
    } else if (trimmed === "health") {
      try {
        const [healthRes, metricsRes] = await Promise.all([
          fetch("/api/health"),
          fetch("/api/metrics?period=1"),
        ]);
        const health = await healthRes.json();
        const metrics = await metricsRes.json();
        if (health.success && metrics.success) {
          addSystemLog("OK", `=== GRID HEALTH REPORT ===`);
          addSystemLog("INFO", `Status: ${health.data.status.toUpperCase()}`);
          addSystemLog("INFO", `Active Providers: ${health.data.activeProviders}/${health.data.totalProviders}`);
          addSystemLog("INFO", `Circuits Open: ${health.data.circuitBreakersOpen}`);
          addSystemLog("INFO", `Redis: ${health.data.redis ? "CONNECTED" : "DISCONNECTED"}`);
          addSystemLog("INFO", `Turso: ${health.data.turso ? "CONNECTED" : "DISCONNECTED"}`);
          addSystemLog("INFO", `Requests (1h): ${metrics.data.summary.totalRequests}`);
          addSystemLog("INFO", `Avg Latency: ${Math.round(metrics.data.summary.avgLatencyMs)}ms`);
          addSystemLog("INFO", `Total Cost: $${metrics.data.summary.totalCost.toFixed(4)}`);
          addSystemLog("OK", `========================`);
        }
      } catch {
        addSystemLog("ERROR", "Failed to generate report");
      }
    } else if (trimmed === "clear") {
      setLogs([]);
    } else {
      addSystemLog("ERROR", `Unknown command: ${cmd}. Type 'help' for available commands.`);
    }
  };

  const getLogLevelColor = (level: string) => {
    switch (level) {
      case "OK":
        return "text-grid-green";
      case "WARN":
        return "text-grid-yellow";
      case "ERROR":
        return "text-grid-red";
      case "INFO":
        return "text-muted-foreground";
      case "INPUT":
        return "text-primary";
      default:
        return "text-muted-foreground";
    }
  };

  return (
    <div className="space-y-4">
      <SectionHeader
        title="Grid Terminal"
        icon={<Terminal className="w-4 h-4" />}
        action={
          <Button
            variant="ghost"
            size="sm"
            className="text-xs"
            onClick={() => setLogs([])}
          >
            Clear
          </Button>
        }
      />

      <Card className="bg-black/60 border-border/50 overflow-hidden">
        {/* Terminal Header */}
        <div className="flex items-center gap-2 px-3 py-1.5 border-b border-border/30 bg-black/80">
          <div className="flex gap-1.5">
            <div className="w-2.5 h-2.5 rounded-full bg-grid-red/60" />
            <div className="w-2.5 h-2.5 rounded-full bg-grid-yellow/60" />
            <div className="w-2.5 h-2.5 rounded-full bg-grid-green/60" />
          </div>
          <span className="text-[10px] font-mono text-muted-foreground">
            agentic-os-grid — terminal
          </span>
        </div>

        {/* Terminal Output */}
        <div
          ref={scrollRef}
          className="p-3 min-h-[300px] max-h-[500px] overflow-y-auto terminal-font terminal-scroll"
        >
          {logs.length === 0 && (
            <div className="text-muted-foreground/30 animate-pulse">
              _WAITING FOR INPUT...
            </div>
          )}
          {logs.map((log, i) => (
            <div key={i} className="flex gap-2 whitespace-nowrap">
              <span className="text-muted-foreground/30">[{log.time}]</span>
              <span className={`font-bold ${getLogLevelColor(log.level)}`}>
                {log.level.padEnd(5)}:
              </span>
              <span className="text-foreground/80">{log.msg}</span>
            </div>
          ))}
        </div>

        {/* Terminal Input */}
        <div className="flex items-center gap-2 px-3 py-2 border-t border-border/30">
          <span className="text-primary text-xs font-mono">→</span>
          <input
            type="text"
            value={command}
            onChange={(e) => setCommand(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && command.trim()) {
                executeCommand(command);
                setCommand("");
              }
            }}
            placeholder="Type 'help' for commands..."
            className="flex-1 bg-transparent text-xs font-mono text-foreground outline-none placeholder:text-muted-foreground/30"
          />
        </div>
      </Card>
    </div>
  );
}

// ============================================================
// MAIN DASHBOARD
// ============================================================

export default function Dashboard() {
  const [activeTab, setActiveTab] = useState<TabId>("overview");
  const [providers, setProviders] = useState<ProviderData[]>([]);
  const [circuits, setCircuits] = useState<CircuitData[]>([]);
  // Client-only rendering flag (SSR-safe for "use client")
  const isMounted = typeof window !== 'undefined';

  // Fetch health
  const { data: health } = usePolling<HealthData>("/api/health", 15000, {
    status: "healthy",
    activeProviders: 0,
    totalProviders: 4,
    circuitBreakersOpen: 0,
    redis: false,
    turso: false,
  });

  // Fetch providers
  const { data: providerData } = usePolling<ProviderData[]>(
    "/api/providers",
    15000,
    []
  );

  // Fetch circuits
  const { data: circuitData } = usePolling<CircuitData[]>(
    "/api/circuit",
    15000,
    []
  );

  // Fetch metrics
  const { data: metricsData } = usePolling<{ summary: MetricsSummary; recent: any[] }>(
    "/api/metrics?orgId=default&period=24",
    30000,
    { summary: emptyMetrics(), recent: [] }
  );

  // Sync provider data to local state (used by toggle handlers)
  const syncedProviders = providerData.length > 0 ? providerData : providers;
  const syncedCircuits = circuitData.length > 0 ? circuitData : circuits;

  // Handler: Toggle provider
  const handleToggleProvider = async (id: string, enabled: boolean) => {
    try {
      await fetch("/api/providers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "toggle", id, enabled }),
      });
      setProviders((prev) =>
        prev.map((p) =>
          p.id === id ? { ...p, enabled, status: enabled ? "active" : "disabled" } : p
        )
      );
    } catch {
      // Error handled silently
    }
  };

  // Handler: Toggle circuit
  const handleToggleCircuit = async (provider: string, action: string) => {
    try {
      await fetch("/api/circuit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider, action }),
      });
      setCircuits((prev) =>
        prev.map((c) =>
          c.provider === provider
            ? { ...c, state: action === "reset" || action === "close" ? "closed" : "open" }
            : c
        )
      );
    } catch {
      // Error handled silently
    }
  };

  if (!isMounted) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-muted-foreground animate-pulse text-sm font-mono">
          INITIALIZING GRID...
        </div>
      </div>
    );
  }

  const metrics = metricsData?.summary || emptyMetrics();

  return (
    <div className="min-h-screen flex flex-col">
      {/* === HEADER === */}
      <header className="border-b border-border/50 bg-card/80 backdrop-blur-sm sticky top-0 z-50">
        <div className="max-w-[1400px] mx-auto px-4 py-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="text-2xl">⚡</div>
              <div>
                <h1 className="text-sm font-bold uppercase tracking-wider flex items-center gap-2">
                  <span className="text-primary">Agentic OS</span>
                  <span className="text-muted-foreground font-normal">Grid</span>
                </h1>
                <div className="text-[10px] text-muted-foreground tracking-widest uppercase">
                  Intelligence Distribution Control Plane
                </div>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <div className="flex items-center gap-1.5">
                <StatusDot status={health.status} />
                <span className="text-xs font-mono text-muted-foreground hidden sm:inline">
                  {health.status.toUpperCase()}
                </span>
              </div>
              <Separator orientation="vertical" className="h-4" />
              <span className="text-[10px] font-mono text-muted-foreground hidden md:inline">
                {health.activeProviders}/{health.totalProviders} PROVIDERS
              </span>
              <Separator orientation="vertical" className="h-4" />
              <div className="flex items-center gap-1">
                <span className={`text-[10px] font-mono ${health.redis ? "text-grid-green" : "text-grid-red"}`}>
                  R
                </span>
                <span className={`text-[10px] font-mono ${health.turso ? "text-grid-green" : "text-grid-red"}`}>
                  T
                </span>
                <span className="text-[10px] font-mono text-muted-foreground">
                  P
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Tab Bar */}
        <div className="accent-line" />
        <div className="max-w-[1400px] mx-auto px-4">
          <div className="flex gap-0 overflow-x-auto">
            {TABS.map((tab) => (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`grid-tab whitespace-nowrap ${
                  activeTab === tab.id ? "grid-tab-active" : ""
                }`}
              >
                <div className="flex items-center gap-1.5">
                  {tab.icon}
                  <span>{tab.label}</span>
                </div>
              </button>
            ))}
          </div>
        </div>
      </header>

      {/* === MAIN CONTENT === */}
      <main className="flex-1 max-w-[1400px] w-full mx-auto px-4 py-6">
        {activeTab === "overview" && (
          <OverviewTab
            health={health}
            providers={syncedProviders}
            metrics={metrics}
          />
        )}
        {activeTab === "providers" && (
          <ProvidersTab providers={syncedProviders} onToggle={handleToggleProvider} />
        )}
        {activeTab === "metrics" && <MetricsTab metrics={metrics} />}
        {activeTab === "circuit" && (
          <CircuitTab circuits={syncedCircuits} onToggle={handleToggleCircuit} />
        )}
        {activeTab === "qtable" && <QTableTab />}
        {activeTab === "memory" && <MemoryTab />}
        {activeTab === "trust" && <TrustTab />}
        {activeTab === "terminal" && <TerminalTab />}
      </main>

      {/* === FOOTER === */}
      <footer className="border-t border-border/50 bg-card/80 backdrop-blur-sm mt-auto">
        <div className="max-w-[1400px] mx-auto px-4 py-3">
          <div className="flex items-center justify-between text-[10px] font-mono text-muted-foreground">
            <div className="flex items-center gap-3">
              <span>AGENTIC OS GRID v1.0</span>
              <Separator orientation="vertical" className="h-3" />
              <span>RL Router · Q-Table v1.1 · Multi-Tenant</span>
            </div>
            <div className="flex items-center gap-3">
              <span>α=0.1 · ε=0.1</span>
              <Separator orientation="vertical" className="h-3" />
              <span className="text-muted-foreground/50">
                Regulated Intelligence Distribution Grid
              </span>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}

function emptyMetrics(): MetricsSummary {
  return {
    totalRequests: 0,
    successfulRequests: 0,
    failedRequests: 0,
    avgLatencyMs: 0,
    totalCost: 0,
    totalTokensIn: 0,
    totalTokensOut: 0,
    providerBreakdown: {},
    taskTypeBreakdown: {},
  };
}
