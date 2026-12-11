// Username normalization shared by the shop services, so a purchase and a
// balance lookup always use the same key.
function normalizeUsername(username) {
  return String(username || '').trim().toLowerCase();
}

module.exports = { normalizeUsername };
