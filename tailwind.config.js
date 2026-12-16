/** @type {import("tailwindcss").Config} */
module.exports = {
    content: ['./src/**/*.{html,js}', './scripts/build.mjs'],
    theme: {
        extend: {
            fontFamily: {
                sans: ['Inter', 'sans-serif'],
                mono: ['JetBrains Mono', 'monospace'],
            },
            colors: {
                cream: '#FAF6F0',
                parchment: '#F2EAE0',
                crimson: {
                    50: '#FEF2F2',
                    100: '#FEE2E2',
                    500: '#B91C1C',
                    600: '#991B1B',
                    700: '#7F1D1D',
                },
                gold: {
                    50: '#FFFBEB',
                    100: '#FEF3C7',
                    500: '#D97706',
                    600: '#B45309',
                    700: '#92400E',
                },
                wood: {
                    light: '#6E4228',
                    DEFAULT: '#4B2B18',
                    dark: '#2E190D',
                }
            }
        }
    }
};
