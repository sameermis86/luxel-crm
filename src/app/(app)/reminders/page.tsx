import { redirect } from "next/navigation";

/** Reminders now live on each lead (Reminder panel) and are reached from My follow-ups. */
export default function OldRemindersPage() {
  redirect("/follow-ups");
}
