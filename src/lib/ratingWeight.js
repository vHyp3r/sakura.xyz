// A vote from an account made today counts less than a vote from an account
// that has been here a while, so a ring of new accounts cannot move a pack's
// number as fast.
//
// The weight is worked out when the average is read, not when the vote is cast.
// The vote row keeps the day its voter joined, so the same vote counts more as
// the voter stays, without a second vote. The row no longer stores a weight.

// A brand-new account counts for a quarter of a vote. The weight grows with the
// account's age and reaches a full vote at 30 days.
const MIN_VOTE_WEIGHT = 0.25;
const FULL_WEIGHT_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

function voteWeight(accountCreatedAt, at = new Date()) {
  // An account with no date cannot be trusted with a full vote.
  if (!accountCreatedAt) return MIN_VOTE_WEIGHT;
  const ageDays = (new Date(at) - new Date(accountCreatedAt)) / DAY_MS;
  if (!Number.isFinite(ageDays)) return MIN_VOTE_WEIGHT;
  const weight = Math.min(1, Math.max(MIN_VOTE_WEIGHT, ageDays / FULL_WEIGHT_DAYS));
  return Math.round(weight * 100) / 100;
}

// The weight one vote counts for right now, from the date of its voter.
// A row with no date cannot be aged, so it counts as a full vote. That covers a
// vote whose account is gone, and the repair fills the date when it can.
function rowWeight(rating, at = new Date()) {
  const joined = rating && rating.voterCreatedAt;
  if (!joined) return 1;
  return voteWeight(joined, at);
}

// The same curve as a MongoDB expression, for the vote write that sets the
// stored copy of the average in the same update. The caller passes the clock as
// a date, so the write and the read agree.
function weightExpression(dateExpression, now = new Date()) {
  return {
    $cond: [
      { $eq: [{ $ifNull: [dateExpression, null] }, null] },
      1,
      {
        $round: [
          {
            $max: [
              MIN_VOTE_WEIGHT,
              { $min: [1, { $divide: [{ $subtract: [now, dateExpression] }, DAY_MS] }] },
            ],
          },
          2,
        ],
      },
    ],
  };
}

module.exports = { DAY_MS, FULL_WEIGHT_DAYS, MIN_VOTE_WEIGHT, rowWeight, voteWeight, weightExpression };
