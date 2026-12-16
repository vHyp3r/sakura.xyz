#pragma once

#include <string>

namespace sakura {

// Compares an install time with the catalog's own update time. Returns:
//   1 = newer file, 0 = current, 2 = not listed (no pack id, or the catalog has
//   no record of it), 3 = unknown (the catalog gives no date).
int updateState(const std::string& installedTime, const std::string& packId,
                const std::string& updatedAt, bool listed);

}  // namespace sakura
