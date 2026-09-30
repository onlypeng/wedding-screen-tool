import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        'wedding-red': '#ff0000',
        'wedding-pink': '#ffd9d9',
        'bg-blue': '#e2ecf5',
      },
    },
  },
  plugins: [],
};

export default config;
