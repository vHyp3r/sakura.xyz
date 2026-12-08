module.exports = {
  purge: {
    enabled: true,
    content: [
      './views/**/*.ejs',
      './html/**/*.html',
      './public/js/**/*.js',
      './js/**/*.js',
    ],
  },
  darkMode: 'class',
  theme: {
    extend: {
      fontFamily: {
        sans: ['DM Sans', 'system-ui', '-apple-system', 'sans-serif'],
        display: ['Space Grotesk', 'DM Sans', 'sans-serif'],
      },
    },
  },
  variants: {
    extend: {},
  },
  plugins: [],
};
