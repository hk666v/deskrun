use std::collections::HashSet;

use anyhow::Result;

use crate::models::{DiscoveryCandidate, DiscoveryScanOptions};

/// Finds applications installed on the system. The platform implementations
/// own the source-specific scanning (Start Menu/registry on Windows, XDG
/// desktop entries on Linux).
pub fn scan(
    existing_targets: &HashSet<String>,
    options: &DiscoveryScanOptions,
) -> Result<Vec<DiscoveryCandidate>> {
    crate::platform::discovery::scan(existing_targets, options)
}
