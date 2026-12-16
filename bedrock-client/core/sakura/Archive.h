#pragma once

#include <string>

namespace sakura {

// Returns "" when the file can be loaded as a Bedrock pack, or the sentence
// that says why it cannot. Bedrock reads manifest.json at the top level of the
// archive, so a manifest inside a folder does not count.
std::string archiveProblem(const std::string& pathUtf8);

}  // namespace sakura
