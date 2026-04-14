import { useState } from 'react';

export default function LoginPage({ onLogin, onSignup }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [mode, setMode] = useState('login');
  const [error, setError] = useState('');
  const [isLoading, setIsLoading] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setIsLoading(true);
    const action = mode === 'login' ? onLogin : onSignup;
    const result = await action(email.trim(), password);
    setIsLoading(false);
    if (!result.ok) {
      setError(result.message || 'Login failed');
      return;
    }
    setError('');
  };

  return (
    <div className="relative flex min-h-screen items-center justify-center px-4 py-10">
      <div className="absolute left-4 top-4 flex items-center gap-2 md:left-6 md:top-6">
        <img src="/logo.png" alt="AI Powered Smart Bins logo" className="h-9 w-9 rounded-md object-cover md:h-10 md:w-10" />
        <p className="font-display text-xs tracking-[0.14em] text-forest-300 md:text-sm">AI POWERED SMART BINS</p>
      </div>
      <div className="w-full max-w-md animate-floatIn rounded-2xl border border-forest-300/30 bg-black p-6 shadow-sm md:p-8">
        <h1 className="font-display text-2xl tracking-[0.16em] text-forest-300 md:text-3xl">{mode === 'login' ? 'SIGN IN' : 'SIGN UP'}</h1>
        <p className="mt-2 font-body text-sm text-forest-300/70">Unique credentials required for access</p>

        <form onSubmit={submit} className="mt-6 space-y-4">
          <div>
            <label className="mb-1 block font-body text-sm text-forest-300">Email</label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full rounded-lg border border-forest-300/40 bg-forest-900 px-3 py-2 font-body text-forest-300 outline-none transition focus:border-forest-300"
              placeholder="you@example.com"
              required
            />
          </div>

          <div>
            <label className="mb-1 block font-body text-sm text-forest-300">Password</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-lg border border-forest-300/40 bg-forest-900 px-3 py-2 font-body text-forest-300 outline-none transition focus:border-forest-300"
              placeholder="minimum 6 characters"
              required
            />
          </div>

          {error ? <p className="font-body text-sm text-red-300">{error}</p> : null}

          <button
            type="submit"
            disabled={isLoading}
            className="w-full rounded-lg border border-forest-300/50 bg-forest-700 px-4 py-2 font-body text-forest-300 transition hover:bg-forest-500 focus:outline-none focus:ring-2 focus:ring-forest-300 disabled:opacity-60"
          >
            {isLoading ? 'Please wait...' : mode === 'login' ? 'Sign In' : 'Create Account'}
          </button>

          <button
            type="button"
            onClick={() => {
              setMode((prev) => (prev === 'login' ? 'signup' : 'login'));
              setError('');
            }}
            className="w-full rounded-lg border border-forest-300/30 bg-black px-4 py-2 font-body text-forest-300/85 transition hover:bg-forest-900"
          >
            {mode === 'login' ? 'Need an account? Sign up' : 'Already have an account? Sign in'}
          </button>
        </form>
      </div>
    </div>
  );
}
