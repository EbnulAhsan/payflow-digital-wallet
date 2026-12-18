import colors from 'tailwindcss/colors';

const channel = (name) => `rgb(var(${name}) / <alpha-value>)`;

/** @type {import('tailwindcss').Config} */
export default {
  // The theme lives on <html data-theme="dark|light">.
  darkMode: ['selector', '[data-theme="dark"]'],
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        pf: {
          bg: 'var(--pf-bg)',
          surface: 'var(--pf-surface)',
          glass: 'var(--pf-glass)',
          border: 'var(--pf-border)',
          text: 'var(--pf-text)',
          text2: 'var(--pf-text-2)',
          muted: 'var(--pf-text-muted)',
          primary: channel('--pf-primary-rgb'),
          secondary: channel('--pf-secondary-rgb'),
          tertiary: channel('--pf-tertiary-rgb'),
        },
        // Older screens use indigo/violet as the accent; both now follow the
        // Crimson Fire primary and secondary.
        indigo: colors.rose,
        violet: colors.orange,
        fuchsia: colors.amber,
      },
      fontFamily: {
        sans: ['Inter', 'system-ui', 'sans-serif'],
        display: ['"Space Grotesk"', 'Inter', 'sans-serif'],
      },
    },
  },
  plugins: [],
};
