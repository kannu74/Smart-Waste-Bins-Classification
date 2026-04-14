import { useEffect, useMemo, useState } from 'react';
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
import Header from '../components/Header';
import Footer from '../components/Footer';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8010';
const BIN_ID = 'bin-001';

const PIE_COLORS = ['#3fe08f', '#1ab56a', '#8de7b9', '#58c88d', '#257d52', '#a5f0cb'];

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
                  className="h-5 rounded"
                  style={{ backgroundColor: getColor(cell.value) }}
                  title={`${day} ${hour}:00 -> ${cell.value}`}
                />
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
}

export default function DashboardPage({ onLogout }) {
  const [items, setItems] = useState([]);
  // Multi-select: store array of selected ids
  const [selectedIds, setSelectedIds] = useState([]);
  const [isRunning, setIsRunning] = useState(false);
  const [showResults, setShowResults] = useState(false);
  const [error, setError] = useState('');
  const [results, setResults] = useState([]);
  // Track items thrown into trash (by id)
  const [trashIds, setTrashIds] = useState([]);
  const [analytics, setAnalytics] = useState(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [analyticsError, setAnalyticsError] = useState('');
  const [chatInput, setChatInput] = useState('');
  const [chatLoading, setChatLoading] = useState(false);
  const [chatMessages, setChatMessages] = useState([
    {
      role: 'assistant',
      text: 'Ask me about waste trends, bin fill, organic vs inorganic, or empty events.'
    }
  ]);

  useEffect(() => {
    let mounted = true;

    const shuffle = (array) => {
      // Fisher-Yates shuffle
      let arr = array.slice();
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
      }
      return arr;
    };

    const loadSamples = async () => {
      try {
        const response = await fetch('/default-trash/manifest.json');
        if (!response.ok) {
          return;
        }
        let data = await response.json();
        if (mounted && Array.isArray(data)) {
          // Shuffle and limit to 30
          data = shuffle(data).slice(0, 30);
          const prepared = data.map((item, index) => ({
            id: `trash-${index + 1}`,
            category: item.category,
            name: `Trash ${index + 1}`,
            url: item.url,
            status: 'idle'
          }));
          setItems(prepared);
          setSelectedIds([]);
        }
      } catch {
        // Keep UI functional even if sample manifest is missing.
      }
    };

    loadSamples();
    return () => {
      mounted = false;
    };
  }, []);

  // Selected items (multi-select)
  const selectedItems = useMemo(() => {
    return items.filter((item) => selectedIds.includes(item.id));
  }, [items, selectedIds]);

  // Number of items in trash
  const trashCount = trashIds.length;
  // Number of processed items (for progress bar)
  const processedCount = useMemo(() => {
    return trashIds.length;
  }, [trashIds]);

  const canShowResults = useMemo(() => {
    return !isRunning && trashIds.length > 0;
  }, [isRunning, trashIds.length]);

  // No grouping needed, just show items as a flat array
  const flatItems = items;

  const sleep = (ms) => new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

  const runPredictForItem = async (item) => {
    const imageResponse = await fetch(item.url);
    if (!imageResponse.ok) {
      throw new Error(`Could not load ${item.name}`);
    }

    const blob = await imageResponse.blob();
    const file = new File([blob], item.name, { type: blob.type || 'image/jpeg' });

    const formData = new FormData();
    formData.append('file', file);
    formData.append('bin_id', BIN_ID);

    const predictResponse = await fetch(`${API_BASE_URL}/predict`, {
      method: 'POST',
      body: formData
    });
    if (!predictResponse.ok) {
      throw new Error('Prediction failed');
    }

    const data = await predictResponse.json();
    return {
      id: item.id,
      name: item.name,
      sourceCategory: item.category,
      predictedClass: data.class,
      confidence: Number(data.confidence || 0),
      image: data.image_base64 ? `data:image/jpeg;base64,${data.image_base64}` : item.url
    };
  };

  // Throw selected items into trash (append, not replace)
  const onThrowSelected = async () => {
    if (selectedIds.length === 0 || isRunning) {
      return;
    }
    setIsRunning(true);
    setShowResults(false);
    setError('');
    // Only process items not already in trash
    const toThrow = items.filter((item) => selectedIds.includes(item.id) && !trashIds.includes(item.id));
    for (const item of toThrow) {
      setItems((prev) => prev.map((current) => (current.id === item.id ? { ...current, status: 'throwing' } : current)));
      await sleep(650);
      try {
        const result = await runPredictForItem(item);
        setResults((prev) => [...prev, result]);
        setItems((prev) => prev.map((current) => (current.id === item.id ? { ...current, status: 'done' } : current)));
        setTrashIds((prev) => [...prev, item.id]);
      } catch {
        setResults((prev) => [
          ...prev,
          {
            id: item.id,
            name: item.name,
            sourceCategory: item.category,
            predictedClass: 'Error',
            confidence: 0,
            image: item.url
          }
        ]);
        setItems((prev) => prev.map((current) => (current.id === item.id ? { ...current, status: 'error' } : current)));
        setTrashIds((prev) => [...prev, item.id]);
      }
      await sleep(140);
    }
    setIsRunning(false);
    // Deselect after throw
    setSelectedIds([]);
    fetchAnalytics();
  };

  const fetchAnalytics = async () => {
    setAnalyticsLoading(true);
    setAnalyticsError('');
    try {
      const response = await fetch(`${API_BASE_URL}/analytics?bin_id=${encodeURIComponent(BIN_ID)}`);
      if (!response.ok) {
        throw new Error('Could not load analytics');
      }
      const data = await response.json();
      setAnalytics(data.analytics || null);
    } catch (err) {
      setAnalyticsError(err.message || 'Failed to load analytics');
    } finally {
      setAnalyticsLoading(false);
    }
  };

  const onEmptyBin = async () => {
    try {
      const response = await fetch(`${API_BASE_URL}/bin/empty`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bin_id: BIN_ID })
      });
      if (!response.ok) {
        throw new Error('Failed to log empty event');
      }
      setTrashIds([]);
      setItems((prev) => prev.map((item) => ({ ...item, status: 'idle' })));
      fetchAnalytics();
    } catch (err) {
      setError(err.message || 'Could not empty bin');
    }
  };

  const onAskChatbot = async (event) => {
    event.preventDefault();
    const question = chatInput.trim();
    if (!question || chatLoading) {
      return;
    }

    setChatLoading(true);
    setChatMessages((prev) => [...prev, { role: 'user', text: question }]);
    setChatInput('');

    try {
      const response = await fetch(`${API_BASE_URL}/chatbot/query`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question, bin_id: BIN_ID })
      });
      if (!response.ok) {
        throw new Error('Chatbot request failed');
      }
      const data = await response.json();
      const citations = Array.isArray(data.citations)
        ? data.citations.slice(0, 3).map((c) => c.text).join(' | ')
        : '';
      const finalText = citations ? `${data.answer}\nSources: ${citations}` : data.answer;
      setChatMessages((prev) => [...prev, { role: 'assistant', text: finalText }]);
    } catch (err) {
      setChatMessages((prev) => [...prev, { role: 'assistant', text: err.message || 'Failed to answer' }]);
    } finally {
      setChatLoading(false);
    }
  };

  useEffect(() => {
    fetchAnalytics();
  }, []);

  return (
    <div className="relative flex min-h-screen flex-col text-forest-300">
      <Header onLogout={onLogout} />

      <main className="mx-auto w-full max-w-7xl px-4 py-6 md:px-6">
        <section className="grid gap-6 md:grid-cols-[1fr_280px]">
          <div className="animate-floatIn rounded-2xl border border-forest-300/25 bg-forest-900/75 p-5 shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-xl tracking-[0.1em]">Trash Wall</h2>
                <p className="mt-1 font-body text-sm text-forest-300/70">Click an image to select. Then click Throw Into Trash to process all images one by one.</p>
              </div>
              <div className="text-right">
                <p className="font-display text-xs tracking-[0.08em] text-forest-300/80">IN TRASH</p>
                <p className="font-body text-sm">{trashCount}</p>
              </div>
            </div>

            <div className="mt-4">
              <div className="grid grid-cols-5 gap-2 md:grid-cols-10">
                {flatItems.map((item, idx) => {
                  const isSelected = selectedIds.includes(item.id);
                  const isDisabled = trashIds.includes(item.id);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      disabled={isDisabled}
                      onClick={() => {
                        setSelectedIds((prev) =>
                          isSelected ? prev.filter((id) => id !== item.id) : [...prev, item.id]
                        );
                      }}
                      className={`relative overflow-hidden rounded-md border transition ${isSelected ? 'border-forest-300 ring-2 ring-forest-300' : 'border-forest-300/25'} ${item.status === 'done' || item.status === 'error' ? 'opacity-20' : ''} ${item.status === 'throwing' ? 'throw-to-bin' : ''} ${isDisabled ? 'cursor-not-allowed opacity-40' : ''}`}
                      title={item.name}
                    >
                      <img src={item.url} alt={item.name} className="h-14 w-full object-cover" loading="lazy" />
                      <span className="absolute left-1 bottom-1 rounded bg-forest-900/80 px-1.5 py-0.5 text-xs font-bold text-forest-300/90">{item.name}</span>
                      {isSelected && <span className="absolute right-1 top-1 h-3 w-3 rounded-full bg-forest-300/80 border border-white" />}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="mt-5 flex flex-wrap gap-3">
              <button
                onClick={onThrowSelected}
                disabled={isRunning || selectedIds.length === 0}
                className="rounded-lg border border-forest-300/50 bg-forest-700 px-4 py-2 font-body transition hover:bg-forest-500 disabled:cursor-not-allowed disabled:opacity-55"
              >
                {isRunning ? 'Throwing + Analyzing...' : 'Throw Into Trash'}
              </button>
              <button
                onClick={onEmptyBin}
                className="rounded-lg border border-amber-300/40 bg-amber-900/40 px-4 py-2 font-body transition hover:bg-amber-800/50"
              >
                Empty Bin
              </button>
              <button
                onClick={() => setShowResults(true)}
                disabled={!canShowResults}
                className="rounded-lg border border-forest-300/40 bg-forest-800/70 px-4 py-2 font-body transition hover:bg-forest-700 disabled:cursor-not-allowed disabled:opacity-55"
              >
                Show Results
              </button>
            </div>

            {error ? <p className="mt-3 font-body text-sm text-red-300">{error}</p> : null}
          </div>

          <aside className="animate-floatIn rounded-2xl border border-forest-300/25 bg-forest-900/80 p-5 shadow-sm [animation-delay:120ms]">
            <h3 className="font-display text-lg tracking-[0.1em]">Smart Dustbin</h3>
            <div className="mt-4 rounded-xl border border-forest-300/30 bg-forest-800/60 p-4 text-center relative">
              {/* Camera with blinking red dot */}
              <div className="absolute left-1/2 top-0 -translate-x-1/2 -translate-y-1/2 flex flex-col items-center">
                <div className="relative flex items-center justify-center">
                  <div className="h-7 w-12 rounded-t-lg bg-gray-700 border-2 border-gray-400 flex items-center justify-center">
                    <div className="h-2 w-2 rounded-full bg-red-600 animate-blink border-2 border-white ml-2" title="Camera recording" />
                  </div>
                </div>
                <div className="h-1 w-6 bg-gray-500 rounded-b" />
              </div>
              {/* Trash can body */}
              <div className={`mx-auto flex h-40 w-36 items-end justify-center rounded-t-[18px] border-2 border-forest-300/40 bg-forest-800 ${isRunning ? 'animate-pulse' : ''} relative`}>
                <div className="mb-4 h-24 w-24 rounded-full border border-forest-300/35 bg-forest-900/80 shadow-inner" />
              </div>
              <p className="mt-3 font-display text-xs tracking-[0.08em] text-forest-300/80">DUSTBIN STATUS</p>
              <p className="mt-1 font-body text-sm">{isRunning ? 'Receiving trash...' : 'Ready'}</p>
              <p className="mt-1 font-body text-xs text-forest-300/70">Items in trash: <span className="font-bold">{trashCount}</span></p>
            </div>

            <div className="mt-4 rounded-xl border border-forest-300/20 bg-forest-800/45 p-3">
              <p className="font-display text-xs tracking-[0.08em] text-forest-300/85">SELECTED IMAGE{selectedIds.length > 1 ? 'S' : ''}</p>
              {selectedItems.length > 0 ? (
                <div className="flex flex-wrap gap-2 mt-2">
                  {selectedItems.map((item) => (
                    <img key={item.id} src={item.url} alt="Selected trash" className="h-16 w-16 rounded-md object-cover" />
                  ))}
                </div>
              ) : (
                <p className="mt-2 font-body text-xs text-forest-300/60">No image selected</p>
              )}
            </div>
          </aside>
        </section>

        {showResults ? (
          <section className="mt-6 animate-floatIn rounded-2xl border border-forest-300/25 bg-forest-900/75 p-5 shadow-sm [animation-delay:200ms]">
            <h2 className="font-display text-xl tracking-[0.1em]">Final Predicted Output</h2>
            <p className="mt-1 font-body text-sm text-forest-300/70">Predictions for all items thrown into trash.</p>
            <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {results.map((resultItem) => (
                <article key={resultItem.id} className="rounded-xl border border-forest-300/25 bg-forest-800/60 p-3">
                  <img src={resultItem.image} alt={resultItem.name} className="h-28 w-full rounded-md object-cover" />
                  <p className="mt-2 truncate font-body text-xs text-forest-300/75">{resultItem.name}</p>
                  <p className="font-display text-sm">{resultItem.predictedClass}</p>
                  <p className="font-body text-xs text-forest-300/75">{(resultItem.confidence * 100).toFixed(2)}%</p>
                </article>
              ))}
            </div>
          </section>
        ) : null}

        <section className="mt-6 animate-floatIn rounded-2xl border border-forest-300/25 bg-forest-900/75 p-5 shadow-sm">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-xl tracking-[0.1em]">Analytics</h2>
              <p className="mt-1 font-body text-sm text-forest-300/70">Supabase-driven insights from waste logs and bin events.</p>
            </div>
            <button
              onClick={fetchAnalytics}
              disabled={analyticsLoading}
              className="rounded-lg border border-forest-300/40 bg-forest-800/70 px-3 py-1.5 text-sm transition hover:bg-forest-700 disabled:opacity-60"
            >
              {analyticsLoading ? 'Refreshing...' : 'Refresh'}
            </button>
          </div>

          {analyticsError ? <p className="mt-3 text-sm text-red-300">{analyticsError}</p> : null}

          {analytics ? (
            <>
              <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-xl border border-forest-300/20 bg-forest-800/50 p-3">
                  <p className="text-xs text-forest-300/70">Total Items Today</p>
                  <p className="text-2xl font-display">{analytics.kpis.total_items_today}</p>
                </div>
                <div className="rounded-xl border border-forest-300/20 bg-forest-800/50 p-3">
                  <p className="text-xs text-forest-300/70">Organic %</p>
                  <p className="text-2xl font-display">{analytics.kpis.organic_percent}%</p>
                </div>
                <div className="rounded-xl border border-forest-300/20 bg-forest-800/50 p-3">
                  <p className="text-xs text-forest-300/70">Last Emptied</p>
                  <p className="text-sm font-body">{analytics.kpis.last_emptied_time || 'N/A'}</p>
                </div>
                <div className="rounded-xl border border-forest-300/20 bg-forest-800/50 p-3">
                  <p className="text-xs text-forest-300/70">Current Bin Fill</p>
                  <p className="text-2xl font-display">{analytics.kpis.current_bin_fill}</p>
                </div>
              </div>

              <div className="mt-5 grid gap-4 lg:grid-cols-2">
                <article className="rounded-xl border border-forest-300/20 bg-forest-800/45 p-3">
                  <p className="mb-2 font-display text-sm">Waste Distribution</p>
                  <div className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie data={analytics.waste_distribution} dataKey="value" nameKey="name" outerRadius={88}>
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

                <article className="rounded-xl border border-forest-300/20 bg-forest-800/45 p-3">
                  <p className="mb-2 font-display text-sm">Organic vs Inorganic</p>
                  <div className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie data={analytics.organic_vs_inorganic} dataKey="value" nameKey="name" outerRadius={88}>
                          <Cell fill="#2dd58b" />
                          <Cell fill="#2d6f52" />
                        </Pie>
                        <Tooltip />
                        <Legend />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                </article>

                <article className="rounded-xl border border-forest-300/20 bg-forest-800/45 p-3 lg:col-span-2">
                  <p className="mb-2 font-display text-sm">Waste Over Time</p>
                  <div className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={analytics.waste_over_time}>
                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(120,220,170,0.15)" />
                        <XAxis dataKey="date" />
                        <YAxis />
                        <Tooltip />
                        <Legend />
                        <Line type="monotone" dataKey="total" stroke="#49dd93" strokeWidth={2} dot={false} />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                </article>

                <article className="rounded-xl border border-forest-300/20 bg-forest-800/45 p-3 lg:col-span-2">
                  <p className="mb-2 font-display text-sm">Waste Type Trend</p>
                  <div className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={analytics.waste_type_trend}>
                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(120,220,170,0.15)" />
                        <XAxis dataKey="date" />
                        <YAxis />
                        <Tooltip />
                        <Legend />
                        {(analytics.available_types || []).map((name, idx) => (
                          <Line key={name} type="monotone" dataKey={name} stroke={PIE_COLORS[idx % PIE_COLORS.length]} strokeWidth={2} dot={false} />
                        ))}
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                </article>

                <article className="rounded-xl border border-forest-300/20 bg-forest-800/45 p-3 lg:col-span-2">
                  <p className="mb-2 font-display text-sm">Bin Fill Over Time</p>
                  <div className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={analytics.fill_level_over_time}>
                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(120,220,170,0.15)" />
                        <XAxis dataKey="timestamp" hide />
                        <YAxis />
                        <Tooltip />
                        <Line type="monotone" dataKey="fill_level" stroke="#91f1be" strokeWidth={2} dot={false} />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>
                </article>

                <article className="rounded-xl border border-forest-300/20 bg-forest-800/45 p-3">
                  <p className="mb-2 font-display text-sm">Waste Per Cycle</p>
                  <div className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={analytics.waste_per_cycle}>
                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(120,220,170,0.15)" />
                        <XAxis dataKey="cycle" />
                        <YAxis />
                        <Tooltip />
                        <Bar dataKey="count" fill="#3dd68d" />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </article>

                <article className="rounded-xl border border-forest-300/20 bg-forest-800/45 p-3">
                  <p className="mb-2 font-display text-sm">Time To Fill Bin (Hours)</p>
                  <div className="h-64">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={analytics.time_to_fill_bin}>
                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(120,220,170,0.15)" />
                        <XAxis dataKey="cycle" />
                        <YAxis />
                        <Tooltip />
                        <Bar dataKey="hours" fill="#7ce8b0" />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </article>

                <article className="rounded-xl border border-forest-300/20 bg-forest-800/45 p-3 lg:col-span-2">
                  <p className="mb-2 font-display text-sm">Waste Frequency Heatmap (Hour vs Day)</p>
                  <Heatmap data={analytics.frequency_heatmap || []} />
                </article>
              </div>
            </>
          ) : (
            <p className="mt-3 text-sm text-forest-300/65">No analytics data yet.</p>
          )}
        </section>

        <section className="mt-6 animate-floatIn rounded-2xl border border-forest-300/25 bg-forest-900/75 p-5 shadow-sm">
          <h2 className="font-display text-xl tracking-[0.1em]">Chatbot (RAG)</h2>
          <p className="mt-1 font-body text-sm text-forest-300/70">Queries Supabase waste logs + bin events and returns grounded answers.</p>

          <div className="mt-4 h-72 overflow-y-auto rounded-xl border border-forest-300/20 bg-forest-800/40 p-3 space-y-2">
            {chatMessages.map((message, index) => (
              <div
                key={`msg-${index}`}
                className={`max-w-[90%] rounded-lg px-3 py-2 text-sm whitespace-pre-wrap ${message.role === 'user' ? 'ml-auto bg-forest-700/70' : 'mr-auto bg-forest-900/70 border border-forest-300/20'}`}
              >
                {message.text}
              </div>
            ))}
          </div>

          <form onSubmit={onAskChatbot} className="mt-3 flex gap-2">
            <input
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              placeholder="Ask: what is current bin fill, top waste type, organic ratio..."
              className="flex-1 rounded-lg border border-forest-300/30 bg-forest-900/60 px-3 py-2 text-sm outline-none focus:border-forest-300"
            />
            <button
              type="submit"
              disabled={chatLoading}
              className="rounded-lg border border-forest-300/50 bg-forest-700 px-4 py-2 text-sm transition hover:bg-forest-500 disabled:opacity-60"
            >
              {chatLoading ? 'Thinking...' : 'Ask'}
            </button>
          </form>
        </section>
      </main>

      <Footer />
    </div>
  );
}
