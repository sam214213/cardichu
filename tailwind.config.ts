import type { Config } from 'tailwindcss';

export default {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: { DEFAULT: '#171A33', soft: '#2A2E4F' },
        paper: '#F3F4F8',
        line: { DEFAULT: '#DEE1EA', strong: '#C6CBDA' },
        muted: '#5F6684',
        cobalt: { DEFAULT: '#2B36D9', dark: '#1E27A8', tint: '#E8EAFD' },
        status: {
          available: '#0E9F87',
          hold: '#D98A06',
          sold: '#5B6378',
          reserved: '#7C4DDB',
          blocked: '#B7BCCB',
        },
        danger: { DEFAULT: '#C8243F', tint: '#FDECEF' },
        success: { DEFAULT: '#0B7F6C', tint: '#E3F6F1' },
        warn: { DEFAULT: '#A86A00', tint: '#FFF4DF' },
      },
      fontFamily: {
        display: ['"Bricolage Grotesque Variable"', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        sans: ['"Schibsted Grotesk Variable"', 'ui-sans-serif', 'system-ui', 'sans-serif'],
      },
      borderRadius: { card: '14px' },
      boxShadow: {
        lift: '0 1px 0 rgba(23,26,51,.04), 0 8px 24px -12px rgba(23,26,51,.18)',
        pop: '0 12px 40px -12px rgba(23,26,51,.35)',
      },
    },
  },
  plugins: [],
} satisfies Config;
