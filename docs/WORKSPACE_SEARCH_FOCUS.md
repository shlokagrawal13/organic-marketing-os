# UX-01L: Keyboard focus in publication search details

The publication preparation detail is shown inside workspace search, without a route transition. Opening it used to remove the focused result button and leave keyboard focus on the page body. Returning also left focus behind the visible search results. Keyboard and screen-reader users then had to find their place again.

Opening a preparation now focuses its detail heading. The heading is programmatically focusable but does not join the normal Tab order. Back to search results restores focus to the exact result button. If the result is no longer present, focus falls back to the search input. The search query, type/archive filters and loaded results are preserved. No publication write or provider call is introduced.

The existing production-browser publication search scenario now activates the result and Back with Enter, checks Shift+Tab to Back and asserts both focus transitions. It retains its frozen preparation, current-content, mobile and no-publication-mutation assertions. This bounded improvement does not close the wider accessibility/device audit or other workspace-search domains.

## UX-01M pagination and revoked access

Load more keeps focus during a request. If the button still has focus at completion, focus moves to the first new match. On a temporary error, the existing matches and button stay available. A 401, 403 or 404 response removes all matches and returns focus from the removed button to the input. This checks permission at request time. It does not monitor access continuously.

Search requests time out after 20 seconds. Editing the query or filters or leaving search cancels the request. A fresh submission clears prior matches. When records move between pages, repeated kind and ID pairs are skipped. Offset pagination can still omit new or moved records. Search again for a fresh first page.

## UX-01N preparation detail verification

Search validates the workspace and exact preparation ID returned by the scoped detail endpoint. A malformed snapshot, status, revision or linked content ID cannot open the content editor. The server remains responsible for tenant authorization and the relationship between the preparation and the linked content.

The detail read has a 20 second timeout. Leaving the view cancels it. A temporary failure or invalid response allows a read-only retry and restores heading focus. On HTTP 401, 403 or 404, search drops cached results, preserves the query and focuses the input. This only detects access loss when the request is made.

## UX-01O workspace search page validation

Search checks the five result kinds, UUID targets, date and text fields, archive and type filters, and the 20-row paging contract. The 240-character limit counts Unicode code points as PostgreSQL does. Duplicate keys within a response invalidate it. Overlap between pages after edits is still deduplicated.

Invalid responses show a generic error. Load more results can retry without discarding verified matches. Denied requests still clear the results. Tenant authorization remains on the server. Pagination does not provide a frozen snapshot.

## UX-01P filtered query scope and paging boundary

The server selects a static Prisma SQL fragment for each validated search type. All types combines all five fragments. Each fragment binds the organization, and the query text stays parameterized. Projection names, ordering, archive filters and the existing offset limit are unchanged.

An HTTP fixture with 1,021 equal scores and timestamps checks both content and all types at offsets 980 and 1,000. The last page signals truncation when a further match exists. This verifies the query shape and result contract. Production latency and snapshot consistency during edits remain open.
