import { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from 'recharts';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8010';
const BIN_ID = 'bin-001';
const PIE_COLORS = ['#ff6b6b', '#4dabf7', '#ffd43b', '#845ef7', '#20c997', '#ff922b', '#f06595', '#66d9e8'];
const TREND_COLORS = ['#ef4444', '#3b82f6', '#22c55e', '#f59e0b', '#a855f7', '#06b6d4', '#e11d48'];

const pieLabel = ({ name, percent }) => `${name} ${(percent * 100).toFixed(1)}%`;

function Heatmap({ data }) {
  const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const maxValue = data.reduce((max, row) => Math.max(max, row.value), 0) || 1;

  const getColor = (value) => {
    const ratio = value / maxValue;
    const alpha = 0.12 + ratio * 0.88;
    return `rgba(63, 224, 143, ${alpha.toFixed(3)})`;
  };

  return (
    <div className="overflow-x-auto">
      <div className="min-w-[760px]">
        <div className="mb-2 grid grid-cols-[60px_repeat(24,minmax(20px,1fr))] gap-1 text-[10px] text-forest-300/65">
          <span />
          {Array.from({ length: 24 }).map((_, hour) => (
            <span key={`h-${hour}`} className="text-center">{hour}</span>
          ))}
        </div>
        {days.map((day) => (
          <div key={day} className="grid grid-cols-[60px_repeat(24,minmax(20px,1fr))] gap-1 py-0.5">
            <span className="text-xs text-forest-300/75">{day}</span>
            {Array.from({ length: 24 }).map((_, hour) => {
              const cell = data.find((d) => d.day === day && d.hour === hour) || { value: 0 };
              return (
                <div
                  key={`${day}-${hour}`}
                  className="flex h-5 items-center justify-center rounded text-[9px] font-semibold text-black"
                  style={{ backgroundColor: getColor(cell.value) }}
                  title={`${day} ${hour}:00 -> ${cell.value}`}
                >
                  {cell.value > 0 ? cell.value : ''}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

export default function AnalyticsPage({ token }) {
  const [analytics, setAnalytics] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const fetchAnalytics = async () => {
    setLoading(true);
    setError('');
    try {
      const response = await fetch(`${API_BASE_URL}/analytics?bin_id=${encodeURIComponent(BIN_ID)}`, {
        headers: {
          Authorization: `Bearer ${token}`
        }
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.detail || 'Could not load analytics');
      }
      setAnalytics(data.analytics || null);
    } catch (err) {
      setError(err.message || 'Failed to load analytics');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAnalytics();
  }, []);

  return (
    <section className="animate-floatIn rounded-2xl border border-forest-300/25 bg-black p-5 shadow-sm">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl tracking-[0.1em]">Analytics</h2>
          <p className="mt-1 font-body text-sm text-forest-300/70">Meaningful waste insights from Supabase logs</p>
        </div>
        <button
          onClick={fetchAnalytics}
          disabled={loading}
          className="rounded-lg border border-forest-300/40 bg-forest-900 px-3 py-1.5 text-sm transition hover:bg-forest-700 disabled:opacity-60"
        >
          {loading ? 'Refreshing...' : 'Refresh'}
        </button>
      </div>

      {error ? <p className="mt-3 text-sm text-red-300">{error}</p> : null}

      {analytics ? (
        <>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-forest-300/20 bg-forest-900/40 p-3">
              <p className="text-xs text-forest-300/70">Total Items Today</p>
              <p className="text-2xl font-display">{analytics.kpis.total_items_today}</p>
            </div>
            <div className="rounded-xl border border-forest-300/20 bg-forest-900/40 p-3">
              <p className="text-xs text-forest-300/70">Organic %</p>
              <p className="text-2xl font-display">{analytics.kpis.organic_percent}%</p>
            </div>
            <div className="rounded-xl border border-forest-300/20 bg-forest-900/40 p-3">
              <p className="text-xs text-forest-300/70">Last Emptied</p>
              <p className="text-sm font-body">{analytics.kpis.last_emptied_time || 'N/A'}</p>
            </div>
            <div className="rounded-xl border border-forest-300/20 bg-forest-900/40 p-3">
              <p className="text-xs text-forest-300/70">Inorganic %</p>
              <p className="text-2xl font-display">{analytics.kpis.inorganic_percent}%</p>
            </div>
          </div>

          <div className="mt-5 grid gap-4 lg:grid-cols-2">
            <article className="rounded-xl border border-forest-300/20 bg-forest-900/35 p-3">
              <p className="mb-2 font-display text-sm">Waste Distribution</p>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={analytics.waste_distribution} dataKey="value" nameKey="name" outerRadius={88} label={pieLabel}>
                      {analytics.waste_distribution.map((entry, idx) => (
                        <Cell key={`${entry.name}-${idx}`} fill={PIE_COLORS[idx % PIE_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip />
                    <Legend />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            </article>

            <article className="rounded-xl border border-forest-300/20 bg-forest-900/35 p-3">
              <p className="mb-2 font-display text-sm">Organic vs Inorganic</p>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={analytics.organic_vs_inorganic} dataKey="value" nameKey="name" outerRadius={88} label={pieLabel}>
                      <Cell fill="#22c55e" />
                      <Cell fill="#f97316" />
                    </Pie>
                    <Tooltip />
                    <Legend />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            </article>

            <article className="rounded-xl border border-forest-300/20 bg-forest-900/35 p-3 lg:col-span-2">
              <p className="mb-2 font-display text-sm">Waste Over Time</p>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={analytics.waste_over_time}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(120,220,170,0.15)" />
                    <XAxis dataKey="date" label={{ value: 'Date', position: 'insideBottom', offset: -2 }} />
                    <YAxis label={{ value: 'Items', angle: -90, position: 'insideLeft' }} />
                    <Tooltip />
                    <Legend />
                    <Line type="monotone" dataKey="total" stroke="#49dd93" strokeWidth={2} dot={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </article>

            <article className="rounded-xl border border-forest-300/20 bg-forest-900/35 p-3 lg:col-span-2">
              <p className="mb-2 font-display text-sm">Waste Type Trend</p>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={analytics.waste_type_trend}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(120,220,170,0.15)" />
                    <XAxis dataKey="date" label={{ value: 'Date', position: 'insideBottom', offset: -2 }} />
                    <YAxis label={{ value: 'Count', angle: -90, position: 'insideLeft' }} />
                    <Tooltip />
                    <Legend />
                    {(analytics.available_types || []).map((name, idx) => (
                      <Line key={name} type="monotone" dataKey={name} stroke={TREND_COLORS[idx % TREND_COLORS.length]} strokeWidth={2} dot={false} />
                    ))}
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </article>

            <article className="rounded-xl border border-forest-300/20 bg-forest-900/35 p-3 lg:col-span-2">
              <p className="mb-2 font-display text-sm">Bin Fill Over Time</p>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={analytics.fill_level_over_time}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(120,220,170,0.15)" />
                    <XAxis dataKey="timestamp" tick={{ fontSize: 10 }} label={{ value: 'Time', position: 'insideBottom', offset: -2 }} />
                    <YAxis label={{ value: 'Fill Level', angle: -90, position: 'insideLeft' }} />
                    <Tooltip />
                    <Line type="monotone" dataKey="fill_level" stroke="#91f1be" strokeWidth={2} dot={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </article>

            <article className="rounded-xl border border-forest-300/20 bg-forest-900/35 p-3">
              <p className="mb-2 font-display text-sm">Waste Per Cycle</p>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={analytics.waste_per_cycle}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(120,220,170,0.15)" />
                    <XAxis dataKey="cycle" label={{ value: 'Cycle', position: 'insideBottom', offset: -2 }} />
                    <YAxis label={{ value: 'Waste Count', angle: -90, position: 'insideLeft' }} />
                    <Tooltip />
                    <Bar dataKey="count" fill="#3dd68d" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </article>

            <article className="rounded-xl border border-forest-300/20 bg-forest-900/35 p-3">
              <p className="mb-2 font-display text-sm">Time To Fill Bin (Hours)</p>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={analytics.time_to_fill_bin}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(120,220,170,0.15)" />
                    <XAxis dataKey="cycle" label={{ value: 'Cycle', position: 'insideBottom', offset: -2 }} />
                    <YAxis label={{ value: 'Hours', angle: -90, position: 'insideLeft' }} />
                    <Tooltip />
                    <Bar dataKey="hours" fill="#7ce8b0" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </article>

            <article className="rounded-xl border border-forest-300/20 bg-forest-900/35 p-3 lg:col-span-2">
              <p className="mb-2 font-display text-sm">Waste Frequency Heatmap (Hour vs Day)</p>
              <Heatmap data={analytics.frequency_heatmap || []} />
            </article>
          </div>
        </>
      ) : (
        <p className="mt-3 text-sm text-forest-300/65">No analytics data yet.</p>
      )}
    </section>
  );
}
