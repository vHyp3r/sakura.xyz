// A vote from an account made today counts less than a vote from an account
// that has been here a while, so a ring of new accounts cannot move a pack's
// number as fast. The weight is written on the vote row, so the stored summary
// and the model guard work it out from the rows alone, without a second read.

// A brand-new account counts for a quarter of a vote. The weight grows with the
// account's age and reaches a full vote at 30 days.
const MIN_VOTE_WEIGHT = 0.25;
const FULL_WEIGHT_DAYS = 30;

function voteWeight(accountCreatedAt, at = new Date()) {
  // An account with no date cannot be trusted with a full vote.
  if (!accountCreatedAt) return MIN_VOTE_WEIGHT;
  const ageDays = (new Date(at) - new Date(accountCreatedAt)) / (24 * 60 * 60 * 1000);
  if (!Number.isFinite(ageDays)) return MIN_VOTE_WEIGHT;
  const weight = Math.min(1, Math.max(MIN_VOTE_WEIGHT, ageDays / FULL_WEIGHT_DAYS));
  return Math.round(weight * 100) / 100;
}

// A vote written before the weight existed counts as a full vote. Bad data is
// treated the same way, so one row cannot empty the weight below zero.
function rowWeight(rating) {
  const weight = Number(rating && rating.weight);
  return Number.isFinite(weight) && weight > 0 ? weight : 1;
}

module.exports = { FULL_WEIGHT_DAYS, MIN_VOTE_WEIGHT, rowWeight, voteWeight };
