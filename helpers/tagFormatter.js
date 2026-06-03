'use strict';

/**
 * Format a tag name into a display badge HTML string.
 * Returns an HTML fragment — callers must use unescaped output (<%- ... %>).
 */
function formatTag(name) {
  // Truncate long tags and add # prefix for display
  const display = name.length > 32 ? name.slice(0, 32) + '…' : name;
  return '<span class="badge tag-badge me-1" style="font-size:.75rem;background:#6f42c1">#' + display + '</span>';
}

module.exports = { formatTag };
