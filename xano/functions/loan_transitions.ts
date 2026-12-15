import { defineFunction, input, inp, expr, or, s, ref, c, guard, obj, withFilters, fl, expect, resp, type Value } from "@xano/sdk";
import { userTable } from "@xano-sdk/auth";
import { itemTable } from "../tables/item.js";
import { LATE_RETURN_SUSPENSION_DAYS, DAY_MS } from "../borrowing_limits.js";
import { loanTable } from "../tables/loan.js";
import { suspensionTable } from "../tables/suspension.js";
import { refuseClash } from "./booking.js";
import { refuseSuspended } from "./borrowing.js";
import { emailLoanDecisionFn, type LoanDecision } from "./loan_decision.js";
import { addNoteFn } from "./notes.js";
import { notifyWaitlistFn } from "./waitlist_notice.js";
import { emailSuspensionFn } from "./suspension_notice.js";

// The decision stands even if the mail does not go out.
const mailDecision = (decision: LoanDecision, reason: Value = c.null()) =>
  s.try_catch({
    try: [
      s.db.get({ table: itemTable, fieldValue: ref("loan.item_id"), as: "item" }),
      s.db.get({ table: userTable, fieldValue: ref("loan.user_id"), as: "member" }),
      s.conditional({
        when: [expr(ref("member"), "!=", c.null()), expr(ref("item"), "!=", c.null())],
        then: [
          s.function.run({
            fn: emailLoanDecisionFn,
            input: {
              to: ref("member.email"),
              decision: c.text(decision),
              item_name: ref("item.name"),
              user_name: ref("member.name"),
              start_date: ref("loan.start_date"),
              due_date: ref("loan.due_date"),
              reason,
            },
          }),
        ],
      }),
    ],
  });

export const approveLoanFn = defineFunction({
  name: "approve_loan",
  description: "Approve a loan request unless its dates clash with another booking of the item.",
  input: { loan_id: input.int({ required: true }) },
  stack: [
    s.db.get({ table: loanTable, fieldValue: inp("loan_id"), as: "loan" }),
    guard.found("loan", { message: "Loan not found." }),
    s.precondition({
      expr: expr(ref("loan.status"), "=", c.text("requested")),
      error_type: "badrequest",
      error: c.text("Loan is not requested."),
    }),
    ...refuseSuspended(ref("loan.user_id")),
    ...refuseClash(ref("loan.item_id"), ref("loan.start_date"), ref("loan.due_date")),
    s.db.patch({
      table: loanTable,
      fieldValue: inp("loan_id"),
      data: obj({ status: c.text("approved") }),
      as: "updated",
    }),
    mailDecision("approved"),
  ],
  response: ref("updated"),
});

export const rejectLoanFn = defineFunction({
  name: "reject_loan",
  description: "Turn down a loan request, tell the member why, and pass the item to its waitlist.",
  input: {
    loan_id: input.int({ required: true }),
    reason: input.text({ methods: ["trim"] }),
  },
  stack: [
    s.db.get({ table: loanTable, fieldValue: inp("loan_id"), as: "loan" }),
    guard.found("loan", { message: "Loan not found." }),
    s.precondition({
      expr: expr(ref("loan.status"), "=", c.text("requested")),
      error_type: "badrequest",
      error: c.text("Loan is not requested."),
    }),
    s.set_var("reason", c.null()),
    s.conditional({
      when: expr(withFilters(inp("reason"), fl.first_notnull(""), fl.trim()), "!=", c.text("")),
      then: [s.update_var("reason", inp("reason"))],
    }),
    s.db.patch({
      table: loanTable,
      fieldValue: inp("loan_id"),
      data: obj({ status: c.text("rejected"), rejection_reason: ref("reason") }),
      as: "updated",
    }),
    s.function.run({ fn: notifyWaitlistFn, input: { item_id: ref("loan.item_id") } }),
    mailDecision("rejected", ref("reason")),
  ],
  response: ref("updated"),
});

