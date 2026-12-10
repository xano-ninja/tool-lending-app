import { table, f } from "@xano/sdk";
import { userTable } from "@xano-sdk/auth";
import { loanTable } from "./loan.js";

export const suspensionTable = table({
  name: "suspension",
  schema: {
    user_id: f.tableRef(userTable, { required: true }),
    reason: f.text({ required: true, methods: ["trim"] }),
    ends_at: f.timestamp({ nullable: true }),
    lifted_at: f.timestamp({ nullable: true }),
    loan_id: f.tableRef(loanTable, { nullable: true }),
    created_by: f.tableRef(userTable, { nullable: true }),
  },
  index: [{ type: "btree", fields: [{ name: "user_id" }] }],
});
