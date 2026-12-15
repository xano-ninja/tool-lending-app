import { defineFunction, input, inp, col, expr, s, ref, c, obj, withFilters, fl, expect, resp } from "@xano/sdk";
import { userTable } from "@xano-sdk/auth";
import { LATE_RETURN_SUSPENSION_DAYS } from "../borrowing_limits.js";
import { itemTable } from "../tables/item.js";
import { loanTable } from "../tables/loan.js";

export const overdueReminderFn = defineFunction({
  name: "overdue_reminder",
  description: "Subject and body of the email sent to a member whose loan is overdue.",
  input: {
    item_name: input.text({ required: true }),
    user_name: input.text({ required: true }),
    due_date: input.text({ required: true }),
  },
  stack: [],
  response: {
    subject: withFilters(inp("item_name"), fl.concat(c.text(" is overdue"))),
    message: withFilters(
      c.text("Hi "),
      fl.concat(inp("user_name")),
      fl.concat(c.text(", the ")),
      fl.concat(inp("item_name")),
      fl.concat(c.text(" you borrowed was due back on ")),
      fl.concat(inp("due_date")),
      fl.concat(
        c.text(
          ". Please return it to the tool library as soon as you can. You cannot borrow anything else until it is back " +
            `and for ${LATE_RETURN_SUSPENSION_DAYS} days after.`,
        ),
      ),
    ),
  },
  tests: [
    {
      name: "names the item, member and due date",
      input: { item_name: c.text("Step ladder"), user_name: c.text("Ana"), due_date: c.text("2026-11-20") },
      expect: [
        expect.to_equal(resp("subject"), c.text("Step ladder is overdue")),
        expect.to_start_with(resp("message"), c.text("Hi Ana, the Step ladder you borrowed was due back on 2026-11-20.")),
        expect.to_contain(resp("message"), c.text("return it to the tool library")),
        expect.to_contain(resp("message"), c.text(`until it is back and for ${LATE_RETURN_SUSPENSION_DAYS} days after`)),
      ],
    },
  ],
});

export const emailOverdueReminderFn = defineFunction({
  name: "email_overdue_reminder",
  input: {
    to: input.text({ required: true }),
    item_name: input.text({ required: true }),
    user_name: input.text({ required: true }),
    due_date: input.text({ required: true }),
  },
  stack: [
    s.function.run({
      fn: overdueReminderFn,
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

// A c.array of objects is stored as one JSON string and an obj() row as an
// expression, and the engine decodes neither inside a mock; c.obj rows pushed
// onto an empty array are the form it reads back.
const lateLoan = (id: number, due: string, item: string, name: string, notifiedAt: number | null = null) =>
  c.obj({
    id,
    due_date: due,
    overdue_notified_at: notifiedAt,
    item_name: item,
    user_name: name,
    user_email: `${name.toLowerCase()}@example.com`,
  });

export const flagOverdueFn = defineFunction({
  name: "flag_overdue_loans",
  stack: [
    s.set_var("today", withFilters(c.now(), fl.epochms_date("Y-m-d", "UTC"))),
    s.set_var("reminded", c.int(0)),
    s.db.query({
      table: loanTable,
      where: [
        expr(col("status"), "=", c.text("out")),
        expr(col("due_date"), "<", ref("today")),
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
      as: "overdue",
      mock: {
        "reminds each late loan": withFilters(
          c.array([]),
          fl.array_push(lateLoan(7, "2026-11-01", "Drill", "Ana")),
          fl.array_push(lateLoan(8, "2026-11-02", "Hand saw", "Bo")),
          fl.array_push(lateLoan(9, "2026-11-03", "Step ladder", "Cy", 1)),
        ),
      },
    }),
    s.foreach({
      list: ref("overdue"),
      as: "loan",
      body: [
        s.db.patch({
          table: loanTable,
          fieldValue: ref("loan.id"),
          data: obj({ overdue: c.bool(true) }),
          mock: { "reminds each late loan": c.obj({ overdue: true }) },
        }),
        s.conditional({
          when: expr(ref("loan.overdue_notified_at"), "=", c.null()),
          then: [
            // One bad address must not stop the rest of the run.
            s.try_catch({
              try: [
                s.function.run({
                  fn: emailOverdueReminderFn,
                  input: {
                    to: ref("loan.user_email"),
                    item_name: ref("loan.item_name"),
                    user_name: ref("loan.user_name"),
                    due_date: ref("loan.due_date"),
                  },
                  mock: { "reminds each late loan": c.obj({ sent: true }) },
                }),
                s.db.patch({
                  table: loanTable,
                  fieldValue: ref("loan.id"),
                  data: obj({ overdue_notified_at: c.now() }),
                  mock: { "reminds each late loan": c.obj({ overdue_notified_at: 1 }) },
                }),
                s.math.add({ name: "reminded", value: c.int(1) }),
              ],
            }),
          ],
        }),
      ],
    }),
  ],
  response: { flagged: withFilters(ref("overdue"), fl.count()), reminded: ref("reminded") },
  tests: [
    {
      name: "reminds each late loan",
      expect: [
        expect.to_equal(resp("flagged"), c.int(3)),
        expect.to_equal(resp("reminded"), c.int(2)),
      ],
    },
  ],
});
