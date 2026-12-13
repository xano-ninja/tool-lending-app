import { query, input, inp, s, ref, guard, auth } from "@xano/sdk";
import { userTable } from "@xano-sdk/auth";
import { liftSuspensionFn, suspendMemberFn } from "../functions/borrowing.js";
import { listMembersFn, memberHistoryFn } from "../functions/members.js";
import { api } from "./group.js";

export const memberLoansQuery = query({
  name: "members/{id}/loans",
  verb: "GET",
  apiGroup: api,
  auth: userTable,
  input: { id: input.int({ required: true }) },
  stack: [
    ...guard.role(userTable, "admin"),
    s.function.run({ fn: memberHistoryFn, input: { user_id: inp("id") }, as: "history" }),
  ],
  response: ref("history"),
});

export const membersQuery = query({
  name: "members",
  verb: "GET",
  apiGroup: api,
  auth: userTable,
  stack: [
    ...guard.role(userTable, "admin"),
    s.function.run({ fn: listMembersFn, as: "members" }),
  ],
  response: ref("members"),
});

export const suspendMemberQuery = query({
  name: "members/{id}/suspension",
  verb: "POST",
  apiGroup: api,
  auth: userTable,
  input: {
    id: input.int({ required: true }),
    reason: input.text({ required: true, methods: ["trim"] }),
    days: input.int({ nullable: true }),
  },
  stack: [
    ...guard.role(userTable, "admin"),
    s.function.run({
      fn: suspendMemberFn,
      input: { user_id: inp("id"), admin_id: auth("id"), reason: inp("reason"), days: inp("days") },
      as: "suspension",
    }),
  ],
  response: ref("suspension"),
});

export const liftSuspensionQuery = query({
  name: "members/{id}/suspension",
  verb: "DELETE",
  apiGroup: api,
  auth: userTable,
  input: { id: input.int({ required: true }) },
  stack: [
    ...guard.role(userTable, "admin"),
    s.function.run({ fn: liftSuspensionFn, input: { user_id: inp("id") }, as: "lifted" }),
  ],
  response: ref("lifted"),
});
