// One page size for the browse grids, so /packs and /discover stay consistent
// and a growing library never arrives in a single response.
const PAGE_SIZE = 24;
// A hard ceiling on ?page= keeps a hand-written request from asking MongoDB to
// skip millions of documents.
const MAX_PAGE = 1000;

function readPage(value) {
  const page = Number.parseInt(value, 10);
  if (!Number.isFinite(page) || page < 1) return 1;
  return Math.min(page, MAX_PAGE);
}

function buildPagination({ page, pageSize = PAGE_SIZE, total }) {
  const totalPages = total > 0 ? Math.ceil(total / pageSize) : 0;
  const current = totalPages ? Math.min(Math.max(1, page), totalPages) : 1;

  return {
    page: current,
    limit: pageSize,
    total,
    totalPages,
    hasPrev: current > 1,
    hasNext: current < totalPages,
  };
}

module.exports = { MAX_PAGE, PAGE_SIZE, buildPagination, readPage };
