import { NextResponse } from "next/server";
import { z } from "zod";
import { withPageAcl } from "@/lib/dashboard-acl-guard";
import { currentDashboardAcl } from "@/lib/dashboard-acl-context";
import { accountingDiscussion } from "@/lib/qbo/store";
import { discussionTarget } from "@/lib/qbo/discussion-target";
import { accountingMentionCandidates } from "@/lib/qbo/discussion-people";
import { resolveWorkFlowMentions } from "@/lib/workflow-platform/mentions";
import { notifyActiveStaff } from "@/lib/staff-notifications";

const numericId = z.string().regex(/^\d{1,18}$/);
const update = discussionTarget
  .extend({
    body: z.string().trim().min(1).max(4000),
    parent: numericId.nullable(),
    attachmentIds: z.array(numericId).max(20).optional(),
  })
  .strict();
const reaction = discussionTarget
  .extend({ reaction: z.enum(["like", "celebrate", "support"]), noteId: numericId, active: z.boolean() })
  .strict();

const edit = discussionTarget
  .extend({
    action: z.literal("edit"),
    noteId: numericId,
    revision: z.number().int().positive(),
    body: z.string().trim().min(1).max(4000),
  })
  .strict();
const remove = discussionTarget
  .extend({ action: z.literal("delete"), noteId: numericId, revision: z.number().int().positive() })
  .strict();
const resolve = discussionTarget.extend({ action: z.literal("resolve"), resolved: z.boolean() }).strict();

async function handle(request) {
  const { user, pages } = currentDashboardAcl();
  const write = request.method === "POST";
  const input = write
    ? await request.json().catch(() => null)
    : Object.fromEntries(new URL(request.url).searchParams);
  const parsed = (write ? z.union([update, reaction, edit, remove, resolve]) : discussionTarget).safeParse(
    input,
  );
  if (!parsed.success) return NextResponse.json({ error: "Invalid discussion request." }, { status: 400 });
  const data = parsed.data;
  const people = !write || data.body?.includes("@") ? await accountingMentionCandidates() : [];
  const mentions = data.body ? resolveWorkFlowMentions({ bodyText: data.body, candidates: people }) : [];
  let result;
  try {
    result = await accountingDiscussion({ ...data, mentions }, user);
  } catch (cause) {
    if (cause.status === 409) return NextResponse.json({ error: cause.message }, { status: 409 });
    throw cause;
  }
  if (!result) return NextResponse.json({ error: "Record or reply target unavailable." }, { status: 404 });
  if (result.postedId && mentions.length)
    await notifyActiveStaff({
      eventType: "accounting_mention",
      summary: `${user.name || "A team member"} mentioned you in Accounting.`,
      userIds: mentions.map((person) => person.id),
      dedupeKey: `accounting-note:${result.postedId}`,
      fieldDiff: {
        tab: "accounting",
        webDeepLink:
          "/dashboard?" +
          new URLSearchParams({
            tab: "accounting",
            accountingRealm: data.realm,
            accountingType: data.type,
            accountingRecord: data.id,
            accountingUpdate: result.postedId,
          }),
      },
    });
  return NextResponse.json({
    notes: result.notes,
    resolved: result.resolved,
    ...(!write && { people, writable: pages.accounting.write }),
  });
}
export const GET = withPageAcl("/api/dashboard/accounting/discussion", "GET", handle);
export const POST = withPageAcl("/api/dashboard/accounting/discussion", "POST", handle);