export const checkoutLoanFn = defineFunction({
  name: "checkout_loan",
  input: { loan_id: input.int({ required: true }) },
  stack: [
    s.db.get({ table: loanTable, fieldValue: inp("loan_id"), as: "loan" }),
    guard.found("loan", { message: "Loan not found." }),
    s.precondition({
      expr: expr(ref("loan.status"), "=", c.text("approved")),
      error_type: "badrequest",
      error: c.text("Loan is not approved."),
    }),
    s.db.get({ table: itemTable, fieldValue: ref("loan.item_id"), as: "item" }),
    guard.found("item", { message: "Item not found." }),
    s.precondition({
      expr: expr(ref("item.status"), "=", c.text("available")),
      error_type: "badrequest",
      error: c.text("Item is not available."),
    }),
    s.db.patch({
      table: itemTable,
      fieldValue: ref("loan.item_id"),
      data: obj({ status: c.text("on_loan") }),
    }),
    s.db.patch({
      table: loanTable,
      fieldValue: inp("loan_id"),
      data: obj({ status: c.text("out") }),
      as: "updated",
    }),
  ],
  response: ref("updated"),
});

export const emailLoanExtendedFn = defineFunction({
  name: "email_loan_extended",
  input: {
    to: input.text({ required: true }),
    item_name: input.text({ required: true }),
    user_name: input.text({ required: true }),
    due_date: input.text({ required: true }),
  },
  stack: [
    s.util.send_email({
      service_provider: c.text("xano"),
      to: inp("to"),
      subject: withFilters(inp("item_name"), fl.concat(c.text(" loan extended"))),
      message: withFilters(
        c.text("Hi "),
        fl.concat(inp("user_name")),
        fl.concat(c.text(", your loan of the ")),
        fl.concat(inp("item_name")),
        fl.concat(c.text(" has been extended. It is now due back on ")),
        fl.concat(inp("due_date")),
        fl.concat(c.text(".")),
      ),
    }),
  ],
  response: { sent: c.bool(true) },
});

export const extendLoanFn = defineFunction({
  name: "extend_loan",
  description: "Push back the due date of a checked-out loan unless the new dates clash with another booking.",
  input: { loan_id: input.int({ required: true }), due_date: input.date({ required: true }) },
  stack: [
    s.db.get({
      table: loanTable,
      fieldValue: inp("loan_id"),
      as: "loan",
      mock: { "extends with a mocked loan": c.obj({ id: 7, item_id: 3, user_id: 5, status: "out", start_date: "2099-01-01", due_date: "2099-01-05" }) },
    }),
    guard.found("loan", { message: "Loan not found." }),
    s.precondition({
      expr: expr(ref("loan.status"), "=", c.text("out")),
      error_type: "badrequest",
      error: c.text("Loan is not checked out."),
    }),
    s.precondition({
      expr: expr(inp("due_date"), ">", ref("loan.due_date")),
      error_type: "badrequest",
      error: c.text("New due date must be after the current one."),
    }),
    s.set_var("today", withFilters(c.now(), fl.epochms_date("Y-m-d", "UTC"))),
    s.precondition({
      expr: expr(inp("due_date"), ">=", ref("today")),
      error_type: "badrequest",
      error: c.text("New due date cannot be in the past."),
    }),
    ...refuseClash(ref("loan.item_id"), ref("loan.start_date"), inp("due_date"), inp("loan_id")),
    s.db.patch({
      table: loanTable,
      fieldValue: inp("loan_id"),
      data: obj({
        due_date: inp("due_date"),
        overdue: c.bool(false),
        reminder_sent_at: c.null(),
        overdue_notified_at: c.null(),
      }),
      as: "updated",
      mock: { "extends with a mocked loan": c.obj({ id: 7, due_date: "2099-01-10", overdue: false, reminder_sent_at: null, overdue_notified_at: null }) },
    }),
    // The extension stands even if the mail does not go out.
    s.try_catch({
      try: [
        s.db.get({ table: itemTable, fieldValue: ref("loan.item_id"), as: "item", mock: { "extends with a mocked loan": c.obj({ name: "drill" }) } }),
        s.db.get({ table: userTable, fieldValue: ref("loan.user_id"), as: "member", mock: { "extends with a mocked loan": c.obj({ name: "Ana", email: "ana@example.com" }) } }),
        s.function.run({
          fn: emailLoanExtendedFn,
          input: {
            to: ref("member.email"),
            item_name: ref("item.name"),
            user_name: ref("member.name"),
            due_date: inp("due_date"),
          },
          mock: { "extends with a mocked loan": c.obj({ sent: true }) },
        }),
      ],
    }),
  ],
  response: ref("updated"),
  tests: [
    {
      name: "extends with a mocked loan",
      input: { loan_id: c.int(7), due_date: c.text("2099-01-10") },
      expect: [
        expect.to_equal(resp("due_date"), c.text("2099-01-10")),
        expect.to_be_false(resp("overdue")),
        expect.to_be_null(resp("reminder_sent_at")),
        expect.to_be_null(resp("overdue_notified_at")),
      ],
    },
  ],
});

