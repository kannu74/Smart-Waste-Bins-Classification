/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      fontFamily: {
        display: ['Orbitron', 'sans-serif'],
        body: ['Manrope', 'sans-serif']
      },
      colors: {
        forest: {
          900: '#03170d',
          800: '#062615',
          700: '#0b3f23',
          500: '#1f8f4b',
          300: '#6effb0'
        }
      },
      boxShadow: {
        neon: '0 0 15px rgba(110, 255, 176, 0.45), 0 0 35px rgba(31, 143, 75, 0.35)'
      },
      keyframes: {
        pulseGlow: {
          '0%, 100%': { boxShadow: '0 0 0 rgba(110, 255, 176, 0.15)' },
          '50%': { boxShadow: '0 0 40px rgba(110, 255, 176, 0.35)' }
        },
        floatIn: {
          '0%': { opacity: 0, transform: 'translateY(10px)' },
          '100%': { opacity: 1, transform: 'translateY(0)' }
        }
      },
      animation: {
        pulseGlow: 'pulseGlow 2.5s ease-in-out infinite',
        floatIn: 'floatIn 500ms ease-out both'
      }
    }
  },
  plugins: []
};
