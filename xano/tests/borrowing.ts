import { workflowTest, s, ref, c, withFilters, fl } from "@xano/sdk";
import { userTable } from "@xano-sdk/auth";
import { DAY_MS, LATE_RETURN_SUSPENSION_DAYS, MAX_OPEN_LOANS } from "../borrowing_limits.js";
import { borrowingStatusFn, liftSuspensionFn, suspendMemberFn } from "../functions/borrowing.js";
import { approveLoanFn, returnLoanFn } from "../functions/loan_transitions.js";
import { memberHistoryFn } from "../functions/members.js";
import { requestLoanFn } from "../functions/request_loan.js";
import { emailLiftFn, emailSuspensionFn } from "../functions/suspension_notice.js";
import { itemTable } from "../tables/item.js";
import { LOAN_STATUSES, loanTable } from "../tables/loan.js";
import { suspensionTable } from "../tables/suspension.js";

type LoanStatus = (typeof LOAN_STATUSES)[number];

const LONG_AGO = 1577836800000;

const person = (as: string, role: "member" | "admin" = "member") =>
  s.db.add({
    table: userTable,
    row: { name: as, email: `${as}@example.com`, password: "borrow123", role },
    as,
  });

const item = (as: string, status: "available" | "on_loan" = "available") =>
  s.db.add({ table: itemTable, row: { name: as, category: "power tools", status }, as });

const fixtures = [person("member"), item("wanted")];

const loan = (on: string, status: LoanStatus, start: string, due: string, as = `${on}_loan`) =>
  s.db.add({
    table: loanTable,
    row: { item_id: ref(`${on}.id`), user_id: ref("member.id"), start_date: start, due_date: due, status },
    as,
  });

const late = (on: string) => loan(on, "out", "2026-01-01", "2026-01-08");

const suspension = (endsAt: number | null) =>
  s.db.add({
    table: suspensionTable,
    row: { user_id: ref("member.id"), reason: "Damaged a saw", ends_at: endsAt },
  });

const request = s.function.run({
  fn: requestLoanFn,
  input: {
    user_id: ref("member.id"),
    item_id: ref("wanted.id"),
    start_date: c.text("2099-11-01"),
    due_date: c.text("2099-11-08"),
  },
  as: "requested",
});

const status = s.function.run({ fn: borrowingStatusFn, input: { user_id: ref("member.id") }, as: "status" });

const suspend = (days?: number, reason = "Lost the ladder feet") =>
  s.function.run({
    fn: suspendMemberFn,
    input: {
      user_id: ref("member.id"),
      admin_id: ref("admin.id"),
      reason: c.text(reason),
      days: days === undefined ? c.null() : c.int(days),
    },
    as: "suspended",
  });

const startClock = s.set_var("before", c.now());

const endsAfterDays = (days: number, endsAt: string) => [
  s.set_var("earliest", withFilters(ref("before"), fl.add(days * DAY_MS - 1))),
  s.set_var("latest", withFilters(c.now(), fl.add(days * DAY_MS + 1))),
  s.expect.to_be_within({ expr: ref(endsAt), min: ref("earliest"), max: ref("latest") }),
];

export const borrowingClearTest = workflowTest({
  name: "a member with nothing open may borrow",
  stack: [
    ...fixtures,
    status,
    s.expect.to_be_true({ expr: ref("status.can_borrow") }),
    s.expect.to_equal({ expr: ref("status.limit"), value: c.int(MAX_OPEN_LOANS) }),
    s.expect.to_equal({ expr: ref("status.open_loans"), value: c.int(0) }),
    s.expect.to_be_null({ expr: ref("status.suspension") }),
  ],
});

export const borrowingCountsTest = workflowTest({
  name: "borrowing status counts open and overdue loans",
  stack: [
    ...fixtures,
    item("drill", "on_loan"),
    item("ladder"),
    late("drill"),
    loan("ladder", "requested", "2099-01-01", "2099-01-08"),
    loan("wanted", "returned", "2026-01-01", "2026-01-08"),
    status,
    s.expect.to_equal({ expr: ref("status.open_loans"), value: c.int(2) }),
    s.expect.to_equal({ expr: ref("status.overdue_loans"), value: c.int(1) }),
    s.expect.to_be_false({ expr: ref("status.can_borrow") }),
  ],
});

