"use client";

import styles from "./strategy-review.module.css";
import { buildStrategyRecommendationModel } from "./strategy-review-helpers";

const issueLabels: Record<string, string> = {
  UNKNOWN_SOURCE: "Source was not in the captured research context",
  REVISION_MISMATCH: "Source revision does not match",
  EXPIRED_SOURCE: "Source freshness window ended",
  QUOTE_NOT_FOUND: "Quoted excerpt does not match the captured observation",
  QUOTE_TOO_SHORT: "Quoted excerpt is too short to check",
  MISSING_REFERENCES: "Research basis has no source reference",
  ASSUMPTION_REQUIRED: "Assumption needs a missing-data or test explanation",
  UNEXPECTED_REFERENCES: "An assumption cannot claim research references",
  DUPLICATE_REFERENCE: "Duplicate source reference",
  DUPLICATE_RECOMMENDATION: "Duplicate recommendation ID",
  MISSING_RECOMMENDATIONS: "Strategy output omitted structured recommendations",
  INVALID_RECOMMENDATIONS: "Recommendation list could not be read",
  INVALID_REVIEW_RECORD: "Source review metadata could not be validated",
  INVALID_REFERENCE: "Source reference could not be validated",
  UNMATCHED_REVIEW: "Recommendation does not match a checked review entry",
  MALFORMED_RECOMMENDATION: "Recommendation entry could not be read",
};

export default function StrategyRecommendations({
  output,
  review,
}: {
  output: unknown;
  review: unknown;
}) {
  const model = buildStrategyRecommendationModel(output, review);

  return (
    <section
      aria-label="Recommendation source review"
      className={`research-review strategy-references ${styles.reviewContainer}`}
    >
      <h3>Recommendations and evidence</h3>
      <p className="field-help">
        Checks match captured source IDs, revisions and exact excerpts. Review
        relevance, factual claims and assumptions yourself before approving.
      </p>

      {model.bannerKind === "MISSING" ? (
        <p className="alert" role="status">
          This result has no checked recommendation references. Generate a new
          strategy to review source-linked recommendations.
        </p>
      ) : (
        model.bannerKind === "BLOCKED" && (
          <p className="alert error" role="alert">
            Source reference checks blocked approval. Generate a corrected
            strategy.
          </p>
        )
      )}

      {model.topLevelIssues.length > 0 && (
        <ul>
          {model.topLevelIssues.map((code, idx) => (
            <li key={`${idx}:${code}`}>
              {issueLabels[code] || "Source reference could not be checked"}
            </li>
          ))}
        </ul>
      )}

      {model.items.map((item) => (
        <article
          key={item.key}
          className={`research-review ${styles.reviewContainer}`}
        >
          <h4>{item.recommendation}</h4>
          <p>
            <strong>
              {item.displayStatus === "UNCHECKED"
                ? "References not checked"
                : item.displayStatus === "BLOCKED"
                  ? "Reference checks blocked"
                  : item.displayStatus === "ASSUMPTION"
                    ? "Assumption — evidence gap or proposed test"
                    : "Source excerpt matched — review its relevance"}
            </strong>
          </p>
          {item.assumption && <p>Assumptions or limits: {item.assumption}</p>}
          {item.issues.length > 0 && (
            <ul>
              {item.issues.map((code, idx) => (
                <li key={`${idx}:${code}`}>
                  {issueLabels[code] || "Source reference could not be checked"}
                </li>
              ))}
            </ul>
          )}
          {item.references.map((ref, idx) => (
            <blockquote key={`${idx}:${ref.sourceId}`}>
              <p>{ref.quote}</p>
              <a href={ref.sourceUrl} target="_blank" rel="noopener noreferrer">
                {ref.sourceLabel}
              </a>
              {" · captured revision "}
              {ref.revision}
            </blockquote>
          ))}
        </article>
      ))}
    </section>
  );
}
