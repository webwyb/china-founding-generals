/** Compatibility entry for the independent atlas regression.
 * Earlier spatial reports and screenshots remain in their historical folders.
 * New design rounds use test_atlas_browser.mjs --round=N explicitly.
 */
if (process.env.SHANHE_SPATIAL_REVIEW && !process.env.SHANHE_ATLAS_REVIEW) {
  process.env.SHANHE_ATLAS_REVIEW = process.env.SHANHE_SPATIAL_REVIEW.replace(/\/$/, '') + '/atlas'
}
await import('./test_atlas_browser.mjs')
