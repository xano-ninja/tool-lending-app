import { defineFunction, input, inp, col, expr, or, s, ref, c, guard, withFilters, fl } from "@xano/sdk";
import { suspensionTable } from "../tables/suspension.js";
import { userTable } from "@xano-sdk/auth";
import { itemTable } from "../tables/item.js";
import { loanTable } from "../tables/loan.js";
import { borrowingStatusFn, memberSuspensionsFn } from "./borrowing.js";
import { memberWaitlistFn } from "./waitlist_queue.js";

export const listMembersFn = defineFunction({
  name: "list_members",
  stack: [
    s.set_var("now", c.now()),
    s.db.query({
      table: userTable,
      output: ["id", "name", "email", "role", "created_at"],
      bind: [
        {
          table: suspensionTable,
          as: "suspension_row",
          join: "left",
          where: [
            expr(col("id"), "=", col("suspension_row.user_id")),
            expr(col("suspension_row.lifted_at"), "=", c.null()),
            or(expr(col("suspension_row.ends_at"), "=", c.null()), expr(col("suspension_row.ends_at"), ">", ref("now"))),
          ],
        },
      ],
      eval: [{ name: "suspension_row.id", as: "suspension_id" }],
      sort: [{ sortBy: "name", dir: "asc" }],
      as: "members",
    }),
  ],
  response: withFilters(ref("members"), fl.unique("id")),
});

export const memberLoansFn = defineFunction({
  name: "member_loans",
  description: "A member's loans, newest start date first, with item names.",
  input: { user_id: input.int({ required: true }) },
  stack: [
    s.db.query({
      table: loanTable,
      where: expr(col("user_id"), "=", inp("user_id")),
      bind: [
        {
          table: itemTable,
          as: "item_row",
          join: "left",
          where: expr(col("item_id"), "=", col("item_row.id")),
        },
      ],
      eval: [{ name: "item_row.name", as: "item_name" }],
      sort: [{ sortBy: "start_date", dir: "desc" }],
      as: "loans",
    }),
  ],
  response: ref("loans"),
});

export const memberHistoryFn = defineFunction({
  name: "member_history",
  description: "One member with their loans, waitlist entries, suspensions and whether they may borrow.",
  input: { user_id: input.int({ required: true }) },
  stack: [
    s.db.get({
      table: userTable,
      fieldValue: inp("user_id"),
      output: ["id", "name", "email", "role", "created_at"],
      as: "member",
    }),
    guard.found("member", { message: "Member not found." }),
    s.function.run({ fn: memberLoansFn, input: { user_id: inp("user_id") }, as: "loans" }),
    s.function.run({ fn: memberWaitlistFn, input: { user_id: inp("user_id") }, as: "waitlist" }),
    s.function.run({ fn: borrowingStatusFn, input: { user_id: inp("user_id") }, as: "borrowing" }),
    s.function.run({ fn: memberSuspensionsFn, input: { user_id: inp("user_id") }, as: "suspensions" }),
  ],
  response: {
    member: ref("member"),
    loans: ref("loans"),
    waitlist: ref("waitlist"),
    borrowing: ref("borrowing"),
    suspensions: ref("suspensions"),
  },
});
