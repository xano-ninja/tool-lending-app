import { defineFunction, input, inp, expr, s, ref, c, withFilters, fl, expect, resp } from "@xano/sdk";
import { userTable } from "@xano-sdk/auth";

export const suspensionNoticeFn = defineFunction({
  name: "suspension_notice",
  description: "Subject and body of the email telling a member their borrowing is suspended.",
  input: {
    user_name: input.text({ required: true }),
    reason: input.text({ required: true, methods: ["trim"] }),
    ends_on: input.text({ nullable: true }),
  },
  stack: [
    s.set_var("until", c.text(" until an admin lifts it")),
    s.conditional({
      when: expr(withFilters(inp("ends_on"), fl.first_notnull("")), "!=", c.text("")),
      then: [s.update_var("until", withFilters(c.text(" until "), fl.concat(inp("ends_on"))))],
    }),
  ],
  response: {
    subject: c.text("Borrowing suspended"),
    message: withFilters(
      c.text("Hi "),
      fl.concat(inp("user_name")),
      fl.concat(c.text(", your borrowing at the tool library is suspended")),
      fl.concat(ref("until")),
      fl.concat(c.text(". Reason: ")),
      fl.concat(inp("reason")),
      fl.concat(c.text(". Requests you make before then will be refused.")),
    ),
  },
  tests: [
    {
      name: "names the end date and reason",
      input: { user_name: c.text("Ana"), reason: c.text("Returned late"), ends_on: c.text("2026-12-22") },
      expect: [
        expect.to_equal(resp("subject"), c.text("Borrowing suspended")),
        expect.to_start_with(
          resp("message"),
          c.text("Hi Ana, your borrowing at the tool library is suspended until 2026-12-22. Reason: Returned late."),
        ),
      ],
    },
    {
      name: "without an end date it lasts until lifted",
      input: { user_name: c.text("Bo"), reason: c.text(" Lost the ladder feet "), ends_on: c.null() },
      expect: [
        expect.to_contain(resp("message"), c.text("suspended until an admin lifts it. Reason: Lost the ladder feet.")),
      ],
    },
  ],
});

// The suspension stands even if the mail does not go out.
export const emailSuspensionFn = defineFunction({
  name: "email_suspension",
  input: {
    user_id: input.int({ required: true }),
    reason: input.text({ required: true }),
    ends_at: input.timestamp({ nullable: true }),
  },
  stack: [
    s.set_var("sent", c.bool(false)),
    s.try_catch({
      try: [
        s.db.get({ table: userTable, fieldValue: inp("user_id"), output: ["id", "name", "email"], as: "member" }),
        s.conditional({
          when: expr(ref("member"), "!=", c.null()),
          then: [
            s.set_var("ends_on", c.null()),
            s.conditional({
              when: expr(inp("ends_at"), "!=", c.null()),
              then: [s.update_var("ends_on", withFilters(inp("ends_at"), fl.epochms_date("Y-m-d", "UTC")))],
            }),
            s.function.run({
              fn: suspensionNoticeFn,
              input: { user_name: ref("member.name"), reason: inp("reason"), ends_on: ref("ends_on") },
              as: "notice",
            }),
            s.util.send_email({
              service_provider: c.text("xano"),
              to: ref("member.email"),
              subject: ref("notice.subject"),
              message: ref("notice.message"),
            }),
            s.update_var("sent", c.bool(true)),
          ],
        }),
      ],
    }),
  ],
  response: { sent: ref("sent") },
});

export const liftNoticeFn = defineFunction({
  name: "lift_notice",
  description: "Subject and body of the email telling a member their suspension is lifted.",
  input: { user_name: input.text({ required: true }) },
  response: {
    subject: c.text("Borrowing restored"),
    message: withFilters(
      c.text("Hi "),
      fl.concat(inp("user_name")),
      fl.concat(c.text(", an admin has lifted your suspension at the tool library. You can request tools again.")),
    ),
  },
  tests: [
    {
      name: "greets the member and says they can borrow",
      input: { user_name: c.text("Ana") },
      expect: [
        expect.to_equal(resp("subject"), c.text("Borrowing restored")),
        expect.to_equal(
          resp("message"),
          c.text("Hi Ana, an admin has lifted your suspension at the tool library. You can request tools again."),
        ),
      ],
    },
  ],
});

export const emailLiftFn = defineFunction({
  name: "email_lift",
  input: { user_id: input.int({ required: true }) },
  stack: [
    s.set_var("sent", c.bool(false)),
    s.try_catch({
      try: [
        s.db.get({ table: userTable, fieldValue: inp("user_id"), output: ["id", "name", "email"], as: "member" }),
        s.conditional({
          when: expr(ref("member"), "!=", c.null()),
          then: [
            s.function.run({ fn: liftNoticeFn, input: { user_name: ref("member.name") }, as: "notice" }),
            s.util.send_email({
              service_provider: c.text("xano"),
              to: ref("member.email"),
              subject: ref("notice.subject"),
              message: ref("notice.message"),
            }),
            s.update_var("sent", c.bool(true)),
          ],
        }),
      ],
    }),
  ],
  response: { sent: ref("sent") },
});
