#include "Updates.h"

namespace sakura {

int updateState(const std::string& installedTime, const std::string& packId,
                const std::string& updatedAt, bool listed) {
  if (packId.empty() || !listed) return 2;
  // Both times are ISO 8601 in UTC. The first 19 characters are the same shape
  // (YYYY-MM-DDTHH:MM:SS), so they compare in order as plain text.
  if (installedTime.size() < 19 || updatedAt.size() < 19) return 3;
  return installedTime.substr(0, 19) < updatedAt.substr(0, 19) ? 1 : 0;
}

}  // namespace sakura