export const returnLoanFn = defineFunction({
  name: "return_loan",
  description: "Check a loan back in, log the item's condition, send it to repair or back on the shelf, and suspend a late borrower.",
  input: {
    loan_id: input.int({ required: true }),
    user_id: input.int({ required: true }),
    note: input.text({ methods: ["trim"] }),
    needs_repair: input.bool(),
  },
  stack: [
    s.db.get({ table: loanTable, fieldValue: inp("loan_id"), as: "loan" }),
    guard.found("loan", { message: "Loan not found." }),
    s.precondition({
      expr: expr(ref("loan.status"), "=", c.text("out")),
      error_type: "badrequest",
      error: c.text("Loan is not checked out."),
    }),
    s.conditional({
      when: expr(inp("needs_repair"), "=", c.bool(true)),
      then: [
        s.db.patch({
          table: itemTable,
          fieldValue: ref("loan.item_id"),
          data: obj({ status: c.text("in_repair") }),
        }),
      ],
      else: [
        s.db.patch({
          table: itemTable,
          fieldValue: ref("loan.item_id"),
          data: obj({ status: c.text("available") }),
        }),
      ],
    }),
    s.db.patch({
      table: loanTable,
      fieldValue: inp("loan_id"),
      data: obj({ status: c.text("returned"), returned_at: c.now() }),
      as: "updated",
    }),
    s.set_var("today", withFilters(c.now(), fl.epochms_date("Y-m-d", "UTC"))),
    s.set_var("suspension", c.null()),
    s.conditional({
      when: or(
        expr(ref("loan.overdue"), "=", c.bool(true)),
        expr(ref("loan.due_date"), "<", ref("today")),
      ),
      then: [
        s.db.add({
          table: suspensionTable,
          row: {
            user_id: ref("loan.user_id"),
            loan_id: inp("loan_id"),
            created_by: inp("user_id"),
            reason: "Returned late",
            ends_at: withFilters(c.now(), fl.add(LATE_RETURN_SUSPENSION_DAYS * DAY_MS)),
          },
          as: "suspended",
        }),
        s.update_var("suspension", ref("suspended")),
        s.function.run({
          fn: emailSuspensionFn,
          input: { user_id: ref("loan.user_id"), reason: ref("suspended.reason"), ends_at: ref("suspended.ends_at") },
        }),
      ],
    }),
    s.set_var("note", c.null()),
    s.conditional({
      when: expr(withFilters(inp("note"), fl.first_notnull(""), fl.trim()), "!=", c.text("")),
      then: [
        s.function.run({
          fn: addNoteFn,
          input: { item_id: ref("loan.item_id"), user_id: inp("user_id"), note: inp("note") },
          as: "added",
        }),
        s.update_var("note", ref("added")),
      ],
    }),
    s.function.run({ fn: notifyWaitlistFn, input: { item_id: ref("loan.item_id") }, as: "notice" }),
  ],
  response: {
    loan: ref("updated"),
    note: ref("note"),
    suspension: ref("suspension"),
    notified_user_id: ref("notice.notified_user_id"),
  },
});

export const cancelLoanFn = defineFunction({
  name: "cancel_loan",
  description: "Let a member withdraw a loan request before it is approved.",
  input: { loan_id: input.int({ required: true }), user_id: input.int({ required: true }) },
  stack: [
    s.db.get({ table: loanTable, fieldValue: inp("loan_id"), as: "loan" }),
    guard.found("loan", { message: "Loan not found." }),
    s.precondition({
      expr: expr(ref("loan.user_id"), "=", inp("user_id")),
      error_type: "notfound",
      error: c.text("Loan not found."),
    }),
    s.precondition({
      expr: expr(ref("loan.status"), "=", c.text("requested")),
      error_type: "badrequest",
      error: c.text("Only a pending request can be cancelled."),
    }),
    s.db.patch({
      table: loanTable,
      fieldValue: inp("loan_id"),
      data: obj({ status: c.text("cancelled") }),
      as: "updated",
    }),
    s.function.run({ fn: notifyWaitlistFn, input: { item_id: ref("loan.item_id") } }),
  ],
  response: ref("updated"),
});
