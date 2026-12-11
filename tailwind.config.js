module.exports = {
  purge: {
    enabled: true,
    content: [
      './views/**/*.ejs',
      './html/**/*.html',
      './public/js/**/*.js',
      // The mobile view builds its cards in this file, so its classes must be
      // in the list or a new one is dropped from the stylesheet.
      './public/*.js',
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
