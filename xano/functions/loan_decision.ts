import { defineFunction, input, inp, expr, s, ref, c, withFilters, fl, expect, resp } from "@xano/sdk";

export const LOAN_DECISIONS = ["approved", "rejected"] as const;
export type LoanDecision = (typeof LOAN_DECISIONS)[number];

export const loanDecisionFn = defineFunction({
  name: "loan_decision_message",
  description: "Subject and body of the email telling a member whether their loan request was approved.",
  input: {
    decision: input.enum([...LOAN_DECISIONS], { required: true }),
    item_name: input.text({ required: true }),
    user_name: input.text({ required: true }),
    start_date: input.text({ required: true }),
    due_date: input.text({ required: true }),
    reason: input.text({ methods: ["trim"] }),
  },
  stack: [
    s.set_var(
      "request",
      withFilters(
        c.text("Hi "),
        fl.concat(inp("user_name")),
        fl.concat(c.text(", your request for the ")),
        fl.concat(inp("item_name")),
        fl.concat(c.text(" from ")),
        fl.concat(inp("start_date")),
        fl.concat(c.text(" to ")),
        fl.concat(inp("due_date")),
      ),
    ),
    s.set_var("subject", withFilters(inp("item_name"), fl.concat(c.text(" request approved")))),
    s.set_var(
      "message",
      withFilters(
        ref("request"),
        fl.concat(c.text(" is approved. Pick it up from the tool library on or after the start date.")),
      ),
    ),
    s.conditional({
      when: expr(inp("decision"), "=", c.text("rejected")),
      then: [
        s.update_var("subject", withFilters(inp("item_name"), fl.concat(c.text(" request not approved")))),
        s.update_var("message", withFilters(ref("request"), fl.concat(c.text(" was not approved.")))),
        s.conditional({
          when: expr(withFilters(inp("reason"), fl.first_notnull(""), fl.trim()), "!=", c.text("")),
          then: [
            s.update_var(
              "message",
              withFilters(ref("message"), fl.concat(c.text(" Reason given: ")), fl.concat(inp("reason"))),
            ),
          ],
        }),
        s.update_var(
          "message",
          withFilters(ref("message"), fl.concat(c.text(" You can request other dates from the item page."))),
        ),
      ],
    }),
  ],
  response: { subject: ref("subject"), message: ref("message") },
  tests: [
    {
      name: "approval names the item and dates",
      input: {
        decision: c.text("approved"),
        item_name: c.text("Step ladder"),
        user_name: c.text("Ana"),
        start_date: c.text("2026-12-10"),
        due_date: c.text("2026-12-14"),
      },
      expect: [
        expect.to_equal(resp("subject"), c.text("Step ladder request approved")),
        expect.to_start_with(
          resp("message"),
          c.text("Hi Ana, your request for the Step ladder from 2026-12-10 to 2026-12-14 is approved."),
        ),
      ],
    },
    {
      name: "rejection carries the reason",
      input: {
        decision: c.text("rejected"),
        item_name: c.text("Drill"),
        user_name: c.text("Bo"),
        start_date: c.text("2026-12-10"),
        due_date: c.text("2026-12-14"),
        reason: c.text(" Booked for the repair cafe that week. "),
      },
      expect: [
        expect.to_equal(resp("subject"), c.text("Drill request not approved")),
        expect.to_contain(resp("message"), c.text("was not approved. Reason given: Booked for the repair cafe that week.")),
        expect.to_contain(resp("message"), c.text("request other dates")),
      ],
    },
    {
      name: "rejection without a reason",
      input: {
        decision: c.text("rejected"),
        item_name: c.text("Drill"),
        user_name: c.text("Bo"),
        start_date: c.text("2026-12-10"),
        due_date: c.text("2026-12-14"),
      },
      expect: [
        expect.to_equal(
          resp("message"),
          c.text(
            "Hi Bo, your request for the Drill from 2026-12-10 to 2026-12-14 was not approved. " +
              "You can request other dates from the item page.",
          ),
        ),
      ],
    },
  ],
});

export const emailLoanDecisionFn = defineFunction({
  name: "email_loan_decision",
  input: {
    to: input.text({ required: true }),
    decision: input.enum([...LOAN_DECISIONS], { required: true }),
    item_name: input.text({ required: true }),
    user_name: input.text({ required: true }),
    start_date: input.text({ required: true }),
    due_date: input.text({ required: true }),
    reason: input.text(),
  },
  stack: [
    s.function.run({
      fn: loanDecisionFn,
      input: {
        decision: inp("decision"),
        item_name: inp("item_name"),
        user_name: inp("user_name"),
        start_date: inp("start_date"),
        due_date: inp("due_date"),
        reason: inp("reason"),
      },
      as: "decision",
    }),
    s.util.send_email({
      service_provider: c.text("xano"),
      to: inp("to"),
      subject: ref("decision.subject"),
      message: ref("decision.message"),
    }),
  ],
  response: { sent: c.bool(true) },
});
