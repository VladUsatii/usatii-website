import { dashboardReviewPages } from "@/lib/ai/mcp/codex-tools";
import { assertPageAccess } from "@/lib/dashboard-acl-guard";
import 'server-only';

// Every registered operation has an explicit policy. New tools fail closed until classified.
const policies = new Map();
function register(names, requirements, write = false) {
  for (const name of names.split(' ')) policies.set(name, { requirements, write });
}
register('propose_timecard_ach_payout timecard_ach_payout', [['time', 'write']], true);
for (const page of dashboardReviewPages) register(`mcp_${page}_action`, [[page, "write"]], true);
register('propose_quickbooks_approval quickbooks_approval', [['accounting', 'write']], true);
register('propose_invoice_post invoice_post propose_invoice_customer_create invoice_customer_create', [['invoices', 'view'], ['invoices', 'write']], true);
register('propose_adp_export adp_export', [['payroll', 'write'], ['time', 'view']], true);
register('get_automation_authoring_context', [['automations', 'view']]);
register('list_operational_guides read_operational_guide', [['changelog', 'view']]);
register('read_my_timecard', [['time', 'view']]);
register('read_dashboard_overview', [['overview', 'view']]);
register('build_automation propose_automation_publish automation_publish propose_automation_status automation_status', [['automations', 'write']], true);
register('propose_automation_live_run automation_live_run', [['automations', 'write']], true);
register('propose_installer_dispatch_status installer_dispatch_status', [['installers', 'write']], true);
register('propose_installer_delivery_retry installer_delivery_retry', [['installers', 'write']], true);
register('propose_installer_account_review installer_account_review', [['installers', 'write']], true);
register('propose_installer_time_correction installer_time_correction', [['installers', 'write']], true);
register('propose_installer_job_entry installer_job_entry', [['installers', 'write']], true);
register('propose_staff_reentry_review staff_reentry_review', [['settings', 'write']], true);
register('propose_staff_access_review staff_access_review', [['settings', 'write']], true);
register('propose_recruiting_rejection recruiting_rejection', [['recruiting', 'write']], true);
register('propose_recruiting_approval recruiting_approval', [['recruiting', 'write']], true);
register('propose_inventory_monday_sync inventory_monday_sync', [['inventory', 'write']], true);
register('propose_library_empty_folder_delete library_empty_folder', [['library', 'write']], true);
register('propose_library_file_delete library_file_delete', [['library', 'write']], true);
register('propose_installer_job_chat_reply installer_job_chat_reply', [['installer-chats', 'view'], ['installer-chats', 'write']], true);
register('get_user_permissions read_chat_document navigate_workspace_capabilities execute_workspace_operation search_internet read_web_page summarize_domain', []);
register('create_action_proposal', [], true); // The concrete entity is checked separately before persistence.
register('read_relationship_context', [['customers', 'view']]);
register('read_employee_work_context', [['employee-profiles', 'view']]);
register('read_pm_digest', [['ai', 'view'], ['installers', 'view']]);
register('read_staff_profile', [['employee-profiles', 'view']]);
register('search_staff_profiles', [['employee-profiles', 'view']]);
register('update_staff_profile_details', [['employees', 'write']], true);
register('search_app_leads read_app_lead', [['scheduling', 'view']]);
register('update_app_lead_status', [['scheduling', 'write']], true);
register('propose_app_lead_conversion app_lead_conversion', [['scheduling', 'write'], ['customers', 'write']], true);
register('search_sales_customers read_sales_customer resolve_sales_customer get_customer_property_map assess_customer_inspection_needs load_sales_estimate_context calculate_estimate_draft calculate_estimate_set_draft', [['customers', 'view']]);
register('propose_sales_customer propose_sales_customer_update propose_sales_customer_archive propose_sales_customer_delete propose_customer_note propose_customer_sales_progress propose_customer_entry_update propose_customer_entry_archive propose_customer_entry_delete propose_customer_labels propose_customer_chat_photos propose_customer_estimate propose_customer_estimate_set propose_customer_proposal propose_customer_agreement propose_customer_inspection propose_customer_signature_request propose_customer_close_checkpoint propose_estimate_update propose_estimate_archive customer customer_note customer_sales_progress customer_entry customer_labels customer_chat_photos customer_estimate customer_estimate_set customer_proposal customer_agreement customer_inspection customer_signature_request customer_close_checkpoint', [['customers', 'write']], true);
register('list_workflow_v1_boards read_workflow_recent_clients read_workflow_installs read_workflow_v1_board query_workflow_v1_items', [['workflow', 'view']]);
register('create_workflow_v1_board create_workflow_v1_item update_workflow_v1_item', [['workflow', 'write']], true);
register('list_workflow_notifications', [['workflow', 'view']]);
register('update_workflow_notification', [['workflow', 'write']], true);
register('list_workflow_threads', [['workflow', 'view']]);
register('create_workflow_thread add_workflow_update resolve_workflow_thread', [['workflow', 'write']], true);
register('list_my_academy_assignments read_my_academy_assignment', [['learning', 'view']]);
register('start_my_academy_assignment', [['learning', 'write']], true);
register('list_admin_academy_assignments', [['course-builder', 'view']]);
register('propose_academy_course_assignment academy_course_assignment', [['course-builder', 'write']], true);
register('propose_course_builder_publish course_builder_publish', [['course-builder', 'write']], true);
register('search_sales_recordings read_sales_recording list_sales_playlists read_sales_playlist list_sales_recording_comments', [['sales', 'view']]);
register('create_sales_playlist add_sales_playlist_recording create_sales_recording_comment update_sales_recording', [['sales', 'write']], true);
register('list_course_builder_courses read_course_builder_course', [['course-builder', 'view']]);
register('create_course_builder_draft update_course_builder_draft', [['course-builder', 'write']], true);
register('list_calendar_people search_calendar_events read_calendar_event read_calendar_private_note', [['appointments-calendar', 'view']]);
register('save_calendar_private_note rsvp_calendar_event', [['appointments-calendar', 'write']], true);
register('propose_calendar_event_batch propose_calendar_event_update propose_calendar_event_cancel calendar_event_batch calendar_event_update calendar_event_cancel', [['appointments-calendar', 'write']], true);
register('propose_customer_appointment propose_customer_appointment_update customer_appointment', [['customers', 'write'], ['appointments-calendar', 'write']], true);
register('search_measurements read_measurement', [['measure', 'view']]);
register('create_measurement_draft update_measurement_draft add_measurement_item update_measurement_item', [['measure', 'write']], true);
register('get_customer_measure_link', [['customers', 'view'], ['measure', 'view']]);
register('propose_measurement_link customer_measurement_link', [['customers', 'write'], ['measure', 'view']], true);
register('propose_measurement_archive measurement', [['measure', 'write']], true);
register('search_customer_library', [['customers', 'view'], ['library', 'view']]);
register('read_library_file', [['library', 'view']]);
register('propose_customer_library_attachment customer_library_attachment', [['customers', 'write'], ['library', 'view']], true);
register('propose_web_document_import web_document_import', [['customers', 'write'], ['library', 'write']], true);
register('list_estimator_categories navigate_estimator_catalog browse_estimator_category search_estimator_catalog read_estimator_product configure_estimator_product configure_estimator_products_batch', [['catalog', 'view']]);
register('search_inventory_projects search_inventory_items search_jobs read_job', [['inventory', 'view']]);
register('create_inventory_project create_inventory_items record_inventory_item_event', [['inventory', 'write']], true);
register('search_installers read_installer', [['installers', 'view']]);
register('read_customer_installer_assignments', [['installers', 'view'], ['customers', 'view']]);
register('assign_installers_to_customer', [['installers', 'write'], ['customers', 'write']], true);
register('read_installer_job_requirement', [['installers', 'view'], ['customers', 'view']]);
register('set_installer_job_requirement', [['installers', 'write'], ['customers', 'write']], true);
register('search_communications_contacts search_customers read_customer search_communication_threads read_communication_thread search_communication_calls read_communication_call', [['communications', 'view']]);
register('update_communication_thread_status create_communication_note', [['communications', 'write']], true);
register('read_communication_call_workflow', [['communications', 'view']]);
register('create_communication_call_comment create_communication_call_follow_up update_communication_call_follow_up', [['communications', 'write']], true);
register('search_live_chat_conversations read_live_chat_conversation', [['live-chat', 'view']]);
register('update_live_chat_status', [['live-chat', 'write']], true);
register('update_live_chat_assignment', [['live-chat', 'write']], true);
register('propose_live_chat_reply live_chat_reply', [['live-chat', 'write']], true);
register('prepare_automated_text communication_message', [['communications', 'write']], true);
register('summarize_accounting search_qbo_list_entities search_qbo_transactions read_qbo_transaction read_qbo_live_entity read_qbo_live_report', [['accounting', 'view']]);
register('propose_qbo_create qbo_record', [['accounting', 'write']], true);
register('read_qbo_job_link', [['accounting', 'view'], ['inventory', 'view']]);
register('propose_qbo_job_link qbo_job_link', [['accounting', 'write'], ['inventory', 'view']], true);
register('read_monday_inventory_board', [['inventory', 'write']]);
register('list_monday_boards read_monday_board', [['workflow', 'write']]);
register('propose_monday_item_update propose_monday_item_create propose_monday_item_archive monday_item', [['workflow', 'write']], true);
register('start_browser_task', [], true);
register('read_browser_task', []);
register('list_bid_opportunities read_bid_opportunity', [['bidops', 'view']]);
register('refresh_todays_bid_shortlist reconcile_bid_inbox reanalyze_bid_opportunity', [['bidops', 'write']], true);
register('propose_government_customer_from_bid government_customer_from_bid', [['bidops', 'write'], ['customers', 'write']], true);

export function pagesForAiOperation(name) {
  const policy = policies.get(name);
  return policy ? (policy.requirements.length ? policy.requirements.map(([page]) => page) : ['ai']) : [];
}
export function isAiPageOperationAllowed(pages, name, { write = false } = {}) {
  const policy = policies.get(name);
  if (!policy) return false;
  return Boolean(pages.ai?.[write || policy.write ? 'write' : 'view']) &&
    policy.requirements.every(([page, action]) => pages[page]?.[action] === true);
}
export async function assertAiPageAccess(user, name, options = {}) {
  const acl = await assertPageAccess(user, "ai");
  if (!isAiPageOperationAllowed(acl.pages, name, options)) {
    throw Object.assign(new Error('Page permissions do not allow this AI operation.'), { code: 'AI_TOOL_FORBIDDEN', status: 403 });
  }
  return acl;
}
