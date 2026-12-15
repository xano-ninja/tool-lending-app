import { defineFunction, input, inp, expr, and, s, ref, c, guard, withFilters, fl } from "@xano/sdk";
import { ITEM_STATUSES, itemTable } from "../tables/item.js";
import { addNoteFn } from "./notes.js";
import { notifyWaitlistFn } from "./waitlist_notice.js";

const keep = (field: "name" | "category" | "description" | "status") =>
  withFilters(inp(field), fl.first_notnull(ref(`item.${field}`)));

export const updateItemFn = defineFunction({
  name: "update_item",
  description: "Edit an item, keeping fields left out, log an optional condition note, and notify the waitlist when it comes back.",
  input: {
    item_id: input.int({ required: true }),
    name: input.text(),
    category: input.text(),
    description: input.text(),
    status: input.enum([...ITEM_STATUSES]),
    note: input.text({ methods: ["trim"] }),
    user_id: input.int({ nullable: true }),
  },
  stack: [
    s.db.get({ table: itemTable, fieldValue: inp("item_id"), as: "item" }),
    guard.found("item", { message: "Item not found." }),
    s.db.edit({
      table: itemTable,
      fieldValue: inp("item_id"),
      row: {
        name: keep("name"),
        category: keep("category"),
        description: keep("description"),
        status: keep("status"),
      },
      as: "updated",
    }),
    s.conditional({
      when: expr(withFilters(inp("note"), fl.first_notnull(""), fl.trim()), "!=", c.text("")),
      then: [
        s.function.run({
          fn: addNoteFn,
          input: { item_id: inp("item_id"), user_id: inp("user_id"), note: inp("note") },
        }),
      ],
    }),
    s.conditional({
      when: and(
        expr(ref("item.status"), "!=", c.text("available")),
        expr(ref("updated.status"), "=", c.text("available")),
      ),
      then: [s.function.run({ fn: notifyWaitlistFn, input: { item_id: inp("item_id") } })],
    }),
  ],
  response: ref("updated"),
});
