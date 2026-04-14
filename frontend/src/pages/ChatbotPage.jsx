import { useState } from 'react';
import {
  CategoryScale,
  Chart as ChartJS,
  Legend,
  LinearScale,
  LineElement,
  PointElement,
  ArcElement,
  BarElement,
  Title,
  Tooltip
} from 'chart.js';
import { Bar, Line, Pie } from 'react-chartjs-2';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8010';
const BIN_ID = 'bin-001';
const PREBUILT_QUESTIONS = [
  'Show organic vs inorganic trend for previous week',
  'Which waste type is highest in the last 7 days?',
  'Show daily waste trend for this week',
  'Compare cardboard, paper, plastic and metal counts',
  'How many times was the bin emptied in the past 14 days?'
];

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, ArcElement, BarElement, Title, Tooltip, Legend);

export default function ChatbotPage({ token }) {
  const [chatInput, setChatInput] = useState('');
  const [chatLoading, setChatLoading] = useState(false);
  const [chatMessages, setChatMessages] = useState([
    {
      role: 'assistant',
      text: 'Ask me about your waste data and I will explain trends in plain language with a chart in the conversation.'
    }
  ]);

  const renderChart = (chart) => {
    if (!chart || !chart.data) {
      return null;
    }
    const type = chart.type || 'bar';
    if (type === 'line') {
      return <Line data={chart.data} options={chart.options || {}} />;
    }
    if (type === 'pie') {
      return <Pie data={chart.data} options={chart.options || {}} />;
    }
    return <Bar data={chart.data} options={chart.options || {}} />;
  };

  const askQuestion = async (questionText) => {
    const question = questionText.trim();
    if (!question || chatLoading) {
      return;
    }

    setChatLoading(true);
    setChatMessages((prev) => [...prev, { role: 'user', text: question }]);
    setChatInput('');

    try {
      const response = await fetch(`${API_BASE_URL}/chatbot/sql`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ question, bin_id: BIN_ID })
      });
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.detail || 'Chatbot request failed');
      }
      setChatMessages((prev) => [...prev, { role: 'assistant', text: data.answer || 'Done.', chart: data.chart || null }]);
    } catch (err) {
      setChatMessages((prev) => [...prev, { role: 'assistant', text: err.message || 'Failed to answer' }]);
    } finally {
      setChatLoading(false);
    }
  };

  const onAskChatbot = async (event) => {
    event.preventDefault();
    await askQuestion(chatInput);
  };

  return (
    <section className="animate-floatIn rounded-2xl border border-forest-300/25 bg-black p-5 shadow-sm">
      <h2 className="font-display text-xl tracking-[0.1em]">Data Chat Assistant</h2>
      <p className="mt-1 font-body text-sm text-forest-300/70">Professional chat responses with explanation-first insights and inline charts.</p>

      <div className="mt-4 h-[34rem] overflow-y-auto rounded-xl border border-forest-300/20 bg-forest-900/35 p-3 space-y-3">
        {chatMessages.map((message, index) => (
          <div
            key={`msg-${index}`}
            className={`max-w-[90%] whitespace-pre-wrap rounded-lg px-3 py-2 text-sm ${message.role === 'user' ? 'ml-auto bg-forest-700/70' : 'mr-auto border border-forest-300/20 bg-black'}`}
          >
            {message.text}
            {message.role === 'assistant' && message.chart ? (
              <div className="mt-3 h-64 rounded-md border border-forest-300/15 bg-black/40 p-2">
                {renderChart(message.chart)}
              </div>
            ) : null}
          </div>
        ))}
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        {PREBUILT_QUESTIONS.map((question) => (
          <button
            key={question}
            type="button"
            onClick={() => {
              askQuestion(question);
            }}
            disabled={chatLoading}
            className="rounded-full border border-forest-300/35 bg-black px-3 py-1.5 text-xs text-forest-200 transition hover:border-forest-300 hover:bg-forest-900/60 disabled:opacity-55"
          >
            {question}
          </button>
        ))}
      </div>

      <form onSubmit={onAskChatbot} className="mt-3 flex gap-2">
        <input
          value={chatInput}
          onChange={(e) => setChatInput(e.target.value)}
          placeholder="Ask: top waste types this week, daily trend, organic vs inorganic..."
          className="flex-1 rounded-lg border border-forest-300/30 bg-black px-3 py-2 text-sm outline-none focus:border-forest-300"
        />
        <button
          type="submit"
          disabled={chatLoading}
          className="rounded-lg border border-forest-300/50 bg-forest-700 px-4 py-2 text-sm transition hover:bg-forest-500 disabled:opacity-60"
        >
          {chatLoading ? 'Analyzing...' : 'Ask'}
        </button>
      </form>
    </section>
  );
}
