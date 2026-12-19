/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        paper: '#F5F0E6',
        cream: '#FFFDFA',
        linen: '#ECE4D5',
        rule: '#DDD4C3',
        ink: {
          DEFAULT: '#161614',
          soft: '#3B3934',
          muted: '#666157',
          faint: '#968F82',
        },
        terracotta: {
          DEFAULT: '#C24124',
          dark: '#A5341B',
          soft: '#F9ECE7',
          border: '#E9C5B9',
        },
        forest: {
          DEFAULT: '#1F5143',
          dark: '#163D32',
          soft: '#EAF2EF',
          border: '#C2D9D0',
        },
        ochre: {
          DEFAULT: '#9A6310',
          soft: '#FAF2E1',
          border: '#E6D2A8',
        },
      },
      fontFamily: {
        serif: ['"Instrument Serif"', 'Georgia', 'serif'],
        sans: ['"Plus Jakarta Sans"', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      boxShadow: {
        paper: '0 1px 0 rgba(22,22,20,0.04), 0 10px 28px -18px rgba(22,22,20,0.18)',
        sheet: '0 1px 2px rgba(22,22,20,0.06), 0 22px 50px -24px rgba(22,22,20,0.28)',
        press: '0 3px 0 #161614',
        'press-accent': '0 3px 0 #8E2B15',
      },
    },
  },
  plugins: [],
};
