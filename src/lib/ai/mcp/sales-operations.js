import "server-only";
import { z } from "zod";
import { AUDIO_FORMATS, MAX_AUDIO_BYTES, createRecordingSchema } from "@/lib/sales/model";
import { canManageSalesScripts } from "@/lib/sales/permissions";
import { dashboardRouteOperation, optionalText, text, uploadForm } from "./dashboard-route-operation";

const route = (description, config) => dashboardRouteOperation("sales", description, config);
const recording = { recordingId: z.uuid() };
const scripts = () => import("@/app/api/dashboard/sales/scripts/route");
const canManageScripts = ({ user, pages }) => canManageSalesScripts(user, pages);
const scriptFields = { title: text(), body: text(50000), meetingType: optionalText(), scoringGuidance: optionalText(20000) };

export const salesOperations = {
  read_sales_scorecard: route("Read Sales scorecard totals, coaching rubric and rep comparisons for a period.", {
    load: () => import("@/app/api/dashboard/sales/route"),
    query: { from: z.iso.datetime({ offset: true }).optional(), to: z.iso.datetime({ offset: true }).optional(), rep: optionalText(600), team: optionalText(100), q: optionalText() },
    select: ({ analytics, people }) => ({ analytics, people }),
  }),
  list_sales_coaching_threads: route("Read Sales coaching discussion threads and unread state.", {
    path: "/comments", load: () => import("@/app/api/dashboard/sales/comments/route"), query: { recordingId: z.uuid().optional() },
  }),
  mark_sales_coaching_read: route("Mark coaching comments read for the signed-in employee, optionally for one recording.", {
    path: "/comments", load: () => import("@/app/api/dashboard/sales/comments/route"), method: "PATCH",
    body: z.strictObject({ recordingId: z.uuid().optional() }),
  }),
  create_sales_recording: route("Create a Sales recording record from a transcript or in preparation for an audio upload. The user must confirm recording consent.", {
    path: "/recordings", load: () => import("@/app/api/dashboard/sales/recordings/route"), method: "POST",
    body: createRecordingSchema.strict(),
  }),
  prepare_sales_audio_upload: route("Get a short-lived PUT URL for a specific Sales recording and audio file. Upload the bytes with the declared Content-Type before finalizing.", {
    path: "/recordings/[recordingId]/upload", params: recording,
    load: () => import("@/app/api/dashboard/sales/recordings/[recordingId]/upload/route"), method: "POST",
    body: z.strictObject({ type: z.enum(Object.keys(AUDIO_FORMATS)), bytes: z.number().int().positive().max(MAX_AUDIO_BYTES) }),
  }),
  complete_sales_audio_upload: route("Verify and finalize the audio already uploaded for this Sales recording.", {
    path: "/recordings/[recordingId]/complete", params: recording,
    load: () => import("@/app/api/dashboard/sales/recordings/[recordingId]/complete/route"), method: "POST",
    body: z.strictObject({ durationSeconds: z.number().min(0).max(86400).optional() }),
  }),
  open_sales_recording_audio: route("Get the playback link for one accessible Sales recording.", {
    path: "/recordings/[recordingId]/playback", params: recording,
    load: () => import("@/app/api/dashboard/sales/recordings/[recordingId]/playback/route"), response: "download",
  }),
  transcribe_sales_recording: route("Generate a transcript from the saved audio for this Sales recording.", {
    path: "/recordings/[recordingId]/transcribe", params: recording,
    load: () => import("@/app/api/dashboard/sales/recordings/[recordingId]/transcribe/route"), method: "POST",
  }),
  analyze_sales_recording: route("Run the Sales coaching analysis for an existing recording.", {
    path: "/recordings/[recordingId]/process", params: recording,
    load: () => import("@/app/api/dashboard/sales/recordings/[recordingId]/process/route"), method: "POST",
  }),
  list_sales_scripts: route("List current and archived Sales scripts and their versions.", { path: "/scripts", load: scripts }),
  create_sales_script: route("Save a new Sales script and optional coaching guidance.", {
    path: "/scripts", load: scripts, method: "POST", eligible: canManageScripts, body: z.strictObject(scriptFields),
  }),
  update_sales_script: route("Update, archive, or restore a Sales script using its current version.", {
    path: "/scripts", load: scripts, method: "PATCH", eligible: canManageScripts,
    body: z.strictObject({ id: z.uuid(), version: z.number().int().positive(), archived: z.boolean().optional(), ...z.object(scriptFields).partial().shape }),
  }),
  extract_sales_script_file: route("Extract editable script text from an uploaded PDF, DOCX or text file. Use create_sales_script to save the result.", {
    path: "/scripts/import", load: () => import("@/app/api/dashboard/sales/scripts/import/route"), method: "POST", eligible: canManageScripts,
    body: z.strictObject({ fileName: text(240), contentType: text(160), base64: text(5592408) }), form: uploadForm,
  }),
};
