import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { BarChart3 } from 'lucide-react';
import { useTheme } from '../context/ThemeContext.tsx';
import type { AnalyticsSummary } from '../types/examnexus.ts';

interface Props {
  analytics: AnalyticsSummary;
  scopeLabel?: string;
}

export function AnalyticsCharts({ analytics, scopeLabel = 'Performance' }: Props) {
  const { theme } = useTheme();
  const axisStroke = theme === 'light' ? '#475569' : '#94a3b8';
  const gridStroke = theme === 'light' ? 'rgba(15,23,42,0.09)' : 'rgba(255,255,255,0.06)';
  const tooltipStyle =
    theme === 'light'
      ? {
          backgroundColor: '#ffffff',
          border: '1px solid rgba(15,23,42,0.14)',
          borderRadius: '12px',
          fontSize: '12px',
          color: '#0f172a',
        }
      : {
          backgroundColor: '#091124',
          border: '1px solid rgba(255,255,255,0.12)',
          borderRadius: '12px',
          fontSize: '12px',
          color: '#f8fafc',
        };

  if (analytics.completedAttempts === 0) {
    return (
      <div className="liquid-glass rounded-2xl p-10 text-center space-y-3">
        <BarChart3 className="w-8 h-8 text-cyan-300/70 mx-auto" />
        <h3 className="font-display text-lg font-semibold text-white">
          No Completed Attempts Yet
        </h3>
        <p className="text-sm text-slate-400 max-w-md mx-auto">
          {scopeLabel} charts are computed strictly from real submitted examinations. Complete at
          least one exam attempt to populate score distributions, progression trends, and topic
          mastery analytics.
        </p>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      {/* Score Progression Trend */}
      <div className="liquid-glass rounded-2xl p-6 space-y-4">
        <div className="flex items-baseline justify-between gap-4">
          <div>
            <h3 className="font-display text-base font-semibold text-white">
              Score Progression Trend
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Recent {analytics.recentTrend.length} completed attempt(s)
            </p>
          </div>
          <span className="font-mono text-sm text-cyan-300 tabular-nums">
            Avg {analytics.averageScore}%
          </span>
        </div>

        <div className="h-60 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart
              data={analytics.recentTrend}
              margin={{ top: 8, right: 12, left: -16, bottom: 0 }}
            >
              <defs>
                <linearGradient id="scoreAreaGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#22d3ee" stopOpacity={0.35} />
                  <stop offset="95%" stopColor="#3b82f6" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
              <XAxis
                dataKey="label"
                stroke={axisStroke}
                fontSize={12}
                tickLine={false}
                axisLine={false}
              />
              <YAxis
                domain={[0, 100]}
                stroke={axisStroke}
                fontSize={12}
                tickLine={false}
                axisLine={false}
                unit="%"
              />
              <Tooltip contentStyle={tooltipStyle} />
              <Area
                type="monotone"
                dataKey="score"
                name="Score"
                stroke="#22d3ee"
                strokeWidth={2}
                fill="url(#scoreAreaGrad)"
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Score Distribution */}
      <div className="liquid-glass rounded-2xl p-6 space-y-4">
        <div className="flex items-baseline justify-between gap-4">
          <div>
            <h3 className="font-display text-base font-semibold text-white">Score Distribution</h3>
            <p className="text-xs text-slate-400 mt-0.5">Attempt count by performance band</p>
          </div>
          <span className="font-mono text-sm text-violet-300 tabular-nums">
            Pass {analytics.passRate}%
          </span>
        </div>

        <div className="h-60 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={analytics.scoreDistribution}
              margin={{ top: 8, right: 12, left: -16, bottom: 0 }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
              <XAxis
                dataKey="range"
                stroke={axisStroke}
                fontSize={12}
                tickLine={false}
                axisLine={false}
              />
              <YAxis
                allowDecimals={false}
                stroke={axisStroke}
                fontSize={12}
                tickLine={false}
                axisLine={false}
              />
              <Tooltip contentStyle={tooltipStyle} />
              <Bar dataKey="count" name="Attempts" fill="#8b5cf6" radius={[6, 6, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Topic Mastery Breakdown */}
      <div className="liquid-glass rounded-2xl p-6 space-y-4 lg:col-span-2">
        <div className="flex flex-wrap items-baseline justify-between gap-4">
          <div>
            <h3 className="font-display text-base font-semibold text-white">
              Topic Mastery Breakdown
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Sorted from lowest to highest accuracy to highlight adaptive study priorities
            </p>
          </div>
          <span className="text-xs text-slate-400">
            Recommended next tier:{' '}
            <strong className="text-cyan-300 capitalize">{analytics.recommendedDifficulty}</strong>
          </span>
        </div>

        {analytics.topicMastery.length === 0 ? (
          <p className="text-sm text-slate-400 py-4">
            Topic-level scores will appear as questions with topic tags are graded.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-4 pt-1">
            {analytics.topicMastery.map((item) => {
              const barColor =
                item.accuracy >= 80
                  ? 'bg-emerald-400'
                  : item.accuracy >= 65
                    ? 'bg-cyan-400'
                    : 'bg-amber-400';
              const statusText =
                item.accuracy >= 80
                  ? 'Mastered'
                  : item.accuracy >= 65
                    ? 'Developing'
                    : 'Focus Needed';
              return (
                <div key={item.topic} className="space-y-1.5">
                  <div className="flex items-center justify-between gap-3 text-sm">
                    <span className="text-slate-100 font-medium truncate">{item.topic}</span>
                    <span className="font-mono text-xs text-slate-300 tabular-nums shrink-0">
                      {item.accuracy}% · {statusText}
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-white/[0.07] overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-300 ${barColor}`}
                      style={{ width: `${Math.min(100, Math.max(2, item.accuracy))}%` }}
                    />
                  </div>
                  <div className="text-xs text-slate-400 tabular-nums">
                    {item.earned} / {item.possible} pts across {item.attempts} graded session(s)
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
