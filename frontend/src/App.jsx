import { Navigate, Route, Routes } from 'react-router-dom';
import { useEffect, useMemo, useState } from 'react';
import LoginPage from './pages/LoginPage';
import ThrowPage from './pages/ThrowPage';
import AnalyticsPage from './pages/AnalyticsPage';
import ChatbotPage from './pages/ChatbotPage';
import Header from './components/Header';
import Footer from './components/Footer';

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://127.0.0.1:8010';

export default function App() {
  const [token, setToken] = useState(localStorage.getItem('waste-token') || '');
  const [userEmail, setUserEmail] = useState(localStorage.getItem('waste-user-email') || '');
  const [throwState, setThrowState] = useState(() => {
    try {
      const saved = localStorage.getItem('throw-page-state-v1');
      return saved ? JSON.parse(saved) : null;
    } catch {
      return null;
    }
  });

  const authHeaders = useMemo(() => {
    if (!token) {
      return {};
    }
    return {
      Authorization: `Bearer ${token}`
    };
  }, [token]);

  useEffect(() => {
    if (!token) {
      return;
    }
    const check = async () => {
      try {
        const response = await fetch(`${API_BASE_URL}/auth/me`, {
          headers: authHeaders
        });
        if (!response.ok) {
          throw new Error('Session expired');
        }
        const data = await response.json();
        setUserEmail(data.email || '');
      } catch {
        localStorage.removeItem('waste-token');
        localStorage.removeItem('waste-user-email');
        setToken('');
        setUserEmail('');
      }
    };
    check();
  }, [token, authHeaders]);

  useEffect(() => {
    if (!throwState) {
      return;
    }
    localStorage.setItem('throw-page-state-v1', JSON.stringify(throwState));
  }, [throwState]);

  const handleLogin = async (email, password) => {
    try {
      const response = await fetch(`${API_BASE_URL}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password })
      });
      const data = await response.json();
      if (!response.ok) {
        return { ok: false, message: data.detail || 'Login failed' };
      }
      localStorage.setItem('waste-token', data.access_token);
      localStorage.setItem('waste-user-email', data.user?.email || email);
      setToken(data.access_token);
      setUserEmail(data.user?.email || email);
      return { ok: true };
    } catch {
      return { ok: false, message: 'Could not connect to authentication service' };
    }
  };

  const handleSignup = async (email, password) => {
    try {
      const response = await fetch(`${API_BASE_URL}/auth/signup`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password })
      });
      const data = await response.json();
      if (!response.ok) {
        return { ok: false, message: data.detail || 'Signup failed' };
      }
      localStorage.setItem('waste-token', data.access_token);
      localStorage.setItem('waste-user-email', data.user?.email || email);
      setToken(data.access_token);
      setUserEmail(data.user?.email || email);
      return { ok: true };
    } catch {
      return { ok: false, message: 'Could not connect to authentication service' };
    }
  };

  const handleLogout = () => {
    localStorage.removeItem('waste-token');
    localStorage.removeItem('waste-user-email');
    localStorage.removeItem('throw-page-state-v1');
    setToken('');
    setUserEmail('');
    setThrowState(null);
  };

  if (!token) {
    return <LoginPage onLogin={handleLogin} onSignup={handleSignup} />;
  }

  return (
    <div className="relative flex min-h-screen flex-col text-forest-300">
      <Header onLogout={handleLogout} userEmail={userEmail} />
      <main className="mx-auto w-full max-w-7xl px-4 py-6 md:px-6">
        <Routes>
          <Route path="/" element={<Navigate to="/throw" replace />} />
          <Route path="/throw" element={<ThrowPage token={token} persistedState={throwState} onStateChange={setThrowState} />} />
          <Route path="/analytics" element={<AnalyticsPage token={token} />} />
          <Route path="/chatbot" element={<ChatbotPage token={token} />} />
          <Route path="*" element={<Navigate to="/throw" replace />} />
        </Routes>
      </main>
      <Footer />
    </div>
  );
}
