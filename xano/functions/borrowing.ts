import { defineFunction, input, inp, col, cmp, expr, or, s, ref, c, guard, obj, withFilters, fl, statements, type Value } from "@xano/sdk";
import { userTable } from "@xano-sdk/auth";
import { DAY_MS, MAX_OPEN_LOANS } from "../borrowing_limits.js";
import { loanTable, OPEN_LOAN_STATUSES } from "../tables/loan.js";
import { suspensionTable } from "../tables/suspension.js";
import { emailLiftFn, emailSuspensionFn } from "./suspension_notice.js";

const activeSuspension = (userId: Value) => [
  expr(col("user_id"), "=", userId),
  expr(col("lifted_at"), "=", c.null()),
  or(expr(col("ends_at"), "=", c.null()), expr(col("ends_at"), ">", ref("now"))),
];

export const borrowingStatusFn = defineFunction({
  name: "borrowing_status",
  description: "Whether a member may borrow: open loans against the limit, overdue loans, and any active suspension.",
  input: { user_id: input.int({ required: true }) },
  stack: [
    s.set_var("now", c.now()),
    s.set_var("today", withFilters(c.now(), fl.epochms_date("Y-m-d", "UTC"))),
    s.db.query({
      table: loanTable,
      where: [
        expr(col("user_id"), "=", inp("user_id")),
        cmp(col("status"), "in", c.array([...OPEN_LOAN_STATUSES])),
      ],
      returnType: "count",
      as: "open_loans",
    }),
    s.db.query({
      table: loanTable,
      where: [
        expr(col("user_id"), "=", inp("user_id")),
        expr(col("status"), "=", c.text("out")),
        expr(col("due_date"), "<", ref("today")),
      ],
      returnType: "count",
      as: "overdue_loans",
    }),
    s.db.query({
      table: suspensionTable,
      where: activeSuspension(inp("user_id")),
      sort: [{ sortBy: "created_at", dir: "desc" }],
      returnType: "single",
      as: "suspension",
    }),
    s.set_var("can_borrow", c.bool(false)),
    s.conditional({
      when: expr(ref("suspension"), "=", c.null()),
      then: [
        s.conditional({
          when: expr(ref("overdue_loans"), "=", c.int(0)),
          then: [
            s.conditional({
              when: expr(ref("open_loans"), "<", c.int(MAX_OPEN_LOANS)),
              then: [s.update_var("can_borrow", c.bool(true))],
            }),
          ],
        }),
      ],
    }),
  ],
  response: {
    limit: c.int(MAX_OPEN_LOANS),
    open_loans: ref("open_loans"),
    overdue_loans: ref("overdue_loans"),
    suspension: ref("suspension"),
    can_borrow: ref("can_borrow"),
  },
});

// Binds `borrowing` for the caller to check the open-loan limit against.
export const refuseSuspended = (userId: Value) =>
  statements(
    s.function.run({ fn: borrowingStatusFn, input: { user_id: userId }, as: "borrowing" }),
    s.precondition({
      expr: expr(ref("borrowing.suspension"), "=", c.null()),
      error_type: "badrequest",
      error: withFilters(
        c.text("Borrowing is suspended: "),
        fl.concat(ref("borrowing.suspension.reason", { safe: true })),
      ),
    }),
    s.precondition({
      expr: expr(ref("borrowing.overdue_loans"), "=", c.int(0)),
      error_type: "badrequest",
      error: c.text("Overdue loans must be returned before borrowing anything else."),
    }),
  );

export const suspendMemberFn = defineFunction({
  name: "suspend_member",
  description: "Stop a member from borrowing, for a number of days or until an admin lifts it.",
  input: {
    user_id: input.int({ required: true }),
    admin_id: input.int({ required: true }),
    reason: input.text({ required: true, methods: ["trim"] }),
    days: input.int({ nullable: true }),
  },
  stack: [
    s.db.get({ table: userTable, fieldValue: inp("user_id"), output: ["id"], as: "member" }),
    guard.found("member", { message: "Member not found." }),
    s.precondition({
      expr: expr(inp("reason"), "!=", c.text("")),
      error_type: "badrequest",
      error: c.text("Give a reason for the suspension."),
    }),
    s.set_var("now", c.now()),
    s.db.query({
      table: suspensionTable,
      where: activeSuspension(inp("user_id")),
      returnType: "exists",
      as: "already",
    }),
    s.precondition({
      expr: expr(ref("already"), "=", c.bool(false)),
      error_type: "badrequest",
      error: c.text("Member is already suspended."),
    }),
    s.set_var("ends_at", c.null()),
    s.conditional({
      when: expr(inp("days"), "!=", c.null()),
      then: [
        s.precondition({
          expr: expr(inp("days"), ">", c.int(0)),
          error_type: "badrequest",
          error: c.text("A suspension lasts at least one day."),
        }),
        s.update_var("ends_at", withFilters(inp("days"), fl.mul(DAY_MS), fl.add(ref("now")))),
      ],
    }),
    s.db.add({
      table: suspensionTable,
      row: {
        user_id: inp("user_id"),
        reason: inp("reason"),
        ends_at: ref("ends_at"),
        created_by: inp("admin_id"),
      },
      as: "suspension",
    }),
    s.function.run({
      fn: emailSuspensionFn,
      input: { user_id: inp("user_id"), reason: ref("suspension.reason"), ends_at: ref("suspension.ends_at") },
      as: "mail",
    }),
  ],
  response: { suspension: ref("suspension"), emailed: ref("mail.sent") },
});

export const liftSuspensionFn = defineFunction({
  name: "lift_suspension",
  description: "End every active suspension a member has.",
  input: { user_id: input.int({ required: true }) },
  stack: [
    s.set_var("now", c.now()),
    s.db.query({ table: suspensionTable, where: activeSuspension(inp("user_id")), as: "active" }),
    s.precondition({
      expr: expr(withFilters(ref("active"), fl.count()), ">", c.int(0)),
      error_type: "badrequest",
      error: c.text("Member is not suspended."),
    }),
    s.foreach({
      list: ref("active"),
      as: "suspension",
      body: [
        s.db.patch({
          table: suspensionTable,
          fieldValue: ref("suspension.id"),
          data: obj({ lifted_at: ref("now") }),
        }),
      ],
    }),
    s.function.run({ fn: emailLiftFn, input: { user_id: inp("user_id") }, as: "mail" }),
  ],
  response: { lifted: withFilters(ref("active"), fl.count()), emailed: ref("mail.sent") },
});

export const memberSuspensionsFn = defineFunction({
  name: "member_suspensions",
  description: "Every suspension a member has had, newest first.",
  input: { user_id: input.int({ required: true }) },
  stack: [
    s.db.query({
      table: suspensionTable,
      where: expr(col("user_id"), "=", inp("user_id")),
      sort: [{ sortBy: "created_at", dir: "desc" }],
      as: "suspensions",
    }),
  ],
  response: ref("suspensions"),
});
