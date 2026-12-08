import { task, s, every } from "@xano/sdk";
import { remindDueTomorrowFn } from "../functions/due_reminder.js";

export const dueReminderTask = task({
  name: "nightly_due_reminder",
  description: "Email borrowers whose loan is due back tomorrow.",
  schedule: [{ startsOn: "2026-12-09T03:30:00Z", freq: every("1d") }],
  stack: [s.function.run({ fn: remindDueTomorrowFn, as: "result" })],
});