const atLimit = [
  item("drill", "on_loan"),
  item("ladder"),
  item("saw"),
  loan("drill", "out", "2026-12-01", "2099-01-08"),
  loan("ladder", "approved", "2099-01-01", "2099-01-08"),
  loan("saw", "requested", "2099-02-01", "2099-02-08"),
];

export const requestLimitTest = workflowTest({
  name: "loan request refuses a member at the open-loan limit",
  stack: [
    s.expect.to_throw({
      body: [...fixtures, ...atLimit, request],
      exception: c.text(`at most ${MAX_OPEN_LOANS} loans`),
    }),
  ],
});

export const limitStatusTest = workflowTest({
  name: "a member at the open-loan limit may not borrow",
  stack: [...fixtures, ...atLimit, status, s.expect.to_be_false({ expr: ref("status.can_borrow") })],
});

export const requestBesideFinishedTest = workflowTest({
  name: "finished loans do not count toward the limit",
  stack: [
    ...fixtures,
    item("drill"),
    item("ladder"),
    item("saw"),
    loan("drill", "returned", "2099-01-01", "2099-01-08"),
    loan("ladder", "rejected", "2099-01-01", "2099-01-08"),
    loan("saw", "cancelled", "2099-02-01", "2099-02-08"),
    request,
    s.expect.to_equal({ expr: ref("requested.status"), value: c.text("requested") }),
  ],
});

export const requestOverdueTest = workflowTest({
  name: "loan request refuses a member with an overdue loan",
  stack: [
    s.expect.to_throw({
      body: [...fixtures, item("drill", "on_loan"), late("drill"), request],
      exception: c.text("Overdue loans must be returned"),
    }),
  ],
});

export const requestSuspendedTest = workflowTest({
  name: "loan request refuses a suspended member",
  stack: [
    s.expect.to_throw({
      body: [...fixtures, suspension(null), request],
      exception: c.text("Borrowing is suspended: Damaged a saw"),
    }),
  ],
});

export const requestAfterSuspensionTest = workflowTest({
  name: "an ended suspension does not block a request",
  stack: [
    ...fixtures,
    suspension(LONG_AGO),
    request,
    s.expect.to_equal({ expr: ref("requested.status"), value: c.text("requested") }),
  ],
});

export const approveSuspendedTest = workflowTest({
  name: "approve refuses a request from a suspended member",
  stack: [
    s.expect.to_throw({
      body: [
        ...fixtures,
        loan("wanted", "requested", "2099-01-01", "2099-01-08"),
        suspension(null),
        s.function.run({ fn: approveLoanFn, input: { loan_id: ref("wanted_loan.id") } }),
      ],
      exception: c.text("Borrowing is suspended"),
    }),
  ],
});

const checkIn = (on: string) =>
  s.function.run({
    fn: returnLoanFn,
    input: { loan_id: ref(`${on}_loan.id`), user_id: ref("member.id") },
    as: "result",
  });

export const returnLateTest = workflowTest({
  name: "a late return suspends the borrower",
  stack: [
    ...fixtures,
    item("drill", "on_loan"),
    late("drill"),
    startClock,
    checkIn("drill"),
    s.expect.to_equal({ expr: ref("result.suspension.reason"), value: c.text("Returned late") }),
    s.expect.to_equal({ expr: ref("result.suspension.loan_id"), value: ref("drill_loan.id") }),
    s.expect.to_equal({ expr: ref("result.suspension.created_by"), value: ref("member.id") }),
    ...endsAfterDays(LATE_RETURN_SUSPENSION_DAYS, "result.suspension.ends_at"),
    status,
    s.expect.to_not_be_null({ expr: ref("status.suspension") }),
    s.expect.to_be_false({ expr: ref("status.can_borrow") }),
  ],
});

export const returnOnTimeTest = workflowTest({
  name: "an on-time return suspends no one",
  stack: [
    ...fixtures,
    item("drill", "on_loan"),
    loan("drill", "out", "2026-12-01", "2099-01-08"),
    checkIn("drill"),
    s.expect.to_be_null({ expr: ref("result.suspension") }),
    status,
    s.expect.to_be_true({ expr: ref("status.can_borrow") }),
  ],
});

