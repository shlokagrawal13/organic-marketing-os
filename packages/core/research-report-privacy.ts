import {
  scrubHttpsUrl,
  scrubPersonalDetails,
} from "./research-audience-community";
import { canonicalTrendSourceIdentity } from "./research-trends";

export function reportText(value: string) {
  return scrubPersonalDetails(value).cleaned;
}

// Derive display names and grouping keys from the same public fields.
// Redacting only the final link leaves the original URL in sourceKey.
export function reportSource(url: string | null, label: string | null) {
  const sourceUrl = scrubHttpsUrl(url);
  const sourceLabel = label ? reportText(label) : null;
  return {
    sourceUrl,
    sourceLabel,
    ...canonicalTrendSourceIdentity(sourceUrl, sourceLabel),
  };
}
