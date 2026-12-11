// Redaction is the part that must never regress: the report travels from a user's browser to an
// issue tracker, and Cloud Console pages carry their account and project names.
const assert = require("node:assert/strict");
const test = require("node:test");
const Diag = require("../diag.js");

test("emails, long tokens and long digit runs never reach the report", () => {
  const input = {
    who: "someone@example.com signed in",
    url: "https://accounts.google.com/x?plt=" + "A".repeat(162),
    project: "my-project-123456789",
    nested: [{ note: "contact admin@corp.co.uk about ADGjsbvKAbcdefGhijklmnopQrstuvWxyz0123456789xx" }]
  };
  const out = Diag.redact(input);
  const flat = JSON.stringify(out);
  assert.ok(!flat.includes("someone@example.com"), "email must be removed");
  assert.ok(!flat.includes("admin@corp.co.uk"), "nested email must be removed");
  assert.ok(!flat.includes("A".repeat(162)), "long token must be removed");
  assert.ok(flat.includes("<email>") && flat.includes("<token>"), "placeholders must be present");
  assert.ok(!/\d{8,}/.test(flat), "long digit runs must be removed");
});

test("redaction keeps the shape of the data so a report stays readable", () => {
  const out = Diag.redact({ a: [1, 2, { b: "plain" }], c: true, d: null });
  assert.deepEqual(out, { a: [1, 2, { b: "plain" }], c: true, d: null });
});

test("redaction does not recurse without bound", () => {
  const deep = { l1: { l2: { l3: { l4: { l5: { l6: { l7: { l8: "x" } } } } } } } };
  assert.doesNotThrow(() => Diag.redact(deep));
});

test("text is trimmed and collapsed so one control cannot flood the report", () => {
  assert.equal(Diag.trim("  a\n\n  b  "), "a b");
  assert.equal(Diag.trim("x".repeat(200)).length, 81);
  assert.equal(Diag.trim("x".repeat(200), 10), "xxxxxxxxxx…");
});

test("nothing is recorded until recording is switched on", () => {
  Diag.clear();
  Diag.setEnabled(false);
  assert.equal(Diag.log("ignored", { a: 1 }), null);
  assert.equal(Diag.events().length, 0);

  Diag.setEnabled(true);
  Diag.log("kept", { email: "x@y.zz" });
  const events = Diag.events();
  assert.equal(events.length, 1);
  assert.equal(events[0].event, "kept");
  assert.equal(events[0].data.email, "<email>", "entries are redacted as they are recorded");
  Diag.setEnabled(false);
  Diag.clear();
});

test("the event log is bounded", () => {
  Diag.clear();
  Diag.setEnabled(true);
  for (let i = 0; i < 400; i++) Diag.log("e" + i);
  const events = Diag.events();
  assert.ok(events.length <= 300, "log must stay bounded, got " + events.length);
  assert.equal(events[events.length - 1].event, "e399", "the newest event is kept");
  Diag.setEnabled(false);
  Diag.clear();
});

test("waitFor resolves immediately when the element is already there", async () => {
  const res = await Diag.waitFor(() => "found", { timeout: 1000, every: 50 });
  assert.equal(res.el, "found");
  assert.ok(res.waitedMs < 500);
});

test("waitFor resolves once a late element appears, and reports how long it waited", async () => {
  const start = Date.now();
  let value = null;
  setTimeout(() => { value = "late"; }, 300);
  const res = await Diag.waitFor(() => value, { timeout: 5000, every: 100 });
  assert.equal(res.el, "late");
  assert.ok(res.waitedMs >= 250, "should report the real wait, got " + res.waitedMs);
  assert.ok(Date.now() - start < 3000);
});

test("waitFor gives up at the timeout instead of hanging the panel", async () => {
  const res = await Diag.waitFor(() => null, { timeout: 400, every: 100 });
  assert.equal(res.el, null);
  assert.ok(res.waitedMs >= 300);
});

test("a predicate that throws does not break the wait", async () => {
  let calls = 0;
  const res = await Diag.waitFor(() => { calls++; if (calls < 3) throw new Error("not ready"); return "ok"; },
    { timeout: 2000, every: 50 });
  assert.equal(res.el, "ok");
});

test("collect() returns the snapshot instead of recording it, so the caller can ship it", () => {
  // Regression: snapshot() used to log internally, which left the button inventory inside the page
  // and sent a report that said "not found" without saying what the page did offer.
  Diag.clear();
  Diag.setEnabled(true);
  const data = Diag.collect("cloud-shell-not-found");
  assert.equal(Diag.events().length, 0, "collect must not write to the log by itself");
  assert.equal(data.reason, "cloud-shell-not-found");
  assert.ok(Array.isArray(data.controls));
  assert.ok(Array.isArray(data.frames));
  assert.ok(data.page && typeof data.page === "object");
  Diag.setEnabled(false);
  Diag.clear();
});

test("a collected snapshot is already redacted", () => {
  const out = Diag.redact(Diag.collect("x"));
  assert.ok(!JSON.stringify(out).includes("@example.com"));
});
