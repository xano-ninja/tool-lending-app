import { defineFunction, input, inp, col, expr, s, ref, c, obj, withFilters, fl, expect, resp } from "@xano/sdk";
import { userTable } from "@xano-sdk/auth";
import { itemTable } from "../tables/item.js";
import { loanTable } from "../tables/loan.js";

export const dueReminderFn = defineFunction({
  name: "due_reminder",
  description: "Subject and body of the email sent to a member the day before their loan is due.",
  input: {
    item_name: input.text({ required: true }),
    user_name: input.text({ required: true }),
    due_date: input.text({ required: true }),
  },
  stack: [],
  response: {
    subject: withFilters(inp("item_name"), fl.concat(c.text(" is due back tomorrow"))),
    message: withFilters(
      c.text("Hi "),
      fl.concat(inp("user_name")),
      fl.concat(c.text(", the ")),
      fl.concat(inp("item_name")),
      fl.concat(c.text(" you borrowed is due back on ")),
      fl.concat(inp("due_date")),
      fl.concat(c.text(". Please return it to the tool library by then, or ask an admin to extend the loan.")),
    ),
  },
  tests: [
    {
      name: "names the item, member and due date",
      input: { item_name: c.text("Drill"), user_name: c.text("Bo"), due_date: c.text("2026-12-09") },
      expect: [
        expect.to_equal(resp("subject"), c.text("Drill is due back tomorrow")),
        expect.to_start_with(resp("message"), c.text("Hi Bo, the Drill you borrowed is due back on 2026-12-09.")),
        expect.to_contain(resp("message"), c.text("extend the loan")),
      ],
    },
  ],
});

export const emailDueReminderFn = defineFunction({
  name: "email_due_reminder",
  input: {
    to: input.text({ required: true }),
    item_name: input.text({ required: true }),
    user_name: input.text({ required: true }),
    due_date: input.text({ required: true }),
  },
  stack: [
    s.function.run({
      fn: dueReminderFn,
      input: { item_name: inp("item_name"), user_name: inp("user_name"), due_date: inp("due_date") },
      as: "reminder",
    }),
    s.util.send_email({
      service_provider: c.text("xano"),
      to: inp("to"),
      subject: ref("reminder.subject"),
      message: ref("reminder.message"),
    }),
  ],
  response: { sent: c.bool(true) },
});

// Same mock form as flag_overdue_loans: c.obj rows, not obj() expressions.
const dueLoan = (id: number, item: string, name: string) =>
  c.obj({ id, due_date: "2026-12-09", item_name: item, user_name: name, user_email: `${name.toLowerCase()}@example.com` });

export const remindDueTomorrowFn = defineFunction({
  name: "remind_due_tomorrow",
  stack: [
    s.set_var("tomorrow", withFilters(c.now(), fl.epochms_add_secs(86400), fl.epochms_date("Y-m-d", "UTC"))),
    s.set_var("reminded", c.int(0)),
    s.db.query({
      table: loanTable,
      where: [
        expr(col("status"), "=", c.text("out")),
        expr(col("due_date"), "=", ref("tomorrow")),
        expr(col("reminder_sent_at"), "=", c.null()),
      ],
      bind: [
        {
          table: itemTable,
          as: "item_row",
          join: "left",
          where: expr(col("item_id"), "=", col("item_row.id")),
        },
        {
          table: userTable,
          as: "user_row",
          join: "left",
          where: expr(col("user_id"), "=", col("user_row.id")),
        },
      ],
      eval: [
        { name: "item_row.name", as: "item_name" },
        { name: "user_row.name", as: "user_name" },
        { name: "user_row.email", as: "user_email" },
      ],
      as: "due",
      mock: {
        "reminds each loan due tomorrow": withFilters(
          c.array([]),
          fl.array_push(dueLoan(7, "Drill", "Ana")),
          fl.array_push(dueLoan(8, "Hand saw", "Bo")),
        ),
      },
    }),
    s.foreach({
      list: ref("due"),
      as: "loan",
      body: [
        s.try_catch({
          try: [
            s.function.run({
              fn: emailDueReminderFn,
              input: {
                to: ref("loan.user_email"),
                item_name: ref("loan.item_name"),
                user_name: ref("loan.user_name"),
                due_date: ref("loan.due_date"),
              },
              mock: { "reminds each loan due tomorrow": c.obj({ sent: true }) },
            }),
            s.db.patch({
              table: loanTable,
              fieldValue: ref("loan.id"),
              data: obj({ reminder_sent_at: c.now() }),
              mock: { "reminds each loan due tomorrow": c.obj({ reminder_sent_at: 1 }) },
            }),
            s.math.add({ name: "reminded", value: c.int(1) }),
          ],
        }),
      ],
    }),
  ],
  response: { due: withFilters(ref("due"), fl.count()), reminded: ref("reminded") },
  tests: [
    {
      name: "reminds each loan due tomorrow",
      expect: [
        expect.to_equal(resp("due"), c.int(2)),
        expect.to_equal(resp("reminded"), c.int(2)),
      ],
    },
  ],
});
