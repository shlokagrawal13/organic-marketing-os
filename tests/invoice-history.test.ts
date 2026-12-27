import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  readInvoicePage,
  withSafeInvoiceLinks,
} from "../packages/core/invoice-history";
const org = randomUUID(),
  date = "2025-02-01T00:00:00.000Z";
const row = {
  organizationId: org,
  id: randomUUID(),
  provider: "stripe",
  status: "paid",
  periodStart: date,
  periodEnd: date,
  createdAt: date,
  creditsGranted: 1,
  amountDue: 0,
  amountPaid: 0,
  currency: "usd",
  externalInvoiceId: null,
  hostedInvoiceUrl: "https://invoice.stripe.com/i/sample",
  invoicePdfUrl: null,
};
const page = {
  organizationId: org,
  cursor: null,
  nextBefore: null,
  nextCursor: null,
  items: [row],
};
test("invoice reads require matching scope, valid rows and the exact continuation", () => {
  assert.deepEqual(readInvoicePage(page, org).items, [row]);
  const cursor = randomUUID();
  for (const bad of [
    { organizationId: randomUUID() },
    { cursor },
    { nextCursor: cursor, nextBefore: date },
    { nextBefore: date },
    { items: [row, row] },
    { items: Array(51).fill(row) },
    ...[
      { organizationId: randomUUID() },
      { currency: "invalid" },
      { periodStart: "bad" },
      { status: {} },
      { creditsGranted: -1 },
      { privateNote: "hidden" },
    ].map((p) => ({ items: [{ ...row, ...p }] })),
  ]) {
    assert.throws(
      () => readInvoicePage({ ...page, ...bad }, org),
      /^Error: Invoice history could not be verified/,
    );
  }
  assert.throws(() => readInvoicePage({ ...page, cursor }, org, cursor, [row]));
  assert.throws(() => readInvoicePage(page, org, cursor));
});
test("unsupported invoice destinations stay unavailable without altering the source", () => {
  for (const url of [
    "http://invoice.stripe.com/test",
    "https://invoice.stripe.com.evil.test/",
    "https://user@invoice.stripe.com/i",
    "https://pay.stripe.com:9090/i",
    "javascript:void(0)",
    "/relative",
    "invalid",
  ]) {
    const source = { hostedInvoiceUrl: url, invoicePdfUrl: url };
    assert.deepEqual(withSafeInvoiceLinks(source), {
      hostedInvoiceUrl: null,
      invoicePdfUrl: null,
    });
    assert.equal(source.hostedInvoiceUrl, url);
  }
  for (const url of [
    "https://invoice.stripe.com/i/test",
    "https://pay.stripe.com/invoice/test_fixture",
    "https://files.stripe.com/invoices/test.pdf",
  ])
    assert.equal(
      withSafeInvoiceLinks({ ...row, invoicePdfUrl: url }).invoicePdfUrl,
      url,
    );
});