export const suspendTest = workflowTest({
  name: "suspend stops a member borrowing for some days",
  stack: [
    ...fixtures,
    person("admin", "admin"),
    startClock,
    suspend(3, "  Lost the ladder feet "),
    s.expect.to_equal({ expr: ref("suspended.suspension.reason"), value: c.text("Lost the ladder feet") }),
    s.expect.to_equal({ expr: ref("suspended.suspension.created_by"), value: ref("admin.id") }),
    ...endsAfterDays(3, "suspended.suspension.ends_at"),
    s.db.get({ table: suspensionTable, fieldValue: ref("suspended.suspension.id"), as: "stored" }),
    s.expect.to_equal({ expr: ref("stored.ends_at"), value: ref("suspended.suspension.ends_at") }),
    status,
    s.expect.to_equal({ expr: ref("status.suspension.id"), value: ref("suspended.suspension.id") }),
  ],
});

export const suspendIndefiniteTest = workflowTest({
  name: "suspend without days lasts until lifted",
  stack: [
    ...fixtures,
    person("admin", "admin"),
    suspend(),
    s.expect.to_be_null({ expr: ref("suspended.suspension.ends_at") }),
  ],
});

export const suspendTwiceTest = workflowTest({
  name: "suspend refuses a member already suspended",
  stack: [
    s.expect.to_throw({
      body: [...fixtures, person("admin", "admin"), suspension(null), suspend(3)],
      exception: c.text("already suspended"),
    }),
  ],
});

export const suspendZeroDaysTest = workflowTest({
  name: "suspend refuses zero days",
  stack: [
    s.expect.to_throw({
      body: [...fixtures, person("admin", "admin"), suspend(0)],
      exception: c.text("at least one day"),
    }),
  ],
});

export const suspensionMailUnknownTest = workflowTest({
  name: "suspension email skips a member who does not exist",
  stack: [
    s.function.run({
      fn: emailSuspensionFn,
      input: { user_id: c.int(999999), reason: c.text("Returned late"), ends_at: c.null() },
      as: "mailed",
    }),
    s.expect.to_be_false({ expr: ref("mailed.sent") }),
  ],
});

export const suspendMailTest = workflowTest({
  name: "suspending a member reports the member email",
  stack: [
    ...fixtures,
    person("admin", "admin"),
    suspend(),
    s.expect.to_not_be_null({ expr: ref("suspended.emailed") }),
  ],
});

export const liftMailUnknownTest = workflowTest({
  name: "lift email skips a member who does not exist",
  stack: [
    s.function.run({ fn: emailLiftFn, input: { user_id: c.int(999999) }, as: "mailed" }),
    s.expect.to_be_false({ expr: ref("mailed.sent") }),
  ],
});

export const liftTest = workflowTest({
  name: "lifting a suspension lets the member borrow again",
  stack: [
    ...fixtures,
    person("admin", "admin"),
    suspend(),
    s.function.run({ fn: liftSuspensionFn, input: { user_id: ref("member.id") }, as: "lifted" }),
    s.expect.to_equal({ expr: ref("lifted.lifted"), value: c.int(1) }),
    s.db.get({ table: suspensionTable, fieldValue: ref("suspended.suspension.id"), as: "stored" }),
    s.expect.to_not_be_null({ expr: ref("stored.lifted_at") }),
    request,
    s.expect.to_equal({ expr: ref("requested.status"), value: c.text("requested") }),
  ],
});

export const liftMailTest = workflowTest({
  name: "lifting a suspension reports the member email",
  stack: [
    ...fixtures,
    person("admin", "admin"),
    suspend(),
    s.function.run({ fn: liftSuspensionFn, input: { user_id: ref("member.id") }, as: "lifted" }),
    s.expect.to_not_be_null({ expr: ref("lifted.emailed") }),
  ],
});

export const liftNotSuspendedTest = workflowTest({
  name: "lift refuses a member who is not suspended",
  stack: [
    s.expect.to_throw({
      body: [
        ...fixtures,
        suspension(LONG_AGO),
        s.function.run({ fn: liftSuspensionFn, input: { user_id: ref("member.id") } }),
      ],
      exception: c.text("not suspended"),
    }),
  ],
});

export const memberSuspensionsTest = workflowTest({
  name: "member history lists suspensions and borrowing status",
  stack: [
    ...fixtures,
    suspension(LONG_AGO),
    suspension(null),
    s.function.run({ fn: memberHistoryFn, input: { user_id: ref("member.id") }, as: "history" }),
    s.expect.to_equal({ expr: withFilters(ref("history.suspensions"), fl.count()), value: c.int(2) }),
    s.expect.to_be_false({ expr: ref("history.borrowing.can_borrow") }),
  ],
});
