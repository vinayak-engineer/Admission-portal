/** @type {import('tailwindcss').Config} */
export default {
  content: ['./web/index.html', './web/src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: { sans: ['Inter', 'ui-sans-serif', 'system-ui', '-apple-system', 'Segoe UI', 'sans-serif'] },
      colors: {
        tier1: { DEFAULT: '#7c3aed', soft: '#ede9fe' },
        tier2: { DEFAULT: '#0891b2', soft: '#cffafe' },
      },
    },
  },
  plugins: [],
};
