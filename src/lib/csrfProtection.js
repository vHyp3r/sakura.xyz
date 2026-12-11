const csrf = require('csurf');

// One instance for every route. A token is made for a page and checked on the
// write that follows, so both sides must use the same middleware.
const csrfProtection = csrf({
  cookie: { httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production' },
});

module.exports = csrfProtection;
