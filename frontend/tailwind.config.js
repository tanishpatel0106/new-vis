/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        bg: '#0d0f14',
        surface: '#161922',
        border: '#252934',
        accent: '#7c3aed',
      },
    },
  },
  plugins: [],
}
